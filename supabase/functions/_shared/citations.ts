// Citation protocol between the model and the server.
//
// The server numbers every context block it gives the model:
//   [S1] … [S6]      legal-knowledge-base chunks retrieved for this question
//   [D1:3]           page 3 of uploaded document 1 (user content, NOT an approved source)
// The model may only cite with these tags. After generation, verifyAnswer() keeps
// tags that point to blocks that were really provided, removes the rest, strips
// links that are not the URL of a retrieved source, and flags article numbers that
// do not appear in the retrieved legal text. Nothing the model writes about
// sources is trusted on its own.

import { articleNumber, arNormalize } from "./arabic.ts";

export interface LegalContextItem {
  tag: string; // "S1"
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  sourceUrl: string;
  issuer?: string | null;
  issuedOn?: string | null;
  versionLabel?: string | null;
  retrievedAt?: string | null;
  articleRef?: string | null;
  heading?: string | null;
  content: string;
}

export interface DocumentContextPage {
  page: number;
  text: string;
  quality: "good" | "low" | "unreadable" | "pending";
}

export interface DocumentContextItem {
  index: number; // 1-based → "D1"
  documentId: string;
  name: string;
  pageLabel: "page" | "section";
  pageCount: number;
  includedPages: DocumentContextPage[];
  unreadablePages: number[];
}

export type Citation =
  | {
      tag: string;
      kind: "legal";
      chunkId: string;
      sourceId: string;
      sourceTitle: string;
      sourceUrl: string;
      issuer?: string | null;
      issuedOn?: string | null;
      versionLabel?: string | null;
      retrievedAt?: string | null;
      articleRef?: string | null;
      heading?: string | null;
      excerpt: string;
    }
  | {
      tag: string;
      kind: "document";
      documentId: string;
      documentName: string;
      page: number | null;
      pageLabel: "page" | "section";
      excerpt: string;
    };

export type AnswerWarning =
  | { type: "no_legal_sources" }
  | { type: "no_citations" }
  | { type: "invalid_citation"; tag: string }
  | { type: "unverified_article"; text: string }
  | { type: "article_from_document_only"; text: string }
  | { type: "removed_url"; url: string };

export interface VerifiedAnswer {
  content: string;
  citations: Citation[];
  warnings: AnswerWarning[];
}

const TAG_GROUP = /\[\s*((?:S\d{1,2}|D\d{1,2}(?::\d{1,4})?)(?:\s*[,،;]\s*(?:S\d{1,2}|D\d{1,2}(?::\d{1,4})?))*)\s*\]/g;
const URL_RE = /https?:\/\/[^\s<>()\]"'«»]+[^\s<>()\]"'«».,;:!?،]/g;
const ARTICLE_RE = /(?:ال)?مادة\s*(?:رقم\s*)?(?:\(\s*)?(?:[0-9٠-٩]{1,4}|(?:ال)?(?:أولى|اولى|ثانية|ثالثة|رابعة|خامسة|سادسة|سابعة|ثامنة|تاسعة|عاشرة|حادية\s+عشرة|ثانية\s+عشرة|عشرون))(?:\s*\))?/g;

function excerpt(text: string, max = 280): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

export function verifyAnswer(
  raw: string,
  legal: LegalContextItem[],
  documents: DocumentContextItem[],
): VerifiedAnswer {
  const warnings: AnswerWarning[] = [];
  const used = new Map<string, Citation>();
  const legalByTag = new Map(legal.map((l) => [l.tag, l]));
  const docByIndex = new Map(documents.map((d) => [d.index, d]));

  // 1) citation tags
  let content = raw.replace(TAG_GROUP, (_m, group: string) => {
    const tags = group.split(/\s*[,،;]\s*/).map((t) => t.trim());
    const kept: string[] = [];
    for (const tag of tags) {
      if (tag.startsWith("S")) {
        const item = legalByTag.get(tag);
        if (!item) {
          warnings.push({ type: "invalid_citation", tag });
          continue;
        }
        if (!used.has(tag)) {
          used.set(tag, {
            tag,
            kind: "legal",
            chunkId: item.chunkId,
            sourceId: item.sourceId,
            sourceTitle: item.sourceTitle,
            sourceUrl: item.sourceUrl,
            issuer: item.issuer ?? null,
            issuedOn: item.issuedOn ?? null,
            versionLabel: item.versionLabel ?? null,
            retrievedAt: item.retrievedAt ?? null,
            articleRef: item.articleRef ?? null,
            heading: item.heading ?? null,
            excerpt: excerpt(item.content),
          });
        }
        kept.push(tag);
      } else {
        const m = tag.match(/^D(\d{1,2})(?::(\d{1,4}))?$/);
        const doc = m ? docByIndex.get(Number(m[1])) : undefined;
        const page = m?.[2] ? Number(m[2]) : null;
        const pageData = doc && page !== null ? doc.includedPages.find((p) => p.page === page) : undefined;
        if (!doc || (page !== null && !pageData)) {
          warnings.push({ type: "invalid_citation", tag });
          continue;
        }
        const key = page === null ? `D${doc.index}` : `D${doc.index}:${page}`;
        if (!used.has(key)) {
          used.set(key, {
            tag: key,
            kind: "document",
            documentId: doc.documentId,
            documentName: doc.name,
            page,
            pageLabel: doc.pageLabel,
            excerpt: excerpt(pageData?.text ?? doc.includedPages[0]?.text ?? ""),
          });
        }
        kept.push(key);
      }
    }
    return kept.map((t) => `[${t}]`).join("");
  });

  // 2) links: only URLs of retrieved legal sources survive
  const allowedUrls = new Set(legal.map((l) => l.sourceUrl.replace(/\/+$/, "")));
  content = content.replace(URL_RE, (url) => {
    if (allowedUrls.has(url.replace(/\/+$/, ""))) return url;
    warnings.push({ type: "removed_url", url });
    return "(رابط غير متحقق أُزيل)";
  });
  // markdown links whose target was removed: [label]((رابط…)) → label
  content = content.replace(/\[([^\]]+)\]\(\(رابط غير متحقق أُزيل\)\)/g, "$1");

  // 3) article numbers must exist in the retrieved legal text
  const legalArticles = new Set<number>();
  for (const l of legal) {
    const n = articleNumber(l.articleRef);
    if (n !== null) legalArticles.add(n);
  }
  const docArticles = new Set<number>();
  for (const d of documents) {
    for (const p of d.includedPages) {
      for (const m of p.text.matchAll(ARTICLE_RE)) {
        const n = articleNumber(m[0]);
        if (n !== null) docArticles.add(n);
      }
    }
  }
  const seenArticle = new Set<string>();
  for (const m of content.matchAll(ARTICLE_RE)) {
    const text = m[0].trim();
    const n = articleNumber(text);
    const key = `${n ?? arNormalize(text)}`;
    if (seenArticle.has(key)) continue;
    seenArticle.add(key);
    if (n !== null && legalArticles.has(n)) continue;
    warnings.push({ type: n !== null && docArticles.has(n) ? "article_from_document_only" : "unverified_article", text });
  }

  if (legal.length === 0) warnings.unshift({ type: "no_legal_sources" });
  else if (![...used.values()].some((c) => c.kind === "legal")) warnings.unshift({ type: "no_citations" });

  return { content: content.replace(/[ \t]+\n/g, "\n").trim(), citations: [...used.values()], warnings };
}
