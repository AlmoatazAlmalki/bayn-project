// LOCAL TEST STUB — an OpenAI-compatible fake used only by the local integration
// tests (scripts/dev/e2e-api.mjs). It is never deployed and is not a fallback for the
// product: point AI_BASE_URL at it only in supabase/functions/.env.local.
//
// Behaviour is selected by markers in the last user message:
//   STUB_429 / STUB_402 / STUB_500  → that HTTP status
//   STUB_STALL                      → streams a little, then stops sending (idle timeout / cancel tests)
//   STUB_SLOW_CONNECT               → waits 6 s before sending response headers (stop/drop before acceptance)
//   STUB_FAKE_CITE                  → cites a block that was never provided, an article and a link
// Otherwise it answers deterministically, citing [S1] / [D1:n] only when such blocks exist.
//
// Test hooks: GET /__last (last request body), POST /__mode {"stt":"ok"|"fail"}.
import http from "node:http";

const PORT = Number(process.env.AI_STUB_PORT ?? 58399);
let last = null;
let sttMode = "ok";
let chatMode = "ok";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastUserText(messages) {
  const m = [...messages].reverse().find((x) => x.role === "user");
  if (!m) return "";
  if (typeof m.content === "string") return m.content;
  return (m.content ?? []).map((p) => p.text ?? "").join("\n");
}

function answerFor(text) {
  if (text.includes("STUB_FAKE_CITE")) {
    return "الخلاصة: إجابة تجريبية [S9] بحسب المادة 99، انظر https://fake.example.com/law.";
  }
  const parts = [];
  const hasLegal = /<<<\[S1\]/.test(text);
  const doc = text.match(/<<<\[(D\d+:\d+)\]/);
  if (hasLegal) {
    const first = text.split("<<<[S1]")[1]?.split("\n")[1]?.trim() ?? "";
    parts.push(`**الخلاصة**\nإجابة تجريبية مستندة إلى النص المسترجع [S1].\n\n«النص النظامي»: "${first.slice(0, 60)}" [S1]`);
  } else {
    parts.push("لا تتوفر في قاعدة المعرفة الحالية نصوص نظامية معتمدة تغطي هذا السؤال.\n\n**أحتاج منك**\n- ما رتبتك؟\n- ما تاريخ الواقعة؟");
  }
  if (doc) parts.push(`وفي مستندك المرفوع إشارة ذات صلة [${doc[1]}].`);
  parts.push("معلومة استشارية أولية لا تغني عن مراجعة مختص أو الجهة الرسمية.");
  return parts.join("\n\n");
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/__last") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(last));
    }
    if (req.method === "POST" && req.url === "/__mode") {
      const b = JSON.parse((await readBody(req)).toString() || "{}");
      if (b.stt) sttMode = b.stt;
      if (b.chat) chatMode = b.chat;
      res.writeHead(200);
      return res.end("ok");
    }
    if (req.method === "POST" && req.url === "/v1/audio/transcriptions") {
      await readBody(req);
      if (sttMode === "fail") {
        res.writeHead(500);
        return res.end("{}");
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ text: "أرغب في الاستفسار عن إجازة اضطرارية" }));
    }
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404);
      return res.end();
    }
    if (req.headers.authorization !== "Bearer stub-key") {
      res.writeHead(401);
      return res.end();
    }
    const body = JSON.parse((await readBody(req)).toString());
    last = body;
    if (chatMode === "fail" && body.stream) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "stub" } }));
    }
    const text = lastUserText(body.messages ?? []);
    for (const code of [429, 402, 500]) {
      if (text.includes(`STUB_${code}`)) {
        res.writeHead(code, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "stub" } }));
      }
    }
    const isVision = (body.messages ?? []).some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url"));
    if (!body.stream) {
      const content = isVision
        ? JSON.stringify({ text: "نص مستخرج بالتعرف الضوئي (اختبار): إشعار بنقل الموظف التجريبي.", quality: "good" })
        : /عنوان/.test(JSON.stringify(body.messages[0] ?? "")) ? "عنوان تجريبي للجلسة" : "Translated test text";
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
    }
    if (text.includes("STUB_SLOW_CONNECT")) await sleep(6000);
    if (res.destroyed) return;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const answer = answerFor(text);
    const pieces = answer.match(/[\s\S]{1,12}/g) ?? [];
    const stall = text.includes("STUB_STALL");
    let i = 0;
    for (const p of pieces) {
      if (res.destroyed) return;
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`);
      await sleep(15);
      if (stall && ++i === 3) {
        await sleep(10 * 60 * 1000); // never resumes
        return;
      }
    }
    res.write("data: [DONE]\n\n");
    res.end();
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`ai-stub listening on ${PORT}`));
