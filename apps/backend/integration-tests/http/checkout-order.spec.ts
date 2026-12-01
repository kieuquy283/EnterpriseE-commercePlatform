import { randomUUID } from "node:crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  createApiKeysWorkflow,
  cancelOrderWorkflow,
  createShippingProfilesWorkflow,
  createCampaignsWorkflow,
  createPromotionsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  updateInventoryLevelsWorkflow,
} from "@medusajs/medusa/core-flows"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import seedCommerce from "../../src/scripts/seed-commerce"
import PersonalizationModuleService from "../../src/modules/personalization/service"

jest.setTimeout(120_000)

type ApiClient = {
  get: <T>(path: string, config: RequestConfig) => Promise<{ data: T }>
  post: <T>(
    path: string,
    body: Record<string, unknown>,
    config: RequestConfig,
  ) => Promise<{ data: T }>
}

type RequestConfig = {
  headers: Record<string, string>
}

function storeHeaders(publishableKey: string, token?: string) {
  return {
    "x-publishable-api-key": publishableKey,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

const simulatorProviderId = "pp_simulator_simulator"

async function prepareCheckout(
  api: ApiClient,
  headers: ReturnType<typeof storeHeaders>,
  email: string,
  simulatedOutcome: boolean,
  promoCode?: string,
) {
  const { data: regionResponse } = await api.get<{
    regions: Array<{ id: string; name: string }>
  }>("/store/regions", { headers })
  const region = regionResponse.regions.find((item) => item.name === "Vietnam")
  if (!region) {
    throw new Error("Vietnam region is not seeded")
  }

  const { data: productResponse } = await api.get<{
    products: Array<{ variants?: Array<{ id: string }> }>
  }>(`/store/products?handle=ao-thun-essential&region_id=${region.id}`, { headers })
  const variant = productResponse.products[0]?.variants?.[0]
  if (!variant) {
    throw new Error("Seed product variant is not available")
  }

  const { data: cartResponse } = await api.post<{ cart: { id: string } }>(
    "/store/carts",
    { region_id: region.id },
    { headers },
  )
  const cartId = cartResponse.cart.id

  await api.post(
    `/store/carts/${cartId}/line-items`,
    { variant_id: variant.id, quantity: 1 },
    { headers },
  )

  const address = {
    first_name: "Integration",
    last_name: "Test",
    address_1: "1 Test Street",
    city: "Ho Chi Minh City",
    postal_code: "700000",
    country_code: "vn",
    phone: "+84900000000",
  }
  await api.post(
    `/store/carts/${cartId}`,
    { email, shipping_address: address, billing_address: address },
    { headers },
  )

  const { data: shippingResponse } = await api.get<{
    shipping_options: Array<{ id: string }>
  }>(`/store/shipping-options?cart_id=${cartId}`, { headers })
  const shippingOption = shippingResponse.shipping_options[0]
  if (!shippingOption) {
    throw new Error("No shipping option is available for the test cart")
  }
  await api.post(
    `/store/carts/${cartId}/shipping-methods`,
    { option_id: shippingOption.id },
    { headers },
  )

  if (promoCode) {
    await api.post(`/store/carts/${cartId}`, { promo_codes: [promoCode] }, { headers })
  }

  const { data: paymentResponse } = await api.post<{
    payment_collection: { id: string }
  }>("/store/payment-collections", { cart_id: cartId }, { headers })
  await api.post(
    `/store/payment-collections/${paymentResponse.payment_collection.id}/payment-sessions`,
    {
      provider_id: simulatorProviderId,
      data: { simulated_outcome: simulatedOutcome },
    },
    { headers },
  )

  return {
    cartId,
    paymentCollectionId: paymentResponse.payment_collection.id,
  }
}

async function getSimulatorPaymentSession(container: MedusaContainer, paymentCollectionId: string) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: paymentSessions } = await query.graph({
    entity: "payment_session",
    fields: ["id", "provider_id", "data"],
    filters: { payment_collection_id: paymentCollectionId },
  })
  const paymentSession = paymentSessions[0]

  if (!paymentSession) {
    throw new Error("Payment session was not created")
  }

  return paymentSession
}

async function getInventorySnapshot(container: MedusaContainer) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: inventoryItems } = await query.graph({
    entity: "inventory_item",
    fields: ["id"],
    filters: { sku: "TEE-ESSENTIAL-BLK" },
  })
  const inventoryItem = inventoryItems[0]

  if (!inventoryItem) {
    throw new Error("Seed inventory item is not available")
  }

  const { data: inventoryLevels } = await query.graph({
    entity: "inventory_level",
    fields: ["id", "location_id", "stocked_quantity", "reserved_quantity"],
    filters: { inventory_item_id: inventoryItem.id },
  })

  return inventoryLevels.map((level) => ({
    id: level.id,
    location_id: level.location_id,
    stocked_quantity: level.stocked_quantity,
    reserved_quantity: level.reserved_quantity,
  }))
}

async function setTestStock(container: MedusaContainer, quantity: number) {
  const levels = await getInventorySnapshot(container)
  expect(levels).toHaveLength(1)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: items } = await query.graph({
    entity: "inventory_item",
    fields: ["id"],
    filters: { sku: "TEE-ESSENTIAL-BLK" },
  })
  await updateInventoryLevelsWorkflow(container).run({
    input: {
      updates: [
        {
          id: levels[0].id,
          inventory_item_id: items[0].id,
          location_id: levels[0].location_id,
          stocked_quantity: quantity,
        },
      ],
    },
  })
}

async function countOrdersForCarts(container: MedusaContainer, cartIds: string[]) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const links = await Promise.all(
    cartIds.map((cartId) =>
      query.graph({
        entity: "order_cart",
        fields: ["id", "order_id"],
        filters: { cart_id: cartId },
      }),
    ),
  )
  return links.flatMap((result) => result.data)
}

async function createSalePromotion(
  container: MedusaContainer,
  code: string,
  startsAt: Date,
  endsAt: Date,
  budgetType: "spend" | "usage" = "spend",
  budgetLimit = 200000,
  promotionLimit = 10,
) {
  const {
    result: [campaign],
  } = await createCampaignsWorkflow(container).run({
    input: {
      campaignsData: [
        {
          name: `Sale integration ${code}`,
          campaign_identifier: code,
          starts_at: startsAt,
          ends_at: endsAt,
          budget: {
            type: budgetType,
            limit: budgetLimit,
            ...(budgetType === "spend" ? { currency_code: "vnd" } : {}),
          },
        },
      ],
    },
  })
  await createPromotionsWorkflow(container).run({
    input: {
      promotionsData: [
        {
          code,
          type: "standard",
          status: "active",
          limit: promotionLimit,
          campaign_id: campaign.id,
          application_method: {
            type: "percentage",
            target_type: "items",
            allocation: "across",
            value: 10,
          },
        },
      ],
    },
  })
}

medusaIntegrationTestRunner({
  env: {
    REDIS_URL: "",
    ENABLE_PERSONALIZED_RECOMMENDATIONS: "true",
    ENABLE_PERSONALIZATION_ORDER_EVENTS: "true",
  },
  testSuite: ({ api, getContainer }) => {
    let publishableKey: string
    const storeApi: ApiClient = api

    beforeAll(async () => {
      const container = getContainer()
      const query = container.resolve(ContainerRegistrationKeys.QUERY)
      const { data: shippingProfiles } = await query.graph({
        entity: "shipping_profile",
        fields: ["id"],
      })
      if (!shippingProfiles.length) {
        await createShippingProfilesWorkflow(container).run({
          input: {
            data: [{ name: "Default Shipping Profile", type: "default" }],
          },
        })
      }

      await seedCommerce({ container, args: [] })
      await seedCommerce({ container, args: [] })

      const { data: salesChannels } = await query.graph({
        entity: "sales_channel",
        fields: ["id", "name"],
        filters: { name: "Online Store" },
      })
      expect(salesChannels).toHaveLength(1)

      const {
        result: [apiKey],
      } = await createApiKeysWorkflow(container).run({
        input: {
          api_keys: [
            {
              title: "Checkout integration tests",
              type: "publishable",
              created_by: "",
            },
          ],
        },
      })
      publishableKey = apiKey.token

      await linkSalesChannelsToApiKeyWorkflow(container).run({
        input: { id: apiKey.id, add: [salesChannels[0].id] },
      })
    })

    it("completes checkout and exposes the order in customer history and details", async () => {
      const headers = storeHeaders(publishableKey)
      const email = `checkout-${Date.now()}@example.test`
      const password = `${randomUUID()}aA1!`
      const { data: registration } = await storeApi.post<{ token: string }>(
        "/auth/customer/emailpass/register",
        { email, password },
        { headers },
      )
      expect(registration.token).toBeDefined()

      await storeApi.post(
        "/store/customers",
        { email, first_name: "Integration", last_name: "Test" },
        { headers: storeHeaders(publishableKey, registration.token) },
      )

      const { data: login } = await storeApi.post<{ token: string }>(
        "/auth/customer/emailpass",
        { email, password },
        { headers },
      )
      expect(login.token).toBeDefined()

      const customerHeaders = storeHeaders(publishableKey, login.token)
      await storeApi.post(
        "/store/personalization/consent",
        { granted: true, terms_version: "v1" },
        { headers: customerHeaders },
      )
      const inventoryBefore = await getInventorySnapshot(getContainer())
      const checkout = await prepareCheckout(storeApi, customerHeaders, email, true)
      const paymentSession = await getSimulatorPaymentSession(
        getContainer(),
        checkout.paymentCollectionId,
      )
      expect(paymentSession.provider_id).toBe(simulatorProviderId)
      expect(paymentSession.data.simulated_outcome).toBe(true)

      const { data: completion } = await storeApi.post<{
        type: string
        order: { id: string; items: unknown[] }
      }>(`/store/carts/${checkout.cartId}/complete`, {}, { headers: customerHeaders })
      expect(completion.type).toBe("order")
      expect(completion.order.id).toBeDefined()
      expect(completion.order.items).toHaveLength(1)

      const inventoryReserved = await getInventorySnapshot(getContainer())
      expect(inventoryReserved).toEqual(
        inventoryBefore.map((level) => ({
          ...level,
          reserved_quantity: Number(level.reserved_quantity) + 1,
        })),
      )
      const { data: paymentCollections } = await getContainer()
        .resolve(ContainerRegistrationKeys.QUERY)
        .graph({
          entity: "payment_collection",
          fields: ["status", "amount", "currency_code"],
          filters: { id: checkout.paymentCollectionId },
        })
      expect(paymentCollections[0]).toMatchObject({
        status: "authorized",
        amount: 279000,
        currency_code: "vnd",
      })

      const orderId = completion.order.id
      const { data: orderResponse } = await storeApi.get<{
        order: { id: string; items: unknown[] }
      }>(`/store/orders/${orderId}`, { headers })
      expect(orderResponse.order.id).toBe(orderId)
      expect(orderResponse.order.items).toHaveLength(1)

      const { data: historyResponse } = await storeApi.get<{
        orders: Array<{ id: string }>
      }>("/store/orders?limit=20", { headers: customerHeaders })
      expect(historyResponse.orders.map((order) => order.id)).toContain(orderId)
      const personalization: PersonalizationModuleService =
        getContainer().resolve("personalization")
      let orderSignals = await personalization.listRecommendationEvents({
        event_type: "order_placed",
      })
      for (
        let attempt = 0;
        attempt < 30 &&
        !orderSignals.some((row) => row.event_key.startsWith(`order_placed:${orderId}:`));
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100))
        orderSignals = await personalization.listRecommendationEvents({
          event_type: "order_placed",
        })
      }
      expect(
        orderSignals.filter((row) => row.event_key.startsWith(`order_placed:${orderId}:`)),
      ).toHaveLength(1)
      await cancelOrderWorkflow(getContainer()).run({ input: { order_id: orderId } })
      expect(await getInventorySnapshot(getContainer())).toEqual(inventoryBefore)
      let canceledSignals = await personalization.listRecommendationEvents({
        event_type: "order_canceled",
      })
      for (
        let attempt = 0;
        attempt < 30 &&
        !canceledSignals.some((row) => row.event_key.startsWith(`order_canceled:${orderId}:`));
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100))
        canceledSignals = await personalization.listRecommendationEvents({
          event_type: "order_canceled",
        })
      }
      expect(
        canceledSignals.filter((row) => row.event_key.startsWith(`order_canceled:${orderId}:`)),
      ).toHaveLength(1)
      let [profile] = await personalization.listRecommendationProfiles({
        customer_id: orderSignals[0].customer_id,
      })
      for (
        let attempt = 0;
        attempt < 30 &&
        (profile?.interests as { source_products?: unknown[] } | undefined)?.source_products
          ?.length;
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100))
        const updatedProfiles = await personalization.listRecommendationProfiles({
          customer_id: orderSignals[0].customer_id,
        })
        profile = updatedProfiles[0]
      }
      expect((profile.interests as { source_products: unknown[] }).source_products).toEqual([])
    })

    it("does not create an order or change inventory when simulated payment fails", async () => {
      const headers = storeHeaders(publishableKey)
      const email = `payment-failure-${Date.now()}@example.test`
      const checkout = await prepareCheckout(storeApi, headers, email, false)
      const container = getContainer()
      const paymentSession = await getSimulatorPaymentSession(
        container,
        checkout.paymentCollectionId,
      )
      expect(paymentSession.provider_id).toBe(simulatorProviderId)
      expect(paymentSession.data.simulated_outcome).toBe(false)

      const inventoryBefore = await getInventorySnapshot(container)
      await expect(
        storeApi.post(`/store/carts/${checkout.cartId}/complete`, {}, { headers }),
      ).rejects.toMatchObject({
        response: { status: 400 },
      })

      const query = container.resolve(ContainerRegistrationKeys.QUERY)
      const { data: orderLinks } = await query.graph({
        entity: "order_cart",
        fields: ["id"],
        filters: { cart_id: checkout.cartId },
      })
      expect(orderLinks).toHaveLength(0)
      expect(await getInventorySnapshot(container)).toEqual(inventoryBefore)
    })

    it("SALE-T02: one stock unit allows at most one competing checkout", async () => {
      const headers = storeHeaders(publishableKey)
      const carts = await Promise.all(
        Array.from({ length: 2 }, (_, index) =>
          prepareCheckout(storeApi, headers, `sale-stock-one-${index}@example.test`, true),
        ),
      )
      await setTestStock(getContainer(), 1)
      await Promise.allSettled(
        carts.map((cart) => storeApi.post(`/store/carts/${cart.cartId}/complete`, {}, { headers })),
      )
      const orders = await countOrdersForCarts(
        getContainer(),
        carts.map((cart) => cart.cartId),
      )
      const levels = await getInventorySnapshot(getContainer())
      expect(orders.length).toBeLessThanOrEqual(1)
      expect(new Set(orders.map((order) => order.order_id)).size).toBe(orders.length)
      expect(Number(levels[0].reserved_quantity)).toBeLessThanOrEqual(1)
    })

    it("SALE-T02: twenty intents cannot reserve more than five units", async () => {
      const headers = storeHeaders(publishableKey)
      const carts = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          prepareCheckout(storeApi, headers, `sale-stock-five-${index}@example.test`, true),
        ),
      )
      await setTestStock(getContainer(), 5)
      await Promise.allSettled(
        carts.map((cart) => storeApi.post(`/store/carts/${cart.cartId}/complete`, {}, { headers })),
      )
      const orders = await countOrdersForCarts(
        getContainer(),
        carts.map((cart) => cart.cartId),
      )
      const levels = await getInventorySnapshot(getContainer())
      expect(orders.length).toBeLessThanOrEqual(5)
      expect(new Set(orders.map((order) => order.order_id)).size).toBe(orders.length)
      expect(Number(levels[0].reserved_quantity)).toBeLessThanOrEqual(5)
    }, 300_000)

    it("SALE-T02: retrying a completed cart does not create another order", async () => {
      const headers = storeHeaders(publishableKey)
      const { cartId } = await prepareCheckout(
        storeApi,
        headers,
        `sale-retry-${randomUUID()}@example.test`,
        true,
      )
      const { data: first } = await storeApi.post<{
        type: string
        order?: { id: string }
      }>(`/store/carts/${cartId}/complete`, {}, { headers })
      expect(first.type).toBe("order")
      const { data: replay } = await storeApi.post<{
        type: string
        order?: { id: string }
      }>(`/store/carts/${cartId}/complete`, {}, { headers })
      expect(replay.type).toBe("order")
      expect(replay.order?.id).toBe(first.order?.id)
      await Promise.allSettled(
        Array.from({ length: 2 }, () =>
          storeApi.post(`/store/carts/${cartId}/complete`, {}, { headers }),
        ),
      )
      const orders = await countOrdersForCarts(getContainer(), [cartId])
      expect(orders).toHaveLength(1)
    })

    it("SALE-T01: active sale changes cart totals from Medusa", async () => {
      const headers = storeHeaders(publishableKey)
      const now = Date.now()
      const code = `SALE10-${randomUUID().slice(0, 8)}`
      await createSalePromotion(
        getContainer(),
        code,
        new Date(now - 60_000),
        new Date(now + 60_000),
      )
      const { cartId } = await prepareCheckout(
        storeApi,
        headers,
        `sale-active-${randomUUID()}@example.test`,
        true,
      )
      const { data: before } = await storeApi.get<{
        cart: { total: number; discount_total: number }
      }>(`/store/carts/${cartId}`, { headers })
      const { data: after } = await storeApi.post<{
        cart: { total: number; discount_total: number }
      }>(`/store/carts/${cartId}`, { promo_codes: [code] }, { headers })
      expect(after.cart.discount_total).toBeGreaterThan(0)
      expect(after.cart.total).toBeLessThan(before.cart.total)
    })

    it("SALE-T01: expired promotion cannot keep a cart discount", async () => {
      const headers = storeHeaders(publishableKey)
      const now = Date.now()
      const code = `EXPIRED-${randomUUID().slice(0, 8)}`
      await createSalePromotion(
        getContainer(),
        code,
        new Date(now - 120_000),
        new Date(now - 60_000),
      )
      const { cartId } = await prepareCheckout(
        storeApi,
        headers,
        `sale-expired-${randomUUID()}@example.test`,
        true,
      )
      await Promise.allSettled([
        storeApi.post(`/store/carts/${cartId}`, { promo_codes: [code] }, { headers }),
      ])
      const { data: result } = await storeApi.get<{
        cart: { discount_total: number }
      }>(`/store/carts/${cartId}`, { headers })
      expect(Number(result.cart.discount_total)).toBe(0)
    })

    it("SALE-T01: two pre-applied carts cannot exceed a strict one-use quota", async () => {
      const headers = storeHeaders(publishableKey)
      const now = Date.now()
      const code = `ONEUSE-${randomUUID().slice(0, 8)}`
      await createSalePromotion(
        getContainer(),
        code,
        new Date(now - 60_000),
        new Date(now + 120_000),
        "usage",
        1,
        1,
      )
      const carts = await Promise.all(
        Array.from({ length: 2 }, (_, index) =>
          prepareCheckout(storeApi, headers, `sale-quota-${index}@example.test`, true, code),
        ),
      )
      for (const cart of carts) {
        const { data } = await storeApi.get<{
          cart: { discount_total: number }
        }>(`/store/carts/${cart.cartId}`, { headers })
        expect(data.cart.discount_total).toBeGreaterThan(0)
      }
      const completed = await Promise.allSettled(
        carts.map((cart) =>
          storeApi.post<{
            type: string
            order?: { id: string; discount_total: number }
          }>(`/store/carts/${cart.cartId}/complete`, {}, { headers }),
        ),
      )
      const discountedOrders = completed.filter(
        (result) =>
          result.status === "fulfilled" &&
          result.value.data.type === "order" &&
          Number(result.value.data.order?.discount_total) > 0,
      )
      expect(discountedOrders.length).toBeGreaterThan(0)
      expect(discountedOrders.length).toBeLessThanOrEqual(1)
    })

    it("SALE-T01: promotion before starts_at (T0) cannot apply a cart discount", async () => {
      const headers = storeHeaders(publishableKey)
      const now = Date.now()
      const code = `FUTURE-${randomUUID().slice(0, 8)}`
      await createSalePromotion(
        getContainer(),
        code,
        new Date(now + 60_000),
        new Date(now + 180_000),
      )
      const { cartId } = await prepareCheckout(
        storeApi,
        headers,
        `sale-future-${randomUUID()}@example.test`,
        true,
      )
      await Promise.allSettled([
        storeApi.post(`/store/carts/${cartId}`, { promo_codes: [code] }, { headers }),
      ])
      const { data: result } = await storeApi.get<{
        cart: { discount_total: number }
      }>(`/store/carts/${cartId}`, { headers })
      expect(Number(result.cart.discount_total)).toBe(0)
    })

    it("SALE-T01: concurrent pre-applied carts cannot exceed a strict spend budget", async () => {
      const headers = storeHeaders(publishableKey)
      const now = Date.now()
      const code = `SPENDCAP-${randomUUID().slice(0, 8)}`
      // 10% of 279,000 = 27,900 VND per order; spend budget 30,000 allows at most 1 order
      await createSalePromotion(
        getContainer(),
        code,
        new Date(now - 60_000),
        new Date(now + 120_000),
        "spend",
        30_000,
        10,
      )
      const carts = await Promise.all(
        Array.from({ length: 2 }, (_, index) =>
          prepareCheckout(storeApi, headers, `sale-spend-${index}@example.test`, true, code),
        ),
      )
      const completed = await Promise.allSettled(
        carts.map((cart) =>
          storeApi.post<{
            type: string
            order?: { id: string; discount_total: number }
          }>(`/store/carts/${cart.cartId}/complete`, {}, { headers }),
        ),
      )
      const discountedOrders = completed.filter(
        (result) =>
          result.status === "fulfilled" &&
          result.value.data.type === "order" &&
          Number(result.value.data.order?.discount_total) > 0,
      )
      expect(discountedOrders.length).toBeGreaterThan(0)
      expect(discountedOrders.length).toBeLessThanOrEqual(1)
    })

    it("SALE-T02: mutating a completed cart is rejected and keeps exactly one order", async () => {
      const headers = storeHeaders(publishableKey)
      const { cartId, variantId } = await prepareCheckout(
        storeApi,
        headers,
        `sale-mutate-completed-${randomUUID()}@example.test`,
        true,
      )
      const { data: first } = await storeApi.post<{
        type: string
        order?: { id: string }
      }>(`/store/carts/${cartId}/complete`, {}, { headers })
      expect(first.type).toBe("order")

      const mutateRes = await storeApi
        .post(
          `/store/carts/${cartId}/line-items`,
          { variant_id: variantId, quantity: 1 },
          { headers },
        )
        .catch((err) => err.response)
      expect(mutateRes.status).toBeGreaterThanOrEqual(400)

      const orders = await countOrdersForCarts(getContainer(), [cartId])
      expect(orders).toHaveLength(1)
    })
  },
})
