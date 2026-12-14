import { describe, expect, it } from "vitest";
import { arNormalize, articleNumber, buildSearchQuery, contentTokens } from "./arabic.ts";
import { splitIntoArticles } from "./articles.ts";
import { selectDocumentContext, type StoredDocument } from "./documentContext.ts";
import { looksLikeUtf8Text, sniffAudio, sniffDocument, sniffImageDataUrl } from "./sniff.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("arabic helpers", () => {
  it("normalises diacritics, alef forms and digits like the SQL function", () => {
    expect(arNormalize("الْمَادَّةُ ٱلأُولَى: إجازة مَرَضيّة ١٢")).toBe("الماده الاولي: اجازه مرضيه 12");
  });
  it("drops stopwords and builds a compact search query", () => {
    expect(contentTokens("ما هي عقوبة الغياب؟")).toEqual(["عقوبه", "غياب"]);
    expect(buildSearchQuery("ما عقوبة الغياب", "الغياب بدون إذن")).toBe("عقوبه غياب بدون اذن");
  });
  it("reads article numbers from digits and ordinal words", () => {
    expect(articleNumber("المادة (12)")).toBe(12);
    expect(articleNumber("مادة ٧")).toBe(7);
    expect(articleNumber("المادة الثانية عشرة")).toBe(12);
    expect(articleNumber("المادة الأولى (جزء 2)")).toBe(1);
    expect(articleNumber("المادة 30 (جزء 2)")).toBe(30);
    expect(articleNumber(null)).toBeNull();
  });
});

describe("splitIntoArticles (synthetic text)", () => {
  const text = [
    "نظام تجريبي للاختبار — نص مُختلق لأغراض الاختبار فقط",
    "المادة الأولى:",
    "يقصد بالألفاظ الآتية المعاني المبينة أمامها.",
    "المادة (2): يسري هذا النظام التجريبي على العينات.",
    "مادة 3 - نص المادة الثالثة",
    "سطر ثانٍ للمادة الثالثة.",
  ].join("\n");

  it("detects article headers in their common forms", () => {
    const chunks = splitIntoArticles(text);
    expect(chunks.map((c) => c.articleRef)).toEqual([null, "المادة الأولى", "المادة 2", "المادة 3"]);
    expect(chunks[0].heading).toBe("ديباجة");
    expect(chunks[2].content).toBe("يسري هذا النظام التجريبي على العينات.");
    expect(chunks[3].content).toBe("نص المادة الثالثة\nسطر ثانٍ للمادة الثالثة.");
  });

  it("splits very long articles into numbered parts", () => {
    const long = "المادة 9:\n" + Array.from({ length: 60 }, (_, i) => `فقرة تجريبية رقم ${i} `.repeat(6)).join("\n");
    const chunks = splitIntoArticles(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].articleRef).toBe("المادة 9 (جزء 1)");
    expect(chunks.every((c) => c.content.length <= 2500)).toBe(true);
  });

  it("falls back to plain chunks when there are no article headers", () => {
    const chunks = splitIntoArticles("فقرة أولى.\nفقرة ثانية.");
    expect(chunks).toHaveLength(1);
    expect(chunks[0].articleRef).toBeNull();
    expect(chunks[0].heading).toBeNull();
  });
});

describe("selectDocumentContext", () => {
  const doc = (pages: string[]): StoredDocument => ({
    documentId: "d",
    name: "ملف.pdf",
    pageLabel: "page",
    pageCount: pages.length,
    pages: pages.map((text, i) => ({ page: i + 1, text, quality: text ? "good" : "unreadable" })),
  });

  it("includes every readable page when it fits and reports unreadable ones", () => {
    const [d] = selectDocumentContext("لخص", [doc(["صفحة أولى", "", "صفحة ثالثة"])]);
    expect(d.includedPages.map((p) => p.page)).toEqual([1, 3]);
    expect(d.unreadablePages).toEqual([2]);
  });

  it("prefers pages that match the question when over budget, keeping page order", () => {
    const filler = "نص عام لا علاقة له ".repeat(80);
    const pages = [filler, filler, "تفاصيل قرار النقل التأديبي وأسبابه " + filler.slice(0, 200), filler];
    const [d] = selectDocumentContext("ما أسباب قرار النقل؟", [doc(pages)], 2600);
    const included = d.includedPages.map((p) => p.page);
    expect(included).toContain(3);
    expect(included.length).toBeLessThan(4);
    expect([...included].sort((a, b) => a - b)).toEqual(included);
    expect(d.includedPages.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(2600);
  });
});

describe("file sniffing", () => {
  it("accepts real PDF / PNG / JPEG / WEBP signatures", () => {
    expect(sniffDocument(enc("%PDF-1.7\n..."), "a.pdf")?.kind).toBe("pdf");
    expect(sniffDocument(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "a.png")?.mime).toBe("image/png");
    expect(sniffDocument(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "a.jpg")?.mime).toBe("image/jpeg");
    expect(sniffDocument(enc("RIFF\0\0\0\0WEBPVP8 "), "a.webp")?.mime).toBe("image/webp");
  });

  it("does not trust the extension", () => {
    expect(sniffDocument(enc("MZ\x90\0 executable"), "contract.pdf")).toBeNull();
    expect(sniffDocument(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "notes.txt")?.kind).toBe("image");
    expect(sniffDocument(new Uint8Array([0, 1, 2, 3, 0, 0]), "notes.txt")).toBeNull();
  });

  it("accepts UTF-8 Arabic text and docx only with a .docx name", () => {
    expect(sniffDocument(enc("﻿نص عربي واضح\nسطر ثانٍ"), "a.txt")?.kind).toBe("text");
    expect(sniffDocument(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]), "a.docx")?.kind).toBe("docx");
    expect(sniffDocument(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]), "a.xlsx")).toBeNull();
    expect(looksLikeUtf8Text(new Uint8Array([0xc3, 0x28]))).toBe(false);
  });

  it("recognises recorder audio containers", () => {
    expect(sniffAudio(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0]))).toBe("audio/webm");
    expect(sniffAudio(enc("OggS\0"))).toBe("audio/ogg");
    expect(sniffAudio(enc("\0\0\0\x18ftypmp42"))).toBe("audio/mp4");
    expect(sniffAudio(enc("<html>"))).toBeNull();
  });

  it("validates OCR page images by content, not by the data URL prefix", () => {
    const png = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0));
    expect(sniffImageDataUrl(`data:image/png;base64,${png}`)?.mime).toBe("image/png");
    expect(sniffImageDataUrl(`data:image/jpeg;base64,${png}`)).toBeNull();
    expect(sniffImageDataUrl(`data:image/png;base64,${btoa("<svg onload=alert(1)>")}`)).toBeNull();
  });
});
