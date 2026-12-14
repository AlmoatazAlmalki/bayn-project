// Authentication for edge functions: every function requires a signed-in user.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.95.0";
import { fail } from "./http.ts";

export interface AuthContext {
  userId: string;
  sessionId: string;
  /** Client acting as the user (RLS applies). */
  userClient: SupabaseClient;
  /** Service-role client; use only after ownership/lock checks. */
  admin: SupabaseClient;
}

let adminClient: SupabaseClient | null = null;

export function getAdmin(): SupabaseClient {
  if (!adminClient) {
    adminClient = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}

export async function requireUser(req: Request): Promise<AuthContext | Response> {
  const header = req.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) {
    return fail(req, 401, "unauthenticated", "يلزم تسجيل الدخول.");
  }
  const token = header.slice(7).trim();
  const userClient = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: header } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await userClient.auth.getClaims(token);
  const claims = data?.claims as Record<string, unknown> | undefined;
  if (error || !claims?.sub || claims.role !== "authenticated" || claims.is_anonymous === true) {
    return fail(req, 401, "unauthenticated", "انتهت الجلسة أو أنها غير صالحة. سجّل الدخول من جديد.");
  }
  return {
    userId: String(claims.sub),
    sessionId: String(claims.session_id ?? ""),
    userClient,
    admin: getAdmin(),
  };
}

/** Resolves whether the user owns the conversation and whether it is currently readable. */
export async function conversationAccess(
  auth: AuthContext,
  conversationId: string,
): Promise<"ok" | "not_found" | "locked" | "error"> {
  const { data: conv, error } = await auth.userClient
    .from("conversations")
    .select("id, locked")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) return "error";
  if (!conv) return "not_found";
  const { data: ok, error: rpcErr } = await auth.userClient.rpc("conversation_unlocked", { p_conversation: conversationId });
  if (rpcErr) return "error";
  return ok ? "ok" : "locked";
}
