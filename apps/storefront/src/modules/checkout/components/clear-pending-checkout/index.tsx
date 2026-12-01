"use client"

import { CHECKOUT_PENDING_CART_KEY } from "@lib/util/checkout-pending"
import { useEffect } from "react"

export default function ClearPendingCheckout() {
  useEffect(() => {
    window.sessionStorage.removeItem(CHECKOUT_PENDING_CART_KEY)
  }, [])

  return null
}
