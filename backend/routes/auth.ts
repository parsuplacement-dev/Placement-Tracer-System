import type { FastifyPluginAsync, FastifyReply } from "fastify";
import {
  formatSignupName,
  needsSignupName,
  signupNameSchema,
} from "../../lib/auth/signup-name.ts";
import { ROLES } from "../../types/roles.ts";
import {
  AUTH_COOKIE,
  createAdminClient,
  createSessionClient,
  frontendOrigin,
  getApiAuthUser,
  linkProviderAccount,
  recordAuthAudit,
} from "../auth/session.ts";

const sessionCookie = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

function noStore(reply: FastifyReply) {
  reply.header("cache-control", "no-store");
}

function clearSessionCookie(reply: FastifyReply) {
  reply.setCookie(AUTH_COOKIE, "", { ...sessionCookie, maxAge: 0 });
}

function authRoutes(): FastifyPluginAsync {
  return async (app) => {
    app.get("/google", async (request, reply) => {
      try {
        const client = createSessionClient(request, reply);
        const callback = new URL(
          "/api/auth/google/callback",
          frontendOrigin(request),
        );
        const { data, error } = await client.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: callback.toString(),
            queryParams: { access_type: "offline", prompt: "select_account" },
          },
        });
        if (error || !data.url)
          throw error ?? new Error("OAuth URL unavailable");
        noStore(reply);
        return reply.redirect(data.url);
      } catch (error) {
        request.log.error({ err: error }, "Failed to start Google sign-in");
        return reply.redirect(
          `${frontendOrigin(request)}/signin?error=oauth_failed`,
        );
      }
    });

    app.get("/google/callback", async (request, reply) => {
      const query = request.query as { code?: string };
      if (!query.code) {
        return reply.redirect(
          `${frontendOrigin(request)}/signin?error=oauth_failed`,
        );
      }

      try {
        const client = createSessionClient(request, reply);
        const { data, error } = await client.auth.exchangeCodeForSession(
          query.code,
        );
        if (error || !data.user)
          throw error ?? new Error("OAuth user unavailable");
        const user = await linkProviderAccount(data.user);
        await recordAuthAudit(user, "authentication.signed_in");
        reply.setCookie(AUTH_COOKIE, "1", {
          ...sessionCookie,
          maxAge: 60 * 60 * 24 * 30,
        });
        noStore(reply);
        const destination = needsSignupName(user)
          ? "/signup"
          : user.role === ROLES.ALUMNI
            ? "/alumni"
            : "/admin";
        return reply.redirect(`${frontendOrigin(request)}${destination}`);
      } catch (error) {
        request.log.error({ err: error }, "Google OAuth callback failed");
        return reply.redirect(
          `${frontendOrigin(request)}/signin?error=oauth_failed`,
        );
      }
    });

    app.get("/me", async (request, reply) => {
      try {
        const user = await getApiAuthUser(request, reply);
        if (!user) {
          return reply
            .code(401)
            .send({ success: false, message: "Unauthorized" });
        }
        noStore(reply);
        return { success: true, data: user };
      } catch (error) {
        request.log.error({ err: error }, "Failed to read authenticated user");
        return reply
          .code(500)
          .send({ success: false, message: "Unable to load account." });
      }
    });

    app.get("/me-id", async (request, reply) => {
      const user = await getApiAuthUser(request, reply).catch(() => null);
      if (!user)
        return reply
          .code(401)
          .send({ success: false, message: "Unauthorized" });
      noStore(reply);
      return { success: true, data: { id: user.id } };
    });

    app.post("/me-id", async (request, reply) => {
      const user = await getApiAuthUser(request, reply).catch(() => null);
      if (!user)
        return reply
          .code(401)
          .send({ success: false, message: "Unauthorized" });
      noStore(reply);
      return { success: true, data: { id: user.id } };
    });

    app.post("/refresh", async (request, reply) => {
      const client = createSessionClient(request, reply);
      const { error } = await client.auth.refreshSession();
      if (error) {
        clearSessionCookie(reply);
        return reply
          .code(401)
          .send({ success: false, message: "Session expired." });
      }
      reply.setCookie(AUTH_COOKIE, "1", {
        ...sessionCookie,
        maxAge: 60 * 60 * 24 * 30,
      });
      return { success: true };
    });

    app.post("/logout", async (request, reply) => {
      const client = createSessionClient(request, reply);
      const { data: sessionData } = await client.auth.getUser();
      if (sessionData.user) {
        try {
          const user = await linkProviderAccount(sessionData.user);
          await recordAuthAudit(user, "authentication.signed_out");
        } catch (error) {
          request.log.warn({ err: error }, "Unable to record sign-out actor");
        }
      }
      const { error } = await client.auth.signOut();
      clearSessionCookie(reply);
      if (error && error.name !== "AuthSessionMissingError") {
        request.log.error(
          { err: error },
          "Failed to sign out Supabase session",
        );
        return reply
          .code(500)
          .send({ success: false, message: "Unable to sign out." });
      }
      return { success: true };
    });

    app.post("/role-change-notice", async (request, reply) => {
      const user = await getApiAuthUser(request, reply).catch(() => null);
      if (!user)
        return reply
          .code(401)
          .send({ success: false, message: "Unauthorized" });
      try {
        if (user.roleChangeNotice) {
          const { error } = await createAdminClient()
            .from("auth_accounts")
            .update({ role_change_notice: null })
            .eq("id", user.id);
          if (error) throw error;
        }
        noStore(reply);
        return { success: true, notice: user.roleChangeNotice };
      } catch (error) {
        request.log.error(
          { err: error },
          "Failed to consume role-change notice",
        );
        return reply.code(500).send({
          success: false,
          message: "Failed to load account notification.",
        });
      }
    });

    app.post("/signup", async (request, reply) => {
      const user = await getApiAuthUser(request, reply).catch(() => null);
      if (!user)
        return reply
          .code(401)
          .send({ success: false, message: "Authentication is required." });
      if (!needsSignupName(user)) {
        return reply.code(409).send({
          success: false,
          message: "Your account does not require sign-up.",
        });
      }
      const parsed = signupNameSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ success: false, message: "Please check your name fields." });
      }
      const body = request.body as { confirmedName?: unknown };
      const name = formatSignupName(parsed.data);
      if (body.confirmedName !== name) {
        return reply.code(400).send({
          success: false,
          message: "Please review and confirm your full name.",
        });
      }
      const { data, error } = await createAdminClient()
        .from("auth_accounts")
        .update({ name, name_confirmed_at: new Date().toISOString() })
        .eq("id", user.id)
        .eq("provider_user_id", user.providerUserId)
        .is("name_confirmed_at", null)
        .select("id")
        .maybeSingle();
      if (error) {
        request.log.error({ err: error }, "Account sign-up failed");
        return reply.code(500).send({
          success: false,
          message: "Unable to save your name. Please try again.",
        });
      }
      if (!data) {
        return reply.code(409).send({
          success: false,
          message: "Your account has already completed sign-up.",
        });
      }
      return {
        success: true,
        data: {
          destination: user.role === ROLES.ALUMNI ? "/alumni" : "/admin",
        },
      };
    });

    app.get("/session-expired", async (request, reply) => {
      clearSessionCookie(reply);
      return reply.redirect(`${frontendOrigin(request)}/signin`);
    });
  };
}

export const authRoutePlugin = authRoutes();
