import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "../../types/roles.ts";
import { getApiAuthUser, type ApiAuthUser } from "./session.ts";

export async function authorizeApiUser(
  request: FastifyRequest,
  reply: FastifyReply,
  allowedRoles: readonly Role[],
): Promise<ApiAuthUser | null> {
  let user: ApiAuthUser | null;
  try {
    user = await getApiAuthUser(request, reply);
  } catch (error) {
    request.log.error({ err: error }, "Failed to authenticate API request");
    reply
      .code(500)
      .send({ success: false, message: "Unable to authenticate." });
    return null;
  }
  if (!user) {
    reply.code(401).send({ success: false, message: "Unauthorized" });
    return null;
  }
  if (!allowedRoles.includes(user.role)) {
    reply.code(403).send({ success: false, message: "Forbidden" });
    return null;
  }
  return user;
}
