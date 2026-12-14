import type { AnswerWarning, ChatMessage, Citation, QuotedRef } from "@/lib/types";
import { createSSEParser } from "@/lib/sse";
import { ApiError, authHeaders, callFunction, FUNCTIONS_URL, NETWORK_ERROR, toApiError } from "./client";
import { toMessage } from "./conversations";

export interface ChatRequest {
  conversationId: string;
  requestId: string;
  content: string;
  attachmentIds?: string[];
  quote?: QuotedRef | null;
}

export interface ChatHandlers {
  /** Server accepted and stored the question (or replayed a finished answer). */
  onAccepted: (userMessage: ChatMessage, assistantMessageId: string, retrieval: { sources: number; documents: number }) => void;
  onDelta: (text: string) => void;
  onDone: (final: { content: string; citations: Citation[]; warnings: AnswerWarning[] }) => void;
  onReplay: (userMessage: ChatMessage, assistantMessage: ChatMessage) => void;
  /** Failure after the question was stored: the assistant bubble shows the error and a retry button. */
  onFailedAfterAccept: (error: ApiError, info: { userMessage?: ChatMessage; assistantMessageId?: string }) => void;
}

/**
 * Streams an answer. Rejects with ApiError only when the question was NOT stored
 * (validation, lock, quota, network before acceptance) so the composer can keep the text.
 * An AbortError is thrown when the caller aborts.
 */
export async function streamChat(req: ChatRequest, h: ChatHandlers, signal: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${FUNCTIONS_URL}/legal-advisor`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(req),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError" || e instanceof ApiError) throw e;
    throw new ApiError(NETWORK_ERROR, "network", 0);
  }

  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/event-stream")) {
    if (res.ok) {
      const data = await res.json();
      if (data?.type === "replay") {
        h.onReplay(toMessage(data.userMessage), toMessage(data.assistantMessage));
        return;
      }
      throw new ApiError("رد غير متوقع من الخادم.", "bad_response", res.status);
    }
    const err = await toApiError(res);
    if (err.data.userMessage) {
      h.onFailedAfterAccept(err, {
        userMessage: toMessage(err.data.userMessage),
        assistantMessageId: err.data.assistantMessageId as string | undefined,
      });
      return;
    }
    throw err;
  }

  let accepted = false;
  let finished = false;
  const parser = createSSEParser((ev) => {
    if (ev.type === "meta") {
      accepted = true;
      h.onAccepted(toMessage(ev.userMessage), String(ev.assistantMessageId), {
        sources: Array.isArray(ev.sources) ? ev.sources.length : 0,
        documents: Array.isArray(ev.documents) ? ev.documents.length : 0,
      });
    } else if (ev.type === "delta") {
      h.onDelta(String(ev.text ?? ""));
    } else if (ev.type === "done") {
      finished = true;
      h.onDone({
        content: String(ev.content ?? ""),
        citations: (ev.citations as Citation[]) ?? [],
        warnings: (ev.warnings as AnswerWarning[]) ?? [],
      });
    } else if (ev.type === "error") {
      finished = true;
      h.onFailedAfterAccept(new ApiError(String(ev.message ?? "تعذّر إكمال الرد."), String(ev.code ?? "upstream"), 502), {});
    }
  });

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    if (!accepted) throw new ApiError(NETWORK_ERROR, "network", 0);
    h.onFailedAfterAccept(new ApiError("انقطع الاتصال أثناء استلام الرد. يمكنك إعادة المحاولة.", "network", 0), {});
    return;
  }
  if (!finished) {
    if (!accepted) throw new ApiError(NETWORK_ERROR, "network", 0);
    h.onFailedAfterAccept(new ApiError("انقطع الاتصال قبل اكتمال الرد. يمكنك إعادة المحاولة.", "network", 0), {});
  }
}

/** Asks the server to stop an in-flight answer (best effort). */
export function cancelChat(conversationId: string, requestId: string): Promise<unknown> {
  return callFunction("legal-advisor", { action: "cancel", conversationId, requestId }).catch(() => null);
}

export async function translateText(text: string, target: string): Promise<string> {
  const r = await callFunction<{ translated: string }>("translate-text", { text, target });
  return r.translated;
}

export async function streamCompare(
  conversationA: string,
  conversationB: string,
  onDelta: (t: string) => void,
  signal: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${FUNCTIONS_URL}/compare-cases`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ conversationA, conversationB }),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError" || e instanceof ApiError) throw e;
    throw new ApiError(NETWORK_ERROR, "network", 0);
  }
  if (!res.ok) throw await toApiError(res);
  let failure: ApiError | null = null;
  const parser = createSSEParser((ev) => {
    if (ev.type === "delta") onDelta(String(ev.text ?? ""));
    if (ev.type === "error") failure = new ApiError(String(ev.message), String(ev.code), 502);
  });
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  if (failure) throw failure;
}
