import type { FastifyPluginAsync } from "fastify";
import { needsSignupName } from "../../lib/auth/signup-name.ts";
import { ROLES } from "../../types/roles.ts";
import { authorizeApiUser } from "../auth/authorization.ts";
import { createAdminClient, getApiAuthUser } from "../auth/session.ts";
import {
  getOpenStudyByFormSlug,
  getStudyContext,
} from "../repositories/form-context.ts";
import {
  getReadyFormResponseDocuments,
  listActiveFormResponsesForUser,
} from "../repositories/form-response-views.ts";

const alumniResponsesRoutes: FastifyPluginAsync = async (app) => {
  app.get("/dashboard", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [ROLES.ALUMNI]);
    if (!user) return;
    if (needsSignupName(user)) {
      return reply.code(403).header("cache-control", "private, no-store").send({
        success: false,
        message: "Complete your account setup first.",
      });
    }

    try {
      const admin = createAdminClient();
      const [context, responses] = await Promise.all([
        getOpenStudyByFormSlug(admin, "graduate-tracer"),
        listActiveFormResponsesForUser(admin, user.id),
      ]);

      return reply.header("cache-control", "private, no-store").send({
        success: true,
        data: { context, responses },
      });
    } catch (error) {
      request.log.error({ err: error }, "Failed to load alumni dashboard");
      return reply.code(500).header("cache-control", "private, no-store").send({
        success: false,
        message: "Failed to load your alumni dashboard.",
      });
    }
  });

  app.get("/responses", async (request, reply) => {
    let user;
    try {
      user = await getApiAuthUser(request, reply);
    } catch (error) {
      request.log.error(
        { err: error },
        "Failed to authenticate alumni response request",
      );
      return reply
        .code(500)
        .header("cache-control", "private, no-store")
        .send({ success: false, message: "Could not verify your session." });
    }

    if (!user) {
      return reply
        .code(401)
        .header("cache-control", "private, no-store")
        .send({ success: false, message: "Authentication is required." });
    }
    if (needsSignupName(user)) {
      return reply.code(403).header("cache-control", "private, no-store").send({
        success: false,
        message: "Complete your account setup first.",
      });
    }
    if (user.role !== ROLES.ALUMNI) {
      return reply.code(403).header("cache-control", "private, no-store").send({
        success: false,
        message: "This response is available to alumni only.",
      });
    }

    try {
      const admin = createAdminClient();
      const [openContext, previousResponses] = await Promise.all([
        getOpenStudyByFormSlug(admin, "graduate-tracer"),
        listActiveFormResponsesForUser(admin, user.id),
      ]);
      const response = openContext
        ? (previousResponses.find(
            (item) => item.studyPeriodId === openContext.study.id,
          ) ?? null)
        : (previousResponses[0] ?? null);
      const [context, documents] = await Promise.all([
        openContext ??
          (response ? getStudyContext(admin, response.studyPeriodId) : null),
        response ? getReadyFormResponseDocuments(admin, response.id) : [],
      ]);

      return reply.header("cache-control", "private, no-store").send({
        success: true,
        data: { userId: user.id, context, response, documents },
      });
    } catch (error) {
      request.log.error({ err: error }, "Failed to load alumni responses");
      return reply.code(500).header("cache-control", "private, no-store").send({
        success: false,
        message: "Failed to load your tracer response.",
      });
    }
  });
};

export default alumniResponsesRoutes;
