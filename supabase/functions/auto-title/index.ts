// بَين — suggest a short title (kept for backward compatibility; the legal-advisor
// function now titles conversations itself). Signed-in users only.
import { requireUser } from "../_shared/auth.ts";
import { fail, json, preflight } from "../_shared/http.ts";
import { AI_ERROR_MESSAGES, AiError, aiConfig, complete } from "../_shared/ai.ts";
import { consumeQuota, QUOTA_MESSAGE } from "../_shared/quota.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "طريقة غير مدعومة.");
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;

  const body = await req.json().catch(() => null) as { excerpt?: unknown } | null;
  const excerpt = typeof body?.excerpt === "string" ? body.excerpt.slice(0, 3000).trim() : "";
  if (!excerpt) return fail(req, 400, "empty", "نص فارغ.");

  const quota = await consumeQuota(auth.admin, auth.userId, "translate");
  if (quota !== "ok") return fail(req, quota === "exceeded" ? 429 : 503, quota === "exceeded" ? "quota" : "db_unavailable", QUOTA_MESSAGE);

  try {
    let title = await complete(
      [
        { role: "system", content: "اقترح عنواناً عربياً قصيراً (٣-٦ كلمات). أعد العنوان فقط بلا علامات تنصيص أو نقطة." },
        { role: "user", content: excerpt },
      ],
      { model: aiConfig().fastModel, timeoutMs: 15_000 },
    );
    title = title.replace(/^["'«»]+|["'«».\s]+$/g, "").split("\n")[0].slice(0, 60);
    return json(req, { title });
  } catch (e) {
    const code = e instanceof AiError ? e.code : "upstream";
    const m = AI_ERROR_MESSAGES[code as keyof typeof AI_ERROR_MESSAGES] ?? AI_ERROR_MESSAGES.upstream;
    return fail(req, m.status, code, m.message);
  }
});
