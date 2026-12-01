import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import { existsSync } from "node:fs";
import { relative, sep } from "node:path";

export async function registerSpa(app: FastifyInstance, distRoot: string) {
  if (!existsSync(distRoot)) {
    throw new Error(`Vite build directory does not exist: ${distRoot}`);
  }

  await app.register(fastifyStatic, {
    root: distRoot,
    prefix: "/",
    maxAge: 0,
    setHeaders(reply, filePath) {
      const relativePath = relative(distRoot, filePath);
      if (relativePath === "sw.js") {
        reply
          .header("Cache-Control", "no-cache, no-store, must-revalidate")
          .header("Service-Worker-Allowed", "/");
        return;
      }
      const isBuiltAsset = relativePath.startsWith(`assets${sep}`);
      reply.header(
        "Cache-Control",
        isBuiltAsset ? "public, max-age=31536000, immutable" : "no-cache",
      );
    },
  });

  app.setNotFoundHandler((request, reply) => {
    const pathname = new URL(request.url, "http://fastify.local").pathname;
    const isApiRequest = pathname === "/api" || pathname.startsWith("/api/");
    const acceptsHtml = request.headers.accept?.includes("text/html") ?? false;

    if (request.method === "GET" && !isApiRequest && acceptsHtml) {
      return reply
        .type("text/html")
        .header("Cache-Control", "no-cache")
        .sendFile("index.html");
    }

    return reply.code(404).send({
      success: false,
      message: "Not found",
    });
  });
}
