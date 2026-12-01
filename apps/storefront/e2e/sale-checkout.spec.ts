import { expect, test } from "@playwright/test"
import { DEFAULT_PRODUCT_HANDLE, generateTestEmail } from "./test-helpers"
import {
  addProductToCart,
  fillAddress,
  goToCheckout,
  selectDelivery,
  selectPaymentAndReview,
} from "./checkout-flow"

test("SALE-T03: double submit during an uncertain checkout does not show success", async ({
  page,
}) => {
  await addProductToCart(page, DEFAULT_PRODUCT_HANDLE)
  await goToCheckout(page)
  await fillAddress(page, generateTestEmail("sale-double-submit"))
  await selectDelivery(page)
  await selectPaymentAndReview(page)

  let completions = 0
  await page.route("**/checkout**", async (route) => {
    const request = route.request()
    if (request.method() !== "POST" || !request.headers()["next-action"]) {
      await route.continue()
      return
    }
    completions += 1
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    await route.fulfill({
      status: 503,
      contentType: "text/plain",
      body: "Checkout result is unavailable",
    })
  })

  const submit = page.getByTestId("submit-order-button")
  const box = await submit.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.dblclick(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await expect(submit).toBeDisabled()
  await expect(page.getByTestId("payment-error-message")).toBeVisible()
  expect(completions).toBe(1)
  await expect(page).toHaveURL(/checkout/)
  await expect(page.getByTestId("order-complete-container")).toHaveCount(0)
})

test("SALE-T02/T03: retry after a lost committed response recovers the same order", async ({
  page,
}) => {
  await addProductToCart(page, DEFAULT_PRODUCT_HANDLE)
  await goToCheckout(page)
  await fillAddress(page, generateTestEmail("sale-lost-response"))
  await selectDelivery(page)
  await selectPaymentAndReview(page)

  let intercepted = false
  await page.route("**/checkout**", async (route) => {
    const request = route.request()
    if (request.method() !== "POST" || !request.headers()["next-action"] || intercepted) {
      await route.continue()
      return
    }
    intercepted = true
    const committed = await route.fetch({ maxRedirects: 0 })
    expect([200, 303]).toContain(committed.status())
    await route.fulfill({ status: 503, contentType: "text/plain", body: "Response lost" })
  })

  await page.getByTestId("submit-order-button").click()
  await expect(page.getByTestId("checkout-pending-message")).toBeVisible()
  await expect(page).toHaveURL(/checkout/)
  await page.reload()
  await expect(page.getByTestId("checkout-recovery-button")).toBeVisible()
  await page.getByTestId("checkout-recovery-button").click()
  await expect(page).toHaveURL(/\/vn\/order\/order_[a-zA-Z0-9]+\/confirmed/)
  await expect(page.getByTestId("order-complete-container")).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => window.sessionStorage.getItem("daymark:checkout-pending-cart")))
    .toBeNull()
  expect(intercepted).toBe(true)
})

test("SALE-T03: member checkout handles busy/rejected error without false success and keeps cart", async ({
  page,
}) => {
  await page.goto("/vn/account")
  await page
    .locator('main [data-testid="login-page"]:visible [data-testid="register-button"]')
    .click()
  const registerPage = page.locator('main [data-testid="register-page"]:visible')
  const email = generateTestEmail("sale-member")
  await registerPage.locator('[data-testid="first-name-input"]').fill("Sale")
  await registerPage.locator('[data-testid="last-name-input"]').fill("Member")
  await registerPage.locator('[data-testid="email-input"]').fill(email)
  await registerPage.locator('[data-testid="phone-input"]').fill("0901234567")
  await registerPage.locator('[data-testid="password-input"]').fill("SaleMember123!")
  await registerPage.locator('button[type="submit"]').click()
  await expect(page.locator('[data-testid="overview-page-wrapper"]')).toBeVisible({
    timeout: 20_000,
  })

  await addProductToCart(page, DEFAULT_PRODUCT_HANDLE)
  await goToCheckout(page)
  await fillAddress(page, email)
  await selectDelivery(page)
  await selectPaymentAndReview(page)

  let blocked = false
  await page.route("**/checkout**", async (route) => {
    const request = route.request()
    if (request.method() !== "POST" || !request.headers()["next-action"] || blocked) {
      await route.continue()
      return
    }
    blocked = true
    await route.fulfill({
      status: 429,
      contentType: "text/plain",
      body: "Checkout is busy",
    })
  })

  await page.getByTestId("submit-order-button").click()
  await expect(page.getByTestId("payment-error-message")).toBeVisible({ timeout: 15_000 })
  await expect(page).toHaveURL(/checkout/)
  await expect(page.getByTestId("order-complete-container")).toHaveCount(0)

  // Cart remains intact when user navigates back to /vn/cart
  await page.goto("/vn/cart")
  await expect(page.getByTestId("cart-container")).toBeVisible()
  await expect(page.getByTestId("product-row").first()).toBeVisible()
})
