import type { FastifyPluginAsync } from "fastify";

const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get("/health", async () => ({
    success: true,
    data: { status: "ok" },
  }));
};

export default healthRoutes;
