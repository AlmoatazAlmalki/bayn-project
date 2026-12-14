// End-to-end API checks against the LOCAL Supabase stack + LOCAL AI stub.
//   1. npx supabase start
//   2. node scripts/dev/ai-stub.mjs
//   3. npx supabase functions serve --env-file supabase/functions/.env.local
//   4. node scripts/dev/e2e-api.mjs
// Creates throwaway users and an obviously synthetic legal source, then removes them.
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const status = JSON.parse(execSync("npx -y supabase@latest status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const URL = status.API_URL;
const ANON = status.ANON_KEY;
const SERVICE = status.SERVICE_ROLE_KEY;
const FN = `${URL}/functions/v1`;
const STUB = process.env.AI_STUB_URL ?? "http://127.0.0.1:58399";

const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
let passed = 0;
let failed = 0;
const results = [];
function check(name, cond, detail = "") {
  if (cond) passed++;
  else failed++;
  results.push(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  → ${detail}` : ""}`);
}

async function makeUser(tag) {
  const email = `${tag}-${Date.now()}@e2e.local`;
  const password = `Pw-${crypto.randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient(URL, ANON, { auth: { persistSession: false } });
  const { data: s, error: e2 } = await client.auth.signInWithPassword({ email, password });
  if (e2) throw e2;
  return { id: data.user.id, token: s.session.access_token, client, email, password };
}

function headers(token, json = true) {
  return { Authorization: `Bearer ${token}`, apikey: ANON, ...(json ? { "Content-Type": "application/json" } : {}) };
}

async function chat(user, body, { abortAfterDelta = false } = {}) {
  const ctrl = new AbortController();
  const res = await fetch(`${FN}/legal-advisor`, { method: "POST", headers: headers(user.token), body: JSON.stringify(body), signal: ctrl.signal });
  if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  const events = [];
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) !== -1) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = block.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        const ev = JSON.parse(line.slice(5));
        events.push(ev);
        if (abortAfterDelta && ev.type === "delta") {
          ctrl.abort();
          throw new Error("aborted-by-test");
        }
      }
    }
  } catch (e) {
    if (String(e.message) !== "aborted-by-test" && e.name !== "AbortError") throw e;
  }
  return { status: res.status, events, done: events.find((e) => e.type === "done"), error: events.find((e) => e.type === "error"), meta: events.find((e) => e.type === "meta") };
}

async function upload(user, conversationId, bytes, name, type = "application/octet-stream") {
  const fd = new FormData();
  fd.append("conversationId", conversationId);
  fd.append("file", new Blob([bytes], { type }), name);
  const res = await fetch(`${FN}/documents`, { method: "POST", headers: headers(user.token, false), body: fd });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function docAction(user, body) {
  const res = await fetch(`${FN}/documents`, { method: "POST", headers: headers(user.token), body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function makePdf(pageTexts) {
  // Minimal valid PDF; an empty string produces a page without a text layer (like a scan).
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pagesId = objs.length + 1 + pageTexts.length * 2;
  const kids = [];
  for (const t of pageTexts) {
    const stream = t ? `BT /F1 12 Tf 50 750 Td (${t}) Tj ET` : "";
    const c = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${c} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`));
  }
  add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const PNG_1PX = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const pngDataUrl = `data:image/png;base64,${btoa(String.fromCharCode(...PNG_1PX))}`;

let alice, bob, sourceId;
try {
  alice = await makeUser("alice");
  bob = await makeUser("bob");

  // ---------------------------------------------------------------- unauthenticated access
  for (const fn of ["legal-advisor", "documents", "stt-transcribe", "translate-text", "compare-cases", "regulations-list", "ocr-image", "auto-title"]) {
    const r = await fetch(`${FN}/${fn}`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" }, body: "{}" });
    check(`${fn}: anonymous (anon key) request is rejected with 401`, r.status === 401, `status ${r.status}`);
  }

  // ---------------------------------------------------------------- synthetic legal source (test only)
  const { data: src } = await admin.from("legal_sources").insert({
    slug: `e2e-fixture-${Date.now()}`,
    title: "نظام تجريبي للاختبار (نص مُختلق)",
    jurisdiction: "TEST",
    source_url: "https://example.test/fixture",
    retrieved_at: new Date().toISOString(),
    content_sha256: "test",
    notes: "E2E fixture — not a real regulation",
  }).select("id").single();
  sourceId = src.id;
  await admin.from("legal_chunks").insert([
    { source_id: sourceId, ordinal: 1, article_ref: "المادة 3", content: "يُمنح الموظف التجريبي إجازة اضطرارية تجريبية مدتها خمسة أيام في السنة." },
    { source_id: sourceId, ordinal: 2, article_ref: "المادة 4", content: "يُعاقب على الغياب التجريبي دون عذر بخصم تجريبي." },
  ]);

  // ---------------------------------------------------------------- conversation
  const { data: conv, error: convErr } = await alice.client.from("conversations").insert({ user_id: alice.id, title: "جلسة اختبار" }).select("id").single();
  check("owner can create a conversation through RLS", !convErr && conv?.id, convErr?.message);
  const cid = conv.id;

  // ---------------------------------------------------------------- chat with a source
  const req1 = crypto.randomUUID();
  const r1 = await chat(alice, { conversationId: cid, requestId: req1, content: "كم مدة الإجازة الاضطرارية للموظف؟" });
  check("chat streams meta → delta → done", r1.meta && r1.events.some((e) => e.type === "delta") && r1.done, JSON.stringify(r1.json ?? r1.error));
  check("answer is backed by a retrieved source [S1]", r1.done?.citations?.some((c) => c.kind === "legal" && c.tag === "S1" && c.articleRef === "المادة 3"));
  check("source metadata (title + URL) comes from the database", r1.done?.citations?.[0]?.sourceUrl === "https://example.test/fixture");
  const { data: m1 } = await alice.client.from("messages").select("role, status").eq("conversation_id", cid);
  check("user + assistant messages are persisted server-side", m1?.length === 2 && m1.every((m) => m.status === "complete"), JSON.stringify(m1));

  // idempotent retry
  const r1b = await chat(alice, { conversationId: cid, requestId: req1, content: "كم مدة الإجازة الاضطرارية للموظف؟" });
  const { count: afterRetry } = await alice.client.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", cid);
  check("retrying the same requestId replays without duplicating messages", r1b.json?.type === "replay" && afterRetry === 2, `count=${afterRetry}`);

  // follow-up keeps context
  const r2 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "وهل تُحتسب من الرصيد السنوي؟" });
  const lastReq = await (await fetch(`${STUB}/__last`)).json();
  const roles = lastReq.messages.map((m) => m.role);
  check("follow-up sends prior turns from the server-side history", r2.done && roles.join(",") === "system,user,assistant,user", roles.join(","));

  // no source available
  const r3 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "ما إجراءات تسجيل براءة اختراع تقنية؟" });
  check("question without sources is flagged no_legal_sources", r3.done?.warnings?.[0]?.type === "no_legal_sources", JSON.stringify(r3.done?.warnings));

  // fabricated citations are stripped
  const r4 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "الإجازة الاضطرارية STUB_FAKE_CITE" });
  const w4 = (r4.done?.warnings ?? []).map((w) => w.type);
  check("citation to a block never provided is removed", r4.done && !r4.done.content.includes("[S9]") && w4.includes("invalid_citation"));
  check("unverified article number is flagged", w4.includes("unverified_article"));
  check("unknown link is removed from the saved answer", !r4.done?.content.includes("fake.example.com") && w4.includes("removed_url"));

  // provider failures + retry without duplicates
  const r5 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "سؤال STUB_429" });
  check("provider 429 → HTTP 429 with code rate_limited", r5.status === 429 && r5.json?.code === "rate_limited", JSON.stringify(r5));
  const r6 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "سؤال STUB_402" });
  check("provider 402 → HTTP 402 with code credits", r6.status === 402 && r6.json?.code === "credits");
  await fetch(`${STUB}/__mode`, { method: "POST", body: JSON.stringify({ chat: "fail" }) });
  const reqFail = crypto.randomUUID();
  const r7 = await chat(alice, { conversationId: cid, requestId: reqFail, content: "ما عقوبة الغياب التجريبي؟" });
  check("provider outage → HTTP 502, user message kept", r7.status === 502 && r7.json?.userMessage?.id);
  await fetch(`${STUB}/__mode`, { method: "POST", body: JSON.stringify({ chat: "ok" }) });
  const r8 = await chat(alice, { conversationId: cid, requestId: reqFail, content: "ما عقوبة الغياب التجريبي؟" });
  const { data: failRows } = await admin.from("messages").select("role, status").eq("request_id", reqFail);
  check("retry after failure regenerates into the same rows (1 user + 1 assistant)", r8.done && failRows.length === 2 && failRows.every((m) => m.status === "complete"), JSON.stringify(failRows));
  const lastAfterRetry = await (await fetch(`${STUB}/__last`)).json();
  check("errored replies are never replayed to the model as history", !JSON.stringify(lastAfterRetry.messages).includes("STUB_429"));

  // cancel mid-stream
  const reqCancel = crypto.randomUUID();
  await chat(alice, { conversationId: cid, requestId: reqCancel, content: "اشرح الإجازة STUB_STALL" }, { abortAfterDelta: true });
  const cancelRes = await fetch(`${FN}/legal-advisor`, { method: "POST", headers: headers(alice.token), body: JSON.stringify({ action: "cancel", conversationId: cid, requestId: reqCancel }) });
  await new Promise((r) => setTimeout(r, 4000));
  const { data: cancelRow } = await admin.from("messages").select("status, content").eq("request_id", reqCancel).eq("role", "assistant").single();
  check("stop generating marks the reply cancelled and keeps the partial text", cancelRes.status === 200 && cancelRow?.status === "cancelled" && cancelRow.content.length > 0, JSON.stringify(cancelRow));
  const reqBobCancel = await fetch(`${FN}/legal-advisor`, { method: "POST", headers: headers(bob.token), body: JSON.stringify({ action: "cancel", conversationId: cid, requestId: req1 }) });
  const { data: stillDone } = await admin.from("messages").select("status").eq("request_id", req1).eq("role", "assistant").single();
  check("another user cannot cancel/alter someone else's reply", reqBobCancel.status === 200 && stillDone.status === "complete");
  const afterCancel = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "سؤال بعد الإيقاف عن الإجازة" });
  const histAfterCancel = JSON.stringify((await (await fetch(`${STUB}/__last`)).json()).messages);
  check("a stopped reply is not replayed as history", afterCancel.done && !histAfterCancel.includes("STUB_STALL"));

  // ---------------------------------------------------------------- documents
  const txt = new TextEncoder().encode("مذكرة تجريبية\n\nتم نقل الموظف التجريبي إلى وحدة أخرى بتاريخ 1/1 بسبب الغياب.");
  const u1 = await upload(alice, cid, txt, "مذكرة.txt", "text/plain");
  check("text file upload extracts sections", u1.status === 201 && u1.json?.document?.status === "ready", JSON.stringify(u1.json));
  const r9 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "لخص المستند", attachmentIds: [u1.json.document.id] });
  const promptDoc = JSON.stringify((await (await fetch(`${STUB}/__last`)).json()).messages);
  check("document text reaches the model as untrusted D-block with page/section number", promptDoc.includes("[D1:1]") && promptDoc.includes("ليست مصدراً نظامياً"));
  check("answer cites the uploaded document page", r9.done?.citations?.some((c) => c.kind === "document" && c.page === 1));

  const u2 = await upload(alice, cid, PNG_1PX, "scan.png", "image/png");
  check("image upload is OCR'd into page 1", u2.status === 201 && u2.json?.pages?.[0]?.method === "ocr" && u2.json.pages[0].chars > 0, JSON.stringify(u2.json));

  const pdf = makePdf(["Transfer order page one", "", "Page three text here for testing"]);
  const u3 = await upload(alice, cid, pdf, "order.pdf", "application/pdf");
  check("PDF text layer is extracted per page", u3.status === 201 && u3.json?.pages?.length === 3 && u3.json.pages[0].method === "text", JSON.stringify(u3.json));
  check("PDF page without text is reported for OCR (needsOcr)", JSON.stringify(u3.json?.needsOcr) === "[2]", JSON.stringify(u3.json?.needsOcr));
  const o1 = await docAction(alice, { action: "ocr_page", documentId: u3.json.document.id, page: 2, image: pngDataUrl });
  check("scanned PDF page OCR stores text and completes the document", o1.status === 200 && o1.json?.documentStatus === "ready", JSON.stringify(o1.json));
  const o2 = await docAction(alice, { action: "ocr_page", documentId: u3.json.document.id, page: 2, image: pngDataUrl });
  check("OCR cannot be re-run on a page that is not pending", o2.status === 409);
  const o3 = await docAction(alice, { action: "ocr_page", documentId: u3.json.document.id, page: 1, image: "data:image/png;base64,PHN2Zz4=" });
  check("OCR page image is validated by content", o3.status === 415 || o3.status === 409);

  const fake = await upload(alice, cid, new TextEncoder().encode("MZ\u0090\u0000 not a pdf"), "contract.pdf", "application/pdf");
  check("disguised executable named .pdf is rejected (415)", fake.status === 415, JSON.stringify(fake));
  const big = await upload(alice, cid, new Uint8Array(10 * 1024 * 1024 + 10), "big.txt", "text/plain");
  check("file over 10 MB is rejected (413)", big.status === 413, `status ${big.status}`);
  const broken = await upload(alice, cid, new TextEncoder().encode("%PDF-1.4\n garbage without objects"), "broken.pdf", "application/pdf");
  check("corrupt PDF fails clearly without inventing content (422)", broken.status === 422 && broken.json?.code, JSON.stringify(broken.json));

  const su = await docAction(alice, { action: "signed_url", documentId: u1.json.document.id });
  check("owner gets a short-lived signed download URL", su.status === 200 && su.json?.url);

  // ---------------------------------------------------------------- isolation (Bob)
  const b1 = await chat(bob, { conversationId: cid, requestId: crypto.randomUUID(), content: "اقرأ جلسة أليس" });
  check("another user cannot chat in someone else's conversation (404)", b1.status === 404, `status ${b1.status}`);
  const { data: bMsgs } = await bob.client.from("messages").select("id").eq("conversation_id", cid);
  check("another user reads 0 messages of someone else's conversation", bMsgs?.length === 0);
  const { data: bList } = await bob.client.rpc("list_conversations", { p_archived: false });
  check("another user's list does not include the conversation", (bList ?? []).every((c) => c.id !== cid));
  const bDoc = await docAction(bob, { action: "signed_url", documentId: u1.json.document.id });
  check("another user cannot get a download URL for the document (404)", bDoc.status === 404);
  const { data: bDl, error: bDlErr } = await bob.client.storage.from("documents").download(`${alice.id}/${cid}/${u1.json.document.id}`);
  check("another user cannot download the stored file directly", !bDl && !!bDlErr);
  const bUp = await upload(bob, cid, txt, "x.txt", "text/plain");
  check("another user cannot upload into someone else's conversation", bUp.status === 404);
  const bDel = await docAction(bob, { action: "delete", documentId: u1.json.document.id });
  check("another user cannot delete the document", bDel.status === 404);

  // ---------------------------------------------------------------- lock
  const { data: pinRes } = await alice.client.rpc("set_lock_pin", { p_new: "482915" });
  check("owner sets a lock PIN", pinRes?.ok === true, JSON.stringify(pinRes));
  const { data: lockRes } = await alice.client.rpc("lock_conversation", { p_conversation: cid });
  check("owner locks the conversation", lockRes?.ok === true);
  const l1 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "سؤال أثناء القفل" });
  check("chat on a locked conversation is refused (423)", l1.status === 423, `status ${l1.status}`);
  const { data: lMsgs } = await alice.client.from("messages").select("id").eq("conversation_id", cid);
  check("locked messages are not returned by the API, even to the owner", lMsgs?.length === 0);
  const { data: lPages } = await alice.client.from("document_pages").select("text");
  check("locked document text is not returned by the API", lPages?.length === 0);
  const lDoc = await docAction(alice, { action: "signed_url", documentId: u1.json.document.id });
  check("locked document download is refused (423)", lDoc.status === 423);
  const { data: lDl } = await alice.client.storage.from("documents").download(`${alice.id}/${cid}/${u1.json.document.id}`);
  check("locked file cannot be downloaded from storage directly", !lDl);
  const { data: lList } = await alice.client.rpc("list_conversations", { p_archived: false });
  const lc = lList.find((c) => c.id === cid);
  check("locked title and preview are masked in the list", lc?.title === "جلسة مقفلة" && lc?.summary === null, JSON.stringify(lc));
  const { data: badPin } = await alice.client.rpc("unlock_conversation", { p_conversation: cid, p_pin: "000001" });
  check("wrong PIN is rejected with remaining attempts", badPin?.error === "invalid_pin" && badPin?.remaining_attempts === 4, JSON.stringify(badPin));
  const { data: okPin } = await alice.client.rpc("unlock_conversation", { p_conversation: cid, p_pin: "482915" });
  check("correct PIN unlocks for this session", okPin?.ok === true);
  const l2 = await chat(alice, { conversationId: cid, requestId: crypto.randomUUID(), content: "كم مدة الإجازة الاضطرارية؟" });
  check("chat works again after unlocking", !!l2.done);
  const other = createClient(URL, ANON, { auth: { persistSession: false } });
  await other.auth.signInWithPassword({ email: alice.email, password: alice.password });
  const { data: otherMsgs } = await other.from("messages").select("id").eq("conversation_id", cid);
  check("unlock does not carry over to another session of the same account", otherMsgs?.length === 0);
  await alice.client.rpc("relock_all");
  const { data: relocked } = await alice.client.from("messages").select("id").eq("conversation_id", cid);
  check("relock_all (used on sign-out) hides content again", relocked?.length === 0);

  // ---------------------------------------------------------------- compare / translate
  const { data: conv2 } = await alice.client.from("conversations").insert({ user_id: alice.id, title: "ثانية" }).select("id").single();
  const cmpLocked = await fetch(`${FN}/compare-cases`, { method: "POST", headers: headers(alice.token), body: JSON.stringify({ conversationA: cid, conversationB: conv2.id }) });
  check("comparison refuses a locked conversation (423)", cmpLocked.status === 423);
  const tr = await fetch(`${FN}/translate-text`, { method: "POST", headers: headers(alice.token), body: JSON.stringify({ text: "مرحبا", target: "en" }) });
  check("translation works for signed-in users", tr.status === 200);

  // ---------------------------------------------------------------- speech to text
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(3000).fill(1)]);
  const sttReq = () => {
    const fd = new FormData();
    fd.append("file", new Blob([webm], { type: "audio/webm" }), "voice.webm");
    return fetch(`${FN}/stt-transcribe`, { method: "POST", headers: headers(alice.token, false), body: fd });
  };
  const s1 = await sttReq();
  const s1j = await s1.json();
  check("speech-to-text returns Arabic text", s1.status === 200 && /[؀-ۿ]/.test(s1j.text ?? ""), JSON.stringify(s1j));
  await fetch(`${STUB}/__mode`, { method: "POST", body: JSON.stringify({ stt: "fail" }) });
  const s2 = await sttReq();
  check("speech provider failure → clear 502 error", s2.status === 502);
  await fetch(`${STUB}/__mode`, { method: "POST", body: JSON.stringify({ stt: "ok" }) });
  const fdBad = new FormData();
  fdBad.append("file", new Blob([new TextEncoder().encode("<html>not audio</html>")], { type: "audio/webm" }), "x.webm");
  const s3 = await fetch(`${FN}/stt-transcribe`, { method: "POST", headers: headers(alice.token, false), body: fdBad });
  check("non-audio upload to speech endpoint is rejected (415)", s3.status === 415);

  // ---------------------------------------------------------------- stop before the server confirmed (no duplicates)
  {
    const rid = crypto.randomUUID();
    const body = { conversationId: conv2.id, requestId: rid, content: "سؤال يُوقف قبل التأكيد STUB_SLOW_CONNECT" };
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    await fetch(`${FN}/legal-advisor`, { method: "POST", headers: headers(alice.token), body: JSON.stringify(body), signal: ctrl.signal }).catch(() => null);
    clearTimeout(t);
    await fetch(`${FN}/legal-advisor`, { method: "POST", headers: headers(alice.token), body: JSON.stringify({ action: "cancel", conversationId: conv2.id, requestId: rid }) });
    await new Promise((r) => setTimeout(r, 7000));
    const again = await chat(alice, body);
    const { data: rows } = await admin.from("messages").select("role, status").eq("request_id", rid);
    const users = (rows ?? []).filter((m) => m.role === "user").length;
    const assistants = (rows ?? []).filter((m) => m.role === "assistant");
    check(
      "stopped before acceptance, then resent with the same request id → one question, one answer",
      users === 1 && assistants.length === 1 && (again.done || again.json?.type === "replay" || again.status === 200),
      JSON.stringify({ rows, status: again.status }),
    );
  }

  // ---------------------------------------------------------------- per-user quota
  let quotaHit = null;
  for (let i = 0; i < 40 && !quotaHit; i++) {
    const r = await chat(alice, { conversationId: conv2.id, requestId: crypto.randomUUID(), content: `سؤال عام رقم ${i}` });
    if (r.status === 429) quotaHit = r.json;
  }
  check("per-user chat quota is enforced (429 code=quota)", quotaHit?.code === "quota", JSON.stringify(quotaHit));

  // ---------------------------------------------------------------- sources endpoint
  const rl = await fetch(`${FN}/regulations-list`, { method: "POST", headers: headers(alice.token), body: "{}" });
  const rlj = await rl.json();
  check("regulations-list reports imported sources with article counts", rl.status === 200 && rlj.sources?.some((s) => s.id === sourceId && s.chunkCount === 2), JSON.stringify(rlj).slice(0, 200));

  // ---------------------------------------------------------------- delete a conversation with its files
  const dLocked = await docAction(alice, { action: "delete_conversation", conversationId: cid });
  check("a locked conversation cannot be deleted before unlocking (423)", dLocked.status === 423, `status ${dLocked.status}`);
  const up9 = await upload(alice, conv2.id, new TextEncoder().encode("ملف سيُحذف مع الجلسة"), "to-delete.txt", "text/plain");
  const { data: d9 } = await admin.from("documents").select("storage_path").eq("id", up9.json?.document?.id).single();
  const dBob = await docAction(bob, { action: "delete_conversation", conversationId: conv2.id });
  check("another user cannot delete someone else's conversation (404)", dBob.status === 404, `status ${dBob.status}`);
  const dOk = await docAction(alice, { action: "delete_conversation", conversationId: conv2.id });
  const { data: goneConv } = await admin.from("conversations").select("id").eq("id", conv2.id);
  const { data: goneFile } = await admin.storage.from("documents").download(d9?.storage_path ?? "missing");
  check("deleting a conversation removes its rows and its stored files", dOk.status === 200 && goneConv?.length === 0 && !goneFile && !!d9?.storage_path, JSON.stringify(dOk.json));
} catch (e) {
  failed++;
  results.push(`FAIL  unexpected error: ${e?.stack ?? e}`);
} finally {
  if (sourceId) await admin.from("legal_sources").delete().eq("id", sourceId);
  for (const u of [alice, bob]) {
    if (!u) continue;
    // Storage files are not removed by the auth.users cascade: delete them first.
    const { data: docs } = await admin.from("documents").select("storage_path").eq("user_id", u.id);
    const paths = (docs ?? []).map((d) => d.storage_path).filter(Boolean);
    if (paths.length) await admin.storage.from("documents").remove(paths).catch(() => {});
    await admin.auth.admin.deleteUser(u.id).catch(() => {});
  }
}

console.log(results.join("\n"));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
