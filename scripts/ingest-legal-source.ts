// بَين — import ONE official legal text into the knowledge base (legal_sources + legal_chunks).
//
// Run with Node 22.18+/24 (TypeScript type stripping):
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/ingest-legal-source.ts \
//       --file path/to/official-text.txt --meta path/to/source.json [--dry-run] [--replace] [--supersede old-slug]
//
// Rules (see knowledge/README.md):
//   * Only texts copied from an official publication. Never generated, paraphrased or "reconstructed" text.
//   * The meta file records where and when the text was obtained; answers show this to users.
//   * --dry-run prints how the text was split into articles without writing anything. Always run it first.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { splitIntoArticles } from "../supabase/functions/_shared/articles.ts";

interface SourceMeta {
  slug: string;
  title: string;
  jurisdiction: string;
  issuer?: string;
  sourceUrl: string;
  issuedOn?: string;
  versionLabel?: string;
  retrievedAt?: string;
  notes?: string;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
function die(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(2);
}

const file = arg("file") ?? die("--file is required (UTF-8 text of the official publication).");
const metaPath = arg("meta") ?? die("--meta is required (JSON, see knowledge/source.example.json).");
const dryRun = flag("dry-run");
const replace = flag("replace");
const supersede = arg("supersede");

const meta = JSON.parse(readFileSync(metaPath, "utf8")) as SourceMeta;
for (const k of ["slug", "title", "jurisdiction", "sourceUrl"] as const) if (!meta[k]?.trim()) die(`meta.${k} is required.`);
if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(meta.slug)) die("meta.slug must be lowercase latin letters, digits and dashes.");
if (!/^https:\/\//.test(meta.sourceUrl)) die("meta.sourceUrl must be the https link of the official publication.");
if (/رابط-النشر|example-regulation|كما ورد/.test(JSON.stringify(meta))) die("meta still contains placeholder values from source.example.json.");
if (meta.retrievedAt && Number.isNaN(Date.parse(meta.retrievedAt))) die("meta.retrievedAt must be an ISO date.");

const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
if (text.trim().length < 50) die("The text file is (almost) empty.");
const sha = createHash("sha256").update(text).digest("hex");
const chunks = splitIntoArticles(text);
if (!chunks.length) die("No content found.");

const withRef = chunks.filter((c) => c.articleRef && c.articleRef !== "ديباجة").length;
console.log(`source: ${meta.title} (${meta.slug})`);
console.log(`sha256: ${sha}`);
console.log(`chunks: ${chunks.length}, with an article number: ${withRef}`);
for (const c of chunks.slice(0, 8)) console.log(`  #${c.ordinal}  ${c.articleRef ?? "—"}  ${c.content.slice(0, 70).replace(/\s+/g, " ")}…`);
if (chunks.length > 8) console.log(`  … ${chunks.length - 8} more`);
if (withRef === 0) console.warn("! No article headers were detected. Check the text before importing: answers could not cite article numbers.");

if (dryRun) {
  console.log("Dry run — nothing written.");
} else {
  const url = process.env.SUPABASE_URL ?? die("SUPABASE_URL is not set.");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? die("SUPABASE_SERVICE_ROLE_KEY is not set.");
  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data: existing, error: exErr } = await db.from("legal_sources").select("id, content_sha256").eq("slug", meta.slug).maybeSingle();
  if (exErr) die(`database error: ${exErr.message}`);
  if (existing && existing.content_sha256 === sha && !replace) {
    console.log("Already imported with the same content — nothing to do.");
  } else {
    if (existing && !replace) die(`slug "${meta.slug}" exists with different content. Use a new slug for a new version (and --supersede), or --replace to overwrite.`);
    const row = {
      slug: meta.slug,
      title: meta.title.trim(),
      jurisdiction: meta.jurisdiction.trim(),
      issuer: meta.issuer?.trim() || null,
      source_url: meta.sourceUrl.trim(),
      issued_on: meta.issuedOn?.trim() || null,
      version_label: meta.versionLabel?.trim() || null,
      retrieved_at: meta.retrievedAt ?? new Date().toISOString(),
      content_sha256: sha,
      status: "draft",
      notes: meta.notes?.trim() || null,
      updated_at: new Date().toISOString(),
    };
    // written as "draft" first so a half-imported source is never searched
    const { data: src, error: upErr } = await db.from("legal_sources").upsert(row, { onConflict: "slug" }).select("id").single();
    if (upErr || !src) die(`could not save the source: ${upErr?.message}`);
    const { error: delErr } = await db.from("legal_chunks").delete().eq("source_id", src.id);
    if (delErr) die(`could not clear old chunks: ${delErr.message}`);
    for (let i = 0; i < chunks.length; i += 200) {
      const { error } = await db.from("legal_chunks").insert(
        chunks.slice(i, i + 200).map((c) => ({ source_id: src.id, ordinal: c.ordinal, article_ref: c.articleRef, heading: c.heading, content: c.content })),
      );
      if (error) die(`could not insert chunks (source left as draft): ${error.message}`);
    }
    const { error: actErr } = await db.from("legal_sources").update({ status: "active" }).eq("id", src.id);
    if (actErr) die(`could not activate the source: ${actErr.message}`);
    console.log(`✓ imported ${chunks.length} chunks and activated "${meta.slug}".`);
    if (supersede) {
      const { error } = await db.from("legal_sources").update({ status: "superseded" }).eq("slug", supersede);
      if (error) die(`could not mark "${supersede}" as superseded: ${error.message}`);
      console.log(`✓ "${supersede}" marked as superseded (kept for history, no longer searched).`);
    }
  }
}
