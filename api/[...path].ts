import type { IncomingMessage, ServerResponse } from "node:http";
import { buildApi } from "../backend/app.ts";

const app = buildApi();

export default async function handler(
  request: IncomingMessage,
  response: ServerResponse,
) {
  await app.ready();
  app.server.emit("request", request, response);
}
