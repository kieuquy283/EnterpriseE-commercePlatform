import { createHash } from "node:crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { ICachingModuleService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

type Next = (error?: unknown) => void
type CachedResponse = { body: { products: unknown[]; count?: number } }

// This cache is only for anonymous display reads. Checkout never reads it.
export async function saleCatalogCache(req: MedusaRequest, res: MedusaResponse, next: Next) {
  const configuredTtl = Number(process.env.SALE_CATALOG_CACHE_TTL_SECONDS ?? "1")
  if (
    req.method !== "GET" ||
    req.path !== "/store/products" ||
    !process.env.REDIS_URL ||
    !Number.isInteger(configuredTtl) ||
    configuredTtl < 1 ||
    configuredTtl > 5 ||
    req.headers.authorization ||
    req.headers.cookie ||
    typeof req.query.region_id !== "string" ||
    typeof req.headers["x-publishable-api-key"] !== "string"
  ) {
    return next()
  }

  const key = `sale-catalog:v1:${createHash("sha256")
    .update(`${req.headers["x-publishable-api-key"]}:${req.originalUrl}`)
    .digest("hex")}`
  const cache = req.scope.resolve<ICachingModuleService>(Modules.CACHING)
  const logger = req.scope.resolve<{ warn: (message: string) => void }>(
    ContainerRegistrationKeys.LOGGER,
  )
  try {
    const cached = (await cache.get({ key })) as CachedResponse | null
    if (cached?.body && Array.isArray(cached.body.products)) {
      res.setHeader("Cache-Control", "no-store")
      res.setHeader("X-Daymark-Cache", "HIT")
      return res.status(200).json(cached.body)
    }
  } catch (error) {
    logger.warn(
      `Sale catalog cache read failed: ${error instanceof Error ? error.name : "unknown"}`,
    )
    // A cache outage must not convert a public catalog read into a success from stale data.
    return next()
  }

  const originalJson = res.json.bind(res)
  res.json = ((body: unknown) => {
    if (
      res.statusCode === 200 &&
      body &&
      typeof body === "object" &&
      Array.isArray((body as CachedResponse["body"]).products)
    ) {
      void cache.set({ key, data: { body }, ttl: configuredTtl }).catch((error) => {
        logger.warn(
          `Sale catalog cache write failed: ${error instanceof Error ? error.name : "unknown"}`,
        )
      })
      res.setHeader("Cache-Control", "no-store")
      res.setHeader("X-Daymark-Cache", "MISS")
    }
    return originalJson(body)
  }) as typeof res.json
  return next()
}
