// بَين — legal advisor chat (streaming, server-side history, verified citations).
//
// POST { conversationId, requestId, content, attachmentIds?, quote? }
//   → text/event-stream of JSON events:
//       {type:"meta", userMessage, assistantMessageId, sources, documents}
//       {type:"delta", text}
//       {type:"done", content, citations, warnings}
//       {type:"error", code, message}
//   → or JSON {type:"replay", userMessage, assistantMessage} when the same requestId
//     already has a completed reply (retries never duplicate messages).
import { conversationAccess, requireUser } from "../_shared/auth.ts";
import { fail, json, logEvent, preflight, sseHeaders, UUID_RE, waitUntil } from "../_shared/http.ts";
import { AI_ERROR_MESSAGES, AiError, aiConfig, complete, openChatStream, readDeltas, type ChatMessage } from "../_shared/ai.ts";
import { consumeQuota, QUOTA_MESSAGE } from "../_shared/quota.ts";
import { buildSearchQuery, contentTokens } from "../_shared/arabic.ts";
import { verifyAnswer, type LegalContextItem } from "../_shared/citations.ts";
import { selectDocumentContext, type StoredDocument } from "../_shared/documentContext.ts";
import { buildContextMessage, buildSystemPrompt } from "../_shared/prompt.ts";

const MAX_CONTENT = 4000;
const MAX_ATTACHMENTS = 4;
const HISTORY_LIMIT = 16;
const IDLE_TIMEOUT_MS = 45_000;
const MAX_ANSWER_CHARS = 24_000;
const JURISDICTION = Deno.env.get("LEGAL_JURISDICTION_LABEL") ??
  "الأنظمة واللوائح العسكرية في المملكة العربية السعودية (بحسب المصادر المستوردة في قاعدة المعرفة)";

const MESSAGE_COLUMNS = "id, role, content, status, citations, warnings, attachments, quote, error_code, request_id, created_at";

const stripTags = (s: string) => s.replace(/\[(?:S\d{1,2}|D\d{1,2}(?::\d{1,4})?)\]/g, "");

function relevantLegal(rows: Array<Record<string, unknown>>, query: string): Array<Record<string, unknown>> {
  const q = [...new Set(query.split(" ").filter(Boolean))];
  if (q.length === 0) return [];
  const need = Math.min(2, q.length);
  return rows.filter((r) => {
    const toks = contentTokens(`${r.heading ?? ""} ${r.article_ref ?? ""} ${r.content ?? ""}`);
    let hits = 0;
    for (const t of q) {
      const stem = t.length > 4 ? t.slice(0, t.length - 1) : t;
      if (toks.some((x) => x.startsWith(stem))) hits++;
    }
    return hits >= need;
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "طريقة غير مدعومة.");

  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { admin, userId } = auth;

  if (Number(req.headers.get("content-length") ?? 0) > 64_000) {
    return fail(req, 413, "too_large", "حجم الطلب كبير جداً.");
  }
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail(req, 400, "bad_request", "طلب غير صالح.");
  }

  const conversationId = String(body.conversationId ?? "");
  const requestId = String(body.requestId ?? "");

  // Explicit "stop generating": marks the in-flight reply cancelled; the generating
  // instance polls this flag (client disconnects are not always propagated).
  if (body.action === "cancel") {
    if (!UUID_RE.test(conversationId) || !UUID_RE.test(requestId)) return fail(req, 400, "bad_request", "طلب غير صالح.");
    const { error } = await admin.from("messages")
      .update({ status: "cancelled", error_code: "cancelled" })
      .eq("conversation_id", conversationId)
      .eq("request_id", requestId)
      .eq("user_id", userId)
      .eq("role", "assistant")
      .eq("status", "streaming");
    if (error) return fail(req, 503, "db_unavailable", "تعذّر إيقاف التوليد.");
    return json(req, { ok: true });
  }
  const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.map(String) : [];
  let content = typeof body.content === "string" ? body.content.trim() : "";
  const quoteIn = body.quote as { excerpt?: unknown; role?: unknown } | undefined;
  const quote = quoteIn && typeof quoteIn.excerpt === "string"
    ? { excerpt: quoteIn.excerpt.slice(0, 300), role: quoteIn.role === "user" ? "user" : "assistant" }
    : null;

  if (!UUID_RE.test(conversationId) || !UUID_RE.test(requestId)) return fail(req, 400, "bad_request", "طلب غير صالح.");
  if (attachmentIds.length > MAX_ATTACHMENTS || attachmentIds.some((id) => !UUID_RE.test(id))) {
    return fail(req, 400, "bad_attachments", "مرفقات غير صالحة.");
  }
  if (!content && attachmentIds.length) content = "حلّل المستند المرفق ولخّص أهم ما فيه من الناحية القانونية.";
  if (!content) return fail(req, 400, "empty", "اكتب سؤالك أولاً.");
  if (content.length > MAX_CONTENT) return fail(req, 400, "too_long", `السؤال أطول من الحد المسموح (${MAX_CONTENT} حرف).`);

  const access = await conversationAccess(auth, conversationId);
  if (access === "not_found") return fail(req, 404, "not_found", "الجلسة غير موجودة.");
  if (access === "locked") return fail(req, 423, "locked", "الجلسة مقفلة. افتحها برمز القفل أولاً.");
  if (access === "error") return fail(req, 503, "db_unavailable", "تعذّر الوصول إلى قاعدة البيانات. حاول لاحقاً.");

  // ---------------------------------------------------------------- idempotency
  const { data: existing, error: exErr } = await admin
    .from("messages")
    .select(MESSAGE_COLUMNS + ", updated_at")
    .eq("conversation_id", conversationId)
    .eq("request_id", requestId);
  if (exErr) return fail(req, 503, "db_unavailable", "تعذّر الوصول إلى قاعدة البيانات. حاول لاحقاً.");
  let userMsg = existing?.find((m) => m.role === "user") ?? null;
  const prevAssistant = existing?.find((m) => m.role === "assistant") ?? null;
  if (prevAssistant?.status === "complete" && userMsg) {
    return json(req, { type: "replay", userMessage: userMsg, assistantMessage: prevAssistant });
  }
  if (prevAssistant?.status === "streaming" && Date.now() - Date.parse(String(prevAssistant.updated_at)) < 90_000) {
    return fail(req, 409, "in_progress", "ما زال الرد السابق قيد التوليد.");
  }

  const quota = await consumeQuota(admin, userId, "chat");
  if (quota === "exceeded") return fail(req, 429, "quota", QUOTA_MESSAGE);
  if (quota === "error") return fail(req, 503, "db_unavailable", "تعذّر التحقق من حدود الاستخدام. حاول لاحقاً.");

  // ---------------------------------------------------------------- attachments
  let attachmentMeta: Array<{ documentId: string; name: string; kind: string }> = [];
  if (attachmentIds.length) {
    const { data: docs, error } = await admin
      .from("documents")
      .select("id, name, kind, status")
      .in("id", attachmentIds)
      .eq("user_id", userId)
      .eq("conversation_id", conversationId);
    if (error) return fail(req, 503, "db_unavailable", "تعذّر الوصول إلى قاعدة البيانات.");
    if (!docs || docs.length !== attachmentIds.length) return fail(req, 400, "bad_attachments", "بعض المرفقات غير موجودة في هذه الجلسة.");
    attachmentMeta = docs.map((d) => ({ documentId: d.id, name: d.name, kind: d.kind }));
  }

  // ---------------------------------------------------------------- persist the user message
  if (!userMsg) {
    const { data, error } = await admin
      .from("messages")
      .insert({
        conversation_id: conversationId,
        user_id: userId,
        role: "user",
        content,
        request_id: requestId,
        attachments: attachmentMeta,
        quote,
      })
      .select(MESSAGE_COLUMNS)
      .single();
    if (error?.code === "23505") {
      return fail(req, 409, "in_progress", "تم استلام هذه الرسالة مسبقاً.");
    }
    if (error || !data) return fail(req, 503, "db_unavailable", "تعذّر حفظ الرسالة. حاول لاحقاً.");
    userMsg = data;
  } else {
    content = userMsg.content; // a retry always re-answers the stored question
  }

  // ---------------------------------------------------------------- history (server-side, this conversation only)
  const { data: histRows } = await admin
    .from("messages")
    .select("role, content, quote, status, request_id")
    .eq("conversation_id", conversationId)
    .lt("created_at", userMsg.created_at)
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT * 2);
  // Only answered turns: failed/cancelled replies and the questions they belong to are not replayed.
  const answered = new Set((histRows ?? []).filter((m) => m.role === "assistant" && m.status === "complete" && m.request_id).map((m) => m.request_id));
  const history = (histRows ?? [])
    .filter((m) => m.status === "complete" && (!m.request_id || answered.has(m.request_id)))
    .slice(0, HISTORY_LIMIT)
    .reverse();
  const prevUser = [...history].reverse().find((m) => m.role === "user")?.content ?? "";

  // ---------------------------------------------------------------- legal retrieval
  const searchQuery = buildSearchQuery(content, prevUser.slice(0, 300));
  let legal: LegalContextItem[] = [];
  if (searchQuery) {
    const { data: rows, error } = await admin.rpc("search_legal", { p_query: searchQuery, p_limit: 10 });
    if (error) logEvent("legal-advisor", "search_failed", { code: error.code });
    legal = relevantLegal(rows ?? [], buildSearchQuery(content)).slice(0, 6).map((r, i) => ({
      tag: `S${i + 1}`,
      chunkId: String(r.chunk_id),
      sourceId: String(r.source_id),
      sourceTitle: String(r.source_title),
      sourceUrl: String(r.source_url),
      issuer: (r.issuer as string) ?? null,
      issuedOn: (r.issued_on as string) ?? null,
      versionLabel: (r.version_label as string) ?? null,
      retrievedAt: (r.retrieved_at as string) ?? null,
      articleRef: (r.article_ref as string) ?? null,
      heading: (r.heading as string) ?? null,
      content: String(r.content).slice(0, 3000),
    }));
  }
  const { count: kbSize } = await admin.from("legal_sources").select("id", { count: "exact", head: true }).eq("status", "active");

  // ---------------------------------------------------------------- uploaded documents in this conversation
  const { data: docRows } = await admin
    .from("documents")
    .select("id, name, page_count, page_label, created_at")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .in("status", ["ready", "partial"])
    .order("created_at", { ascending: false })
    .limit(6);
  const orderedDocs = [...(docRows ?? [])].sort(
    (a, b) => Number(attachmentIds.includes(b.id)) - Number(attachmentIds.includes(a.id)),
  ).slice(0, 4);
  let stored: StoredDocument[] = [];
  if (orderedDocs.length) {
    const { data: pages } = await admin
      .from("document_pages")
      .select("document_id, page, text, quality")
      .in("document_id", orderedDocs.map((d) => d.id))
      .order("page");
    stored = orderedDocs.map((d) => ({
      documentId: d.id,
      name: d.name,
      pageLabel: d.page_label as "page" | "section",
      pageCount: d.page_count,
      pages: (pages ?? []).filter((p) => p.document_id === d.id).map((p) => ({ page: p.page, text: p.text, quality: p.quality })),
    }));
  }
  const docContext = selectDocumentContext(content, stored);

  // ---------------------------------------------------------------- model input
  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemPrompt({ jurisdictionLabel: JURISDICTION, knowledgeBaseSize: kbSize ?? 0 }) },
    ...history.map((m) => ({
      role: m.role as "user" | "assistant",
      content: (m.quote?.excerpt ? `> ${m.quote.excerpt}\n\n` : "") + stripTags(m.content).slice(0, MAX_CONTENT),
    })),
    {
      role: "user",
      content: `${buildContextMessage(legal, docContext)}\n\n# سؤال المستخدم\n${quote ? `> ${quote.excerpt}\n\n` : ""}${content}`,
    },
  ];

  // ---------------------------------------------------------------- assistant placeholder
  let assistantId: string;
  if (prevAssistant) {
    assistantId = prevAssistant.id;
    await admin.from("messages")
      .update({ status: "streaming", content: "", citations: [], warnings: [], error_code: null })
      .eq("id", assistantId);
  } else {
    const { data, error } = await admin
      .from("messages")
      .insert({ conversation_id: conversationId, user_id: userId, role: "assistant", status: "streaming", request_id: requestId })
      .select("id")
      .single();
    if (error || !data) return fail(req, 503, "db_unavailable", "تعذّر حفظ الرد. حاول لاحقاً.");
    assistantId = data.id;
  }

  const upstreamCtrl = new AbortController();
  const onClientAbort = () => upstreamCtrl.abort("client");
  req.signal.addEventListener("abort", onClientAbort);

  let upstream: ReadableStream<Uint8Array>;
  try {
    upstream = await openChatStream(messages, { signal: upstreamCtrl.signal });
  } catch (e) {
    req.signal.removeEventListener("abort", onClientAbort);
    const code = e instanceof AiError ? e.code : "upstream";
    await admin.from("messages").update({ status: "error", error_code: code }).eq("id", assistantId);
    logEvent("legal-advisor", "ai_error", { code, upstream: e instanceof AiError ? e.upstreamStatus : 0 });
    const m = AI_ERROR_MESSAGES[code as keyof typeof AI_ERROR_MESSAGES] ?? AI_ERROR_MESSAGES.upstream;
    return fail(req, m.status, code, m.message, { userMessage: userMsg, assistantMessageId: assistantId });
  }

  let full = "";
  let finalized = false;
  const finalize = async (status: "complete" | "cancelled" | "error", errorCode: string | null) => {
    if (finalized) return null;
    finalized = true;
    const verified = verifyAnswer(full, legal, docContext);
    let q = admin.from("messages").update({
      content: verified.content,
      status,
      citations: verified.citations,
      warnings: verified.warnings,
      error_code: errorCode,
    }).eq("id", assistantId);
    // never turn a reply the user stopped back into "complete"/"error"
    if (status !== "cancelled") q = q.eq("status", "streaming");
    const { data: updated } = await q.select("id");
    if (status !== "cancelled" && (updated ?? []).length === 0) {
      // stopped by the user at the last moment: keep "cancelled" but save what was generated
      await admin.from("messages").update({ content: verified.content, citations: verified.citations, warnings: verified.warnings }).eq("id", assistantId);
    }
    if (status === "complete") {
      waitUntil(afterFirstReply(conversationId, content, verified.content));
    }
    return verified;
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (obj: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          open = false;
        }
      };
      send({
        type: "meta",
        userMessage: userMsg,
        assistantMessageId: assistantId,
        sources: legal.map((l) => ({ tag: l.tag, sourceTitle: l.sourceTitle, articleRef: l.articleRef })),
        documents: docContext.map((d) => ({
          index: d.index,
          name: d.name,
          includedPages: d.includedPages.map((p) => p.page),
          unreadablePages: d.unreadablePages,
        })),
      });

      let idle = setTimeout(() => upstreamCtrl.abort("timeout"), IDLE_TIMEOUT_MS);
      const cancelPoll = setInterval(async () => {
        const { data } = await admin.from("messages").select("status").eq("id", assistantId).maybeSingle();
        if (data?.status === "cancelled") upstreamCtrl.abort("client");
      }, 2000);
      try {
        for await (const delta of readDeltas(upstream, upstreamCtrl.signal)) {
          clearTimeout(idle);
          idle = setTimeout(() => upstreamCtrl.abort("timeout"), IDLE_TIMEOUT_MS);
          full += delta;
          send({ type: "delta", text: delta });
          if (full.length > MAX_ANSWER_CHARS) break;
        }
        clearTimeout(idle);
        if (!full.trim()) {
          await finalize("error", "empty");
          send({ type: "error", code: "empty", message: "لم يصل رد من خدمة الذكاء الاصطناعي. أعد المحاولة." });
        } else {
          const v = await finalize("complete", null);
          send({ type: "done", content: v?.content, citations: v?.citations, warnings: v?.warnings });
        }
      } catch (e) {
        clearTimeout(idle);
        const reason = upstreamCtrl.signal.reason;
        if (reason === "client" || req.signal.aborted) {
          waitUntil(finalize("cancelled", "cancelled"));
        } else {
          const code = reason === "timeout" ? "timeout" : e instanceof AiError ? e.code : "upstream";
          await finalize("error", code);
          logEvent("legal-advisor", "stream_error", { code });
          const m = AI_ERROR_MESSAGES[code as keyof typeof AI_ERROR_MESSAGES] ?? AI_ERROR_MESSAGES.upstream;
          send({ type: "error", code, message: m.message });
        }
      } finally {
        clearInterval(cancelPoll);
        req.signal.removeEventListener("abort", onClientAbort);
        open = false;
        try {
          controller.close();
        } catch { /* already closed */ }
      }
    },
    cancel() {
      upstreamCtrl.abort("client");
    },
  });

  logEvent("legal-advisor", "stream_start", { legal: legal.length, docs: docContext.length });
  return new Response(stream, { headers: sseHeaders(req) });

  // ---------------------------------------------------------------- background: title + preview
  async function afterFirstReply(cid: string, question: string, answer: string) {
    const { data: conv } = await admin.from("conversations").select("auto_titled, summary").eq("id", cid).maybeSingle();
    if (!conv) return;
    const patch: Record<string, unknown> = {};
    if (!conv.summary) {
      patch.summary = stripTags(answer).replace(/[#*>`_-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
    }
    if (!conv.auto_titled) {
      try {
        let title = await complete(
          [
            { role: "system", content: "اقترح عنواناً عربياً قصيراً (٣-٦ كلمات) يصف موضوع السؤال. أعد العنوان فقط بلا علامات تنصيص أو نقطة." },
            { role: "user", content: question.slice(0, 1500) },
          ],
          { model: aiConfig().fastModel, timeoutMs: 15_000 },
        );
        title = title.replace(/^["'«»]+|["'«».\s]+$/g, "").split("\n")[0].slice(0, 60);
        if (title.length >= 3) patch.title = title;
      } catch { /* keep the default title */ }
      patch.auto_titled = true;
    }
    patch.updated_at = new Date().toISOString();
    await admin.from("conversations").update(patch).eq("id", cid);
  }
});
