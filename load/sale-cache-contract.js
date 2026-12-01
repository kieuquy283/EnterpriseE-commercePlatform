import http from "k6/http"
import { check, sleep } from "k6"

const base = __ENV.BASE_URL
const key = __ENV.PUBLISHABLE_KEY
const region = __ENV.REGION_ID
if (!base || !key || !region || __ENV.SALE_TEST_ISOLATED !== "1") {
  throw new Error("An isolated sale stack is required")
}

export const options = { vus: 1, iterations: 1, thresholds: { checks: ["rate==1"] } }

export default function () {
  const url = `${base}/store/products?limit=1&offset=1&region_id=${encodeURIComponent(region)}`
  const headers = { "x-publishable-api-key": key }
  const first = http.get(url, { headers })
  const second = http.get(url, { headers })
  check(first, { "catalog is valid": (response) => response.status === 200 })
  check(second, {
    "repeat is a cache hit": (response) => response.headers["X-Daymark-Cache"] === "HIT",
  })

  const different = http.get(`${url}&fields=id,title`, { headers })
  check(different, {
    "different projection is a miss": (response) => response.headers["X-Daymark-Cache"] === "MISS",
  })

  const privateRead = http.get(url, { headers: { ...headers, cookie: "test=1" } })
  check(privateRead, {
    "cookie bypasses public cache": (response) =>
      response.status === 200 && !response.headers["X-Daymark-Cache"],
  })

  sleep(1.2)
  const expired = http.get(url, { headers })
  check(expired, {
    "cache entry expires": (response) => response.headers["X-Daymark-Cache"] === "MISS",
  })
}
