"use client"

import { placeOrder } from "@lib/data/cart"
import { CHECKOUT_PENDING_CART_KEY } from "@lib/util/checkout-pending"
import { Button } from "@modules/common/components/ui"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"

export default function CheckoutRecovery() {
  const pathname = usePathname()
  const countryCode = pathname.split("/")[1] || "vn"
  const [cartId, setCartId] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    setCartId(window.sessionStorage.getItem(CHECKOUT_PENDING_CART_KEY))
  }, [])

  const checkResult = async () => {
    if (!cartId || checking) return
    setChecking(true)
    setMessage(null)
    try {
      const result = await placeOrder(cartId)
      if (result?.status === "rejected") {
        window.sessionStorage.removeItem(CHECKOUT_PENDING_CART_KEY)
        setCartId(null)
        setMessage(result.message)
      } else if (result?.status === "pending") {
        setMessage("Chưa xác định được kết quả. Vui lòng thử kiểm tra lại sau.")
      }
    } catch {
      setMessage("Chưa xác định được kết quả. Vui lòng thử kiểm tra lại sau.")
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="dm-section content-container">
      <h1 className="dm-display">Kiểm tra đơn hàng</h1>
      {cartId ? (
        <>
          <p role="status">
            Kết quả đặt hàng chưa rõ. Hãy kiểm tra lại cùng giỏ trước khi đặt đơn khác.
          </p>
          <Button
            onClick={checkResult}
            disabled={checking}
            isLoading={checking}
            loadingLabel="Đang kiểm tra"
            data-testid="checkout-recovery-button"
          >
            Kiểm tra kết quả
          </Button>
        </>
      ) : (
        <p>
          Không có giỏ hàng đang chờ kiểm tra.{" "}
          <Link href={`/${countryCode}/cart`}>Về giỏ hàng</Link>.
        </p>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  )
}
