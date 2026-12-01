import { createClient, type User } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  ROLES,
  type CoordinatorScopeGrant,
  type Role,
} from "../../types/roles.ts";

export const AUTH_COOKIE = "tracer_session";

export type ApiAuthUser = {
  id: string;
  providerUserId: string;
  name: string;
  nameConfirmedAt: string | null;
  email: string;
  pictureUrl: string | null;
  role: Role;
  coordinatorGrants: CoordinatorScopeGrant[];
  emailVerified: boolean;
  enabled: boolean;
  roleChangeNotice: string | null;
  createdAt: string;
  updatedAt: string;
};

interface AccountRow {
  id: string;
  provider_user_id: string | null;
  name: string;
  name_confirmed_at: string | null;
  email: string;
  picture_url: string | null;
  role: Role;
  email_verified: boolean;
  enabled: boolean;
  role_change_notice: string | null;
  created_at: string;
  updated_at: string;
  coordinator_scope_grants?: {
    id: string;
    scope_type: string;
    campus: string;
    college: string | null;
    program: string | null;
  }[];
}

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value)
    throw new Error(`Missing required server environment variable: ${name}`);
  return value;
}

export function createSessionClient(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  return createServerClient(
    requiredEnv("SUPABASE_URL"),
    requiredEnv("SUPABASE_PUBLISHABLE_KEY"),
    {
      cookies: {
        getAll() {
          return Object.entries(request.cookies ?? {}).flatMap(
            ([name, value]) =>
              typeof value === "string" ? [{ name, value }] : [],
          );
        },
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            reply.setCookie(name, value, options);
          }
        },
      },
    },
  );
}

export function createAdminClient() {
  return createClient(
    requiredEnv("SUPABASE_URL"),
    requiredEnv("SUPABASE_SECRET_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function formatUser(row: AccountRow): ApiAuthUser {
  if (!row.provider_user_id) {
    throw new Error("Authentication account is not linked to a provider user");
  }
  return {
    id: row.id,
    providerUserId: row.provider_user_id,
    name: row.name,
    nameConfirmedAt: row.name_confirmed_at,
    email: row.email,
    pictureUrl: row.picture_url,
    role: row.role,
    coordinatorGrants: (row.coordinator_scope_grants ?? []).flatMap((grant) => {
      const scopeType =
        grant.scope_type === "campus" ||
        grant.scope_type === "college" ||
        grant.scope_type === "program"
          ? grant.scope_type
          : null;
      return scopeType
        ? [
            {
              id: grant.id,
              scopeType,
              campus: grant.campus,
              college: grant.college,
              program: grant.program,
            },
          ]
        : [];
    }),
    emailVerified: row.email_verified,
    enabled: row.enabled,
    roleChangeNotice: row.role_change_notice,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function googleProfile(user: User) {
  const email = user.email?.trim().toLowerCase();
  if (!email || user.app_metadata.provider !== "google") {
    throw new Error("A Google account email is required");
  }
  const name = user.user_metadata.full_name ?? user.user_metadata.name;
  const picture = user.user_metadata.avatar_url ?? user.user_metadata.picture;
  return {
    email,
    name:
      typeof name === "string" && name.trim()
        ? name.trim()
        : email.split("@")[0],
    pictureUrl: typeof picture === "string" ? picture : null,
    emailVerified: Boolean(user.email_confirmed_at),
  };
}

export async function linkProviderAccount(providerUser: User) {
  const profile = googleProfile(providerUser);
  const admin = createAdminClient();
  const selected =
    "*, coordinator_scope_grants!coordinator_scope_grants_account_id_fkey(*)";
  const { data: linked, error: linkedError } = await admin
    .from("auth_accounts")
    .select(selected)
    .eq("provider_user_id", providerUser.id)
    .maybeSingle<AccountRow>();
  if (linkedError) throw linkedError;

  if (linked) {
    const parsuAccount = profile.email.endsWith("@parsu.edu.ph");
    if (
      (!parsuAccount || linked.name === profile.name) &&
      linked.picture_url === profile.pictureUrl &&
      linked.email_verified === profile.emailVerified
    ) {
      if (!linked.enabled) throw new Error("Account is disabled");
      return formatUser(linked);
    }

    const { data, error } = await admin
      .from("auth_accounts")
      .update({
        ...(parsuAccount ? { name: profile.name } : {}),
        picture_url: profile.pictureUrl,
        email_verified: profile.emailVerified,
      })
      .eq("id", linked.id)
      .select(selected)
      .single<AccountRow>();
    if (error) throw error;
    if (!data.enabled) throw new Error("Account is disabled");
    return formatUser(data);
  }

  const { data: imported, error: importedError } = await admin
    .from("auth_accounts")
    .select(selected)
    .eq("email", profile.email)
    .maybeSingle<AccountRow>();
  if (importedError) throw importedError;

  const { data, error } = await admin
    .from("auth_accounts")
    .upsert(
      {
        id: imported?.id ?? providerUser.id,
        provider: "supabase",
        provider_user_id: providerUser.id,
        email: profile.email,
        name: profile.email.endsWith("@parsu.edu.ph")
          ? profile.name
          : (imported?.name ?? profile.name),
        name_confirmed_at: imported?.name_confirmed_at ?? null,
        picture_url: profile.pictureUrl,
        email_verified: profile.emailVerified,
        enabled: imported?.enabled ?? true,
        role: imported?.role ?? ROLES.ALUMNI,
      },
      { onConflict: "id" },
    )
    .select(selected)
    .single<AccountRow>();
  if (error) throw error;
  if (!data.enabled) throw new Error("Account is disabled");
  return formatUser(data);
}

export async function recordAuthAudit(
  user: ApiAuthUser,
  action: "authentication.signed_in" | "authentication.signed_out",
) {
  try {
    const { error } = await createAdminClient()
      .from("security_audit_events")
      .insert({
        actor_user_id: user.id,
        actor_name: user.name,
        actor_email: user.email,
        action,
        target_type: "session",
        target_id: null,
        metadata: action.endsWith("signed_in") ? { provider: "google" } : {},
      });
    if (error) throw error;
  } catch (error) {
    console.error("Failed to record authentication audit event:", {
      action,
      error,
    });
  }
}

export async function getApiAuthUser(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const client = createSessionClient(request, reply);
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  try {
    return await linkProviderAccount(data.user);
  } catch (linkError) {
    if (
      linkError instanceof Error &&
      linkError.message === "Account is disabled"
    ) {
      return null;
    }
    throw linkError;
  }
}

export function frontendOrigin(request: FastifyRequest) {
  const configured = process.env.PUBLIC_APP_URL?.trim();
  if (configured) return new URL(configured).origin;
  const deploymentHost =
    process.env.VERCEL === "1" ? process.env.VERCEL_URL : undefined;
  const host = deploymentHost ?? request.headers.host;
  if (!host)
    throw new Error("PUBLIC_APP_URL is required when Host is unavailable");
  const protocol = process.env.VERCEL === "1" ? "https" : request.protocol;
  return `${protocol}://${host}`;
}
