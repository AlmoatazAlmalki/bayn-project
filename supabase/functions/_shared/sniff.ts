// Content-based file type detection. The file name / declared MIME type are
// never trusted on their own: the magic bytes must agree.

export type DocKind = "pdf" | "image" | "text" | "docx";

export interface SniffResult {
  kind: DocKind;
  mime: string;
}

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

function startsWith(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[offset + i] !== sig[i]) return false;
  return true;
}

function ascii(bytes: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...bytes.subarray(start, Math.min(bytes.length, start + len)));
}

/** True when the whole buffer is valid UTF-8 and contains no NUL/control garbage. */
export function looksLikeUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  let control = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0) return false;
    if (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12) control++;
  }
  return control / text.length < 0.01;
}

/** Detects a supported upload from its bytes. `zipHasWordDocument` is checked by the caller for ZIPs. */
export function sniffDocument(bytes: Uint8Array, fileName = ""): SniffResult | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { kind: "pdf", mime: "application/pdf" }; // %PDF-
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: "image", mime: "image/jpeg" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: "image", mime: "image/png" };
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return { kind: "image", mime: "image/webp" };
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) && /\.docx$/i.test(fileName)) {
    return { kind: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
  }
  if (/\.(txt|md|text)$/i.test(fileName) || !/\.[a-z0-9]{1,6}$/i.test(fileName)) {
    // strip UTF-8 BOM
    const body = startsWith(bytes, [0xef, 0xbb, 0xbf]) ? bytes.subarray(3) : bytes;
    if (looksLikeUtf8Text(body)) return { kind: "text", mime: "text/plain" };
  }
  return null;
}

export type AudioMime = "audio/webm" | "audio/ogg" | "audio/mp4" | "audio/wav" | "audio/mpeg";

export function sniffAudio(bytes: Uint8Array): AudioMime | null {
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return "audio/webm"; // EBML (webm/matroska)
  if (ascii(bytes, 0, 4) === "OggS") return "audio/ogg";
  if (ascii(bytes, 4, 4) === "ftyp") return "audio/mp4";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return "audio/wav";
  if (ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  return null;
}

export function sniffImageDataUrl(dataUrl: string): { mime: "image/jpeg" | "image/png" | "image/webp"; bytes: Uint8Array } | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const s = sniffDocument(bytes, "x.img");
  if (!s || s.kind !== "image" || s.mime !== m[1]) return null;
  return { mime: m[1] as "image/jpeg" | "image/png" | "image/webp", bytes };
}
