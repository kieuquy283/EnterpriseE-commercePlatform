"use client"

import { placeOrder } from "@lib/data/cart"
import { CHECKOUT_PENDING_CART_KEY } from "@lib/util/checkout-pending"
import { isSupportedCheckoutPaymentProvider } from "@lib/util/checkout-payment"
import { HttpTypes } from "@medusajs/types"
import { Button } from "@modules/common/components/ui"
import { useEffect, useRef, useState } from "react"
import ErrorMessage from "../error-message"

export default function PaymentButton({
  cart,
  "data-testid": dataTestId,
}: {
  cart: HttpTypes.StoreCart
  "data-testid": string
}) {
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  useEffect(() => {
    setPending(window.sessionStorage.getItem(CHECKOUT_PENDING_CART_KEY) === cart.id)
  }, [cart.id])
  const paymentSession = cart.payment_collection?.payment_sessions?.find(
    (session) =>
      session.status === "pending" && isSupportedCheckoutPaymentProvider(session.provider_id),
  )
  const ready = Boolean(
    cart.shipping_address &&
    cart.billing_address &&
    cart.email &&
    cart.shipping_methods?.length &&
    paymentSession,
  )

  const handlePayment = async () => {
    if (!ready || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setErrorMessage(null)
    try {
      // The backend is responsible for authorizing the selected provider.
      // On simulated failure, complete-cart must not return an Order.
      const result = await placeOrder(cart.id)
      if (result?.status === "pending") {
        window.sessionStorage.setItem(CHECKOUT_PENDING_CART_KEY, cart.id)
        setPending(true)
        setErrorMessage("Không thể hoàn tất thao tác. Kết quả đơn hàng chưa rõ.")
      } else if (result?.status === "rejected") {
        window.sessionStorage.removeItem(CHECKOUT_PENDING_CART_KEY)
        setPending(false)
        setErrorMessage(result.message)
      }
    } catch {
      // A lost Server Action response can occur after the order has committed.
      window.sessionStorage.setItem(CHECKOUT_PENDING_CART_KEY, cart.id)
      setPending(true)
      setErrorMessage("Không thể hoàn tất thao tác. Kết quả đơn hàng chưa rõ.")
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="flex flex-col gap-y-3">
      <Button
        disabled={!ready || submitting}
        isLoading={submitting}
        loadingLabel="Đang đặt hàng"
        onClick={handlePayment}
        size="large"
        className="w-full small:w-auto"
        data-testid={dataTestId}
      >
        {pending ? "Kiểm tra kết quả" : "Đặt hàng"}
      </Button>
      {pending && (
        <p role="status" data-testid="checkout-pending-message">
          Chưa xác định được kết quả đặt hàng. Hãy kiểm tra lại cùng giỏ này; đừng tạo giỏ mới.
        </p>
      )}
      <ErrorMessage error={errorMessage} data-testid="payment-error-message" />
    </div>
  )
}
