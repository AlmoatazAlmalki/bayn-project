// Per-user quotas backed by public.consume_quota (works across edge instances).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.95.0";

export type QuotaKind = "chat" | "upload" | "ocr_page" | "stt" | "translate" | "compare";

// [limit, windowSeconds]
const LIMITS: Record<QuotaKind, Array<[number, number]>> = {
  chat: [[8, 60], [200, 86_400]],
  upload: [[15, 3_600], [60, 86_400]],
  ocr_page: [[40, 3_600], [200, 86_400]],
  stt: [[12, 600], [150, 86_400]],
  translate: [[20, 600]],
  compare: [[6, 3_600]],
};

export type QuotaResult = "ok" | "exceeded" | "error";

// Optional multiplier for all limits (e.g. QUOTA_SCALE=3 for local integration tests).
const SCALE = Math.max(0.1, Number(Deno.env.get("QUOTA_SCALE") ?? "1") || 1);

export async function consumeQuota(admin: SupabaseClient, userId: string, kind: QuotaKind, units = 1): Promise<QuotaResult> {
  for (const [limit, window] of LIMITS[kind]) {
    const { data, error } = await admin.rpc("consume_quota", {
      p_user: userId,
      p_kind: `${kind}@${window}`,
      p_limit: Math.max(1, Math.round(limit * SCALE)),
      p_window_seconds: window,
      p_units: units,
    });
    if (error) return "error";
    if (data !== true) return "exceeded";
  }
  return "ok";
}

export const QUOTA_MESSAGE = "تجاوزت الحد المسموح من الطلبات لهذه الخدمة. حاول لاحقاً.";
