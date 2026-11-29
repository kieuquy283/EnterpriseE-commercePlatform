import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { retrieveAssignedStaffOrderWorkflow } from "../../../../../workflows/retrieve-assigned-staff-order"
import { transitionAssignedStaffOrderWorkflow } from "../../../../../workflows/transition-assigned-staff-order"
import type { StaffOrderActionType } from "./validators"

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

export async function POST(
  req: AuthenticatedMedusaRequest<StaffOrderActionType>,
  res: MedusaResponse,
) {
  const { result } = await transitionAssignedStaffOrderWorkflow(req.scope).run({
    input: {
      order_id: req.params.id,
      staff_id: req.auth_context.actor_id,
      action: req.validatedBody.action,
      tracking_number: req.validatedBody.tracking_number,
      carrier: req.validatedBody.carrier,
      amount: req.validatedBody.amount,
      evidence: req.validatedBody.evidence,
    },
  })

  res.json({ order: result })
}
