import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { MedusaError, Modules } from "@medusajs/framework/utils"
import type { IOrderModuleService } from "@medusajs/framework/types"

import { assertAssignedStaffOrder } from "../modules/staff-access/policy"

export type StaffOrderActionInput = {
  order_id: string
  staff_id: string
  action: "fulfill" | "ship" | "deliver" | "cod_collect"
  tracking_number?: string
  carrier?: string
  amount?: number
  evidence?: string
}

const transitionAssignedOrderStep = createStep(
  "transition-assigned-order",
  async (input: StaffOrderActionInput, { container }) => {
    const orderModule = container.resolve<IOrderModuleService>(Modules.ORDER)
    let order
    try {
      order = await orderModule.retrieveOrder(input.order_id)
    } catch {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Assigned order was not found")
    }

    await assertAssignedStaffOrder(
      container.resolve(Modules.USER),
      order,
      input.staff_id,
    )

    if (order.status === "canceled") {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Canceled orders cannot transition",
      )
    }

    const metadata = {
      ...(order.metadata || {}),
    } as Record<string, unknown>
    const now = new Date().toISOString()

    if (input.action === "fulfill") {
      metadata.daymark_fulfillment_status = "fulfilled"
      metadata.daymark_fulfillment_updated_at = now
    } else if (input.action === "ship") {
      if (!input.tracking_number || !input.carrier) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Shipping requires carrier and tracking_number",
        )
      }
      if (metadata.daymark_fulfillment_status !== "fulfilled") {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Only fulfilled orders can be shipped",
        )
      }
      metadata.daymark_tracking_status = "shipped"
      metadata.daymark_tracking = {
        carrier: input.carrier,
        tracking_number: input.tracking_number,
        updated_at: now,
      }
    } else if (input.action === "deliver") {
      if (metadata.daymark_tracking_status !== "shipped") {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Only shipped orders can be delivered",
        )
      }
      metadata.daymark_tracking_status = "delivered"
      metadata.daymark_tracking_updated_at = now
    } else {
      if (!input.evidence || input.amount === undefined) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "COD collection requires amount and evidence",
        )
      }
      if (metadata.daymark_tracking_status !== "delivered") {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "COD collection requires a delivered order",
        )
      }
      metadata.daymark_cod_collection = {
        amount: input.amount,
        evidence: input.evidence,
        collected_at: now,
      }
    }

    const [updated] = await orderModule.updateOrders([
      {
        id: order.id,
        ...(input.action === "fulfill"
          ? { fulfillment_status: "fulfilled" }
          : {}),
        metadata,
      } as never,
    ])

    return new StepResponse({
      id: updated.id,
      status: updated.status,
      fulfillment_status:
        input.action === "fulfill"
          ? "fulfilled"
          : order.fulfillment_status,
      payment_status: order.payment_status,
      metadata: updated.metadata,
    })
  },
)

export const transitionAssignedStaffOrderWorkflow = createWorkflow(
  "transition-assigned-staff-order",
  function (input: StaffOrderActionInput) {
    const order = transitionAssignedOrderStep(input)
    return new WorkflowResponse(order)
  },
)
