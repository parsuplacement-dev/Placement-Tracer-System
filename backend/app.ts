import { createHash } from "node:crypto";
import { isIP } from "node:net";
import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import { AUTH_COOKIE } from "./auth/session.ts";
import { InMemoryRateLimiter } from "../lib/security/rate-limit.ts";
import { classifyRateLimitedRequest } from "../lib/security/rate-limit-policy.ts";
import healthRoutes from "./routes/health.ts";
import { authRoutePlugin } from "./routes/auth.ts";
import googleDriveOAuthRoutes from "./routes/google-drive-oauth.ts";
import adminStudiesRoutes from "./routes/admin-studies.ts";
import adminResponsesRoutes from "./routes/admin-responses.ts";
import alumniResponsesRoutes from "./routes/alumni-responses.ts";
import alumniStudyResponsesRoutes from "./routes/alumni-study-responses.ts";
import activeFormRoutes from "./routes/active-forms.ts";
import formResponseDocumentsRoutes from "./routes/form-response-documents.ts";
import adminAccountsRoutes from "./routes/admin-accounts.ts";
import adminAuditEventsRoutes from "./routes/admin-audit-events.ts";
import adminFilesRoutes from "./routes/admin-files.ts";

function headerAddress(value: string | string[] | undefined) {
  const header = Array.isArray(value) ? value[0] : value;
  return header?.split(",")[0]?.trim();
}

function rateLimitClient(request: FastifyRequest) {
  const trustProxyHeaders =
    process.env.VERCEL === "1" || process.env.TRUST_PROXY_HEADERS === "true";
  const session = request.cookies?.[AUTH_COOKIE];

  if (!trustProxyHeaders) {
    return session
      ? `session:${createHash("sha256").update(session).digest("base64url").slice(0, 22)}`
      : "untrusted-anonymous";
  }

  const address = [
    headerAddress(request.headers["x-forwarded-for"]),
    headerAddress(request.headers["x-real-ip"]),
  ].find((candidate) => candidate && isIP(candidate));

  if (address) return `ip:${address}`;
  return session
    ? `session:${createHash("sha256").update(session).digest("base64url").slice(0, 22)}`
    : "unknown-anonymous";
}

function configuredOrigins() {
  const origins = new Set(
    (process.env.CORS_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );

  if (process.env.VERCEL === "1") {
    for (const host of [
      process.env.VERCEL_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
    ]) {
      if (host) origins.add(`https://${host}`);
    }
  }

  return origins;
}

export function registerApi(app: FastifyInstance) {
  const allowedOrigins = configuredOrigins();
  const rateLimiter = new InMemoryRateLimiter();

  app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          ...(process.env.NODE_ENV === "development" ? ["'unsafe-eval'"] : []),
        ],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https://*.googleusercontent.com"],
        fontSrc: ["'self'", "data:"],
        connectSrc: [
          "'self'",
          "https://*.supabase.co",
          "https://accounts.google.com",
          "https://www.googleapis.com",
        ],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'", "https://accounts.google.com"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });
  app.register(cookie);
  app.register(cors, {
    credentials: true,
    origin(origin, callback) {
      callback(null, !origin || allowedOrigins.has(origin));
    },
  });

  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    );
    return payload;
  });

  app.addHook("onRequest", async (request, reply) => {
    const pathname = new URL(request.url, "http://fastify.local").pathname;
    if (!pathname.startsWith("/api/")) return;

    const requestClass = classifyRateLimitedRequest(pathname, request.method);
    if (!requestClass) return;

    const windowMs = requestClass === "auth" ? 10 * 60_000 : 60_000;
    const maximum =
      requestClass === "export" ? 30 : requestClass === "auth" ? 120 : 300;
    const result = rateLimiter.consume(
      `${rateLimitClient(request)}:${requestClass}`,
      maximum,
      windowMs,
    );

    reply
      .header("RateLimit-Limit", String(result.limit))
      .header("RateLimit-Remaining", String(result.remaining))
      .header(
        "RateLimit-Reset",
        String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))),
      );

    if (result.limited) {
      return reply
        .code(429)
        .header("Retry-After", String(result.retryAfterSeconds))
        .header("Cache-Control", "private, no-store")
        .send({
          success: false,
          message: "Too many requests. Please try again later.",
        });
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    const mutatesState = ["POST", "PUT", "PATCH", "DELETE"].includes(
      request.method,
    );
    if (mutatesState && origin && !allowedOrigins.has(origin)) {
      return reply.code(403).send({
        success: false,
        message: "Cross-origin requests are not allowed.",
      });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, "Unhandled API error");
    const statusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number" &&
      error.statusCode < 500
        ? error.statusCode
        : 500;
    return reply.code(statusCode).send({
      success: false,
      message:
        statusCode === 500
          ? "Internal server error"
          : error instanceof Error
            ? error.message
            : "Request failed",
    });
  });

  app.register(healthRoutes, { prefix: "/api" });
  app.register(authRoutePlugin, { prefix: "/api/auth" });
  app.register(googleDriveOAuthRoutes, { prefix: "/api/auth/google-drive" });
  app.register(adminStudiesRoutes, { prefix: "/api/admin/studies" });
  app.register(adminResponsesRoutes, { prefix: "/api/admin/responses" });
  app.register(alumniResponsesRoutes, { prefix: "/api/alumni" });
  app.register(alumniStudyResponsesRoutes, { prefix: "/api/studies" });
  app.register(activeFormRoutes, { prefix: "/api/forms" });
  app.register(formResponseDocumentsRoutes, {
    prefix: "/api/form-responses",
  });
  app.register(adminAccountsRoutes, { prefix: "/api/admin/accounts" });
  app.register(adminAuditEventsRoutes, { prefix: "/api/admin/audit-events" });
  app.register(adminFilesRoutes, { prefix: "/api/admin/files" });

  return app;
}

export function buildApi(options: FastifyServerOptions = {}) {
  const app = Fastify({
    logger: options.logger ?? true,
    trustProxy: false,
    ...options,
  });

  return registerApi(app);
}
