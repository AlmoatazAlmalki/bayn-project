import { useEffect, useRef, useState } from "react";
import { GitCompare, Loader2, Square } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Markdown } from "./Markdown";
import { streamCompare } from "@/lib/api/chat";
import { ApiError } from "@/lib/api/client";
import type { ConversationSummary } from "@/lib/types";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conversations: ConversationSummary[];
}

/** Compares two of the user's own sessions. The server loads them under the user's permissions and refuses locked ones. */
export function CompareDialog({ open, onOpenChange, conversations }: Props) {
  const eligible = conversations.filter((c) => !(c.locked && !c.unlocked) && c.messageCount >= 2);
  const [a, setA] = useState<string>("");
  const [b, setB] = useState<string>("");
  const [result, setResult] = useState("");
  const [state, setState] = useState<"idle" | "running" | "error">("idle");
  const [error, setError] = useState("");
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      ctrl.current?.abort();
      setResult("");
      setState("idle");
      setError("");
    }
  }, [open]);
  useEffect(() => () => ctrl.current?.abort(), []);

  const run = async () => {
    if (!a || !b || a === b) return;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setResult("");
    setError("");
    setState("running");
    try {
      await streamCompare(a, b, (t) => setResult((r) => r + t), c.signal);
      setState("idle");
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        setState("idle");
        return;
      }
      setError(e instanceof ApiError ? e.message : "تعذّرت المقارنة.");
      setState("error");
    }
  };

  const title = (id: string) => eligible.find((c) => c.id === id)?.title ?? "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88dvh] flex flex-col" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitCompare className="h-5 w-5 text-primary" aria-hidden /> مقارنة جلستين
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            يعرض أوجه التشابه والاختلاف بين وقائع جلستين من جلساتك. المقارنة تحليل لمحتوى الجلستين فقط وليست سابقة قضائية. الجلسات المقفلة لا تظهر هنا قبل فتحها.
          </DialogDescription>
        </DialogHeader>

        {eligible.length < 2 ? (
          <div className="text-xs text-muted-foreground text-center py-10 border border-dashed border-border rounded-xl">
            تحتاج جلستين على الأقل تحتوي كل منهما على سؤال وإجابة.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { id: "cmp-a", label: "الجلسة الأولى", value: a, set: setA, other: b },
                { id: "cmp-b", label: "الجلسة الثانية", value: b, set: setB, other: a },
              ].map((f) => (
                <div key={f.id} className="space-y-1.5">
                  <Label htmlFor={f.id} className="text-xs">{f.label}</Label>
                  <Select value={f.value} onValueChange={f.set} disabled={state === "running"}>
                    <SelectTrigger id={f.id} className="text-right">
                      <SelectValue placeholder="اختر جلسة" />
                    </SelectTrigger>
                    <SelectContent dir="rtl">
                      {eligible.map((c) => (
                        <SelectItem key={c.id} value={c.id} disabled={c.id === f.other}>
                          {c.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {state === "running" ? (
                <Button variant="outline" size="sm" onClick={() => ctrl.current?.abort()} className="gap-1.5">
                  <Square className="h-3.5 w-3.5" /> إيقاف
                </Button>
              ) : (
                <Button size="sm" onClick={run} disabled={!a || !b || a === b} className="gap-1.5">
                  <GitCompare className="h-3.5 w-3.5" /> قارن
                </Button>
              )}
              {a && b && <span className="text-[11px] text-muted-foreground truncate">{title(a)} ↔ {title(b)}</span>}
            </div>

            {(result || state !== "idle") && (
              <div className="flex-1 overflow-y-auto rounded-xl border border-border bg-secondary/30 p-4 min-h-[200px]" aria-live="polite">
                {state === "error" ? (
                  <p role="alert" className="text-sm text-destructive">{error}</p>
                ) : state === "running" && !result ? (
                  <div className="flex items-center justify-center gap-2 h-full text-muted-foreground text-xs" role="status">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> جارٍ تحليل الجلستين…
                  </div>
                ) : (
                  <Markdown source={result} />
                )}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
