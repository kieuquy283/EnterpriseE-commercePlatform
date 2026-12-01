import { defineConfig, loadEnv, MedusaError } from "@medusajs/framework/utils"

loadEnv(process.env.NODE_ENV || "development", process.cwd())

const redisUrl = process.env.REDIS_URL
const s3AuthenticationMethod =
  process.env.S3_AUTHENTICATION_METHOD === "s3-iam-role" ? "s3-iam-role" : "access-key"
const s3Configured = Boolean(
  process.env.S3_BUCKET &&
  (s3AuthenticationMethod === "s3-iam-role" ||
    (process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY)) &&
  process.env.S3_FILE_URL,
)
const hmImageTestBackendUrl = process.env.HM_IMAGE_TEST_BACKEND_URL
const daymarkLocalImageBackendUrl = process.env.DAYMARK_LOCAL_IMAGE_BACKEND_URL

function isLoopbackHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}

if (
  daymarkLocalImageBackendUrl &&
  (process.env.NODE_ENV !== "test" ||
    s3Configured ||
    !isLoopbackHttpUrl(daymarkLocalImageBackendUrl))
) {
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    "DAYMARK_LOCAL_IMAGE_BACKEND_URL is allowed only for NODE_ENV=test with a loopback URL and no S3 provider",
  )
}

const workerMode =
  process.env.WORKER_MODE === "server" || process.env.WORKER_MODE === "worker"
    ? process.env.WORKER_MODE
    : "shared"

const testPoolMax = Number(process.env.DB_POOL_MAX ?? "5")

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    ...(process.env.NODE_ENV === "test"
      ? {
          databaseDriverOptions: {
            connection: { ssl: false },
            pool: {
              min: 0,
              max: Number.isInteger(testPoolMax) && testPoolMax > 0 ? testPoolMax : 5,
            },
          },
        }
      : {}),
    redisUrl,
    workerMode,
    ...(process.env.ALLOW_INSECURE_LOCAL_SESSION_COOKIE === "true"
      ? { cookieOptions: { secure: false, sameSite: "lax" } }
      : {}),
    http: {
      storeCors: process.env.STORE_CORS || "http://localhost:8000",
      adminCors: process.env.ADMIN_CORS || "http://localhost:9000",
      authCors: process.env.AUTH_CORS || "http://localhost:8000,http://localhost:9000",
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
    },
  },
  admin: {
    disable: process.env.ADMIN_DISABLED === "true",
  },
  modules: [
    { resolve: "./src/modules/recommendation" },
    { resolve: "./src/modules/personalization" },
    { resolve: "./src/modules/notification-outbox" },
    {
      resolve: "@medusajs/medusa/notification",
      options: {
        providers: [
          {
            resolve: "./src/modules/notification-sandbox",
            id: "sandbox",
            options: {
              channels: ["email"],
            },
          },
        ],
      },
    },
    ...(process.env.NODE_ENV === "production"
      ? []
      : [
          {
            resolve: "@medusajs/medusa/payment",
            options: {
              providers: [
                {
                  resolve: "./src/modules/payment-simulator",
                  id: "simulator",
                },
              ],
            },
          },
        ]),
    ...(redisUrl
      ? [
          {
            resolve: "@medusajs/medusa/caching",
            options: {
              providers: [
                {
                  resolve: "@medusajs/caching-redis",
                  id: "caching-redis",
                  is_default: true,
                  options: { redisUrl },
                },
              ],
            },
          },
          {
            resolve: "@medusajs/medusa/event-bus-redis",
            options: { redisUrl },
          },
          {
            resolve: "@medusajs/medusa/workflow-engine-redis",
            options: { redis: { redisUrl } },
          },
          {
            resolve: "@medusajs/medusa/locking",
            options: {
              providers: [
                {
                  resolve: "@medusajs/medusa/locking-redis",
                  id: "locking-redis",
                  is_default: true,
                  options: { redisUrl },
                },
              ],
            },
          },
        ]
      : []),
    ...(s3Configured
      ? [
          {
            resolve: "@medusajs/medusa/file",
            options: {
              providers: [
                {
                  resolve: "@medusajs/medusa/file-s3",
                  id: "s3",
                  options: {
                    file_url: process.env.S3_FILE_URL,
                    ...(process.env.S3_PUBLIC_IMAGE_PROXY === "true"
                      ? { prefix: "public-images/" }
                      : {}),
                    authentication_method: s3AuthenticationMethod,
                    ...(process.env.S3_DISABLE_ACL === "true" ? { acl: false } : {}),
                    access_key_id: process.env.S3_ACCESS_KEY_ID,
                    secret_access_key: process.env.S3_SECRET_ACCESS_KEY,
                    region: process.env.S3_REGION || process.env.AWS_REGION || "ap-southeast-2",
                    bucket: process.env.S3_BUCKET,
                    endpoint: process.env.S3_ENDPOINT,
                    additional_client_config: {
                      forcePathStyle: Boolean(process.env.S3_ENDPOINT),
                    },
                  },
                },
              ],
            },
          },
        ]
      : []),
    ...(process.env.NODE_ENV === "test" && daymarkLocalImageBackendUrl && !s3Configured
      ? [
          {
            resolve: "@medusajs/medusa/file",
            options: {
              providers: [
                {
                  resolve: "@medusajs/medusa/file-local",
                  id: "daymark-local",
                  is_default: true,
                  options: {
                    backend_url: `${daymarkLocalImageBackendUrl.replace(/\/$/, "")}/static`,
                  },
                },
              ],
            },
          },
        ]
      : process.env.NODE_ENV === "test" && hmImageTestBackendUrl && !s3Configured
        ? [
            {
              resolve: "@medusajs/medusa/file",
              options: {
                providers: [
                  {
                    resolve: "@medusajs/medusa/file-local",
                    id: "hm-test-local",
                    is_default: true,
                    options: { backend_url: `${hmImageTestBackendUrl.replace(/\/$/, "")}/static` },
                  },
                ],
              },
            },
          ]
        : []),
  ],
})
