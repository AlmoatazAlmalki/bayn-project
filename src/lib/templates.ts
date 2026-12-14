export const ASSISTANT_NAME = "بَين";

// Topic label shown in the session list. It is a navigation aid only — it is not a
// legal classification and carries no risk assessment.
export const CATEGORY_KEYWORDS: { category: string; patterns: RegExp }[] = [
  { category: "انضباط عسكري", patterns: /غياب|انضباط|مخالفة|تأخر|عقوبة/i },
  { category: "تحقيق وإحالة", patterns: /تحقيق|إحالة|استجواب|محكمة/i },
  { category: "مذكرات وصياغات", patterns: /مذكرة|صياغة|تظلم|طلب/i },
  { category: "ترقيات وقرارات", patterns: /ترقية|قرار|أقدمية|نقل|ندب/i },
  { category: "خدمة وتقاعد", patterns: /تقاعد|خدمة|إنهاء|استقالة|نهاية/i },
];

export function inferCategory(text: string): string {
  for (const { category, patterns } of CATEGORY_KEYWORDS) {
    if (patterns.test(text)) return category;
  }
  return "استشارة عامة";
}
