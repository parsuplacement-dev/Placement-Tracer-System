import "dotenv/config";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { registerApi } from "./server-build/backend/app.js";
import { registerSpa } from "./server-build/backend/serve-spa.js";

const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const distRoot = fileURLToPath(new URL("./dist/", import.meta.url));
const app = Fastify({ logger: true, trustProxy: false });

registerApi(app);
await registerSpa(app, distRoot);

try {
  await app.listen({ host: "0.0.0.0", port });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
