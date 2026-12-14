import { supabase } from "@/integrations/supabase/client";
import { store } from "@/lib/store";
import type { Conversation, RiskLevel } from "@/lib/types";

interface CloudRow {
  id: string;
  user_id: string;
  title: string;
  summary: string | null;
  category: string;
  risk_level: string;
  pinned: boolean;
  archived: boolean;
  locked: boolean;
  auto_titled: boolean;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
  messages: any;
  timeline: any;
  activity: any;
}

function toConv(r: CloudRow): Conversation {
  return {
    id: r.id,
    title: r.title,
    summary: r.summary ?? "",
    category: r.category,
    riskLevel: (r.risk_level as RiskLevel) || "low",
    pinned: !!r.pinned,
    archived: !!r.archived,
    locked: !!r.locked,
    autoTitled: !!r.auto_titled,
    lastSeenAt: r.last_seen_at ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messages: Array.isArray(r.messages) ? r.messages : [],
    timeline: Array.isArray(r.timeline) ? r.timeline : [],
    activity: Array.isArray(r.activity) ? r.activity : [],
  };
}

function toRow(c: Conversation, userId: string) {
  return {
    id: c.id,
    user_id: userId,
    title: c.title,
    summary: c.summary ?? null,
    category: c.category,
    risk_level: c.riskLevel,
    pinned: !!c.pinned,
    archived: !!c.archived,
    locked: !!c.locked,
    auto_titled: !!c.autoTitled,
    last_seen_at: c.lastSeenAt ?? null,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
    messages: c.messages,
    timeline: c.timeline,
    activity: c.activity ?? [],
  };
}

/** Pull all cloud conversations into local store (merging by latest updatedAt). */
export async function pullCloud(userId: string): Promise<number> {
  const { data, error } = await supabase
    .from("conversations")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  const cloudRows = (data as CloudRow[]) ?? [];

  const localById = new Map(store.listAll().map((c) => [c.id, c]));
  for (const row of cloudRows) {
    const cloud = toConv(row);
    const local = localById.get(cloud.id);
    if (!local || +new Date(cloud.updatedAt) >= +new Date(local.updatedAt)) {
      store.upsert(cloud);
    }
  }
  return cloudRows.length;
}

/** Push every local conversation to the cloud (initial migration on first sign-in). */
export async function pushAllLocal(userId: string): Promise<number> {
  const all = store.listAll();
  if (all.length === 0) return 0;
  const rows = all.map((c) => toRow(c, userId));
  const CHUNK = 25;
  let n = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const { error } = await supabase.from("conversations").upsert(slice as any, { onConflict: "id" });
    if (error) throw error;
    n += slice.length;
  }
  return n;
}

/** Push a single conversation (used on every change while signed-in). */
export async function pushOne(userId: string, c: Conversation): Promise<void> {
  const { error } = await supabase.from("conversations").upsert([toRow(c, userId)] as any, { onConflict: "id" });
  if (error) throw error;
}

/** Delete a conversation from the cloud. */
export async function removeCloud(id: string): Promise<void> {
  const { error } = await supabase.from("conversations").delete().eq("id", id);
  if (error) throw error;
}
