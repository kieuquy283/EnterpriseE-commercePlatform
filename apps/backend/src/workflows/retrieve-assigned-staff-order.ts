import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError, Modules } from "@medusajs/framework/utils"

import { assertAssignedStaffOrder } from "../modules/staff-access/policy"

const retrieveAssignedOrderStep = createStep(
  "retrieve-assigned-order",
  async (input: { order_id: string; staff_id: string }, { container }) => {
    const orderModule = container.resolve(Modules.ORDER)
    let order
    try {
      order = await orderModule.retrieveOrder(input.order_id, {
        relations: ["items", "fulfillments", "fulfillments.labels"],
      })
    } catch {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Assigned order was not found",
      )
    }

    await assertAssignedStaffOrder(
      container.resolve(Modules.USER),
      order,
      input.staff_id,
    )

    return new StepResponse({
      id: order.id,
      display_id: order.display_id,
      status: order.status,
      fulfillment_status: order.fulfillment_status,
      payment_status: order.payment_status,
      customer_id: order.customer_id,
      metadata: order.metadata,
      items: order.items?.map((item) => ({
        id: item.id,
        title: item.title,
        quantity: Number(item.quantity),
      })),
    })
  },
)

export const retrieveAssignedStaffOrderWorkflow = createWorkflow(
  "retrieve-assigned-staff-order",
  function (input: { order_id: string; staff_id: string }) {
    const order = retrieveAssignedOrderStep(input)
    return new WorkflowResponse(order)
  },
)
