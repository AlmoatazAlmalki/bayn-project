import { useMemo } from "react";

// Lightweight, dependency-free markdown renderer (Arabic-friendly).
// Supports: headings, **bold**, *italic*, `code`, lists, blockquotes, paragraphs,
// [label](https://…), bare https links and citation tags [S1] / [D1:3].
// Security: all text is HTML-escaped (including quotes) before any markup is added,
// and only http(s) URLs become links.
const LINK_CLASS = "text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary break-all";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function safeHref(escapedUrl: string): string | null {
  // escapedUrl is already HTML-escaped; decode only &amp; to validate the scheme
  const raw = escapedUrl.replace(/&amp;/g, "&");
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  } catch {
    return null;
  }
  return escapedUrl;
}

export function citationLabel(tag: string): string {
  if (tag.startsWith("S")) return tag.slice(1);
  const m = tag.match(/^D(\d+)(?::(\d+))?$/);
  if (!m) return tag;
  return m[2] ? `مستند ${m[1]} · ${m[2]}` : `مستند ${m[1]}`;
}

export function renderInline(text: string, anchorPrefix?: string, validTags?: Set<string>): string {
  const out = escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code class="bg-muted/70 px-1.5 py-0.5 rounded text-[0.85em]">$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-foreground font-bold">$1</strong>')
    .replace(/(^|\s)\*([^*\s][^*]*?)\*(?=\s|$)/g, '$1<em class="text-foreground/90">$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)<>]+)\)/g, (_m, label: string, url: string) => {
      const href = safeHref(url);
      return href ? `<a href="${href}" target="_blank" rel="noopener noreferrer nofollow" class="${LINK_CLASS}">${label}</a>` : label;
    })
    .replace(/(^|[^"'>=])(https?:\/\/[^\s<]+[^\s<.,;:!?)\]،])/g, (_m, pre: string, url: string) => {
      const href = safeHref(url);
      return href ? `${pre}<a href="${href}" target="_blank" rel="noopener noreferrer nofollow" class="${LINK_CLASS}">${url}</a>` : `${pre}${url}`;
    })
    .replace(/\[(S\d{1,2}|D\d{1,2}(?::\d{1,4})?)\]/g, (_m, tag: string) => {
      const known = !validTags || validTags.has(tag);
      const cls = tag.startsWith("S")
        ? "cite-chip cite-legal"
        : "cite-chip cite-doc";
      if (anchorPrefix && known) {
        return `<a href="#${anchorPrefix}-${tag.replace(":", "-")}" class="${cls}" data-cite="${tag}" aria-label="مرجع ${citationLabel(tag)}">${citationLabel(tag)}</a>`;
      }
      return `<span class="${cls} opacity-60">${citationLabel(tag)}</span>`;
    });
  return out;
}

interface Token {
  type: "h1" | "h2" | "h3" | "p" | "ul" | "ol" | "quote";
  content?: string;
  items?: string[];
}

function tokenize(src: string): Token[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out: Token[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^###\s+(.*)/))) { out.push({ type: "h3", content: m[1] }); i++; continue; }
    if ((m = line.match(/^##\s+(.*)/))) { out.push({ type: "h2", content: m[1] }); i++; continue; }
    if ((m = line.match(/^#\s+(.*)/))) { out.push({ type: "h1", content: m[1] }); i++; continue; }
    if (/^>\s?/.test(line)) { out.push({ type: "quote", content: line.replace(/^>\s?/, "") }); i++; continue; }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      out.push({ type: "ul", items });
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i++;
      }
      out.push({ type: "ol", items });
      continue;
    }

    const buf: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#|\s*[-*•]\s|>|\s*\d+[.)]\s)/.test(lines[i])) {
      buf.push(lines[i]);
      i++;
    }
    out.push({ type: "p", content: buf.join("\n") });
  }
  return out;
}

export function Markdown({ source, anchorPrefix, validTags }: { source: string; anchorPrefix?: string; validTags?: Set<string> }) {
  const tokens = useMemo(() => tokenize(source), [source]);
  const html = (s: string) => ({ __html: renderInline(s, anchorPrefix, validTags).replace(/\n/g, "<br/>") });

  return (
    <div className="prose-bain text-[0.95rem] leading-loose space-y-3" dir="auto">
      {tokens.map((t, idx) => {
        if (t.type === "h1") return <h1 key={idx} className="text-lg font-extrabold text-foreground" dangerouslySetInnerHTML={html(t.content!)} />;
        if (t.type === "h2")
          return <h2 key={idx} className="text-base font-bold text-primary border-s-2 border-primary/60 ps-3 mt-4" dangerouslySetInnerHTML={html(t.content!)} />;
        if (t.type === "h3") return <h3 key={idx} className="text-sm font-bold text-foreground/90 mt-3" dangerouslySetInnerHTML={html(t.content!)} />;
        if (t.type === "quote")
          return (
            <blockquote key={idx} className="border-s-4 border-accent/60 bg-accent/5 ps-3 py-1 text-foreground/85 rounded">
              <span dangerouslySetInnerHTML={html(t.content!)} />
            </blockquote>
          );
        if (t.type === "ul")
          return (
            <ul key={idx} className="space-y-1.5 ps-5 list-disc marker:text-primary/70">
              {t.items!.map((it, k) => <li key={k} dangerouslySetInnerHTML={html(it)} />)}
            </ul>
          );
        if (t.type === "ol")
          return (
            <ol key={idx} className="space-y-1.5 ps-5 list-decimal marker:text-primary/70">
              {t.items!.map((it, k) => <li key={k} dangerouslySetInnerHTML={html(it)} />)}
            </ol>
          );
        return <p key={idx} className="text-foreground/85" dangerouslySetInnerHTML={html(t.content!)} />;
      })}
    </div>
  );
}
