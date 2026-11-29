import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { authenticate, defineMiddlewares, validateAndTransformBody } from "@medusajs/framework/http"
import { MedusaError, Modules } from "@medusajs/framework/utils"
import { createHash } from "node:crypto"

import { assertFullAdminAccess } from "../modules/staff-access/policy"
import { CHECKOUT_INTENT_MODULE } from "../modules/checkout-intent"
import { requestObservability } from "../observability"

import { CreateLegacyCart, AddLegacyCartItem } from "./store/cart/validators"
import { LegacyCredentials } from "./store/auth/validators"
import { validateCartItemWorkflow } from "../workflows/delete-legacy-cart-item"
import { StaffOrderAction } from "./store/staff/orders/[id]/validators"

function stablePayload(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stablePayload(item)).join(",")}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) =>
    `${JSON.stringify(key)}:${stablePayload(record[key])}`,
  ).join(",")}}`
}

async function enforceCheckoutIntent(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const header = req.headers["idempotency-key"]
  const intentKey = Array.isArray(header) ? header[0] : header
  if (!intentKey) {
    next()
    return
  }
  if (intentKey.length < 16 || intentKey.length > 128) {
    res.status(400).json({
      type: "invalid_data",
      message: "Idempotency-Key must contain 16 to 128 characters",
    })
    return
  }

  const cartId = req.params.id
  const payloadHash = createHash("sha256")
    .update(stablePayload({ cart_id: cartId, body: req.body ?? {} }))
    .digest("hex")
  const service = req.scope.resolve(CHECKOUT_INTENT_MODULE) as {
    listCheckoutIntents: (filters: Record<string, unknown>) => Promise<Array<{
      id: string
      intent_key: string
      cart_id: string
      payload_hash: string
      order_id: string | null
      state: "processing" | "committed" | "failed"
    }>>
    createCheckoutIntents: (data: Record<string, unknown>) => Promise<unknown>
    updateCheckoutIntents: (data: Record<string, unknown>) => Promise<unknown>
  }
  const [existing] = await service.listCheckoutIntents({ intent_key: intentKey })
  if (existing) {
    if (existing.cart_id !== cartId || existing.payload_hash !== payloadHash) {
      res.status(409).json({
        type: "checkout_intent_payload_conflict",
        message: "The idempotency key is already associated with a different cart or payload",
      })
      return
    }
    if (existing.state === "committed" && existing.order_id) {
      const order = await req.scope.resolve(Modules.ORDER).retrieveOrder(existing.order_id)
      res.status(200).json({ type: "order", order })
      return
    }
    if (existing.state === "failed") {
      await service.updateCheckoutIntents({
        id: existing.id,
        state: "processing",
        order_id: null,
      })
    }
  } else {
    try {
      await service.createCheckoutIntents({
        intent_key: intentKey,
        cart_id: cartId,
        payload_hash: payloadHash,
        state: "processing",
      })
    } catch {
      const [raced] = await service.listCheckoutIntents({ intent_key: intentKey })
      if (
        !raced ||
        raced.cart_id !== cartId ||
        raced.payload_hash !== payloadHash
      ) {
        res.status(409).json({
          type: "checkout_intent_conflict",
          message: "The checkout intent could not be claimed safely",
        })
        return
      }
    }
  }

  const [tracked] = await service.listCheckoutIntents({ intent_key: intentKey })
  if (tracked) {
    const originalJson = res.json.bind(res)
    res.json = ((body: unknown) => {
      const record = body as { order?: { id?: string } }
      if (res.statusCode < 400 && record.order?.id) {
        void service.updateCheckoutIntents({
          id: tracked.id,
          state: "committed",
          order_id: record.order.id,
        })
      } else if (res.statusCode >= 400) {
        void service.updateCheckoutIntents({
          id: tracked.id,
          state: "failed",
        })
      }
      return originalJson(body)
    }) as typeof res.json
  }
  next()
}

export default defineMiddlewares({
  routes: [
    {
      matcher: "/*",
      middlewares: [requestObservability],
    },
    {
      matcher: "/admin*",
      middlewares: [
        authenticate("user", ["session", "bearer", "api-key"], {
          allowUnauthenticated: true,
          allowUnregistered: true,
        }),
        async (req: AuthenticatedMedusaRequest, _res, next) => {
          if (req.auth_context?.actor_type === "user" && req.auth_context.actor_id) {
            await assertFullAdminAccess(req.scope.resolve(Modules.USER), req.auth_context.actor_id)
          }
          next()
        },
      ],
    },
    {
      matcher: "/store/carts/:id/complete",
      method: "POST",
      middlewares: [enforceCheckoutIntent],
    },
    {
      matcher: "/store/carts/:id/line-items",
      method: "POST",
      middlewares: [
        (req, _res, next) => {
          const quantity = (req.body as { quantity?: unknown }).quantity
          if (typeof quantity === "number" && !Number.isInteger(quantity)) {
            throw new MedusaError(
              MedusaError.Types.INVALID_DATA,
              "Cart item quantity must be an integer",
            )
          }
          next()
        },
      ],
    },
    {
      matcher: "/store/carts/:id/line-items/:line_id",
      method: "DELETE",
      middlewares: [
        async (req, _res, next) => {
          await validateCartItemWorkflow(req.scope).run({
            input: { cart_id: req.params.id, line_item_id: req.params.line_id },
          })
          next()
        },
      ],
    },
    {
      matcher: "/store/cart",
      method: "POST",
      middlewares: [validateAndTransformBody(CreateLegacyCart)],
    },
    {
      matcher: "/store/cart/:cartId/items",
      method: "POST",
      middlewares: [validateAndTransformBody(AddLegacyCartItem)],
    },
    {
      matcher: "/store/auth/login",
      method: "POST",
      middlewares: [validateAndTransformBody(LegacyCredentials)],
    },
    {
      matcher: "/store/auth/register",
      method: "POST",
      middlewares: [validateAndTransformBody(LegacyCredentials)],
    },
    {
      matcher: "/store/personalization/*",
      middlewares: [authenticate("customer", ["bearer", "session"])],
    },
    {
      matcher: "/store/recommendations/for-you",
      middlewares: [authenticate("customer", ["bearer", "session"])],
    },
    {
      matcher: "/store/staff/*",
      middlewares: [authenticate("user", ["bearer", "session"])],
    },
    {
      matcher: "/store/staff/orders/:id",
      method: "POST",
      middlewares: [validateAndTransformBody(StaffOrderAction)],
    },
  ],
})
