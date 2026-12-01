import http from "k6/http"
import { check } from "k6"
import exec from "k6/execution"

// Reconciliation load script with extended gracefulStop to classify in-flight vs lost responses.
const base = __ENV.BASE_URL || "http://host.docker.internal:57912"
const key = __ENV.PUBLISHABLE_KEY
const regionId = __ENV.REGION_ID
const variantId = __ENV.VARIANT_ID
if (!key || !regionId || !variantId || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("PUBLISHABLE_KEY, REGION_ID, VARIANT_ID and SALE_TEST_ISOLATED=1 are required")
}

export const options = {
  scenarios: {
    reconcile: {
      executor: "constant-arrival-rate",
      rate: Number(__ENV.RATE || "3"),
      timeUnit: "1s",
      duration: __ENV.DURATION || "30s",
      preAllocatedVUs: 30,
      maxVUs: 100,
      gracefulStop: "120s",
    },
  },
  thresholds: {
    checks: ["rate>0.95"],
  },
}

const headers = {
  "content-type": "application/json",
  "x-publishable-api-key": key,
}

function post(path, body, step = "setup") {
  const response = http.post(`${base}${path}`, JSON.stringify(body), {
    headers,
    tags: { step },
    timeout: "30s",
  })
  if (response.status !== 200) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}

export default function () {
  const tag = `rec-${exec.vu.idInTest}-${exec.scenario.iterationInTest}`
  const cart = post("/store/carts", { region_id: regionId }).cart
  post(`/store/carts/${cart.id}/line-items`, { variant_id: variantId, quantity: 1 })
  post(`/store/carts/${cart.id}`, {
    email: `${tag}@example.test`,
    shipping_address: {
      first_name: "Reconcile",
      last_name: "Test",
      address_1: "1 Test Street",
      city: "Ho Chi Minh City",
      postal_code: "700000",
      country_code: "vn",
    },
  })
  const optionsResponse = http.get(`${base}/store/shipping-options?cart_id=${cart.id}`, {
    headers,
    timeout: "30s",
  })
  const shippingOption = optionsResponse.json("shipping_options.0.id")
  if (!shippingOption) throw new Error("No shipping option")
  post(`/store/carts/${cart.id}/shipping-methods`, { option_id: shippingOption })
  const collection = post("/store/payment-collections", { cart_id: cart.id }).payment_collection
  post(`/store/payment-collections/${collection.id}/payment-sessions`, {
    provider_id: "pp_system_default",
  })
  const completed = post(`/store/carts/${cart.id}/complete`, {}, "complete")
  const ok = check(completed, {
    "order created": (result) => result.type === "order" && !!result.order?.id,
  })
  if (!ok) {
    console.log(JSON.stringify({ kind: "reconcile_mismatch", tag, cart_id: cart.id }))
  }
}
