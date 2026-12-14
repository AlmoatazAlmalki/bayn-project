import { useEffect, useState } from "react";
import { AlertCircle, BookOpen, ExternalLink, Info, Loader2, RotateCcw, ScrollText } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { callFunction, ApiError } from "@/lib/api/client";

interface Source {
  id: string;
  title: string;
  jurisdiction: string | null;
  issuer: string | null;
  sourceUrl: string;
  issuedOn: string | null;
  versionLabel: string | null;
  retrievedAt: string | null;
  status: string;
  chunkCount: number;
}
interface IndexItem {
  title: string;
  href: string;
}
interface Payload {
  sources: Source[];
  officialIndex: { url: string; items: IndexItem[]; fetchedAt: string | null; status: "fresh" | "cached" | "stale" | "unavailable" };
}

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" }) : "—");
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : undefined);

export function RegulationsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [data, setData] = useState<Payload | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setState("loading");
    callFunction<Payload>("regulations-list", {})
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setState("idle");
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof ApiError ? e.message : "تعذّر تحميل المصادر.");
        setState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [open, reload]);

  const active = data?.sources.filter((s) => s.status === "active") ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88dvh] flex flex-col" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScrollText className="h-5 w-5 text-primary" aria-hidden /> المصادر النظامية
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            لا يستشهد بَين إلا بالنصوص المستوردة في قاعدة المعرفة أدناه، مع اسم المصدر ورقم المادة. ما لم يُستورد لا يُعتمد عليه في الإجابات.
          </DialogDescription>
        </DialogHeader>

        {state === "loading" && (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> جارٍ التحميل…
          </div>
        )}
        {state === "error" && (
          <div className="flex flex-col items-center gap-3 py-12 text-center" role="alert">
            <AlertCircle className="h-6 w-6 text-destructive" aria-hidden />
            <p className="text-sm">{error}</p>
            <Button size="sm" variant="outline" onClick={() => setReload((n) => n + 1)} className="gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" /> إعادة المحاولة
            </Button>
          </div>
        )}

        {state === "idle" && data && (
          <Tabs defaultValue="kb" className="flex-1 min-h-0 flex flex-col">
            <TabsList className="grid grid-cols-2 w-full">
              <TabsTrigger value="kb">قاعدة المعرفة ({active.length})</TabsTrigger>
              <TabsTrigger value="official">الفهرس الرسمي</TabsTrigger>
            </TabsList>

            <TabsContent value="kb" className="flex-1 min-h-0 overflow-y-auto pt-3 space-y-2">
              {active.length === 0 ? (
                <div className="rounded-xl border border-dashed border-warning/50 bg-warning/5 p-4 text-xs leading-relaxed space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <Info className="h-4 w-4 text-warning" aria-hidden /> لم تُستورد أي نصوص نظامية بعد
                  </div>
                  <p>
                    لذلك لن تتضمن الإجابات استشهاداً بمواد نظامية، وسيُصرّح بَين بعدم توفر نص معتمد ويطلب منك معلومات أو مستندات. يستورد مسؤول المنصة النصوص الرسمية
                    من مصادرها مع تاريخ الإصدار والاسترجاع (راجع دليل الاستيراد في المستودع).
                  </p>
                </div>
              ) : (
                active.map((s) => (
                  <article key={s.id} className="rounded-xl border border-border bg-secondary/30 p-3">
                    <div className="flex items-start gap-2">
                      <BookOpen className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-bold">{s.title}</h3>
                        <dl className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground">
                          {s.issuer && <div><dt className="inline">الجهة: </dt><dd className="inline">{s.issuer}</dd></div>}
                          {s.jurisdiction && <div><dt className="inline">النطاق: </dt><dd className="inline">{s.jurisdiction}</dd></div>}
                          <div><dt className="inline">الإصدار: </dt><dd className="inline">{s.versionLabel ?? fmtDate(s.issuedOn)}</dd></div>
                          <div><dt className="inline">تاريخ الاسترجاع: </dt><dd className="inline">{fmtDate(s.retrievedAt)}</dd></div>
                          <div><dt className="inline">المواد المفهرسة: </dt><dd className="inline">{s.chunkCount}</dd></div>
                        </dl>
                        {safeUrl(s.sourceUrl) && (
                          <a href={safeUrl(s.sourceUrl)} target="_blank" rel="noopener noreferrer nofollow" className="mt-2 inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
                            المصدر الرسمي <ExternalLink className="h-3 w-3" aria-hidden />
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                ))
              )}
            </TabsContent>

            <TabsContent value="official" className="flex-1 min-h-0 overflow-y-auto pt-3 space-y-2">
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                عناوين وروابط من صفحة الأنظمة العسكرية في موقع وزارة الدفاع للاطلاع فقط. هذه الروابط ليست نصوصاً مستوردة ولا يستند إليها بَين في الإجابات.
                {data.officialIndex.fetchedAt && <> آخر تحديث: {fmtDate(data.officialIndex.fetchedAt)}.</>}
                {data.officialIndex.status === "stale" && " (تعذّر التحديث الآن؛ تُعرض آخر نسخة محفوظة.)"}
              </p>
              {data.officialIndex.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-4 text-xs text-center space-y-2">
                  <p>تعذّر الوصول إلى الفهرس الرسمي حالياً.</p>
                  <a href={data.officialIndex.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-primary hover:underline">
                    فتح صفحة الأنظمة في موقع وزارة الدفاع <ExternalLink className="h-3 w-3" aria-hidden />
                  </a>
                </div>
              ) : (
                <ul className="space-y-1">
                  {data.officialIndex.items.map((it) => (
                    <li key={it.href + it.title}>
                      <a
                        href={safeUrl(it.href)}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-xs hover:border-primary/50 hover:bg-secondary/40"
                      >
                        <span className="truncate">{it.title}</span>
                        <ExternalLink className="h-3 w-3 flex-shrink-0 text-muted-foreground" aria-hidden />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
