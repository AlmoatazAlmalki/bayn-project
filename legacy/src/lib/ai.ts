import { supabase } from "@/integrations/supabase/client";

export interface StreamCallbacks {
  onDelta: (text: string) => void;
  onDone: () => void;
  onError: (msg: string) => void;
}

/** A message as sent to the AI gateway — `content` may be a string or multimodal parts. */
export interface AIMessage {
  role: "user" | "assistant";
  content: unknown;
}

export async function streamLegalAdvice(
  history: AIMessage[],
  cb: StreamCallbacks,
) {
  try {
    const url = `https://pffdktbbpvpfolanpkqc.supabase.co/functions/v1/legal-advisor`;
    const res = await fetch(url, {
      method: "POST",
      headers: await fnHeaders(),
      body: JSON.stringify({ messages: history }),
    });

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let msg = "تعذّر الاتصال بالمستشار. حاول مرة أخرى.";
      if (res.status === 429) msg = "ضغط مرتفع على الخدمة، الرجاء المحاولة بعد قليل.";
      if (res.status === 402) msg = "نفدت أرصدة الذكاء الاصطناعي. الرجاء إضافة رصيد.";
      try {
        const j = JSON.parse(text);
        if (j?.error) msg = j.error;
      } catch {}
      cb.onError(msg);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let done = false;

    while (!done) {
      const { value, done: d } = await reader.read();
      done = d;
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          let line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") {
            done = true;
            break;
          }
          try {
            const parsed = JSON.parse(data);
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (delta) cb.onDelta(delta);
          } catch {
            /* ignore partial */
          }
        }
      }
    }

    if (buffer.trim()) {
      const lines = buffer.split("\n").filter((l) => l.startsWith("data:"));
      for (const l of lines) {
        const data = l.slice(5).trim();
        if (data === "[DONE]") continue;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (delta) cb.onDelta(delta);
        } catch {}
      }
    }

    cb.onDone();
  } catch (e) {
    cb.onError((e as Error).message || "خطأ غير متوقع");
  }
}

/** Collect a non-streaming completion (used for summaries). */
export async function completeText(history: AIMessage[]): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = "";
    streamLegalAdvice(history, {
      onDelta: (d) => (buf += d),
      onDone: () => resolve(buf.trim()),
      onError: (m) => reject(new Error(m)),
    });
  });
}

const FN_BASE = `https://pffdktbbpvpfolanpkqc.supabase.co/functions/v1`;
const fnHeaders = async (): Promise<Record<string, string>> => {
  const { data } = await supabase.auth.getSession();
  const anon = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const token = data.session?.access_token || anon;
  return {
    "Content-Type": "application/json",
    apikey: anon,
    Authorization: `Bearer ${token}`,
  };
};

/** OCR an image (data URL) using Lovable AI (Gemini). */
export async function ocrImage(imageDataUrl: string): Promise<string> {
  const res = await fetch(`${FN_BASE}/ocr-image`, {
    method: "POST",
    headers: await fnHeaders(),
    body: JSON.stringify({ imageDataUrl }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "تعذّر استخراج النص");
  return (data.text as string) || "";
}

/** Suggest a short Arabic title for a conversation excerpt. */
export async function suggestTitle(excerpt: string): Promise<string> {
  const res = await fetch(`${FN_BASE}/auto-title`, {
    method: "POST",
    headers: await fnHeaders(),
    body: JSON.stringify({ excerpt }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "تعذّر اقتراح العنوان");
  return (data.title as string) || "";
}

/** Translate text to a target language code (en, ar, fr, es, tr, ur, fa, de). */
export async function translateText(text: string, target: string): Promise<string> {
  const res = await fetch(`${FN_BASE}/translate-text`, {
    method: "POST",
    headers: await fnHeaders(),
    body: JSON.stringify({ text, target }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "تعذّرت الترجمة");
  return (data.translated as string) || "";
}

/** Stream a comparison between two cases. */
export async function streamCompareCases(
  caseA: string,
  caseB: string,
  cb: StreamCallbacks,
) {
  try {
    const res = await fetch(`${FN_BASE}/compare-cases`, {
      method: "POST",
      headers: await fnHeaders(),
      body: JSON.stringify({ caseA, caseB }),
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let msg = "تعذّر إجراء المقارنة.";
      try { const j = JSON.parse(text); if (j?.error) msg = j.error; } catch {}
      cb.onError(msg);
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let done = false;
    while (!done) {
      const { value, done: d } = await reader.read();
      done = d;
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          let line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") { done = true; break; }
          try {
            const parsed = JSON.parse(data);
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (delta) cb.onDelta(delta);
          } catch {}
        }
      }
    }
    cb.onDone();
  } catch (e) {
    cb.onError((e as Error).message || "خطأ غير متوقع");
  }
}
