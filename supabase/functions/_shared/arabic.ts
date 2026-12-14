// Arabic text helpers shared by edge functions (Deno) and unit tests (Vitest).
// Keep this file free of runtime-specific imports.

const DIACRITICS = /[ً-ٰٟـ]/g;
const AR_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** Mirrors public.ar_normalize() in SQL. */
export function arNormalize(input: string): string {
  return (input ?? "")
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(AR_INDIC_DIGITS.indexOf(d)))
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set(
  [
    "في", "من", "على", "الى", "إلى", "عن", "مع", "هذا", "هذه", "ذلك", "تلك", "ان", "أن", "إن", "كان",
    "كانت", "ثم", "او", "أو", "لا", "ما", "ماذا", "كل", "بعض", "قد", "لم", "لن", "هو", "هي", "هم",
    "انا", "أنا", "نحن", "انت", "أنت", "هل", "كيف", "متى", "لماذا", "اين", "أين", "التي", "الذي",
    "الذين", "عند", "بعد", "قبل", "حتى", "اذا", "إذا", "لي", "لك", "له", "لها", "بين", "غير", "يا",
    "أي", "اي", "و", "ف", "ب", "ل", "ك", "يجب", "يمكن", "علي", "عليه", "فيه", "منه", "بها", "به",
    "the", "and", "or", "of", "to", "in", "for", "is", "a", "an", "on", "with", "by", "what", "how",
  ].map(arNormalize),
);

const PREFIXES = ["وال", "فال", "بال", "كال", "لل", "ال"];

/** Lower-cased, normalised content words (≥ 2 chars, stopwords removed, light prefix stripping). */
export function contentTokens(text: string): string[] {
  const words = arNormalize(text.toLowerCase())
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    if (STOPWORDS.has(w)) continue;
    let t = w;
    for (const p of PREFIXES) {
      if (t.startsWith(p) && t.length - p.length >= 3) {
        t = t.slice(p.length);
        break;
      }
    }
    if (t.length >= 2 && !STOPWORDS.has(t)) out.push(t);
  }
  return out;
}

/** Search query for the legal knowledge base: content words only, deduplicated. */
export function buildSearchQuery(...parts: string[]): string {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of parts) {
    for (const t of contentTokens(part ?? "")) {
      if (!seen.has(t)) {
        seen.add(t);
        tokens.push(t);
      }
    }
  }
  return tokens.slice(0, 24).join(" ");
}

const ORDINALS: Record<string, number> = {
  الاولي: 1, الثانيه: 2, الثالثه: 3, الرابعه: 4, الخامسه: 5, السادسه: 6, السابعه: 7, الثامنه: 8,
  التاسعه: 9, العاشره: 10, "الحاديه عشره": 11, "الثانيه عشره": 12, "الثالثه عشره": 13,
  "الرابعه عشره": 14, "الخامسه عشره": 15, "السادسه عشره": 16, "السابعه عشره": 17,
  "الثامنه عشره": 18, "التاسعه عشره": 19, العشرون: 20,
};

/** Extracts an article number from refs such as "المادة (12)", "مادة 12", "المادة الثانية عشرة". */
export function articleNumber(ref: string | null | undefined): number | null {
  if (!ref) return null;
  const n = arNormalize(ref).replace(/\(\s*جزء\s*\d+\s*\)/g, " ").trim();
  const digits = n.match(/(\d{1,4})/);
  if (digits) return Number(digits[1]);
  const words = n.replace(/^(ال)?ماده\s*/, "").replace(/[:：\-–—()[\]]/g, " ").replace(/\s+/g, " ").trim();
  if (ORDINALS[words] !== undefined) return ORDINALS[words];
  const first = words.split(" ")[0];
  return ORDINALS[first] ?? null;
}
