import type { FastifyPluginAsync } from "fastify";
import { ROLES } from "../../types/roles.ts";
import { authorizeApiUser } from "../auth/authorization.ts";
import { createAdminClient } from "../auth/session.ts";
import { getOpenStudyByFormSlug } from "../repositories/form-context.ts";
import { getActiveFormResponseForUser } from "../repositories/form-response-views.ts";

const activeFormRoutes: FastifyPluginAsync = async (app) => {
  app.get("/:slug/active", async (request, reply) => {
    const user = await authorizeApiUser(request, reply, [ROLES.ALUMNI]);
    if (!user) return;

    const { slug } = request.params as { slug: string };
    try {
      const admin = createAdminClient();
      const context = await getOpenStudyByFormSlug(admin, slug);
      if (!context) {
        return reply.code(404).send({
          success: false,
          message: "This form is not currently open for responses.",
        });
      }

      const response = await getActiveFormResponseForUser(
        admin,
        context.study.id,
        user.id,
      );
      return { success: true, data: { ...context, response } };
    } catch (error) {
      request.log.error({ err: error, slug }, "Failed to load active form");
      return reply.code(500).send({
        success: false,
        message: "Failed to load the active form.",
      });
    }
  });
};

export default activeFormRoutes;
