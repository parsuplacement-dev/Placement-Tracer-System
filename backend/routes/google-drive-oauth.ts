import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { createGoogleDriveAuthorizationClient } from "../../lib/google/oauth.ts";

const STATE_COOKIE = "google_drive_oauth_state";
const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: false,
  sameSite: "lax" as const,
  path: "/api/auth/google-drive",
  maxAge: 10 * 60,
};

function isLocalHost(hostname: string) {
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
}

function isDevelopmentLoopback(request: FastifyRequest) {
  return (
    process.env.NODE_ENV === "development" && isLocalHost(request.hostname)
  );
}

const googleDriveOAuthRoutes: FastifyPluginAsync = async (app) => {
  app.get("/", async (request, reply) => {
    if (!isDevelopmentLoopback(request)) return reply.code(404).send();

    try {
      const state = crypto.randomUUID();
      const authorizationUrl =
        createGoogleDriveAuthorizationClient().generateAuthUrl({
          access_type: "offline",
          prompt: "consent",
          scope: ["https://www.googleapis.com/auth/drive"],
          state,
        });
      reply.header("cache-control", "no-store");
      reply.setCookie(STATE_COOKIE, state, STATE_COOKIE_OPTIONS);
      return reply.redirect(authorizationUrl);
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to start Google Drive authorization",
      );
      return reply.code(500).send({
        success: false,
        message: "Google Drive authorization is unavailable.",
      });
    }
  });

  app.get("/callback", async (request, reply) => {
    if (!isDevelopmentLoopback(request)) return reply.code(404).send();

    const query = request.query as {
      code?: string;
      state?: string;
      error?: string;
    };
    const storedState = request.cookies[STATE_COOKIE];
    reply.header("cache-control", "no-store");
    reply.clearCookie(STATE_COOKIE, { path: STATE_COOKIE_OPTIONS.path });

    if (query.error) {
      return reply.code(400).send({
        success: false,
        message: `Google authorization failed: ${query.error}`,
      });
    }
    if (!query.state || !storedState || query.state !== storedState) {
      return reply.code(400).send({
        success: false,
        message: "Invalid Google Drive OAuth state.",
      });
    }
    if (!query.code) {
      return reply.code(400).send({
        success: false,
        message: "Missing authorization code.",
      });
    }

    try {
      const { tokens } = await createGoogleDriveAuthorizationClient().getToken(
        query.code,
      );
      if (!tokens.refresh_token) {
        return reply.code(400).send({
          success: false,
          message:
            "Google did not issue a refresh token. Revoke the app's access in your Google account, then authorize it again.",
        });
      }
      return {
        success: true,
        environmentVariable: "GOOGLE_DRIVE_REFRESH_TOKEN",
        refreshToken: tokens.refresh_token,
        message:
          "Copy this refresh token into .env.local, then restart the API. This response is not cached.",
      };
    } catch (error) {
      request.log.error(
        { err: error },
        "Google Drive authorization callback failed",
      );
      return reply.code(500).send({
        success: false,
        message: "Google Drive authorization failed.",
      });
    }
  });
};

export default googleDriveOAuthRoutes;
