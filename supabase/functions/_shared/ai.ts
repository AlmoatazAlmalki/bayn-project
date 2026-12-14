// OpenAI-compatible chat-completions client. Defaults to the Lovable AI Gateway;
// any compatible provider can be used through environment variables:
//   AI_BASE_URL     (default https://ai.gateway.lovable.dev/v1)
//   AI_API_KEY      (falls back to LOVABLE_API_KEY)
//   AI_CHAT_MODEL   (default google/gemini-2.5-flash)
//   AI_FAST_MODEL   (default google/gemini-2.5-flash-lite)  — titles, translation
//   AI_VISION_MODEL (default google/gemini-2.5-flash)       — OCR
// Prompts and replies are never logged.

export type AiErrorCode = "not_configured" | "unauthorized" | "credits" | "rate_limited" | "timeout" | "upstream" | "bad_response";

export class AiError extends Error {
  constructor(public code: AiErrorCode, public upstreamStatus = 0) {
    super(code);
  }
}

export const AI_ERROR_MESSAGES: Record<AiErrorCode, { status: number; message: string }> = {
  not_configured: { status: 503, message: "خدمة الذكاء الاصطناعي غير مهيّأة على الخادم." },
  unauthorized: { status: 503, message: "تعذّر التحقق من مفتاح خدمة الذكاء الاصطناعي على الخادم." },
  credits: { status: 402, message: "نفد رصيد خدمة الذكاء الاصطناعي. تواصل مع مسؤول المنصة." },
  rate_limited: { status: 429, message: "خدمة الذكاء الاصطناعي مشغولة حالياً. حاول بعد قليل." },
  timeout: { status: 504, message: "استغرقت خدمة الذكاء الاصطناعي وقتاً أطول من المعتاد. أعد المحاولة." },
  upstream: { status: 502, message: "تعذّر الاتصال بخدمة الذكاء الاصطناعي. أعد المحاولة." },
  bad_response: { status: 502, message: "وصل رد غير صالح من خدمة الذكاء الاصطناعي." },
};

export function aiConfig() {
  return {
    baseUrl: (Deno.env.get("AI_BASE_URL") ?? "https://ai.gateway.lovable.dev/v1").replace(/\/+$/, ""),
    apiKey: Deno.env.get("AI_API_KEY") ?? Deno.env.get("LOVABLE_API_KEY") ?? "",
    chatModel: Deno.env.get("AI_CHAT_MODEL") ?? "google/gemini-2.5-flash",
    fastModel: Deno.env.get("AI_FAST_MODEL") ?? "google/gemini-2.5-flash-lite",
    visionModel: Deno.env.get("AI_VISION_MODEL") ?? "google/gemini-2.5-flash",
  };
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: unknown };

function mapStatus(status: number): AiErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 402) return "credits";
  if (status === 429) return "rate_limited";
  if (status === 408 || status === 504) return "timeout";
  return "upstream";
}

async function post(body: Record<string, unknown>, signal: AbortSignal | undefined, timeoutMs: number, streaming = false): Promise<Response> {
  const cfg = aiConfig();
  if (!cfg.apiKey) throw new AiError("not_configured");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort("timeout"), timeoutMs);
  const onAbort = () => ctrl.abort(signal?.reason ?? "aborted");
  signal?.addEventListener("abort", onAbort);
  let keepLinked = false;
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new AiError(mapStatus(res.status), res.status);
    }
    // For streams the caller's signal must keep aborting the body after the headers arrive.
    keepLinked = streaming;
    return res;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (ctrl.signal.reason === "timeout") throw new AiError("timeout");
    if (signal?.aborted) throw e; // caller cancelled
    throw new AiError("upstream");
  } finally {
    clearTimeout(timer);
    if (!keepLinked) signal?.removeEventListener("abort", onAbort);
  }
}

/** Opens a streaming completion. The connect timeout covers the time to first byte only. */
export async function openChatStream(messages: ChatMessage[], opts: { model?: string; signal?: AbortSignal; temperature?: number } = {}) {
  const res = await post(
    { model: opts.model ?? aiConfig().chatModel, stream: true, temperature: opts.temperature ?? 0.2, messages },
    opts.signal,
    30_000,
    true,
  );
  if (!res.body) throw new AiError("bad_response");
  return res.body;
}

export async function complete(messages: ChatMessage[], opts: { model?: string; signal?: AbortSignal; timeoutMs?: number; temperature?: number } = {}): Promise<string> {
  const res = await post(
    { model: opts.model ?? aiConfig().chatModel, temperature: opts.temperature ?? 0.1, messages },
    opts.signal,
    opts.timeoutMs ?? 45_000,
  );
  const data = await res.json().catch(() => null);
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new AiError("bad_response");
  return text.trim();
}

/** Yields text deltas from an OpenAI-style SSE body. */
export async function* readDeltas(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const onAbort = () => reader.cancel(signal?.reason).catch(() => {});
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) !== -1) {
        let line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        if (data === "[DONE]") return;
        try {
          const parsed = JSON.parse(data);
          if (parsed?.error) throw new AiError("upstream");
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta) yield delta;
        } catch (e) {
          if (e instanceof AiError) throw e;
          // complete line that is not valid JSON (keep-alive/comment): ignore
        }
      }
    }
    if (signal?.aborted) throw new Error("aborted");
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}
