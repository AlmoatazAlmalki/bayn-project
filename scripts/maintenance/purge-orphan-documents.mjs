// بَين — remove uploaded files that no longer belong to any document row.
//
// Why: deleting a conversation from the app removes its files (documents → delete_conversation),
// but deleting a USER account (e.g. from the Supabase dashboard) cascades the database rows only;
// Storage objects are not deleted by Postgres. This script finds those orphans.
//
// Usage (service role key required; never commit it):
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/maintenance/purge-orphan-documents.mjs          # dry run
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/maintenance/purge-orphan-documents.mjs --apply  # delete
//
// Files younger than --min-age-minutes (default 60) are skipped: an upload stores the file a
// moment before its database row exists.
import { createClient } from "@supabase/supabase-js";

const BUCKET = "documents";
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(2);
}
const apply = process.argv.includes("--apply");
const ageArg = process.argv.find((a) => a.startsWith("--min-age-minutes="));
const minAgeMs = (ageArg ? Number(ageArg.split("=")[1]) : 60) * 60_000;

const admin = createClient(url, key, { auth: { persistSession: false } });

async function listAll(prefix) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(BUCKET).list(prefix, { limit: 1000, offset });
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

// layout: {user_id}/{conversation_id}/{document_id}
const files = [];
for (const userDir of await listAll("")) {
  for (const convDir of await listAll(userDir.name)) {
    for (const f of await listAll(`${userDir.name}/${convDir.name}`)) {
      if (f.id) files.push({ path: `${userDir.name}/${convDir.name}/${f.name}`, createdAt: f.created_at });
    }
  }
}

const known = new Set();
for (let from = 0; ; from += 1000) {
  const { data, error } = await admin.from("documents").select("storage_path").not("storage_path", "is", null).range(from, from + 999);
  if (error) throw error;
  data.forEach((d) => known.add(d.storage_path));
  if (data.length < 1000) break;
}

const now = Date.now();
const orphans = files.filter((f) => !known.has(f.path) && now - Date.parse(f.createdAt ?? 0) > minAgeMs);
console.log(`files: ${files.length}, referenced: ${files.length - files.filter((f) => !known.has(f.path)).length}, orphans older than ${minAgeMs / 60000} min: ${orphans.length}`);

if (!apply) {
  console.log("Dry run — nothing deleted. Re-run with --apply to delete the orphans.");
} else {
  let deleted = 0;
  for (let i = 0; i < orphans.length; i += 100) {
    const { error } = await admin.storage.from(BUCKET).remove(orphans.slice(i, i + 100).map((o) => o.path));
    if (error) {
      console.error("delete failed:", error.message);
      process.exitCode = 1;
      break;
    }
    deleted += Math.min(100, orphans.length - i);
  }
  console.log(`deleted ${deleted} orphan file(s).`);
}
