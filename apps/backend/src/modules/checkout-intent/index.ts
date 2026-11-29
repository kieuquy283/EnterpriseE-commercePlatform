import { Module } from "@medusajs/framework/utils"
import CheckoutIntentModuleService from "./service"

export const CHECKOUT_INTENT_MODULE = "checkoutIntent"

export default Module(CHECKOUT_INTENT_MODULE, {
  service: CheckoutIntentModuleService,
})
