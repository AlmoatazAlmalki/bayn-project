import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { AlertCircle, CornerDownLeft, FileText, Image as ImageIcon, Loader2, Mic, Paperclip, RotateCcw, Send, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DocumentInfo, QuotedRef } from "@/lib/types";
import { ACCEPTED_TYPES, deleteDocument, MAX_ATTACHMENTS, ocrScannedPages, precheckFile, SUPPORTED_LABEL, uploadDocument } from "@/lib/api/documents";
import { ApiError } from "@/lib/api/client";
import { MAX_RECORDING_SECONDS } from "@/lib/api/voice";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";

interface PendingAttachment {
  localId: string;
  file: File;
  status: "uploading" | "ocr" | "ready" | "partial" | "failed";
  progress?: { done: number; total: number };
  doc?: DocumentInfo;
  error?: string;
}

interface Props {
  disabled?: boolean;
  disabledReason?: string;
  busy?: boolean;
  quote?: QuotedRef | null;
  placeholder?: string;
  onClearQuote?: () => void;
  onStop?: () => void;
  /** Returns true once the server has accepted the message (input is cleared only then). */
  onSend: (text: string, attachments: DocumentInfo[], quote: QuotedRef | null) => Promise<boolean>;
  /** Creates the conversation on demand (uploads need one). */
  ensureConversation: () => Promise<string>;
}

export interface ComposerHandle {
  focus: () => void;
  openFilePicker: () => void;
  setText: (text: string) => void;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  { disabled, disabledReason, busy, quote, placeholder, onClearQuote, onStop, onSend, ensureConversation },
  outerRef,
) {
  const [value, setValue] = useState("");
  const [items, setItems] = useState<PendingAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const aborts = useRef(new Map<string, AbortController>());

  const voice = useVoiceRecorder((text) => {
    setValue((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    setNotice("تمت إضافة النص المفرّغ إلى خانة الكتابة — راجعه وعدّله قبل الإرسال.");
    setTimeout(() => textRef.current?.focus(), 0);
  });

  useImperativeHandle(outerRef, () => ({
    focus: () => textRef.current?.focus(),
    openFilePicker: () => fileRef.current?.click(),
    setText: (t: string) => {
      setValue(t);
      setTimeout(() => textRef.current?.focus(), 0);
    },
  }));

  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 220) + "px";
  }, [value]);

  // abort in-flight uploads/OCR if the composer goes away
  useEffect(() => () => aborts.current.forEach((c) => c.abort()), []);

  const patch = (id: string, p: Partial<PendingAttachment>) =>
    setItems((prev) => prev.map((it) => (it.localId === id ? { ...it, ...p } : it)));

  const processFile = async (item: PendingAttachment) => {
    const ctrl = new AbortController();
    aborts.current.set(item.localId, ctrl);
    try {
      const conversationId = await ensureConversation();
      const res = await uploadDocument(item.file, conversationId, ctrl.signal);
      let doc = res.document;
      if (res.needsOcr.length && doc.kind === "pdf") {
        patch(item.localId, { status: "ocr", doc, progress: { done: 0, total: res.needsOcr.length } });
        const r = await ocrScannedPages(item.file, doc.id, res.needsOcr, (done, total) => patch(item.localId, { progress: { done, total } }), ctrl.signal);
        doc = { ...doc, status: r.status as DocumentInfo["status"], unreadablePages: [...(doc.unreadablePages ?? []), ...r.failedPages] };
      }
      patch(item.localId, {
        status: doc.status === "failed" ? "failed" : doc.status === "partial" ? "partial" : "ready",
        doc,
        error: doc.status === "failed" ? "تعذّر استخراج أي نص مقروء من الملف." : undefined,
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      patch(item.localId, { status: "failed", error: e instanceof ApiError ? e.message : "تعذّر رفع الملف." });
    } finally {
      aborts.current.delete(item.localId);
    }
  };

  const handleFiles = (files: FileList | File[] | null) => {
    if (!files || disabled) return;
    const list = Array.from(files);
    const room = MAX_ATTACHMENTS - items.length;
    if (room <= 0) {
      setNotice(`الحد الأقصى ${MAX_ATTACHMENTS} مرفقات للرسالة الواحدة.`);
      return;
    }
    const accepted: PendingAttachment[] = [];
    const rejected: string[] = [];
    for (const f of list.slice(0, room)) {
      const err = precheckFile(f);
      if (err) rejected.push(err);
      else accepted.push({ localId: crypto.randomUUID(), file: f, status: "uploading" });
    }
    if (list.length > room) rejected.push(`تم تجاهل ${list.length - room} ملف لتجاوز الحد (${MAX_ATTACHMENTS}).`);
    setNotice(rejected.length ? rejected.join(" ") : null);
    if (accepted.length) {
      setItems((prev) => [...prev, ...accepted]);
      accepted.forEach((a) => void processFile(a));
    }
  };

  const removeItem = (it: PendingAttachment) => {
    aborts.current.get(it.localId)?.abort();
    setItems((prev) => prev.filter((x) => x.localId !== it.localId));
    if (it.doc) void deleteDocument(it.doc.id).catch(() => {});
  };

  const processing = items.some((i) => i.status === "uploading" || i.status === "ocr");
  const readyDocs = items.filter((i) => (i.status === "ready" || i.status === "partial") && i.doc).map((i) => i.doc!);
  const recordingUi = voice.state === "recording" || voice.state === "requesting" || voice.state === "transcribing";
  const canSend = !disabled && !busy && !sending && !processing && !recordingUi && (value.trim().length > 0 || readyDocs.length > 0);

  const submit = async () => {
    if (!canSend) return;
    setSending(true);
    setNotice(null);
    try {
      const ok = await onSend(value.trim(), readyDocs, quote ?? null);
      if (ok) {
        setValue("");
        setItems((prev) => prev.filter((i) => i.status === "failed"));
        onClearQuote?.();
      }
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
    if (e.key === "Escape" && recordingUi) voice.cancel();
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.items ?? []).filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter(Boolean) as File[];
    if (files.length) {
      e.preventDefault();
      handleFiles(files);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    handleFiles(e.dataTransfer?.files ?? null);
  };

  return (
    <div className="space-y-2">
      {quote && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-primary/5 border border-primary/30">
          <CornerDownLeft className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" aria-hidden />
          <div className="flex-1 min-w-0">
            <div className="text-[11px] font-bold text-primary mb-0.5">ردّ على {quote.role === "user" ? "رسالتك" : "بَين"}</div>
            <div className="text-xs text-muted-foreground line-clamp-2">{quote.excerpt}</div>
          </div>
          <button type="button" onClick={onClearQuote} className="text-muted-foreground hover:text-destructive p-1" aria-label="إلغاء الاقتباس">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {items.length > 0 && (
        <ul className="flex flex-wrap gap-2 p-2 rounded-xl bg-secondary/30 border border-border" aria-label="المرفقات">
          {items.map((it) => (
            <AttachmentChip key={it.localId} item={it} onRemove={() => removeItem(it)} />
          ))}
        </ul>
      )}

      {notice && (
        <div role="status" className="flex items-start gap-2 text-xs text-muted-foreground bg-secondary/40 border border-border rounded-lg px-3 py-2">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-primary" aria-hidden />
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="إخفاء" className="hover:text-foreground"><X className="h-3 w-3" /></button>
        </div>
      )}

      {voice.state === "error" && voice.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs bg-destructive/10 text-destructive border border-destructive/30 rounded-lg px-3 py-2">
          <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
          <span className="flex-1 min-w-[12rem]">{voice.error}</span>
          {voice.canRetry && (
            <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={voice.retry}>
              <RotateCcw className="h-3 w-3" /> إعادة التحويل
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={voice.dismissError}>إغلاق</Button>
        </div>
      )}

      <div
        className={cn(
          "relative glass-panel rounded-2xl ring-decor focus-within:shadow-glow transition-smooth overflow-hidden",
          dragOver && "ring-2 ring-primary shadow-glow",
          disabled && "opacity-80",
        )}
        onDrop={onDrop}
        onDragOver={(e) => { e.preventDefault(); if (!dragOver && !disabled) setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
      >
        {dragOver && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-primary/10 backdrop-blur-sm pointer-events-none text-primary font-bold text-sm">
            أفلت الملفات هنا
          </div>
        )}

        {recordingUi ? (
          <div className="flex items-center gap-3 px-4 py-3.5 min-h-[3.25rem]" role="status" aria-live="polite">
            {voice.state === "transcribing" ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
                <span className="text-sm flex-1">جارٍ تحويل الصوت إلى نص…</span>
              </>
            ) : voice.state === "requesting" ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
                <span className="text-sm flex-1">بانتظار إذن الميكروفون…</span>
              </>
            ) : (
              <>
                <span className="relative flex h-3 w-3" aria-hidden>
                  <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-destructive opacity-60" />
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-destructive" />
                </span>
                <span className="text-sm font-semibold tabular-nums" dir="ltr">{fmt(voice.elapsed)} / {fmt(MAX_RECORDING_SECONDS)}</span>
                <div className="flex-1 h-1.5 rounded-full bg-secondary overflow-hidden" aria-hidden>
                  <div className="h-full bg-primary transition-[width] duration-100" style={{ width: `${Math.round(voice.level * 100)}%` }} />
                </div>
                <span className="hidden sm:inline text-[11px] text-muted-foreground">يتوقف تلقائياً عند الصمت</span>
              </>
            )}
          </div>
        ) : (
          <textarea
            ref={textRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKey}
            onPaste={onPaste}
            disabled={disabled}
            maxLength={4000}
            aria-label="نص الرسالة"
            placeholder={disabled ? disabledReason ?? "" : placeholder ?? "اكتب سؤالك أو صف الحالة… (Enter للإرسال، Shift+Enter لسطر جديد)"}
            rows={1}
            className="w-full bg-transparent resize-none px-4 pt-3.5 pb-2 text-base sm:text-[0.95rem] outline-none placeholder:text-muted-foreground/70 max-h-[220px] leading-relaxed"
          />
        )}

        <input
          ref={fileRef}
          type="file"
          multiple
          accept={ACCEPTED_TYPES}
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            if (fileRef.current) fileRef.current.value = "";
          }}
        />

        <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-t border-border/50 bg-secondary/20">
          <div className="flex items-center gap-0.5">
            {recordingUi ? (
              <>
                {voice.state === "recording" && (
                  <Button type="button" size="sm" onClick={voice.stop} className="h-8 gap-1.5 text-xs">
                    <Square className="h-3.5 w-3.5" /> إيقاف وتحويل
                  </Button>
                )}
                <Button type="button" size="sm" variant="ghost" onClick={voice.cancel} className="h-8 text-xs">
                  إلغاء
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={() => fileRef.current?.click()}
                  disabled={disabled || busy || items.length >= MAX_ATTACHMENTS}
                  className="h-9 w-9 text-muted-foreground hover:text-primary"
                  title={`إرفاق مستند أو صورة — ${SUPPORTED_LABEL}`}
                  aria-label="إرفاق مستند أو صورة"
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={() => void voice.start()}
                  disabled={disabled || busy}
                  className="h-9 w-9 text-muted-foreground hover:text-primary"
                  title="إدخال صوتي بالعربية (يُرسل الصوت لمزود التحويل ولا يُحفظ)"
                  aria-label="بدء التسجيل الصوتي"
                >
                  <Mic className="h-4 w-4" />
                </Button>
                <span className="hidden md:inline text-[10px] text-muted-foreground ms-1">{SUPPORTED_LABEL}</span>
              </>
            )}
          </div>

          {busy && onStop ? (
            <Button type="button" size="sm" variant="outline" onClick={onStop} className="h-9 gap-1.5 rounded-xl text-xs" aria-label="إيقاف التوليد">
              <Square className="h-3.5 w-3.5" /> إيقاف
            </Button>
          ) : (
            <Button
              type="button"
              size="icon"
              onClick={() => void submit()}
              disabled={!canSend}
              aria-label="إرسال"
              title={processing ? "انتظر اكتمال معالجة المرفقات" : "إرسال"}
              className="h-9 w-9 rounded-xl bg-gradient-primary text-primary-foreground hover:opacity-90 disabled:opacity-40"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4 rtl:-scale-x-100" />}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
});

function AttachmentChip({ item, onRemove }: { item: PendingAttachment; onRemove: () => void }) {
  const Icon = /\.(png|jpe?g|webp)$/i.test(item.file.name) ? ImageIcon : FileText;
  const unit = item.doc?.pageLabel === "section" ? "مقطع" : "صفحة";
  let statusText = "";
  if (item.status === "uploading") statusText = "جارٍ الرفع والاستخراج…";
  else if (item.status === "ocr") statusText = `تعرّف ضوئي على الصفحات الممسوحة ${item.progress?.done ?? 0}/${item.progress?.total ?? 0}`;
  else if (item.status === "ready") statusText = `جاهز • ${item.doc?.pageCount ?? 0} ${unit}`;
  else if (item.status === "partial") {
    const bad = item.doc?.unreadablePages ?? [];
    statusText = bad.length ? `قراءة جزئية — تعذّر: ${bad.slice(0, 6).join("، ")}${bad.length > 6 ? "…" : ""}` : "قراءة جزئية";
  } else statusText = item.error ?? "فشل";

  return (
    <li
      className={cn(
        "relative h-auto min-h-14 min-w-[11rem] max-w-[17rem] rounded-lg border px-3 py-2 flex items-center gap-2 bg-secondary/60",
        item.status === "failed" && "border-destructive/50 bg-destructive/5",
        item.status === "partial" && "border-warning/50",
      )}
    >
      {item.status === "uploading" || item.status === "ocr" ? (
        <Loader2 className="h-5 w-5 text-primary animate-spin flex-shrink-0" aria-hidden />
      ) : item.status === "failed" ? (
        <AlertCircle className="h-5 w-5 text-destructive flex-shrink-0" aria-hidden />
      ) : (
        <Icon className="h-5 w-5 text-primary flex-shrink-0" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-xs font-bold text-foreground truncate" title={item.file.name}>{item.file.name}</div>
        <div className={cn("text-[10px] leading-snug", item.status === "failed" ? "text-destructive" : "text-muted-foreground")} role="status">
          {statusText}
        </div>
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="h-6 w-6 flex-shrink-0 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10 flex items-center justify-center"
        aria-label={`إزالة ${item.file.name}`}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}
