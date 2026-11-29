import type {
  AuthenticatedMedusaRequest,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { retrieveCustomerOrderWorkflow } from "../../../../workflows/retrieve-customer-order"

export async function GET(
  req: MedusaRequest,
  res: MedusaResponse,
) {
  const authContext = (req as AuthenticatedMedusaRequest).auth_context
  const customerId =
    authContext?.actor_type === "customer"
      ? authContext.actor_id
      : undefined
  const { result } = await retrieveCustomerOrderWorkflow(req.scope).run({
    input: {
      order_id: req.params.id,
      customer_id: customerId,
    },
  })

  res.json({ order: result })
}
