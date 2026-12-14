// بَين — what the legal knowledge base actually contains.
//
// GET/POST → {
//   sources: imported legal sources with provenance and article counts (used for citations),
//   officialIndex: titles/links scraped from the MoD regulations page (cached 6h) —
//                  link titles only, NOT imported texts and never used as citations.
// }
import { requireUser } from "../_shared/auth.ts";
import { fail, json, logEvent, preflight } from "../_shared/http.ts";

const INDEX_URL = "https://mod.gov.sa/ar/Ministry/Pages/MilitaryRegulations.aspx";
const INDEX_TTL_MS = 6 * 60 * 60 * 1000;

interface IndexItem { title: string; href: string }

async function scrapeIndex(): Promise<IndexItem[]> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(INDEX_URL, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; BaynBot/1.0)", Accept: "text/html", "Accept-Language": "ar" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const items: IndexItem[] = [];
    const seen = new Set<string>();
    for (const m of html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([^<]{4,200})<\/a>/g)) {
      let href = m[1].trim();
      const title = m[2].replace(/\s+/g, " ").trim();
      if (!title || seen.has(title) || !/(نظام|لائحة|تعليمات|قرار|مرسوم|عقوبات|الخدمة|عسكر)/.test(title)) continue;
      if (href.startsWith("/")) href = "https://mod.gov.sa" + href;
      if (!/^https:\/\//.test(href)) continue;
      seen.add(title);
      items.push({ title, href });
      if (items.length >= 80) break;
    }
    return items;
  } finally {
    clearTimeout(t);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  const auth = await requireUser(req);
  if (auth instanceof Response) return auth;
  const { admin } = auth;

  const { data: sources, error } = await admin
    .from("legal_sources")
    .select("id, slug, title, jurisdiction, issuer, source_url, issued_on, version_label, retrieved_at, status, legal_chunks(count)")
    .order("title");
  if (error) return fail(req, 503, "db_unavailable", "تعذّر قراءة قاعدة المعرفة.");

  const { data: cached } = await admin.from("regulations_cache").select("items, fetched_at").eq("source", "mod_sa_military_regulations").maybeSingle();
  let index = { items: (cached?.items as IndexItem[]) ?? [], fetchedAt: (cached?.fetched_at as string) ?? null, status: "cached" as string };
  const stale = !cached?.fetched_at || Date.now() - Date.parse(cached.fetched_at as string) > INDEX_TTL_MS;
  if (stale) {
    try {
      const items = await scrapeIndex();
      if (items.length) {
        const fetchedAt = new Date().toISOString();
        await admin.from("regulations_cache").upsert({ source: "mod_sa_military_regulations", url: INDEX_URL, items, fetched_at: fetchedAt });
        index = { items, fetchedAt, status: "fresh" };
      } else {
        index.status = index.items.length ? "stale" : "unavailable";
      }
    } catch (e) {
      logEvent("regulations-list", "index_unreachable", { message: String((e as Error)?.message ?? "").slice(0, 60) });
      index.status = index.items.length ? "stale" : "unavailable";
    }
  }

  return json(req, {
    sources: (sources ?? []).map((s) => ({
      id: s.id,
      slug: s.slug,
      title: s.title,
      jurisdiction: s.jurisdiction,
      issuer: s.issuer,
      sourceUrl: s.source_url,
      issuedOn: s.issued_on,
      versionLabel: s.version_label,
      retrievedAt: s.retrieved_at,
      status: s.status,
      chunkCount: (s.legal_chunks as unknown as Array<{ count: number }>)?.[0]?.count ?? 0,
    })),
    officialIndex: { url: INDEX_URL, ...index },
  });
});
