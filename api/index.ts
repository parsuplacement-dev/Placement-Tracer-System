import type { IncomingMessage, ServerResponse } from "node:http";
import { buildApi } from "../server-build/backend/app.js";

const app = buildApi();

export default async function handler(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const incomingUrl = new URL(request.url ?? "/", "http://vercel.local");
  const path = incomingUrl.searchParams.get("__path");
  if (path !== null) {
    incomingUrl.searchParams.delete("__path");
    request.url = `/api/${path}${incomingUrl.search}`;
  }

  await app.ready();
  app.server.emit("request", request, response);
}
