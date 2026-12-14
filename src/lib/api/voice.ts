import { ApiError, authHeaders, FUNCTIONS_URL, NETWORK_ERROR, toApiError } from "./client";

export const MAX_RECORDING_SECONDS = 120;

/** Sends a recording for Arabic transcription. The audio is not stored by the app. */
export async function transcribeAudio(blob: Blob, signal?: AbortSignal): Promise<string> {
  const ext = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
  const fd = new FormData();
  fd.append("file", new File([blob], `voice.${ext}`, { type: blob.type || "audio/webm" }));
  let res: Response;
  try {
    res = await fetch(`${FUNCTIONS_URL}/stt-transcribe`, { method: "POST", headers: await authHeaders(false), body: fd, signal });
  } catch (e) {
    if ((e as Error).name === "AbortError" || e instanceof ApiError) throw e;
    throw new ApiError(NETWORK_ERROR, "network", 0);
  }
  if (!res.ok) throw await toApiError(res);
  const data = await res.json();
  return String(data.text ?? "").trim();
}
