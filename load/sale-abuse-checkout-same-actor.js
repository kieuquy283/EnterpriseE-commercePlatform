import http from "k6/http"
import { check } from "k6"
import { Counter } from "k6/metrics"

const base = __ENV.BASE_URL
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
const variant = __ENV.VARIANT_ID
if (!base || !key || !region || !variant || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("An isolated sale stack and checkout fixture are required")
}

const throttled = new Counter("sale_search_throttled")
const headers = { "content-type": "application/json", "x-publishable-api-key": key }
export const options = {
  scenarios: {
    searchBurst: {
      executor: "constant-arrival-rate",
      rate: 15,
      timeUnit: "1s",
      duration: "30s",
      preAllocatedVUs: 30,
      maxVUs: 60,
    },
  },
  thresholds: {
    sale_search_throttled: ["count>0"],
    checks: ["rate==1"],
    dropped_iterations: ["count==0"],
  },
}

function post(path, body) {
  const response = http.post(`${base}${path}`, JSON.stringify(body), { headers })
  if (response.status !== 200) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}

export default function () {
  const response = http.get(
    `${base}/store/products?q=ao&limit=20&region_id=${encodeURIComponent(region)}`,
    { headers },
  )
  throttled.add(response.status === 429 ? 1 : 0)
  check(response, {
    "search result or explicit throttle": (result) =>
      result.status === 200 || (result.status === 429 && result.headers["Retry-After"] === "1"),
  })
}

export function teardown() {
  // k6 runs teardown in this same container after the burst, preserving its source IP.
  const cart = post("/store/carts", { region_id: region }).cart
  post(`/store/carts/${cart.id}/line-items`, { variant_id: variant, quantity: 1 })
  post(`/store/carts/${cart.id}`, {
    email: "sale-abuse-checkout@example.test",
    shipping_address: {
      first_name: "Load",
      last_name: "Test",
      address_1: "1 Test Street",
      city: "Ho Chi Minh City",
      postal_code: "700000",
      country_code: "vn",
    },
  })
  const shipping = http.get(`${base}/store/shipping-options?cart_id=${cart.id}`, { headers })
  if (shipping.status !== 200) throw new Error(`shipping options: HTTP ${shipping.status}`)
  const option = shipping.json("shipping_options.0.id")
  if (!option) throw new Error("No shipping option")
  post(`/store/carts/${cart.id}/shipping-methods`, { option_id: option })
  const collection = post("/store/payment-collections", { cart_id: cart.id }).payment_collection
  post(`/store/payment-collections/${collection.id}/payment-sessions`, {
    provider_id: "pp_system_default",
  })
  const result = post(`/store/carts/${cart.id}/complete`, {})
  check(result, {
    "checkout after burst creates an order": (body) => body.type === "order" && !!body.order?.id,
  })
}
