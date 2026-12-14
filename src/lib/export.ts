import type { ChatMessage, Citation, ConversationSummary } from "./types";
import { citationLabel } from "@/components/Markdown";

const exportLabel = (tag: string) => (tag.startsWith("S") ? `مصدر ${tag.slice(1)}` : citationLabel(tag));

const ASSISTANT_NAME = "بَين";

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
const safeHref = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? escapeHtml(u) : null);

function inline(s: string) {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[((?:S\d+|D\d+(?::\d+)?)(?:\s*[،,]\s*(?:S\d+|D\d+(?::\d+)?))*)\]/g, (_m, tags: string) =>
      tags
        .split(/\s*[،,]\s*/)
        .map((t) => `<span class="cite">${escapeHtml(exportLabel(t))}</span>`)
        .join(" "),
    );
}

// Small markdown → HTML (headings, bold, lists, quotes, paragraphs). Input is escaped first.
function md(input: string): string {
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  const close = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of input.split("\n")) {
    const line = raw.trimEnd();
    let m: RegExpMatchArray | null;
    if (!line.trim()) {
      close();
      continue;
    }
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) {
      close();
      out.push(`<h4>${inline(m[2])}</h4>`);
    } else if ((m = line.match(/^\s*[-*•]\s+(.*)/))) {
      if (list !== "ul") {
        close();
        out.push("<ul>");
        list = "ul";
      }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) {
      if (list !== "ol") {
        close();
        out.push("<ol>");
        list = "ol";
      }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^>\s?(.*)/))) {
      close();
      out.push(`<blockquote>${inline(m[1])}</blockquote>`);
    } else {
      close();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  close();
  return out.join("\n");
}

function citationsHtml(cites: Citation[]): string {
  if (!cites.length) return "";
  const items = cites.map((c) => {
    if (c.kind === "legal") {
      const href = safeHref(c.sourceUrl);
      const meta = [c.articleRef, c.issuer, c.versionLabel ?? c.issuedOn, c.retrievedAt ? `استُرجع ${c.retrievedAt.slice(0, 10)}` : null]
        .filter(Boolean)
        .map((x) => escapeHtml(String(x)))
        .join(" • ");
      return `<li><b>[${escapeHtml(c.tag)}]</b> ${escapeHtml(c.sourceTitle)}${meta ? ` — ${meta}` : ""}${href ? `<br/><span class="url">${href}</span>` : ""}</li>`;
    }
    const where = c.page ? ` — ${c.pageLabel === "section" ? "مقطع" : "صفحة"} ${c.page}` : "";
    return `<li><b>[${escapeHtml(c.tag)}]</b> مستند المستخدم: ${escapeHtml(c.documentName)}${where} <i>(ليس مصدراً نظامياً معتمداً)</i></li>`;
  });
  return `<div class="sources"><b>المصادر المستشهد بها:</b><ul>${items.join("")}</ul></div>`;
}

/** Opens a printable page (Save as PDF from the print dialog). Returns false when the browser blocked the window. */
export function exportConversationPdf(conv: ConversationSummary, messages: ChatMessage[], options: { title?: string } = {}): boolean {
  const dateFmt = new Intl.DateTimeFormat("ar", { dateStyle: "long", timeStyle: "short" });
  const body = messages
    .filter((m) => m.content.trim())
    .map((m) => {
      const who = m.role === "user" ? "السؤال" : ASSISTANT_NAME;
      const state = m.status === "cancelled" ? `<div class="note">أُوقف هذا الرد قبل اكتماله.</div>` : m.status === "error" ? `<div class="note">لم يكتمل هذا الرد.</div>` : "";
      return `<section class="msg ${m.role}">
          <header><span class="who">${who}</span><span class="t">${escapeHtml(dateFmt.format(new Date(m.createdAt)))}</span></header>
          ${m.quote ? `<blockquote>${escapeHtml(m.quote.excerpt)}</blockquote>` : ""}
          <div class="body">${md(m.content)}</div>
          ${state}
          ${m.role === "assistant" ? citationsHtml(m.citations) : ""}
        </section>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="robots" content="noindex" />
  <title>${escapeHtml(conv.title)} — ملخص جلسة استشارية</title>
  <style>
    @page { size: A4; margin: 18mm 16mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Cairo','Tajawal',Arial,sans-serif; color:#0d1421; line-height:1.75; margin:0; }
    .head { border-bottom: 2px solid #b58a2b; padding-bottom: 12px; margin-bottom: 18px; display:flex; justify-content:space-between; gap:12px; }
    h1 { font-size:20px; margin:0; color:#1a2236; }
    .sub { color:#5b6478; font-size:12px; margin-top:2px; }
    .banner { background:#fff7e0; border:1px solid #ecd9a0; border-radius:8px; padding:8px 12px; font-size:12px; margin-bottom:16px; }
    h2 { font-size:15px; color:#1a2236; margin: 18px 0 8px; }
    .msg { margin: 10px 0 14px; padding: 12px 14px; border-radius: 10px; page-break-inside: avoid; }
    .msg.user { background:#f1f5fb; border:1px solid #dbe5f3; }
    .msg.assistant { background:#fdfaf2; border:1px solid #ecddb1; }
    .msg header { display:flex; justify-content:space-between; font-size:11px; color:#5b6478; margin-bottom:6px; }
    .msg .who { font-weight:700; color:#1a2236; }
    .msg .body p { margin: 4px 0; }
    .msg .body h4 { font-size:13.5px; margin: 10px 0 4px; color:#1a2236; }
    .msg .body ul, .msg .body ol { padding-right: 20px; margin: 4px 0; }
    blockquote { margin:4px 0; padding:4px 10px; border-right:3px solid #b58a2b; color:#5b6478; font-size:12px; }
    .cite { font-size:10px; background:#efe6cc; border-radius:4px; padding:0 4px; margin:0 1px; white-space:nowrap; }
    .sources { margin-top:8px; padding-top:6px; border-top:1px dashed #d8c99a; font-size:11px; }
    .sources ul { margin:4px 0; padding-right:18px; }
    .sources .url { direction:ltr; unicode-bidi:embed; color:#5b6478; word-break:break-all; }
    .note { font-size:11px; color:#a36800; margin-top:6px; }
    .footer { margin-top: 26px; padding-top: 10px; border-top:1px solid #e2e2e2; font-size:11px; color:#6a6a6a; text-align:center; }
    @media print { .no-print { display:none; } }
    .no-print { position:fixed; bottom:14px; left:14px; }
    .no-print button { background:#1a2236; color:#f3c969; border:0; padding:10px 16px; border-radius:8px; font-family:inherit; cursor:pointer; }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <h1>${escapeHtml(conv.title)}</h1>
      <div class="sub">ملخص جلسة استشارية مع ${ASSISTANT_NAME} — ${escapeHtml(conv.category)}</div>
    </div>
    <div class="sub">${escapeHtml(dateFmt.format(new Date()))}</div>
  </div>
  <div class="banner">مستند غير رسمي: رأي استشاري أولي مولَّد آلياً، وليس قراراً أو حكماً أو مذكرة صادرة عن جهة رسمية. تحقّق من النصوص النظامية من مصادرها الرسمية.</div>
  ${conv.summary ? `<h2>الملخص</h2><p>${escapeHtml(conv.summary)}</p>` : ""}
  <h2>${escapeHtml(options.title ?? "تفاصيل الجلسة")}</h2>
  ${body}
  <div class="footer">لا يغني هذا الملخص عن المراجعة البشرية المختصة أو الجهات القانونية الرسمية.</div>
  <div class="no-print"><button onclick="window.print()">طباعة / حفظ PDF</button></div>
  <script>setTimeout(function(){window.print()}, 600);</script>
</body>
</html>`;

  const w = window.open("", "_blank", "width=900,height=1100");
  if (!w) return false;
  w.opener = null;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}
