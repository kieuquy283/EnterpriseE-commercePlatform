import { MedusaService } from "@medusajs/framework/utils"
import CheckoutIntent from "./models/checkout-intent"

export default class CheckoutIntentModuleService extends MedusaService({
  CheckoutIntent,
}) {}
