import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { createOperationalReportWorkflow } from "../../../../workflows/create-operational-report"

function parseThreshold(value: unknown) {
  if (value === undefined) {
    return 5
  }
  const threshold = Number(value)
  return Number.isInteger(threshold) && threshold >= 0 ? threshold : null
}

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
) {
  const threshold = parseThreshold(req.query.low_stock_threshold)
  if (threshold === null) {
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

  res.json({ report: result })
}
