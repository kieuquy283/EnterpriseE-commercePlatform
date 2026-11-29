import { HttpTypes } from "@medusajs/types"
import OrderStatusBadge from "@modules/order/components/order-status-badge"

type OrderDetailsProps = {
  order: HttpTypes.StoreOrder
  showStatus?: boolean
}

const OrderDetails = ({ order, showStatus }: OrderDetailsProps) => {
  const fulfillments = (
    order as typeof order & {
      fulfillments?: Array<{
        labels?: Array<{
          tracking_number?: string | null
          tracking_url?: string | null
        }>
      }>
    }
  ).fulfillments
  const trackingLabels = (fulfillments || []).flatMap((fulfillment) => {
    const labels = (
      fulfillment as unknown as {
        labels?: Array<{
          tracking_number?: string | null
          tracking_url?: string | null
        }>
      }
    ).labels
    return (labels || []).filter(
      (label) =>
        Boolean(label.tracking_number) ||
        Boolean(label.tracking_url),
    )
  })

  return (
    <div className="flex flex-col gap-y-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex flex-col gap-y-1">
          <p className="dm-eyebrow">Mã đơn hàng</p>
          <p className="dm-numeric text-dm-title font-medium text-ink" data-testid="order-id">
            {order.display_id}
          </p>
        </div>

        {showStatus ? (
          <div className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge
              label="Giao hàng"
              status={order.fulfillment_status}
              statusTestId="order-status"
            />
            <OrderStatusBadge
              label="Thanh toán"
              status={order.payment_status}
              statusTestId="order-payment-status"
            />
          </div>
        ) : null}
      </div>

      <dl className="grid grid-cols-1 gap-6 border-t border-line pt-6 small:grid-cols-2">
        {trackingLabels.length > 0 ? (
          <div>
            <dt className="dm-eyebrow">Theo dõi vận chuyển</dt>
            <dd className="flex flex-col gap-1 text-dm-small text-ink-muted">
              {trackingLabels.map((label, index) => {
                const trackingNumber = label.tracking_number
                const trackingUrl = label.tracking_url
                const isValidUrl =
                  trackingUrl &&
                  (trackingUrl.startsWith("https://") ||
                    trackingUrl.startsWith("http://"))
                return isValidUrl ? (
                  <a
                    key={`${trackingNumber || trackingUrl}-${index}`}
                    href={trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-words font-medium underline"
                    data-testid="order-tracking-link"
                  >
                    {trackingNumber || trackingUrl}
                  </a>
                ) : trackingNumber ? (
                  <span
                    key={`${trackingNumber}-${index}`}
                    className="break-words font-medium"
                    data-testid="order-tracking-number"
                  >
                    {trackingNumber}
                  </span>
                ) : null
              })}
            </dd>
          </div>
        ) : null}
        <div className="flex flex-col gap-y-1">
          <dt className="dm-eyebrow">Ngày đặt hàng</dt>
          <dd className="text-dm-small text-ink-muted">
            <span data-testid="order-date">
              {new Date(order.created_at).toLocaleDateString("vi-VN", {
                timeZone: "Asia/Ho_Chi_Minh",
              })}
            </span>
          </dd>
        </div>
        <div className="flex flex-col gap-y-1">
          <dt className="dm-eyebrow">Email của đơn hàng</dt>
          <dd className="break-words text-dm-small font-medium text-ink">
            <span data-testid="order-email">{order.email}</span>
          </dd>
        </div>
      </dl>
    </div>
  )
}

export default OrderDetails
