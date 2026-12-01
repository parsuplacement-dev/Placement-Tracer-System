import { createClient } from "@supabase/supabase-js";
import { fetchSupabase } from "./fetch.ts";

function requiredServerEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required server environment variable: ${name}`);
  }
  return value;
}

function createServerClient() {
  return createClient(
    requiredServerEnv("SUPABASE_URL"),
    requiredServerEnv("SUPABASE_SECRET_KEY"),
    { global: { fetch: fetchSupabase } },
  );
}

type ServerSupabaseClient = ReturnType<typeof createServerClient>;

let serverClient: ServerSupabaseClient | undefined;

function getServerClient() {
  if (!serverClient) {
    serverClient = createServerClient();
  }
  return serverClient;
}

export const supabase = new Proxy({} as ServerSupabaseClient, {
  get(_target, property) {
    const client = getServerClient();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
