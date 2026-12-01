import http from "k6/http"
import { check } from "k6"
import exec from "k6/execution"

// SALE-T04: read-only preflight. Run only against an isolated stack.
const base = __ENV.BASE_URL || "http://localhost:9000"
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
const handle = __ENV.PRODUCT_HANDLE || "sale-test-shirt-01"
const query = __ENV.SEARCH_QUERY || "ao"
const profile = __ENV.SALE_PROFILE || "smoke"

if (!key || !region) {
  throw new Error("PUBLISHABLE_KEY and REGION_ID are required")
}
if (!["smoke", "baseline", "spike"].includes(profile)) {
  throw new Error("SALE_PROFILE must be smoke, baseline or spike")
}

const arrival = (rate, duration, startTime) => ({
  executor: "constant-arrival-rate",
  rate,
  timeUnit: "1s",
  duration,
  startTime,
  preAllocatedVUs: Math.max(50, rate * 2),
  maxVUs: Math.max(150, rate * 4),
})

const scenarios =
  profile === "smoke"
    ? { smoke: { executor: "shared-iterations", vus: 1, iterations: 20 } }
    : profile === "baseline"
      ? { baseline: arrival(30, "10m", "0s") }
      : {
          ramp: {
            executor: "ramping-arrival-rate",
            startRate: 30,
            timeUnit: "1s",
            stages: [{ target: 150, duration: "1m" }],
            preAllocatedVUs: 100,
            maxVUs: 600,
          },
          peak: arrival(150, "5m", "1m"),
          recovery: arrival(30, "5m", "6m"),
        }

const readTypes = ["catalog", "pdp", "search"]
const perRouteThresholds = Object.fromEntries(
  readTypes.flatMap((readType) =>
    profile === "baseline"
      ? [[`http_req_duration{scenario:baseline,read_type:${readType}}`, ["p(95)<600"]]]
      : profile === "spike"
        ? [
            [`http_req_duration{scenario:peak,read_type:${readType}}`, ["p(95)<1200"]],
            [`http_req_duration{scenario:recovery,read_type:${readType}}`, ["p(95)<600"]],
          ]
        : [],
  ),
)

export const options = {
  scenarios,
  thresholds: {
    checks: ["rate>0.99"],
    dropped_iterations: ["count==0"],
    http_req_failed: ["rate<0.01"],
    ...(profile === "baseline"
      ? { "http_req_duration{scenario:baseline}": ["p(95)<600"] }
      : profile === "spike"
        ? {
            "http_req_duration{scenario:peak}": ["p(95)<1200"],
            "http_req_duration{scenario:recovery}": ["p(95)<600"],
          }
        : {}),
    ...perRouteThresholds,
  },
}

const paths = [
  `/store/products?limit=20&region_id=${encodeURIComponent(region)}`,
  `/store/products?handle=${encodeURIComponent(handle)}&region_id=${encodeURIComponent(region)}`,
  `/store/products?q=${encodeURIComponent(query)}&limit=20&region_id=${encodeURIComponent(region)}`,
]

export default function () {
  // Stable 60/25/15 catalog/PDP/search mix; this is a test assumption.
  const bucket = exec.scenario.iterationInTest % 20
  const index = bucket < 12 ? 0 : bucket < 17 ? 1 : 2
  const result = http.get(`${base}${paths[index]}`, {
    headers: { "x-publishable-api-key": key },
    tags: { read_type: readTypes[index] },
  })
  check(result, {
    "response 200 with products array": (response) => {
      if (response.status !== 200) return false
      try {
        const products = response.json("products")
        return Array.isArray(products) && (index !== 1 || products.length === 1)
      } catch {
        return false
      }
    },
  })
}
