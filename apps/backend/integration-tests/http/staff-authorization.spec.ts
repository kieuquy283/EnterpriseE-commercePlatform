import { randomUUID } from "node:crypto"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  createApiKeysWorkflow,
  createUsersWorkflow,
  revokeApiKeysWorkflow,
  setAuthAppMetadataStep,
  updateUsersWorkflow,
} from "@medusajs/medusa/core-flows"
import { createWorkflow, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { Modules } from "@medusajs/framework/utils"
import { createBlockedStaffWorkflow } from "../../src/workflows/create-blocked-staff"

jest.setTimeout(120_000)

const linkTestUserWorkflow = createWorkflow(
  "link-authorization-test-user",
  function (input: { authIdentityId: string; actorType: string; value: string }) {
    const identity = setAuthAppMetadataStep(input)
    return new WorkflowResponse(identity)
  },
)

medusaIntegrationTestRunner({
  env: { REDIS_URL: "" },
  testSuite: ({ api, getContainer }) => {
    const headers = (token: string) => ({ Authorization: `Bearer ${token}` })
    const denied = {
      response: { status: 403, data: { message: expect.stringContaining("Staff access") } },
    }

    async function registerUser() {
      const email = `authorization-${randomUUID()}@example.invalid`
      const password = `${randomUUID()}aA1!`
      const registration = await api.post("/auth/user/emailpass/register", { email, password })
      const payload = JSON.parse(
        Buffer.from(registration.data.token.split(".")[1], "base64url").toString(),
      )
      return {
        email,
        password,
        authIdentityId: payload.auth_identity_id,
        registration: registration.data.token,
      }
    }

    it("allows a real Admin and blocks persisted Staff across the full Admin API", async () => {
      const container = getContainer()
      const admin = await registerUser()
      const {
        result: [user],
      } = await createUsersWorkflow(container).run({ input: { users: [{ email: admin.email }] } })
      await linkTestUserWorkflow(container).run({
        input: { authIdentityId: admin.authIdentityId, actorType: "user", value: user.id },
      })
      const adminLogin = await api.post("/auth/user/emailpass", {
        email: admin.email,
        password: admin.password,
      })
      const adminConfig = { headers: headers(adminLogin.data.token) }
      const adminSession = await api.post("/auth/session", {}, adminConfig)
      const adminCookie = adminSession.headers["set-cookie"]
        .map((cookie: string) => cookie.split(";")[0])
        .join("; ")
      const adminSessionConfig = { headers: { Cookie: adminCookie } }
      expect((await api.get("/admin/users/me", adminSessionConfig)).status).toBe(200)
      for (const path of [
        "/admin/users/me",
        "/admin/products",
        "/admin/orders",
        "/admin/inventory-items",
        "/admin/users",
        "/admin/api-keys",
      ]) {
        expect((await api.get(path, adminConfig)).status).toBe(200)
      }
      await expect(
        createBlockedStaffWorkflow(container).run({
          input: { email: admin.email, auth_identity_id: admin.authIdentityId },
        }),
      ).rejects.toMatchObject({ message: expect.stringContaining("unlinked identity") })
      expect((await api.get("/admin/users/me", adminConfig)).status).toBe(200)
      const staff = await registerUser()
      const {
        result: [staffUser],
      } = await createBlockedStaffWorkflow(container).run({
        input: { email: staff.email, auth_identity_id: staff.authIdentityId },
      })
      const staffLogin = await api.post("/auth/user/emailpass", {
        email: staff.email,
        password: staff.password,
      })
      const {
        result: [staffPublishableKey],
      } = await createApiKeysWorkflow(container).run({
        input: {
          api_keys: [{ title: "Staff authorization test", type: "publishable", created_by: "" }],
        },
      })
      const staffConfig = {
        headers: {
          ...headers(staffLogin.data.token),
          "x-publishable-api-key": staffPublishableKey.token,
          "x-role": "admin",
          "x-user-id": user.id,
        },
      }
      const staffSession = await api.post("/auth/session", {}, staffConfig)
      const staffCookie = staffSession.headers["set-cookie"]
        .map((cookie: string) => cookie.split(";")[0])
        .join("; ")
      await expect(
        api.get("/admin/orders", { headers: { Cookie: staffCookie } }),
      ).rejects.toMatchObject(denied)
      for (const path of [
        "/admin/users/me",
        "/admin/products",
        "/admin/orders",
        "/admin/customers",
        "/admin/inventory-items",
        "/admin/users",
        "/admin/api-keys",
      ]) {
        await expect(api.get(path, staffConfig)).rejects.toMatchObject(denied)
      }
      for (const [path, body] of [
        ["/admin/products", { title: "Forbidden" }],
        ["/admin/invites", { email: `forbidden-${randomUUID()}@example.invalid` }],
        [`/admin/users/${staffUser.id}`, { metadata: { daymark_admin_access: null } }],
        ["/admin/api-keys", { title: "Forbidden", type: "secret" }],
        ["/admin/orders/nonexistent/cancel", {}],
        ["/admin/inventory-items/nonexistent/location-levels", {}],
      ] as [string, Record<string, unknown>][]) {
        await expect(api.post(path, body, staffConfig)).rejects.toMatchObject(denied)
      }
      const orderModule = container.resolve(Modules.ORDER)
      const [assignedOrder, unassignedOrder] = await orderModule.createOrders([
        { status: "pending", currency_code: "vnd", metadata: { daymark_assigned_staff_id: staffUser.id } },
        { status: "pending", currency_code: "vnd", metadata: { daymark_assigned_staff_id: "staff_other" } },
      ])
      const assignedResponse = await api.get(
        `/store/staff/orders/${assignedOrder.id}`,
        staffConfig,
      )
      expect(assignedResponse.status).toBe(200)
      expect(assignedResponse.data.order.id).toBe(assignedOrder.id)
      await expect(
        api.get(`/store/staff/orders/${unassignedOrder.id}`, staffConfig),
      ).rejects.toMatchObject({ response: { status: 403 } })
      const assignedReadback = await orderModule.retrieveOrder(assignedOrder.id)
      expect(assignedReadback.status).toBe("pending")
      await expect(
        api.post(
          `/store/staff/orders/${assignedOrder.id}`,
          { status: "canceled" },
          staffConfig,
        ),
      ).rejects.toMatchObject({ response: { status: 400 } })
      const fulfillResponse = await api.post(
        `/store/staff/orders/${assignedOrder.id}`,
        { action: "fulfill" },
        staffConfig,
      )
      expect(fulfillResponse.status).toBe(200)
      expect(fulfillResponse.data.order.fulfillment_status).toBe("fulfilled")
      await expect(
        api.post(
          `/store/staff/orders/${unassignedOrder.id}`,
          { action: "fulfill" },
          staffConfig,
        ),
      ).rejects.toMatchObject({ response: { status: 403 } })
      expect((await orderModule.retrieveOrder(assignedOrder.id)).status).toBe("pending")
      // A JWT issued before a trusted policy change must not retain full Admin access.
      await updateUsersWorkflow(container).run({
        input: { updates: [{ id: user.id, metadata: { daymark_admin_access: "blocked_staff" } }] },
      })
      await expect(api.get("/admin/orders", adminConfig)).rejects.toMatchObject(denied)
      await expect(api.get("/admin/orders", adminSessionConfig)).rejects.toMatchObject(denied)
    })

    it("rejects customer, unregistered user and tampered JWT escalation", async () => {
      const email = `customer-${randomUUID()}@example.invalid`
      const password = `${randomUUID()}aA1!`
      const customer = await api.post("/auth/customer/emailpass/register", {
        email,
        password,
        app_metadata: { daymark_admin_access: "admin", user_id: "user_forged" },
      })
      const {
        result: [key],
      } = await createApiKeysWorkflow(getContainer()).run({
        input: { api_keys: [{ title: "Authorization test", type: "publishable", created_by: "" }] },
      })
      expect(
        (
          await api.post(
            "/store/customers",
            { email },
            { headers: { ...headers(customer.data.token), "x-publishable-api-key": key.token } },
          )
        ).status,
      ).toBe(200)
      const login = await api.post("/auth/customer/emailpass", { email, password })
      expect(
        (
          await api.get("/store/customers/me", {
            headers: { ...headers(login.data.token), "x-publishable-api-key": key.token },
          })
        ).status,
      ).toBe(200)
      const customerProfile = await api.get("/store/customers/me", {
        headers: { ...headers(login.data.token), "x-publishable-api-key": key.token },
      })
      const customerAId = customerProfile.data.customer.id
      const customerBEmail = `customer-b-${randomUUID()}@example.invalid`
      const customerBPassword = `${randomUUID()}aA1!`
      await api.post(
        "/store/auth/register",
        { email: customerBEmail, password: customerBPassword },
        { headers: { "x-publishable-api-key": key.token } },
      )
      const customerBLogin = await api.post("/auth/customer/emailpass", {
        email: customerBEmail,
        password: customerBPassword,
      })
      const customerBProfile = await api.post(
        "/store/customers",
        { email: customerBEmail },
        { headers: { ...headers(customerBLogin.data.token), "x-publishable-api-key": key.token } },
      )
      const customerBId = customerBProfile.data.customer.id
      const orderModule = getContainer().resolve(Modules.ORDER)
      const [customerAOrder, customerBOrder] = await orderModule.createOrders([
        { status: "pending", currency_code: "vnd", customer_id: customerAId },
        { status: "pending", currency_code: "vnd", customer_id: customerBId },
      ])
      try {
        await api.get(`/store/orders/${customerBOrder.id}`, {
          headers: { ...headers(login.data.token), "x-publishable-api-key": key.token },
        })
        throw new Error("Customer A accessed Customer B order")
      } catch (error) {
        const rejected = error as {
          status?: number
          response?: { status?: number }
        }
        expect([403, 404]).toContain(
          rejected.status ?? rejected.response?.status,
        )
      }
      expect(
        (
          await api.get(`/store/orders/${customerAOrder.id}`, {
            headers: { ...headers(login.data.token), "x-publishable-api-key": key.token },
          })
        ).status,
      ).toBe(200)
      expect((await orderModule.retrieveOrder(customerBOrder.id)).status).toBe("pending")
      await expect(
        api.get("/admin/users", { headers: headers(login.data.token) }),
      ).rejects.toMatchObject({ response: { status: 401 } })
      await revokeApiKeysWorkflow(getContainer()).run({
        input: {
          selector: { id: key.id },
          revoke: { revoked_by: "authorization-test" },
        },
      })
      try {
        await api.get("/store/regions", {
          headers: { "x-publishable-api-key": key.token },
        })
        throw new Error("Revoked publishable key remained active")
      } catch (error) {
        const rejected = error as {
          status?: number
          response?: { status?: number }
        }
        expect([400, 401, 403]).toContain(
          rejected.status ?? rejected.response?.status,
        )
      }
      const unregistered = await registerUser()
      await expect(
        api.get("/admin/orders", { headers: headers(unregistered.registration) }),
      ).rejects.toMatchObject({ response: { status: 401 } })
      const [head, payload, signature] = unregistered.registration.split(".")
      const forged = {
        ...JSON.parse(Buffer.from(payload, "base64url").toString()),
        actor_id: "user_forged",
        app_metadata: { daymark_admin_access: "admin" },
      }
      const token = `${head}.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${signature}`
      await expect(api.get("/admin/users", { headers: headers(token) })).rejects.toMatchObject({
        response: { status: 401 },
      })
    })
  },
})
