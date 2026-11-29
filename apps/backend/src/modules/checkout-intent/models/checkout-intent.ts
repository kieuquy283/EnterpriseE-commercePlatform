import { model } from "@medusajs/framework/utils"

export default model.define("checkout_intent", {
  id: model.id({ prefix: "chkint" }).primaryKey(),
  intent_key: model.text().unique(),
  cart_id: model.text(),
  payload_hash: model.text(),
  order_id: model.text().nullable(),
  state: model.enum(["processing", "committed", "failed"]),
})
