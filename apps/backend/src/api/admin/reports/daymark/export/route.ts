import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { createOperationalReportWorkflow } from "../../../../../workflows/create-operational-report"

function csvCell(value: unknown) {
  const text = String(value ?? "")
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) {
  const rawThreshold = req.query.low_stock_threshold
  const threshold = rawThreshold === undefined ? 5 : Number(rawThreshold)
  if (!Number.isInteger(threshold) || threshold < 0) {
    res.status(400).json({
      type: "invalid_data",
      message: "low_stock_threshold must be a non-negative integer",
    })
    return
  }

  const { result } = await createOperationalReportWorkflow(req.scope).run({
    input: {
      from: typeof req.query.from === "string" ? req.query.from : undefined,
      to: typeof req.query.to === "string" ? req.query.to : undefined,
      low_stock_threshold: threshold,
    },
  })

  const rows: unknown[][] = [
    ["metric", "count", "value"],
    ["orders", result.orders.count, result.orders.value],
    ["awaiting_fulfillment", result.awaiting_fulfillment.count, result.awaiting_fulfillment.value],
    ["canceled", result.orders.canceled.count, result.orders.canceled.value],
    ["cod_collected", result.cod_collected.count, result.cod_collected.value],
  ]
  for (const [status, totals] of Object.entries(result.orders.by_status)) {
    rows.push([`order_status_${status}`, totals.count, totals.value])
  }
  rows.push(["inventory_item_id", "sku", "stocked_quantity", "reserved_quantity", "available_quantity"])
  for (const item of result.low_stock) {
    rows.push([
      item.inventory_item_id,
      item.sku,
      item.stocked_quantity,
      item.reserved_quantity,
      item.available_quantity,
    ])
  }

  res.setHeader("Content-Type", "text/csv; charset=utf-8")
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="daymark-operational-report.csv"',
  )
  res.send(rows.map((row) => row.map(csvCell).join(",")).join("\n"))
}
