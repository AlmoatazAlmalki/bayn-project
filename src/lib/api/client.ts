import { supabase } from "@/integrations/supabase/client";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, "") ?? "";
export const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
const PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
    public data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const NETWORK_ERROR = "تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت ثم أعد المحاولة.";

export async function authHeaders(json = true): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError("يلزم تسجيل الدخول.", "unauthenticated", 401);
  return {
    apikey: PUBLISHABLE_KEY,
    Authorization: `Bearer ${token}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

export async function toApiError(res: Response): Promise<ApiError> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const fallback =
    res.status === 401 ? "انتهت الجلسة. سجّل الدخول من جديد."
    : res.status === 429 ? "عدد كبير من الطلبات. حاول بعد قليل."
    : res.status >= 500 ? "الخدمة غير متاحة مؤقتاً. حاول بعد قليل."
    : "تعذّر تنفيذ الطلب.";
  return new ApiError(String(data.error ?? fallback), String(data.code ?? `http_${res.status}`), res.status, data);
}

export async function callFunction<T>(name: string, body: unknown, init: { signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${FUNCTIONS_URL}/${name}`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(body ?? {}),
      signal: init.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    if (e instanceof ApiError) throw e;
    throw new ApiError(NETWORK_ERROR, "network", 0);
  }
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}
