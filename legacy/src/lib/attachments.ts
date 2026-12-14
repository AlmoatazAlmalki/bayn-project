import type { Attachment, AttachmentKind } from "./types";

export const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8MB per file
export const MAX_FILES = 4;

export function kindFromMime(mime: string, name: string): AttachmentKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  return "file";
}

export function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export async function fileToAttachment(file: File): Promise<Attachment> {
  const dataUrl = await readAsDataUrl(file);
  return {
    id: crypto.randomUUID(),
    kind: kindFromMime(file.type, file.name),
    name: file.name,
    mime: file.type || "application/octet-stream",
    size: file.size,
    dataUrl,
  };
}

export function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Build the multimodal payload sent to the AI: text + image_url parts.
 *  Non-image attachments are summarized inline (model does not consume them). */
export function buildContentParts(
  text: string,
  attachments: Attachment[] | undefined,
): unknown {
  if (!attachments || attachments.length === 0) return text;

  const parts: any[] = [];
  const nonImage: Attachment[] = [];
  for (const a of attachments) {
    if (a.kind === "image" && a.dataUrl) {
      parts.push({ type: "image_url", image_url: { url: a.dataUrl } });
    } else {
      nonImage.push(a);
    }
  }

  let textPart = text || "";
  if (nonImage.length) {
    const lines = nonImage.map(
      (a) => `- ${a.kind === "pdf" ? "ملف PDF" : a.kind === "video" ? "فيديو" : a.kind === "audio" ? "صوت" : "ملف"}: ${a.name} (${humanSize(a.size)})`,
    );
    textPart =
      (textPart ? textPart + "\n\n" : "") +
      `📎 المرفقات المُرسلة (للسياق فقط — لا أستطيع قراءة محتواها مباشرة):\n${lines.join("\n")}`;
  }

  parts.push({ type: "text", text: textPart || "حلّل المرفقات أعلاه." });
  return parts;
}
