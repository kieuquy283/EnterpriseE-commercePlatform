import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  IInventoryService,
  IOrderModuleService,
  IPaymentModuleService,
} from "@medusajs/framework/types"
import { MedusaError, Modules } from "@medusajs/framework/utils"

export type OperationalReportInput = {
  from?: string
  to?: string
  low_stock_threshold: number
}

type ReportOrder = {
  id: string
  status?: string
  fulfillment_status?: string
  payment_status?: string
  total?: number
  created_at?: Date | string
  payment_collections?: Array<{
    status?: string
    captured_amount?: number
    payments?: Array<{ status?: string; amount?: number }>
  }>
}

const createOperationalReportStep = createStep(
  "create-operational-report",
  async (input: OperationalReportInput, { container }) => {
    const orderModule = container.resolve<IOrderModuleService>(Modules.ORDER)
    const inventoryModule = container.resolve<IInventoryService>(Modules.INVENTORY)
    const paymentModule = container.resolve<IPaymentModuleService>(Modules.PAYMENT)

    const from = input.from ? new Date(input.from) : undefined
    const to = input.to ? new Date(input.to) : undefined
    if (
      (from && Number.isNaN(from.getTime())) ||
      (to && Number.isNaN(to.getTime())) ||
      (from && to && from > to)
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid report period",
      )
    }

    const [orders] = await orderModule.listAndCountOrders(
      {},
      {
        take: null,
        relations: ["payment_collections", "payment_collections.payments"],
      },
    )

    const filteredOrders = (orders as ReportOrder[]).filter((order) => {
      if (!order.created_at) {
        return true
      }
      const createdAt = new Date(order.created_at)
      return (
        (!from || createdAt >= from) &&
        (!to || createdAt <= to)
      )
    })

    const byStatus: Record<string, { count: number; value: number }> = {}
    let orderCount = 0
    let orderValue = 0
    let awaitingFulfillmentCount = 0
    let awaitingFulfillmentValue = 0
    let canceledCount = 0
    let canceledValue = 0
    let codCollectedCount = 0
    let codCollectedValue = 0

    for (const order of filteredOrders) {
      const status = order.status || "unknown"
      const total = Number(order.total || 0)
      orderCount += 1
      orderValue += total
      byStatus[status] ||= { count: 0, value: 0 }
      byStatus[status].count += 1
      byStatus[status].value += total

      if (
        ["not_fulfilled", "partially_fulfilled"].includes(
          order.fulfillment_status || "",
        )
      ) {
        awaitingFulfillmentCount += 1
        awaitingFulfillmentValue += total
      }

      if (order.status === "canceled") {
        canceledCount += 1
        canceledValue += total
      }

      const hasCapturedEvidence = (order.payment_collections || []).some(
        (collection) =>
          collection.status === "captured" ||
          (collection.captured_amount || 0) > 0 ||
          (collection.payments || []).some(
            (payment) => payment.status === "captured",
          ),
      )
      if (hasCapturedEvidence) {
        codCollectedCount += 1
        codCollectedValue += (order.payment_collections || []).reduce(
          (sum, collection) =>
            sum +
            Math.max(
              Number(collection.captured_amount || 0),
              ...(collection.payments || []).map((payment) =>
                payment.status === "captured" ? Number(payment.amount || 0) : 0,
              ),
            ),
          0,
        )
      }
    }

    await paymentModule.listPayments({}, { take: null })

    const levelRows = await inventoryModule.listInventoryLevels(
      {},
      { take: null, order: { id: "ASC" } },
    )
    const inventoryItems = await inventoryModule.listInventoryItems(
      {},
      { take: null, order: { id: "ASC" } },
    )
    const itemById = new Map(
      inventoryItems.map((item) => [item.id, item.sku || null]),
    )

    const lowStock = levelRows
      .filter((level) => {
        const stocked = Number(level.stocked_quantity || 0)
        const reserved = Number(level.reserved_quantity || 0)
        return stocked - reserved <= input.low_stock_threshold
      })
      .map((level) => ({
        inventory_item_id: level.inventory_item_id,
        sku: itemById.get(level.inventory_item_id) || null,
        stocked_quantity: Number(level.stocked_quantity || 0),
        reserved_quantity: Number(level.reserved_quantity || 0),
        available_quantity:
          Number(level.stocked_quantity || 0) -
          Number(level.reserved_quantity || 0),
      }))

    return new StepResponse({
      period: {
        from: from?.toISOString() || null,
        to: to?.toISOString() || null,
        time_zone: "Asia/Ho_Chi_Minh",
      },
      currency_code: "vnd",
      low_stock_threshold: input.low_stock_threshold,
      orders: {
        count: orderCount,
        value: orderValue,
        by_status: byStatus,
        canceled: { count: canceledCount, value: canceledValue },
      },
      awaiting_fulfillment: {
        count: awaitingFulfillmentCount,
        value: awaitingFulfillmentValue,
      },
      cod_collected: {
        count: codCollectedCount,
        value: codCollectedValue,
      },
      low_stock: lowStock,
    })
  },
)

export const createOperationalReportWorkflow = createWorkflow(
  "create-operational-report",
  function (input: OperationalReportInput) {
    const report = createOperationalReportStep(input)
    return new WorkflowResponse(report)
  },
)
