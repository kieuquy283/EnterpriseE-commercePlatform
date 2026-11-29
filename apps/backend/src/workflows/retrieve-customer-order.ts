import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError, Modules } from "@medusajs/framework/utils"

const retrieveCustomerOrderStep = createStep(
  "retrieve-customer-order",
  async (input: { order_id: string; customer_id?: string }, { container }) => {
    let order
    try {
      order = await container.resolve(Modules.ORDER).retrieveOrder(input.order_id, {
        relations: ["items", "fulfillments", "fulfillments.labels"],
      })
    } catch {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Order was not found",
      )
    }

    if (order.customer_id && order.customer_id !== input.customer_id) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Order was not found",
      )
    }

    return new StepResponse({
      id: order.id,
      display_id: order.display_id,
      status: order.status,
      fulfillment_status: order.fulfillment_status,
      payment_status: order.payment_status,
      currency_code: order.currency_code,
      total: order.total,
      item_total: order.item_total,
      shipping_total: order.shipping_total,
      items: order.items?.map((item) => ({
        id: item.id,
        variant_id: item.variant_id,
        title: item.title,
        quantity: item.quantity,
      })) ?? [],
      fulfillments: order.fulfillments ?? [],
    })
  },
)

export const retrieveCustomerOrderWorkflow = createWorkflow(
  "retrieve-customer-order",
  function (input: { order_id: string; customer_id?: string }) {
    const order = retrieveCustomerOrderStep(input)
    return new WorkflowResponse(order)
  },
)
