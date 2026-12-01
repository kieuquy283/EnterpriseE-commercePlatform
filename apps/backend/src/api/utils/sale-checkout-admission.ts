import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

type Next = (error?: unknown) => void

let inFlightCheckouts = 0

export function resetSaleCheckoutInFlightForTest() {
  inFlightCheckouts = 0
}

/**
 * Bounded admission control for sale spikes. When enabled via SALE_CHECKOUT_MAX_INFLIGHT,
 * sheds excess new cart creations (POST /store/carts) with 503 + Retry-After so active
 * completions can finish without saturating the Node event loop and DB pool.
 */
export function saleCheckoutAdmission(req: MedusaRequest, res: MedusaResponse, next: Next) {
  const maxInFlight = Number(process.env.SALE_CHECKOUT_MAX_INFLIGHT ?? "0")
  if (!Number.isInteger(maxInFlight) || maxInFlight < 1) {
    return next()
  }

  const isCartCreate = req.method === "POST" && req.path === "/store/carts"
  const isCartComplete = req.method === "POST" && /^\/store\/carts\/[^/]+\/complete$/.test(req.path)

  if (!isCartCreate && !isCartComplete) {
    return next()
  }

  const limit = isCartCreate ? maxInFlight : Math.ceil(maxInFlight * 1.5)
  if (inFlightCheckouts >= limit) {
    res.setHeader("Retry-After", "2")
    res.setHeader("X-Daymark-Admission", "shed")
    return res.status(503).json({
      type: "overload",
      message: "Checkout is currently busy. Please retry shortly.",
    })
  }

  inFlightCheckouts += 1
  res.setHeader("X-Daymark-Admission", "pass")

  let released = false
  const release = () => {
    if (!released) {
      released = true
      inFlightCheckouts = Math.max(0, inFlightCheckouts - 1)
    }
  }

  res.on("finish", release)
  res.on("close", release)

  return next()
}
