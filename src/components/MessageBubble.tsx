import { useMemo, useState } from "react";
import { AlertTriangle, BookOpen, Copy, CornerDownLeft, ExternalLink, FileText, Languages, Loader2, RotateCcw, ShieldAlert, User, X } from "lucide-react";
import { toast } from "sonner";
import { ASSISTANT_NAME } from "@/lib/templates";
import type { AnswerWarning, ChatMessage, Citation } from "@/lib/types";
import { translateText } from "@/lib/api/chat";
import { documentDownloadUrl } from "@/lib/api/documents";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { citationLabel, Markdown } from "./Markdown";
import { BainLogo } from "./BainLogo";

const dateFmt = new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium" });

function warningText(w: AnswerWarning): string | null {
  switch (w.type) {
    case "no_legal_sources":
      return "لا تتوفر في قاعدة المعرفة نصوص نظامية معتمدة تغطي هذا السؤال؛ الإجابة توجيه عام غير مستند إلى نص.";
    case "no_citations":
      return "لم تُربط هذه الإجابة بأي نص نظامي من المصادر المسترجعة.";
    case "unverified_article":
      return `ورد ذكر «${w.text}» دون أن يكون ضمن النصوص المسترجعة — تحقّق منه من المصدر الرسمي.`;
    case "article_from_document_only":
      return `«${w.text}» مذكورة في مستندك فقط، ولم يُتحقق منها من مصدر نظامي معتمد.`;
    default:
      return null;
  }
}

function summarizeWarnings(warnings: AnswerWarning[]): string[] {
  const lines = warnings.map(warningText).filter(Boolean) as string[];
  const invalid = warnings.filter((w) => w.type === "invalid_citation").length;
  const urls = warnings.filter((w) => w.type === "removed_url").length;
  if (invalid) lines.push(`أُزيلت ${invalid} إشارة إلى مراجع لم تُسترجع فعلاً.`);
  if (urls) lines.push(`أُزيل ${urls} رابط غير متحقق منه.`);
  return [...new Set(lines)];
}

interface Props {
  msg: ChatMessage;
  onReply?: (msg: ChatMessage) => void;
  onRetry?: (msg: ChatMessage) => void;
}

export function MessageBubble({ msg, onReply, onRetry }: Props) {
  const isUser = msg.role === "user";
  const time = new Intl.DateTimeFormat("ar", { hour: "2-digit", minute: "2-digit" }).format(new Date(msg.createdAt));
  const [translation, setTranslation] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const anchor = `cite-${msg.id.slice(0, 8)}`;
  const validTags = useMemo(() => new Set(msg.citations.map((c) => c.tag)), [msg.citations]);
  const warnings = useMemo(() => summarizeWarnings(msg.warnings), [msg.warnings]);
  const streaming = msg.status === "streaming";
  const failed = msg.status === "error";
  const cancelled = msg.status === "cancelled";

  const handleTranslate = async () => {
    setTranslating(true);
    try {
      setTranslation(await translateText(msg.content, "en"));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "تعذّرت الترجمة");
    } finally {
      setTranslating(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(msg.content);
      toast.success("تم النسخ");
    } catch {
      toast.error("تعذّر النسخ");
    }
  };

  const openAttachment = async (documentId?: string) => {
    if (!documentId) return;
    try {
      window.open(await documentDownloadUrl(documentId), "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "تعذّر فتح المستند");
    }
  };

  return (
    <article className={cn("group flex gap-3 motion-safe:animate-fade-up", isUser ? "flex-row-reverse" : "flex-row")} aria-label={isUser ? "رسالتك" : `رد ${ASSISTANT_NAME}`}>
      <div className="flex-shrink-0 pt-1" aria-hidden>
        {isUser ? (
          <div className="h-9 w-9 rounded-2xl bg-secondary border border-border flex items-center justify-center">
            <User className="h-4 w-4 text-muted-foreground" />
          </div>
        ) : (
          <BainLogo size={36} />
        )}
      </div>

      <div className={cn("max-w-[92%] sm:max-w-[82%] min-w-0 flex flex-col gap-1", isUser ? "items-end" : "items-start")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground/80">{isUser ? "أنت" : ASSISTANT_NAME}</span>
          <span aria-hidden>•</span>
          <time dateTime={msg.createdAt}>{time}</time>
          {msg.content && !streaming && (
            <span className="flex items-center gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-smooth">
              {onReply && (
                <button onClick={() => onReply(msg)} className="hover:text-primary inline-flex items-center gap-0.5" aria-label="الرد على هذه الرسالة">
                  <CornerDownLeft className="h-3 w-3" /> ردّ
                </button>
              )}
              <button onClick={copy} className="hover:text-primary inline-flex items-center gap-0.5" aria-label="نسخ النص">
                <Copy className="h-3 w-3" /> نسخ
              </button>
              {!isUser && (
                <button onClick={handleTranslate} disabled={translating} className="hover:text-primary inline-flex items-center gap-0.5" aria-label="ترجمة إلى الإنجليزية">
                  {translating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Languages className="h-3 w-3" />} English
                </button>
              )}
            </span>
          )}
        </div>

        <div
          className={cn(
            "rounded-2xl px-4 py-3 border min-w-0 max-w-full",
            isUser ? "bg-secondary/70 border-border/70 text-foreground rounded-tr-sm" : "bg-gradient-card border-border shadow-card rounded-tl-sm",
            failed && "border-destructive/40",
          )}
        >
          {msg.quote?.excerpt && (
            <div className="mb-2 border-s-2 border-primary/50 bg-primary/5 rounded-md py-1.5 px-2">
              <div className="text-[10px] font-bold text-primary mb-0.5">↩ {msg.quote.role === "user" ? "أنت" : ASSISTANT_NAME}</div>
              <div className="text-xs text-muted-foreground line-clamp-2">{msg.quote.excerpt}</div>
            </div>
          )}

          {msg.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {msg.attachments.map((a, i) => (
                <button
                  key={a.documentId ?? `${a.name}-${i}`}
                  type="button"
                  onClick={() => openAttachment(a.documentId)}
                  disabled={!a.documentId}
                  className="text-xs px-2.5 py-1.5 rounded-lg bg-background/60 border border-border text-foreground/80 inline-flex items-center gap-1.5 hover:border-primary/50 disabled:cursor-default"
                  title={a.documentId ? "فتح المستند (رابط مؤقت)" : "مرفق قديم لم يُحفظ ملفه"}
                >
                  <FileText className="h-3.5 w-3.5 text-primary" aria-hidden /> {a.name}
                </button>
              ))}
            </div>
          )}

          {isUser ? (
            <p className="whitespace-pre-wrap break-words text-[0.95rem] leading-loose" dir="auto">{msg.content}</p>
          ) : msg.content ? (
            <Markdown source={msg.content} anchorPrefix={anchor} validTags={streaming ? undefined : validTags} />
          ) : streaming ? (
            <TypingDots label={msg.retrieval ? retrievalLabel(msg.retrieval) : undefined} />
          ) : null}

          {!isUser && streaming && msg.content && (
            <span className="inline-block w-2 h-4 align-middle bg-primary/80 motion-safe:animate-pulse-soft ms-1 rounded-sm" aria-hidden />
          )}

          {failed && (
            <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4 flex-shrink-0" aria-hidden />
              <span className="flex-1 min-w-[10rem]">{msg.errorMessage ?? errorCodeText(msg.errorCode)}</span>
              {onRetry && (
                <button onClick={() => onRetry(msg)} className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg border border-destructive/40 hover:bg-destructive/10">
                  <RotateCcw className="h-3 w-3" /> إعادة المحاولة
                </button>
              )}
            </div>
          )}
          {cancelled && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground border-t border-border/60 pt-2">
              <span className="flex-1">تم إيقاف التوليد قبل اكتمال الرد.</span>
              {onRetry && (
                <button onClick={() => onRetry(msg)} className="inline-flex items-center gap-1 font-bold text-primary hover:underline">
                  <RotateCcw className="h-3 w-3" /> إعادة التوليد
                </button>
              )}
            </div>
          )}

          {!isUser && !streaming && warnings.length > 0 && (
            <div className="mt-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground/90 space-y-1" role="note">
              {warnings.map((w) => (
                <div key={w} className="flex gap-1.5">
                  <ShieldAlert className="h-3.5 w-3.5 text-warning flex-shrink-0 mt-0.5" aria-hidden />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {!isUser && !streaming && msg.citations.length > 0 && <CitationsPanel citations={msg.citations} anchor={anchor} onOpenDoc={openAttachment} />}

          {translation && (
            <div className="mt-3 pt-3 border-t border-border/60" dir="ltr">
              <div className="flex items-center justify-between mb-1.5">
                <div className="text-[10px] font-bold text-primary inline-flex items-center gap-1"><Languages className="h-3 w-3" /> English (machine translation)</div>
                <button onClick={() => setTranslation(null)} className="text-muted-foreground hover:text-foreground" aria-label="إخفاء الترجمة"><X className="h-3 w-3" /></button>
              </div>
              <Markdown source={translation} />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function retrievalLabel(r: { sources: number; documents: number }) {
  const parts = [];
  parts.push(r.sources ? `${r.sources} نص نظامي مسترجع` : "لا نصوص نظامية مطابقة");
  if (r.documents) parts.push(`${r.documents} مستند`);
  return `يصيغ الرد (${parts.join(" • ")})…`;
}

function errorCodeText(code?: string | null) {
  switch (code) {
    case "timeout": return "انتهت مهلة خدمة الذكاء الاصطناعي.";
    case "rate_limited": return "خدمة الذكاء الاصطناعي مشغولة حالياً.";
    case "credits": return "نفد رصيد خدمة الذكاء الاصطناعي.";
    case "empty": return "لم يصل رد من الخدمة.";
    default: return "تعذّر إكمال الرد.";
  }
}

function CitationsPanel({ citations, anchor, onOpenDoc }: { citations: Citation[]; anchor: string; onOpenDoc: (id?: string) => void }) {
  const legal = citations.filter((c) => c.kind === "legal");
  const docs = citations.filter((c) => c.kind === "document");
  return (
    <section className="mt-3 pt-3 border-t border-border/60 space-y-2" aria-label="المصادر">
      {legal.length > 0 && (
        <>
          <h4 className="text-[11px] font-bold text-primary inline-flex items-center gap-1"><BookOpen className="h-3.5 w-3.5" aria-hidden /> المصادر النظامية المعتمدة</h4>
          <ol className="space-y-1.5">
            {legal.map((c) => c.kind === "legal" && (
              <li key={c.tag} id={`${anchor}-${c.tag}`} className="scroll-mt-24 rounded-lg bg-background/50 border border-border px-2.5 py-2 text-xs target:ring-2 target:ring-primary">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="cite-chip cite-legal">{citationLabel(c.tag)}</span>
                  <span className="font-bold text-foreground">{c.sourceTitle}</span>
                  {c.articleRef && <span className="text-primary font-semibold">— {c.articleRef}</span>}
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5 flex flex-wrap gap-x-2">
                  {c.issuer && <span>{c.issuer}</span>}
                  {c.issuedOn && <span>صادر: {c.issuedOn}</span>}
                  {c.versionLabel && <span>النسخة: {c.versionLabel}</span>}
                  {c.retrievedAt && <span>تاريخ الاستيراد: {dateFmt.format(new Date(c.retrievedAt))}</span>}
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">النص المسترجع</summary>
                  <p className="mt-1 text-[12px] leading-relaxed text-foreground/85 whitespace-pre-wrap">{c.excerpt}</p>
                </details>
                <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
                  المصدر الرسمي <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              </li>
            ))}
          </ol>
        </>
      )}
      {docs.length > 0 && (
        <>
          <h4 className="text-[11px] font-bold text-muted-foreground inline-flex items-center gap-1"><FileText className="h-3.5 w-3.5" aria-hidden /> من مستنداتك (ليست مصدراً نظامياً معتمداً)</h4>
          <ul className="space-y-1.5">
            {docs.map((c) => c.kind === "document" && (
              <li key={c.tag} id={`${anchor}-${c.tag.replace(":", "-")}`} className="scroll-mt-24 rounded-lg bg-background/40 border border-dashed border-border px-2.5 py-2 text-xs target:ring-2 target:ring-primary">
                <button type="button" onClick={() => onOpenDoc(c.documentId)} className="font-bold text-foreground hover:text-primary text-start">
                  <span className="cite-chip cite-doc me-1">{citationLabel(c.tag)}</span>
                  {c.documentName}{c.page ? ` — ${c.pageLabel === "section" ? "مقطع" : "صفحة"} ${c.page}` : ""}
                </button>
                {c.excerpt && <p className="mt-1 text-[11px] text-muted-foreground line-clamp-3">{c.excerpt}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function TypingDots({ label }: { label?: string }) {
  return (
    <div className="flex gap-1.5 items-center py-1.5" role="status" aria-live="polite">
      <span className="h-2 w-2 rounded-full bg-primary motion-safe:animate-typing-dot" style={{ animationDelay: "0ms" }} aria-hidden />
      <span className="h-2 w-2 rounded-full bg-primary motion-safe:animate-typing-dot" style={{ animationDelay: "150ms" }} aria-hidden />
      <span className="h-2 w-2 rounded-full bg-primary motion-safe:animate-typing-dot" style={{ animationDelay: "300ms" }} aria-hidden />
      <span className="text-xs text-muted-foreground ms-2">{label || `يبحث ${ASSISTANT_NAME} في المصادر…`}</span>
    </div>
  );
}
