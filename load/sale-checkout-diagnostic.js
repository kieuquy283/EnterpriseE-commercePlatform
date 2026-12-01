import http from "k6/http"
import { check } from "k6"
import exec from "k6/execution"

const base = __ENV.BASE_URL
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
const variant = __ENV.VARIANT_ID
const variants = (__ENV.VARIANT_IDS || variant || "").split(",").filter(Boolean)
const rate = Number(__ENV.SALE_RATE || 1)
const duration = __ENV.SALE_DURATION || "1m"
const projection = __ENV.SALE_FIELDS ? `fields=${encodeURIComponent(__ENV.SALE_FIELDS)}` : ""
const combinedCreate = __ENV.SALE_COMBINED_CREATE === "1"
if (!base || !key || !region || !variants.length || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("Isolated sale context is required")
}
if (![1, 2, 3].includes(rate)) throw new Error("Diagnostic rate must be 1, 2 or 3")
if (!["10s", "1m"].includes(duration)) throw new Error("Diagnostic duration must be 10s or 1m")

export const options = {
  scenarios: {
    checkout: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration,
      preAllocatedVUs: 30,
      maxVUs: 100,
    },
  },
  thresholds: { checks: ["rate==1"], dropped_iterations: ["count==0"] },
}

const headers = { "content-type": "application/json", "x-publishable-api-key": key }
const steps = combinedCreate
  ? [
      "create",
      "shipping_options",
      "shipping_method",
      "payment_collection",
      "payment_session",
      "complete",
    ]
  : [
      "create",
      "line_item",
      "address",
      "shipping_options",
      "shipping_method",
      "payment_collection",
      "payment_session",
      "complete",
    ]
export const stepThresholds = Object.fromEntries(
  steps.map((step) => [`http_req_duration{step:${step}}`, ["p(95)<1500"]]),
)
Object.assign(options.thresholds, stepThresholds)

function post(path, body, step) {
  const query = projection ? `${path.includes("?") ? "&" : "?"}${projection}` : ""
  const response = http.post(`${base}${path}${query}`, JSON.stringify(body), {
    headers,
    tags: { step },
  })
  if (response.status !== 200) throw new Error(`${step}: HTTP ${response.status}`)
  return response.json()
}

export default function () {
  const item = {
    variant_id: variants[exec.scenario.iterationInTest % variants.length],
    quantity: 1,
  }
  const email = `checkout-diagnostic-${exec.vu.idInTest}-${exec.scenario.iterationInTest}@example.test`
  const shipping_address = {
    first_name: "Load",
    last_name: "Test",
    address_1: "1 Test Street",
    city: "Ho Chi Minh City",
    postal_code: "700000",
    country_code: "vn",
  }
  const cart = post(
    "/store/carts",
    combinedCreate
      ? { region_id: region, items: [item], email, shipping_address }
      : { region_id: region },
    "create",
  ).cart
  if (!combinedCreate) {
    post(`/store/carts/${cart.id}/line-items`, item, "line_item")
    post(`/store/carts/${cart.id}`, { email, shipping_address }, "address")
  }
  const shipping = http.get(
    `${base}/store/shipping-options?cart_id=${cart.id}${projection ? `&${projection}` : ""}`,
    { headers, tags: { step: "shipping_options" } },
  )
  if (shipping.status !== 200) throw new Error(`shipping_options: HTTP ${shipping.status}`)
  const option = shipping.json("shipping_options.0.id")
  if (!option) throw new Error("No shipping option")
  post(`/store/carts/${cart.id}/shipping-methods`, { option_id: option }, "shipping_method")
  const collection = post(
    "/store/payment-collections",
    { cart_id: cart.id },
    "payment_collection",
  ).payment_collection
  post(
    `/store/payment-collections/${collection.id}/payment-sessions`,
    { provider_id: "pp_system_default" },
    "payment_session",
  )
  const completed = post(`/store/carts/${cart.id}/complete`, {}, "complete")
  check(completed, { "order created": (result) => result.type === "order" && !!result.order?.id })
}
