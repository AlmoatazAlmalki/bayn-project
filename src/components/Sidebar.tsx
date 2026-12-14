import { useMemo, useState } from "react";
import { AlertCircle, Archive, ArchiveRestore, GitCompare, Inbox, Loader2, Lock, LogIn, MessageSquare, Pin, PinOff, Plus, RotateCcw, ScrollText, Search, Trash2, X } from "lucide-react";
import type { ConversationSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { BainLogo } from "./BainLogo";

interface Props {
  conversations: ConversationSummary[];
  activeId?: string;
  state: "idle" | "loading" | "error";
  signedIn: boolean;
  showArchived?: boolean;
  onToggleArchived?: () => void;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onTogglePin: (c: ConversationSummary) => void;
  onArchive: (c: ConversationSummary, archived: boolean) => void;
  onDelete: (c: ConversationSummary) => void;
  onClose?: () => void;
  onOpenRegulations?: () => void;
  onOpenCompare?: () => void;
  onSignIn: () => void;
}

function groupKey(d: string) {
  const t = new Date(d);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const diff = Math.floor((startToday - day) / 86400000);
  if (diff <= 0) return "today";
  if (diff === 1) return "yesterday";
  if (diff <= 7) return "this_week";
  if (now.getFullYear() === t.getFullYear() && now.getMonth() === t.getMonth()) return "this_month";
  return "older";
}
const groupLabel: Record<string, string> = {
  pinned: "المثبّتة",
  today: "اليوم",
  yesterday: "أمس",
  this_week: "هذا الأسبوع",
  this_month: "هذا الشهر",
  older: "أقدم",
};

function relTime(iso: string): string {
  const diff = Date.now() - +new Date(iso);
  const m = Math.floor(diff / 60000);
  if (m < 1) return "الآن";
  if (m < 60) return `قبل ${m} د`;
  const h = Math.floor(m / 60);
  if (h < 24) return `قبل ${h} س`;
  const d = Math.floor(h / 24);
  if (d < 7) return `قبل ${d} يوم`;
  return new Date(iso).toLocaleDateString("ar-SA");
}

export function Sidebar({
  conversations, activeId, state, signedIn, showArchived, onToggleArchived, onRetry, onSelect, onNew,
  onTogglePin, onArchive, onDelete, onClose, onOpenRegulations, onOpenCompare, onSignIn,
}: Props) {
  const [q, setQ] = useState("");
  const [toDelete, setToDelete] = useState<ConversationSummary | null>(null);

  const grouped = useMemo(() => {
    const needle = q.trim().toLowerCase();
    // locked sessions arrive masked from the server, so searching never reveals their titles
    const filtered = needle ? conversations.filter((c) => [c.title, c.summary ?? "", c.category].join(" ").toLowerCase().includes(needle)) : conversations;
    const pinned = filtered.filter((c) => c.pinned);
    const map = new Map<string, ConversationSummary[]>();
    for (const c of filtered.filter((x) => !x.pinned)) {
      const k = groupKey(c.updatedAt);
      map.set(k, [...(map.get(k) ?? []), c]);
    }
    const out: { key: string; items: ConversationSummary[] }[] = [];
    if (pinned.length) out.push({ key: "pinned", items: pinned });
    for (const k of ["today", "yesterday", "this_week", "this_month", "older"]) if (map.get(k)?.length) out.push({ key: k, items: map.get(k)! });
    return out;
  }, [conversations, q]);

  return (
    <aside className="h-full w-full bg-sidebar/95 backdrop-blur-xl border-l border-sidebar-border flex flex-col" dir="rtl">
      <div className="p-4 border-b border-sidebar-border">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <BainLogo size={36} />
            <div>
              <div className="text-sm font-extrabold text-sidebar-foreground">المستشار العسكري</div>
              <div className="text-[10px] text-muted-foreground">بَين • Legal AI</div>
            </div>
          </div>
          {onClose && (
            <Button size="icon" variant="ghost" onClick={onClose} aria-label="إغلاق القائمة">
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>

        <Button onClick={onNew} className="w-full bg-gradient-primary text-primary-foreground hover:opacity-90 font-bold">
          <Plus className="h-4 w-4 ms-1.5" /> جلسة جديدة
        </Button>

        {signedIn && (
          <div className="relative mt-3">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ابحث في عناوين الجلسات…"
              aria-label="البحث في الجلسات"
              className="w-full bg-secondary/60 border border-border rounded-xl px-3 py-2 ps-9 text-sm outline-none focus:border-primary/50"
            />
          </div>
        )}

        {onOpenRegulations && (
          <button
            type="button"
            onClick={onOpenRegulations}
            className="mt-3 w-full flex items-center justify-center gap-1.5 text-xs text-foreground hover:text-primary py-2 rounded-lg bg-secondary/40 hover:bg-secondary/70 border border-border/60 transition-smooth font-semibold"
          >
            <ScrollText className="h-3.5 w-3.5" aria-hidden /> المصادر النظامية
          </button>
        )}

        {signedIn && onOpenCompare && (
          <button
            type="button"
            onClick={onOpenCompare}
            className="mt-2 w-full flex items-center justify-center gap-1.5 text-xs text-muted-foreground hover:text-primary py-1.5 rounded-lg hover:bg-secondary/40 transition-smooth lg:hidden"
          >
            <GitCompare className="h-3.5 w-3.5" aria-hidden /> مقارنة جلستين
          </button>
        )}

        {signedIn && onToggleArchived && (
          <button
            type="button"
            onClick={onToggleArchived}
            className="mt-2 w-full flex items-center justify-center gap-1.5 text-xs text-muted-foreground hover:text-primary py-1.5 rounded-lg hover:bg-secondary/40 transition-smooth"
          >
            {showArchived ? <Inbox className="h-3.5 w-3.5" aria-hidden /> : <Archive className="h-3.5 w-3.5" aria-hidden />}
            {showArchived ? "عرض الجلسات النشطة" : "عرض الأرشيف"}
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-4" aria-label={showArchived ? "الجلسات المؤرشفة" : "الجلسات"}>
        {!signedIn ? (
          <div className="text-center text-xs text-muted-foreground py-10 px-4 space-y-3">
            <p>سجّل الدخول لعرض جلساتك المحفوظة.</p>
            <Button size="sm" variant="outline" onClick={onSignIn} className="gap-1.5">
              <LogIn className="h-3.5 w-3.5" /> تسجيل الدخول
            </Button>
          </div>
        ) : state === "loading" && conversations.length === 0 ? (
          <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground py-10" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> جارٍ تحميل الجلسات…
          </div>
        ) : state === "error" && conversations.length === 0 ? (
          <div className="text-center text-xs py-10 px-4 space-y-3" role="alert">
            <AlertCircle className="h-5 w-5 text-destructive mx-auto" aria-hidden />
            <p>تعذّر تحميل الجلسات.</p>
            <Button size="sm" variant="outline" onClick={onRetry} className="gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" /> إعادة المحاولة
            </Button>
          </div>
        ) : conversations.length === 0 ? (
          <div className="text-center text-xs text-muted-foreground py-10 px-4">
            {showArchived ? "لا توجد جلسات مؤرشفة." : "لا توجد جلسات بعد. ابدأ بطرح سؤالك."}
          </div>
        ) : grouped.length === 0 ? (
          <div className="text-center text-xs text-muted-foreground py-10 px-4">لا توجد نتائج مطابقة.</div>
        ) : null}

        {signedIn &&
          grouped.map((group) => (
            <section key={group.key} aria-label={groupLabel[group.key]}>
              <h3 className="px-3 mb-1.5 text-[10px] font-bold text-muted-foreground tracking-wider">{groupLabel[group.key] ?? group.key}</h3>
              <ul className="space-y-1">
                {group.items.map((c) => {
                  const hidden = c.locked && !c.unlocked;
                  return (
                    <li
                      key={c.id}
                      className={cn(
                        "group flex items-start gap-1 rounded-xl border transition-smooth",
                        activeId === c.id ? "bg-secondary border-primary/40 shadow-card" : "border-transparent hover:bg-sidebar-accent/60 hover:border-border",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelect(c.id)}
                        aria-current={activeId === c.id ? "true" : undefined}
                        className="flex-1 min-w-0 text-right px-3 py-2.5 rounded-xl"
                      >
                        <div className="flex items-start gap-2">
                          {c.locked ? (
                            <Lock className="h-3.5 w-3.5 text-primary mt-1 flex-shrink-0" aria-label="مقفلة" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5 text-muted-foreground mt-1 flex-shrink-0" aria-hidden />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold truncate text-sidebar-foreground">{c.title}</div>
                            {c.summary && !hidden && <div className="text-[11px] text-muted-foreground truncate mt-0.5">{c.summary}</div>}
                            <div className="flex items-center gap-1.5 mt-1.5 text-[10px] text-muted-foreground">
                              <span className="truncate">{c.category}</span>
                              {!hidden && (
                                <>
                                  <span aria-hidden>•</span>
                                  <span>{c.messageCount} رسالة</span>
                                </>
                              )}
                              <span aria-hidden>•</span>
                              <span>{relTime(c.updatedAt)}</span>
                            </div>
                          </div>
                        </div>
                      </button>
                      <div className="flex flex-col gap-0.5 py-1.5 pe-1.5 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 transition-smooth">
                        <button
                          type="button"
                          onClick={() => onTogglePin(c)}
                          className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10"
                          aria-label={c.pinned ? "إلغاء التثبيت" : "تثبيت"}
                          title={c.pinned ? "إلغاء التثبيت" : "تثبيت"}
                        >
                          {c.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onArchive(c, !c.archived)}
                          className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-accent hover:bg-accent/10"
                          aria-label={c.archived ? "استعادة من الأرشيف" : "أرشفة"}
                          title={c.archived ? "استعادة من الأرشيف" : "أرشفة"}
                        >
                          {c.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setToDelete(c)}
                          disabled={hidden}
                          className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 disabled:opacity-40 disabled:pointer-events-none"
                          aria-label={hidden ? "افتح الجلسة أولاً لحذفها" : "حذف"}
                          title={hidden ? "افتح الجلسة أولاً لحذفها" : "حذف"}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
      </nav>

      <div className="p-3 border-t border-sidebar-border text-[10px] text-muted-foreground text-center leading-relaxed">
        رأي استشاري أولي ولا يغني عن المراجعة البشرية المختصة.
      </div>

      <AlertDialog open={!!toDelete} onOpenChange={(v) => !v && setToDelete(null)}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>حذف الجلسة نهائياً؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيُحذف «{toDelete?.title}» مع رسائله ومستنداته المرفوعة من حسابك. لا يمكن التراجع عن هذا الإجراء.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (toDelete) onDelete(toDelete);
                setToDelete(null);
              }}
            >
              حذف نهائي
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}
