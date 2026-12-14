// Splits the text of an official regulation into article-level chunks for the
// legal knowledge base. Used by scripts/ingest-legal-source.ts.

export interface ArticleChunk {
  ordinal: number;
  articleRef: string | null;
  heading: string | null;
  content: string;
}

const HEADER =
  /^\s*((?:ال)?مادة)\s*(?:رقم\s*)?[([]?\s*([0-9٠-٩]{1,4}|(?:ال)?[ء-ي]+(?:\s+(?:و)?(?:ال)?[ء-ي]+){0,2}?)\s*[)\]]?\s*(?:[:：\-–—.]\s*|$)/;

const MAX_CHARS = 2500;

function splitLong(text: string): string[] {
  if (text.length <= MAX_CHARS) return [text];
  const out: string[] = [];
  let buf = "";
  for (const para of text.split(/\n{1,}/)) {
    if ((buf + "\n" + para).length > MAX_CHARS && buf) {
      out.push(buf.trim());
      buf = "";
    }
    if (para.length > MAX_CHARS) {
      for (let i = 0; i < para.length; i += MAX_CHARS) out.push(para.slice(i, i + MAX_CHARS).trim());
    } else {
      buf += (buf ? "\n" : "") + para;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

export function splitIntoArticles(text: string): ArticleChunk[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const sections: { ref: string | null; heading: string | null; lines: string[] }[] = [];
  let current: { ref: string | null; heading: string | null; lines: string[] } = { ref: null, heading: "ديباجة", lines: [] };

  for (const line of lines) {
    const m = HEADER.exec(line);
    if (m) {
      if (current.lines.join("").trim()) sections.push(current);
      const ref = `${m[1].startsWith("ال") ? m[1] : "المادة"} ${m[2]}`.replace(/\s+/g, " ").trim();
      const rest = line.slice(m[0].length).trim();
      current = { ref, heading: null, lines: rest ? [rest] : [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.join("").trim()) sections.push(current);

  const chunks: ArticleChunk[] = [];
  const noArticles = sections.every((s) => s.ref === null);
  for (const s of sections) {
    const body = s.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    const parts = splitLong(body);
    parts.forEach((p, i) => {
      chunks.push({
        ordinal: chunks.length + 1,
        articleRef: s.ref ? (parts.length > 1 ? `${s.ref} (جزء ${i + 1})` : s.ref) : null,
        heading: noArticles ? null : s.heading,
        content: p,
      });
    });
  }
  return chunks;
}
