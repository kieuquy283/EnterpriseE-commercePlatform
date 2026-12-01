import http from "k6/http"
import { check } from "k6"

const base = __ENV.BASE_URL
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
const variant = __ENV.VARIANT_ID
if (!base || !key || !region || !variant || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("Isolated sale context is required")
}

export const options = {
  scenarios: { retry: { executor: "shared-iterations", vus: 1, iterations: 1 } },
  thresholds: { checks: ["rate==1"], http_req_failed: ["rate==0"] },
}

const headers = { "content-type": "application/json", "x-publishable-api-key": key }

function post(path, body) {
  const response = http.post(`${base}${path}`, JSON.stringify(body), { headers })
  if (response.status !== 200) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}

export default function () {
  const cart = post("/store/carts", { region_id: region }).cart
  post(`/store/carts/${cart.id}/line-items`, { variant_id: variant, quantity: 1 })
  post(`/store/carts/${cart.id}`, {
    email: `retry-${__VU}-${__ITER}@example.test`,
    shipping_address: {
      first_name: "Retry",
      last_name: "Test",
      address_1: "1 Test Street",
      city: "Ho Chi Minh City",
      postal_code: "700000",
      country_code: "vn",
    },
  })
  const option = http
    .get(`${base}/store/shipping-options?cart_id=${cart.id}`, { headers })
    .json("shipping_options.0.id")
  if (!option) throw new Error("No shipping option")
  post(`/store/carts/${cart.id}/shipping-methods`, { option_id: option })
  const collection = post("/store/payment-collections", { cart_id: cart.id }).payment_collection
  post(`/store/payment-collections/${collection.id}/payment-sessions`, {
    provider_id: "pp_system_default",
  })
  const first = post(`/store/carts/${cart.id}/complete`, {})
  const secondResponse = http.post(`${base}/store/carts/${cart.id}/complete`, "{}", { headers })
  let second
  try {
    second = secondResponse.json()
  } catch {
    second = {}
  }
  check(secondResponse, {
    "retry returns same durable order": () =>
      first.type === "order" && second.type === "order" && first.order?.id === second.order?.id,
  })
}
