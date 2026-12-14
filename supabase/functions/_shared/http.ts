// HTTP helpers for edge functions (Deno).

const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const allowOrigin = ALLOWED.length === 0 ? "*" : ALLOWED.includes(origin) ? origin : ALLOWED[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function fail(req: Request, status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response {
  return json(req, { error: message, code, ...extra }, status);
}

export function sseHeaders(req: Request): Record<string, string> {
  return {
    ...corsHeaders(req),
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Content-Type-Options": "nosniff",
    Connection: "keep-alive",
  };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Logs an event without user content (ids/codes only). */
export function logEvent(fn: string, event: string, data: Record<string, string | number | boolean | null | undefined> = {}) {
  console.log(JSON.stringify({ fn, event, ...data }));
}

const runtime = (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime as { waitUntil?: (p: Promise<unknown>) => void } | undefined;

/** Keeps the worker alive for background work after the response is sent/cancelled. */
export function waitUntil(p: Promise<unknown>) {
  const guarded = p.catch((e) => logEvent("runtime", "background_error", { message: String((e as Error)?.message ?? e).slice(0, 120) }));
  if (runtime?.waitUntil) runtime.waitUntil(guarded);
}
