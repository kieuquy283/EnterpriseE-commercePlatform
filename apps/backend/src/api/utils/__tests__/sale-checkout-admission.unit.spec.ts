import { EventEmitter } from "node:events"
import { resetSaleCheckoutInFlightForTest, saleCheckoutAdmission } from "../sale-checkout-admission"

function createMockReqRes(method: string, path: string) {
  const req = { method, path } as never
  const headers: Record<string, string> = {}
  const emitter = new EventEmitter()
  let statusCode = 200
  let body: unknown

  const res = Object.assign(emitter, {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value
    },
    status(code: number) {
      statusCode = code
      return res
    },
    json(payload: unknown) {
      body = payload
      return res
    },
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getBody: () => body,
  })

  return { req, res }
}

describe("saleCheckoutAdmission", () => {
  const originalEnv = process.env.SALE_CHECKOUT_MAX_INFLIGHT

  beforeEach(() => {
    resetSaleCheckoutInFlightForTest()
    delete process.env.SALE_CHECKOUT_MAX_INFLIGHT
  })

  afterAll(() => {
    if (originalEnv === undefined) {
      delete process.env.SALE_CHECKOUT_MAX_INFLIGHT
    } else {
      process.env.SALE_CHECKOUT_MAX_INFLIGHT = originalEnv
    }
  })

  it("passes through when SALE_CHECKOUT_MAX_INFLIGHT is disabled", () => {
    const { req, res } = createMockReqRes("POST", "/store/carts")
    const next = jest.fn()

    saleCheckoutAdmission(req, res as never, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(res.getHeaders()["x-daymark-admission"]).toBeUndefined()
  })

  it("sheds excess cart creations with 503 while prioritizing complete requests up to 1.5x limit", () => {
    process.env.SALE_CHECKOUT_MAX_INFLIGHT = "2"

    const first = createMockReqRes("POST", "/store/carts")
    const second = createMockReqRes("POST", "/store/carts")
    const third = createMockReqRes("POST", "/store/carts")
    const completeDuringCap = createMockReqRes("POST", "/store/carts/cart_123/complete")

    const next1 = jest.fn()
    const next2 = jest.fn()
    const next3 = jest.fn()
    const nextComplete = jest.fn()

    saleCheckoutAdmission(first.req, first.res as never, next1)
    saleCheckoutAdmission(second.req, second.res as never, next2)
    saleCheckoutAdmission(third.req, third.res as never, next3)
    saleCheckoutAdmission(completeDuringCap.req, completeDuringCap.res as never, nextComplete)

    expect(next1).toHaveBeenCalledTimes(1)
    expect(next2).toHaveBeenCalledTimes(1)
    expect(next3).not.toHaveBeenCalled()
    expect(third.res.getStatus()).toBe(503)
    expect(third.res.getHeaders()["retry-after"]).toBe("2")
    expect(third.res.getHeaders()["x-daymark-admission"]).toBe("shed")

    // Complete is allowed up to ceil(2 * 1.5) = 3 in-flight
    expect(nextComplete).toHaveBeenCalledTimes(1)

    // Release one slot and confirm new cart creation passes again
    first.res.emit("finish")
    completeDuringCap.res.emit("finish")

    const fourth = createMockReqRes("POST", "/store/carts")
    const next4 = jest.fn()
    saleCheckoutAdmission(fourth.req, fourth.res as never, next4)
    expect(next4).toHaveBeenCalledTimes(1)
  })
})
