import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { retrieveAssignedStaffOrderWorkflow } from "../../../../../workflows/retrieve-assigned-staff-order"

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) {
  const { result } = await retrieveAssignedStaffOrderWorkflow(req.scope).run({
    input: {
      order_id: req.params.id,
      staff_id: req.auth_context.actor_id,
    },
  })

  res.json({ order: result })
}
