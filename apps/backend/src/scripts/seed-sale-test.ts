import { createHash } from "node:crypto"
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, ProductStatus } from "@medusajs/framework/utils"
import { createInventoryLevelsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows"

// Synthetic P1 fixture. This script is never a production catalog seed.
const additions = Array.from({ length: 27 }, (_, index) => {
  const number = String(index + 1).padStart(2, "0")
  return {
    title: `Sale test shirt ${number}`,
    handle: `sale-test-shirt-${number}`,
    sku: `SALE-TEST-${number}`,
    price: 149000 + index * 1000,
    stock: index === 0 ? 1 : index === 1 ? 5 : 1000,
  }
})

export default async function seedSaleTest({ container, args }: ExecArgs) {
  const separator = process.argv.indexOf("--")
  const argv = args?.length ? args : separator >= 0 ? process.argv.slice(separator + 1) : []
  const url = new URL(process.env.DATABASE_URL ?? "")
  const databaseName = decodeURIComponent(url.pathname.slice(1))
  if (
    process.env.SALE_TEST_FIXTURE !== "1" ||
    process.env.NODE_ENV === "production" ||
    !["sale_baseline", "sale_test"].includes(databaseName) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Sale fixture requires an isolated local test database",
    )
  }

  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const digest = createHash("sha256").update(JSON.stringify(additions)).digest("hex")
  const [{ data: products }, { data: channels }, { data: profiles }, { data: locations }] =
    await Promise.all([
      query.graph({
        entity: "product",
        fields: ["id", "handle", "status"],
        pagination: { take: 100 },
      }),
      query.graph({ entity: "sales_channel", fields: ["id"], filters: { name: "Online Store" } }),
      query.graph({ entity: "shipping_profile", fields: ["id"] }),
      query.graph({
        entity: "stock_location",
        fields: ["id"],
        filters: { name: "Vietnam Warehouse" },
      }),
    ])
  if (argv[0] === "--verify" && argv.length === 1) {
    const saleProducts = products.filter((item) => item.handle.startsWith("sale-test-shirt-"))
    if (
      products.length !== 30 ||
      saleProducts.length !== 27 ||
      saleProducts.some((item) => item.status !== ProductStatus.PUBLISHED)
    ) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Sale product fixture is incomplete")
    }
    for (const [sku, expected] of [
      ["SALE-TEST-01", 1],
      ["SALE-TEST-02", 5],
    ] as const) {
      const { data: items } = await query.graph({
        entity: "inventory_item",
        fields: ["id"],
        filters: { sku },
      })
      if (items.length !== 1) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, `${sku} inventory item is missing`)
      }
      const { data: levels } = await query.graph({
        entity: "inventory_level",
        fields: ["stocked_quantity", "reserved_quantity"],
        filters: { inventory_item_id: items[0].id },
      })
      if (
        levels.length !== 1 ||
        Number(levels[0].stocked_quantity) !== expected ||
        Number(levels[0].reserved_quantity) !== 0
      ) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, `${sku} stock fixture is invalid`)
      }
    }
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`Sale fixture verified: 30 products, hot stock 1/5, SHA-256 ${digest}`)
    return
  }
  if (argv.length) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Unknown sale fixture arguments")
  }
  if (
    products.length !== 3 ||
    products.some((item) => item.handle.startsWith("sale-test-")) ||
    channels.length !== 1 ||
    profiles.length !== 1 ||
    locations.length !== 1
  ) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Expected untouched three-product commerce seed",
    )
  }

  await createProductsWorkflow(container).run({
    input: {
      products: additions.map((item) => ({
        title: item.title,
        handle: item.handle,
        description: "Synthetic clothing product for isolated sale tests.",
        status: ProductStatus.PUBLISHED,
        shipping_profile_id: profiles[0].id,
        options: [{ title: "Size", values: ["M"] }],
        variants: [
          {
            title: "M",
            sku: item.sku,
            options: { Size: "M" },
            prices: [{ currency_code: "vnd", amount: item.price }],
            manage_inventory: true,
          },
        ],
        sales_channels: [{ id: channels[0].id }],
      })),
    },
  })

  const { data: inventoryItems } = await query.graph({
    entity: "inventory_item",
    fields: ["id", "sku"],
  })
  const inventoryBySku = new Map(inventoryItems.map((item) => [item.sku, item.id]))
  if (additions.some((item) => !inventoryBySku.get(item.sku))) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Created product lacks inventory item")
  }
  await createInventoryLevelsWorkflow(container).run({
    input: {
      inventory_levels: additions.map((item) => ({
        inventory_item_id: inventoryBySku.get(item.sku)!,
        location_id: locations[0].id,
        stocked_quantity: item.stock,
      })),
    },
  })

  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .info(`Sale fixture ready: ${products.length + additions.length} products; SHA-256 ${digest}`)
}
