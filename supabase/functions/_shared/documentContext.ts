// Chooses which pages of the conversation's uploaded documents are given to the
// model for the current question, within a character budget, keeping page numbers.

import { contentTokens } from "./arabic.ts";
import type { DocumentContextItem, DocumentContextPage } from "./citations.ts";

export interface StoredDocument {
  documentId: string;
  name: string;
  pageLabel: "page" | "section";
  pageCount: number;
  pages: DocumentContextPage[];
}

const SUMMARY_HINT = /(لخص|لخّص|ملخص|تلخيص|اختصر|اشرح المستند|اشرح الملف|محتوى المستند|محتوى الملف|ماذا يتضمن|ما الذي في|summari[sz]e)/i;

export function selectDocumentContext(
  question: string,
  docs: StoredDocument[],
  budgetChars = 14000,
): DocumentContextItem[] {
  if (docs.length === 0) return [];
  const qTokens = new Set(contentTokens(question));
  const wantsSummary = SUMMARY_HINT.test(question);
  const perDocBudget = Math.max(2500, Math.floor(budgetChars / docs.length));

  return docs.map((doc, i) => {
    const readable = doc.pages.filter((p) => p.text.trim() && p.quality !== "unreadable" && p.quality !== "pending");
    const unreadablePages = doc.pages
      .filter((p) => !p.text.trim() || p.quality === "unreadable" || p.quality === "pending")
      .map((p) => p.page);

    const total = readable.reduce((n, p) => n + p.text.length, 0);
    let chosen: DocumentContextPage[];
    if (total <= perDocBudget) {
      chosen = readable;
    } else {
      const scored = readable.map((p) => {
        const toks = contentTokens(p.text);
        let hits = 0;
        for (const t of toks) if (qTokens.has(t)) hits++;
        const score = wantsSummary || qTokens.size === 0 ? -p.page : hits / Math.sqrt(toks.length + 1);
        return { p, score };
      });
      scored.sort((a, b) => b.score - a.score || a.p.page - b.p.page);
      chosen = [];
      let used = 0;
      for (const { p } of scored) {
        const text = p.text.length > perDocBudget ? p.text.slice(0, perDocBudget) : p.text;
        if (used + text.length > perDocBudget && chosen.length > 0) continue;
        chosen.push({ ...p, text });
        used += text.length;
        if (used >= perDocBudget) break;
      }
      chosen.sort((a, b) => a.page - b.page);
    }

    return {
      index: i + 1,
      documentId: doc.documentId,
      name: doc.name,
      pageLabel: doc.pageLabel,
      pageCount: doc.pageCount,
      includedPages: chosen,
      unreadablePages,
    };
  });
}
