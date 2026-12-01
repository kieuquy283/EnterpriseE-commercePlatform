import http from "k6/http"
import { check } from "k6"
import { Counter } from "k6/metrics"

const base = __ENV.BASE_URL
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
if (!base || !key || !region || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("An isolated sale stack is required")
}

const throttled = new Counter("sale_search_throttled")
const missingRetryAfter = new Counter("sale_search_missing_retry_after")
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
    sale_search_missing_retry_after: ["count==0"],
    dropped_iterations: ["count==0"],
    checks: ["rate==1"],
  },
}

export default function () {
  const response = http.get(
    `${base}/store/products?q=ao&limit=20&region_id=${encodeURIComponent(region)}`,
    { headers: { "x-publishable-api-key": key } },
  )
  throttled.add(response.status === 429 ? 1 : 0)
  missingRetryAfter.add(response.status === 429 && response.headers["Retry-After"] !== "1" ? 1 : 0)
  check(response, {
    "search has a result or explicit throttle": (result) => [200, 429].includes(result.status),
  })
}
