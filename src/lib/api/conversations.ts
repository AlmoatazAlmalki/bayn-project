import { supabase } from "@/integrations/supabase/client";
import type { ChatMessage, ConversationSummary, DocumentInfo, LockStatus } from "@/lib/types";
import { ApiError, callFunction, NETWORK_ERROR } from "./client";

// The generated Database types predate the new tables/RPCs; keep the calls loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function dbError(error: { message?: string; code?: string } | null, fallback: string): ApiError {
  if (!error) return new ApiError(fallback, "unknown", 0);
  if (error.message?.includes("Failed to fetch")) return new ApiError(NETWORK_ERROR, "network", 0);
  if (error.code === "42501") return new ApiError("الجلسة مقفلة أو لا تملك صلاحية عليها.", "forbidden", 403);
  return new ApiError(fallback, error.code ?? "db_error", 500);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toConversation(r: any): ConversationSummary {
  return {
    id: r.id,
    title: r.title,
    summary: r.summary ?? null,
    category: r.category,
    pinned: !!r.pinned,
    archived: !!r.archived,
    locked: !!r.locked,
    unlocked: !!r.unlocked,
    messageCount: r.message_count ?? 0,
    lastSeenAt: r.last_seen_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toMessage(r: any): ChatMessage {
  return {
    id: r.id,
    role: r.role,
    content: r.content ?? "",
    status: r.status ?? "complete",
    createdAt: r.created_at,
    requestId: r.request_id ?? null,
    citations: Array.isArray(r.citations) ? r.citations : [],
    warnings: Array.isArray(r.warnings) ? r.warnings : [],
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    quote: r.quote ?? null,
    errorCode: r.error_code ?? null,
  };
}

export async function listConversations(archived = false): Promise<ConversationSummary[]> {
  const { data, error } = await db.rpc("list_conversations", { p_archived: archived });
  if (error) throw dbError(error, "تعذّر تحميل الجلسات.");
  return (data ?? []).map(toConversation);
}

export async function createConversation(userId: string, title: string, category: string): Promise<string> {
  const { data, error } = await db
    .from("conversations")
    .insert({ user_id: userId, title: title.slice(0, 120) || "جلسة جديدة", category })
    .select("id")
    .single();
  if (error || !data) throw dbError(error, "تعذّر إنشاء الجلسة.");
  return data.id as string;
}

export async function updateConversation(
  id: string,
  patch: Partial<{ title: string; pinned: boolean; archived: boolean; last_seen_at: string }>,
): Promise<void> {
  const { error } = await db.from("conversations").update(patch).eq("id", id);
  if (error) throw dbError(error, "تعذّر تحديث الجلسة.");
}

/** Deletes the conversation, its messages and its uploaded files (server-side, owner + unlocked only). */
export async function deleteConversation(id: string): Promise<void> {
  try {
    await callFunction("documents", { action: "delete_conversation", conversationId: id });
  } catch (e) {
    if (e instanceof ApiError && e.status === 423) throw new ApiError("لا يمكن حذف جلسة مقفلة قبل فتحها.", "locked", 423);
    throw e;
  }
}

export async function fetchMessages(conversationId: string): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from("messages")
    .select("id, role, content, status, citations, warnings, attachments, quote, error_code, request_id, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) throw dbError(error, "تعذّر تحميل الرسائل.");
  return (data ?? []).map(toMessage);
}

export async function fetchDocuments(conversationId: string): Promise<DocumentInfo[]> {
  const { data, error } = await db
    .from("documents")
    .select("id, name, kind, size_bytes, page_count, page_label, status, error, document_pages(page, quality)")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (error) throw dbError(error, "تعذّر تحميل المستندات.");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((d: any) => ({
    id: d.id,
    name: d.name,
    kind: d.kind,
    size: d.size_bytes,
    pageCount: d.page_count,
    pageLabel: d.page_label,
    status: d.status,
    note: d.error,
    unreadablePages: (d.document_pages ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((p: any) => p.quality === "unreadable" || p.quality === "pending")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((p: any) => p.page)
      .sort((a: number, b: number) => a - b),
  }));
}

// ------------------------------------------------------------------ lock
export interface LockResult {
  ok: boolean;
  error?: "invalid_pin" | "blocked" | "no_pin" | "not_found" | "invalid_format" | "weak_pin" | "reauth_required" | "unauthenticated";
  remaining_attempts?: number;
  blocked_until?: string | null;
  expires_at?: string;
}

async function lockRpc(fn: string, args: Record<string, unknown>): Promise<LockResult> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw dbError(error, "تعذّر تنفيذ عملية القفل.");
  return data as LockResult;
}

export async function getLockStatus(): Promise<LockStatus> {
  const { data, error } = await db.rpc("lock_status");
  if (error) throw dbError(error, "تعذّر قراءة إعدادات القفل.");
  return { hasPin: !!data?.has_pin, failedAttempts: data?.failed_attempts ?? 0, blockedUntil: data?.blocked_until ?? null };
}

export const setLockPin = (newPin: string, currentPin?: string) =>
  lockRpc("set_lock_pin", { p_new: newPin, p_current: currentPin ?? null });
export const lockConversation = (id: string) => lockRpc("lock_conversation", { p_conversation: id });
export const unlockConversation = (id: string, pin: string) => lockRpc("unlock_conversation", { p_conversation: id, p_pin: pin, p_minutes: 15 });
export const relockConversation = (id: string) => lockRpc("relock_conversation", { p_conversation: id });
export const removeConversationLock = (id: string, pin: string) => lockRpc("remove_conversation_lock", { p_conversation: id, p_pin: pin });
export async function relockAll(): Promise<void> {
  await db.rpc("relock_all");
}

export function lockErrorMessage(r: LockResult): string {
  switch (r.error) {
    case "invalid_pin":
      return r.remaining_attempts && r.remaining_attempts > 0
        ? `رمز غير صحيح. المحاولات المتبقية قبل الإيقاف المؤقت: ${r.remaining_attempts}.`
        : "رمز غير صحيح.";
    case "blocked":
      return `تم إيقاف المحاولات مؤقتاً بسبب تكرار الرمز الخاطئ${r.blocked_until ? ` حتى ${new Date(r.blocked_until).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}` : ""}.`;
    case "no_pin":
      return "عيّن رمز القفل أولاً.";
    case "invalid_format":
      return "الرمز يجب أن يتكوّن من 6 إلى 12 رقماً.";
    case "weak_pin":
      return "الرمز سهل التخمين (أرقام متكررة أو متسلسلة). اختر رمزاً آخر.";
    case "reauth_required":
      return "لتغيير رمز منسي: سجّل الخروج ثم الدخول من جديد، ثم عيّن رمزاً جديداً خلال 10 دقائق.";
    case "not_found":
      return "الجلسة غير موجودة.";
    default:
      return "تعذّر تنفيذ العملية.";
  }
}

// ------------------------------------------------------------------ legacy (guest) conversations
const LEGACY_KEY = "bain.conversations.v1";
const BATCH = 50;

/** Imports conversations kept in this browser by the previous guest mode, then removes them locally. */
export async function importLegacyConversations(): Promise<{ imported: number; hiddenBefore: number }> {
  const none = { imported: 0, hiddenBefore: 0 };
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LEGACY_KEY);
  } catch {
    return none;
  }
  if (!raw) return none;
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return none;
  }
  if (!Array.isArray(list) || list.length === 0) {
    localStorage.removeItem(LEGACY_KEY);
    return none;
  }
  let remaining = list;
  let imported = 0;
  let hiddenBefore = 0;
  // small batches; what is not imported yet stays in this browser for the next attempt
  while (remaining.length) {
    const batch = remaining.slice(0, BATCH);
    // text only — inline attachment data (base64) is not uploaded; the message notes what was left out
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload = batch.map((c: any) => ({
      id: c.id,
      title: c.title,
      category: c.category,
      riskLevel: c.riskLevel,
      pinned: c.pinned,
      archived: c.archived,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: (Array.isArray(c.messages) ? c.messages : []).map((m: any) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const names = (Array.isArray(m.attachments) ? m.attachments : []).map((a: any) => String(a?.name ?? "")).filter(Boolean);
        const note = names.length ? `\n\n(مرفقات لم تُنقل من الإصدار السابق: ${names.join("، ")})` : "";
        return { role: m.role, content: `${String(m.content ?? "")}${note}`.trim(), createdAt: m.createdAt };
      }),
    }));
    const { data, error } = await db.rpc("import_legacy_conversations", { p_payload: payload });
    if (error || !data?.ok) throw dbError(error, "تعذّر نقل الجلسات المحفوظة في المتصفح.");
    imported += Number(data.imported ?? 0);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    hiddenBefore += batch.filter((c: any) => c?.locked).length;
    remaining = remaining.slice(BATCH);
    if (remaining.length) localStorage.setItem(LEGACY_KEY, JSON.stringify(remaining));
    else localStorage.removeItem(LEGACY_KEY);
  }
  return { imported, hiddenBefore };
}
