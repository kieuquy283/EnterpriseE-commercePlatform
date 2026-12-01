import { createHash } from "node:crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import Redis from "ioredis"

type Next = (error?: unknown) => void

const incrementWindow = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], 1) end
return count
`
let redis: Redis | undefined

// Explicit opt-in for a locally validated actor policy. A shared proxy IP is
// not a customer identity, so this is disabled until the deployment policy is set.
export async function saleSearchRateLimit(req: MedusaRequest, res: MedusaResponse, next: Next) {
  const limit = Number(process.env.SALE_SEARCH_RATE_LIMIT_PER_SECOND ?? "0")
  const redisUrl = process.env.REDIS_URL
  const query = req.query.q
  if (
    req.method !== "GET" ||
    req.path !== "/store/products" ||
    typeof query !== "string" ||
    !query.trim() ||
    !redisUrl ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 1000
  ) {
    return next()
  }

  const logger = req.scope.resolve<{ warn: (message: string) => void }>(
    ContainerRegistrationKeys.LOGGER,
  )
  const publishableKey = req.headers["x-publishable-api-key"]
  const actor = createHash("sha256")
    .update(`${req.ip}:${typeof publishableKey === "string" ? publishableKey : "missing"}`)
    .digest("hex")
  const key = `sale-search:v1:${actor}`
  try {
    redis ??= new Redis(redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 500,
      commandTimeout: 500,
    })
    const count = Number(await redis.eval(incrementWindow, 1, key))
    if (count > limit) {
      res.setHeader("Retry-After", "1")
      return res.status(429).json({ type: "rate_limit", message: "Search is busy. Retry shortly." })
    }
  } catch (error) {
    logger.warn(
      `Sale search rate limit unavailable: ${error instanceof Error ? error.name : "unknown"}`,
    )
  }
  return next()
}
