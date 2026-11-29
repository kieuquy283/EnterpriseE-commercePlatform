import { z } from "@medusajs/framework/zod"

export const StaffOrderAction = z.strictObject({
  action: z.enum(["fulfill", "ship", "deliver", "cod_collect"]),
  tracking_number: z.string().trim().min(1).optional(),
  carrier: z.string().trim().min(1).optional(),
  amount: z.number().int().nonnegative().optional(),
  evidence: z.string().trim().min(1).optional(),
})

export type StaffOrderActionType = z.infer<typeof StaffOrderAction>
