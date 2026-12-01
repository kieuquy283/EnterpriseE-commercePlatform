import http from "k6/http"
import { check } from "k6"

const base = __ENV.BASE_URL
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
const rate = Number(__ENV.SALE_RATE || 15)
const route = __ENV.SALE_ROUTE || "catalog"
const duration = __ENV.SALE_DURATION || "1m"
const fields = __ENV.SALE_FIELDS
if (!base || !key || !region || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("Isolated sale context is required")
}
if (
  !Number.isInteger(rate) ||
  rate < 1 ||
  rate > 30 ||
  !["catalog", "pdp", "search"].includes(route)
) {
  throw new Error("Invalid diagnostic rate or route")
}

const paths = {
  catalog: `/store/products?limit=20&region_id=${encodeURIComponent(region)}`,
  pdp: `/store/products?handle=sale-test-shirt-01&region_id=${encodeURIComponent(region)}`,
  search: `/store/products?q=ao&limit=20&region_id=${encodeURIComponent(region)}`,
}

export const options = {
  scenarios: {
    diagnostic: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration,
      preAllocatedVUs: 50,
      maxVUs: 150,
    },
  },
  thresholds: { checks: ["rate>0.99"], dropped_iterations: ["count==0"] },
}

export default function () {
  const projection = fields ? `&fields=${encodeURIComponent(fields)}` : ""
  const result = http.get(`${base}${paths[route]}${projection}`, {
    headers: { "x-publishable-api-key": key },
    tags: { read_type: route },
  })
  check(result, { "response 200": (response) => response.status === 200 })
}
