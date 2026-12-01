import http from "k6/http"
import { check } from "k6"
import exec from "k6/execution"

const base = __ENV.BASE_URL
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
const variant = __ENV.VARIANT_ID
if (!base || !key || !region || !variant || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("An isolated sale stack and fixture are required")
}

const headers = { "content-type": "application/json", "x-publishable-api-key": key }
export const options = {
  setupTimeout: "10m",
  scenarios: {
    completeOnly: {
      executor: "constant-arrival-rate",
      rate: 3,
      timeUnit: "1s",
      duration: "20s",
      preAllocatedVUs: 20,
      maxVUs: 65,
      gracefulStop: "2m",
    },
  },
  thresholds: {
    checks: ["rate==1"],
    dropped_iterations: ["count==0"],
    "http_req_duration{step:complete}": ["p(95)<1500"],
  },
}

function post(path, body) {
  const response = http.post(`${base}${path}?fields=id`, JSON.stringify(body), { headers })
  if (response.status !== 200) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}

export function setup() {
  const cartIds = []
  for (let i = 0; i < 65; i++) {
    const cart = post("/store/carts", { region_id: region }).cart
    post(`/store/carts/${cart.id}/line-items`, { variant_id: variant, quantity: 1 })
    post(`/store/carts/${cart.id}`, {
      email: `complete-only-${i}@example.test`,
      shipping_address: {
        first_name: "Load",
        last_name: "Test",
        address_1: "1 Test Street",
        city: "Ho Chi Minh City",
        postal_code: "700000",
        country_code: "vn",
      },
    })
    const shipping = http.get(`${base}/store/shipping-options?cart_id=${cart.id}&fields=id`, {
      headers,
    })
    if (shipping.status !== 200) throw new Error(`shipping options: HTTP ${shipping.status}`)
    const option = shipping.json("shipping_options.0.id")
    if (!option) throw new Error("No shipping option")
    post(`/store/carts/${cart.id}/shipping-methods`, { option_id: option })
    const collection = post("/store/payment-collections", { cart_id: cart.id }).payment_collection
    post(`/store/payment-collections/${collection.id}/payment-sessions`, {
      provider_id: "pp_system_default",
    })
    cartIds.push(cart.id)
  }
  return cartIds
}

export default function (cartIds) {
  const index = exec.scenario.iterationInTest
  if (index >= cartIds.length) throw new Error("Not enough prepared carts")
  const response = http.post(`${base}/store/carts/${cartIds[index]}/complete`, "{}", {
    headers,
    tags: { step: "complete" },
  })
  check(response, {
    "complete returns an order": (result) =>
      result.status === 200 && result.json("type") === "order" && !!result.json("order.id"),
  })
}
