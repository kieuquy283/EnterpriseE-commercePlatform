import { retrieveOrder } from "@lib/data/orders"
import ClearPendingCheckout from "@modules/checkout/components/clear-pending-checkout"
import OrderCompletedTemplate from "@modules/order/templates/order-completed-template"
import { Metadata } from "next"
import { notFound } from "next/navigation"

type Props = {
  params: Promise<{ id: string }>
}
export const metadata: Metadata = {
  title: "Đặt hàng thành công",
  description: "Bạn đã đặt hàng thành công",
}

export default async function OrderConfirmedPage(props: Props) {
  const params = await props.params
  const order = await retrieveOrder(params.id).catch(() => null)

  if (!order) {
    return notFound()
  }

  return (
    <>
      <ClearPendingCheckout />
      <OrderCompletedTemplate order={order} />
    </>
  )
}
