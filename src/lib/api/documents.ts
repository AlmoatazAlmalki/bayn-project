import type { DocumentInfo } from "@/lib/types";
import { ApiError, authHeaders, callFunction, FUNCTIONS_URL, NETWORK_ERROR, toApiError } from "./client";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 4;
export const ACCEPTED_TYPES = ".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt,application/pdf,image/png,image/jpeg,image/webp,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const SUPPORTED_LABEL = "PDF، صور (JPG / PNG / WEBP)، Word (DOCX)، نص (TXT) — حتى 10 ميغابايت للملف";

const EXT_OK = /\.(pdf|png|jpe?g|webp|docx|txt)$/i;

/** Quick client-side pre-check (the server re-validates by file content). */
export function precheckFile(file: File): string | null {
  if (file.size === 0) return `الملف «${file.name}» فارغ.`;
  if (file.size > MAX_DOCUMENT_BYTES) return `الملف «${file.name}» أكبر من 10 ميغابايت.`;
  if (!EXT_OK.test(file.name)) return `صيغة «${file.name}» غير مدعومة. الصيغ المدعومة: ${SUPPORTED_LABEL}.`;
  return null;
}

export interface UploadResult {
  document: DocumentInfo;
  needsOcr: number[];
}

export async function uploadDocument(file: File, conversationId: string, signal?: AbortSignal): Promise<UploadResult> {
  const fd = new FormData();
  fd.append("conversationId", conversationId);
  fd.append("file", file, file.name);
  let res: Response;
  try {
    res = await fetch(`${FUNCTIONS_URL}/documents`, { method: "POST", headers: await authHeaders(false), body: fd, signal });
  } catch (e) {
    if ((e as Error).name === "AbortError" || e instanceof ApiError) throw e;
    throw new ApiError(NETWORK_ERROR, "network", 0);
  }
  if (!res.ok) throw await toApiError(res);
  const data = await res.json();
  const d = data.document;
  return {
    document: {
      id: d.id,
      name: d.name,
      kind: d.kind,
      size: d.size,
      pageCount: d.pageCount,
      pageLabel: d.kind === "pdf" || d.kind === "image" ? "page" : "section",
      status: d.status,
      note: d.note,
      unreadablePages: (data.pages ?? []).filter((p: { quality: string }) => p.quality === "unreadable").map((p: { page: number }) => p.page),
    },
    needsOcr: data.needsOcr ?? [],
  };
}

/**
 * Renders scanned PDF pages (no text layer) in the browser and sends each page image
 * for OCR, so page numbers are preserved. Pages that cannot be rendered are marked unreadable.
 */
export async function ocrScannedPages(
  file: File,
  documentId: string,
  pages: number[],
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ status: string; failedPages: number[] }> {
  const failed: number[] = [];
  let status = "partial";
  let pdf: { getPage: (n: number) => Promise<unknown>; destroy: () => Promise<void> } | null = null;
  try {
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pdf = (await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise) as any;
  } catch {
    const r = await callFunction<{ documentStatus: string }>("documents", { action: "skip_ocr", documentId, pages });
    return { status: r.documentStatus, failedPages: pages };
  }
  try {
    for (let i = 0; i < pages.length; i++) {
      if (signal?.aborted) break;
      onProgress(i, pages.length);
      const n = pages[i];
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const page: any = await pdf!.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 1600 / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        const image = canvas.toDataURL("image/jpeg", 0.82);
        canvas.width = canvas.height = 0; // release memory
        const r = await callFunction<{ documentStatus: string }>("documents", { action: "ocr_page", documentId, page: n, image }, { signal });
        status = r.documentStatus;
      } catch (e) {
        if ((e as Error).name === "AbortError") break;
        failed.push(n);
      }
    }
    onProgress(pages.length, pages.length);
    if (failed.length) {
      const r = await callFunction<{ documentStatus: string }>("documents", { action: "skip_ocr", documentId, pages: failed });
      status = r.documentStatus;
    }
  } finally {
    await pdf?.destroy().catch(() => {});
  }
  return { status, failedPages: failed };
}

export async function documentDownloadUrl(documentId: string): Promise<string> {
  const r = await callFunction<{ url: string }>("documents", { action: "signed_url", documentId });
  return r.url;
}

export async function deleteDocument(documentId: string): Promise<void> {
  await callFunction("documents", { action: "delete", documentId });
}
