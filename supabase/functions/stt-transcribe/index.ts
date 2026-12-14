// بَين — Arabic speech-to-text.
//
// POST multipart/form-data { file }  → { text }
// The audio is streamed to the configured provider and is not stored or logged
// by this function. Providers (first configured wins):
//   ELEVENLABS_API_KEY  (+ ELEVENLABS_STT_MODEL, default "scribe_v2")
//   STT_API_KEY         OpenAI-compatible /audio/transcriptions
//                       (+ STT_BASE_URL default https://api.openai.com/v1, STT_MODEL default "whisper-1")
import { requireUser } from "../_shared/auth.ts";
import { fail, json, logEvent, preflight } from "../_shared/http.ts";
import { consumeQuota, QUOTA_MESSAGE } from "../_shared/quota.ts";
import { MAX_AUDIO_BYTES, sniffAudio } from "../_shared/sniff.ts";

const TIMEOUT_MS = 45_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "طريقة غير مدعومة.");
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;

  if (Number(req.headers.get("content-length") ?? 0) > MAX_AUDIO_BYTES + 64 * 1024) {
    return fail(req, 413, "too_large", "التسجيل الصوتي أطول من الحد المسموح.");
  }
  const elevenKey = Deno.env.get("ELEVENLABS_API_KEY");
  const openaiKey = Deno.env.get("STT_API_KEY");
  if (!elevenKey && !openaiKey) {
    return fail(req, 503, "stt_not_configured", "خدمة تحويل الصوت إلى نص غير مهيّأة على الخادم.");
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(req, 400, "bad_request", "تعذّر قراءة التسجيل.");
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail(req, 400, "no_audio", "لم يصل تسجيل صوتي.");
  if (file.size > MAX_AUDIO_BYTES) return fail(req, 413, "too_large", "التسجيل الصوتي أطول من الحد المسموح.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffAudio(bytes);
  if (!mime) return fail(req, 415, "unsupported_type", "صيغة الصوت غير مدعومة.");

  const quota = await consumeQuota(auth.admin, auth.userId, "stt");
  if (quota === "exceeded") return fail(req, 429, "quota", QUOTA_MESSAGE);
  if (quota === "error") return fail(req, 503, "db_unavailable", "تعذّر التحقق من حدود الاستخدام.");

  const ext = mime.split("/")[1].replace("mpeg", "mp3");
  const audio = new File([bytes], `voice.${ext}`, { type: mime });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let res: Response;
    if (elevenKey) {
      const fd = new FormData();
      fd.append("file", audio);
      fd.append("model_id", Deno.env.get("ELEVENLABS_STT_MODEL") ?? "scribe_v2");
      fd.append("language_code", "ara");
      fd.append("tag_audio_events", "false");
      fd.append("diarize", "false");
      res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": elevenKey },
        body: fd,
        signal: ctrl.signal,
      });
    } else {
      const fd = new FormData();
      fd.append("file", audio);
      fd.append("model", Deno.env.get("STT_MODEL") ?? "whisper-1");
      fd.append("language", "ar");
      res = await fetch(`${(Deno.env.get("STT_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/+$/, "")}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${openaiKey}` },
        body: fd,
        signal: ctrl.signal,
      });
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      logEvent("stt-transcribe", "provider_error", { status: res.status });
      if (res.status === 429) return fail(req, 429, "rate_limited", "خدمة التحويل مشغولة حالياً. حاول بعد قليل.");
      if (res.status === 401 || res.status === 403) return fail(req, 503, "stt_unauthorized", "تعذّر التحقق من مفتاح خدمة التحويل على الخادم.");
      return fail(req, 502, "stt_failed", "تعذّر تحويل الصوت إلى نص. أعد المحاولة.");
    }
    const out = await res.json().catch(() => null);
    const text = typeof out?.text === "string" ? out.text.trim() : "";
    return json(req, { text });
  } catch {
    const timedOut = ctrl.signal.aborted;
    logEvent("stt-transcribe", timedOut ? "timeout" : "network_error");
    return fail(req, timedOut ? 504 : 502, timedOut ? "timeout" : "stt_failed",
      timedOut ? "استغرق التحويل وقتاً طويلاً. جرّب تسجيلاً أقصر." : "تعذّر الاتصال بخدمة التحويل.");
  } finally {
    clearTimeout(timer);
  }
});
