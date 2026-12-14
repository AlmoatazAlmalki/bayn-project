import { useEffect, useMemo, useState } from "react";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ChatMessage, ConversationSummary } from "@/lib/types";
import { exportConversationPdf } from "@/lib/export";
import { ASSISTANT_NAME } from "@/lib/templates";

interface QAPair {
  id: string;
  question: ChatMessage;
  answer?: ChatMessage;
}

function buildPairs(messages: ChatMessage[]): QAPair[] {
  const pairs: QAPair[] = [];
  messages.forEach((m, i) => {
    if (m.role !== "user") return;
    const answer =
      (m.requestId && messages.find((x) => x.role === "assistant" && x.requestId === m.requestId)) ||
      (messages[i + 1]?.role === "assistant" ? messages[i + 1] : undefined);
    pairs.push({ id: m.id, question: m, answer: answer || undefined });
  });
  return pairs;
}

export function ExportPdfDialog({
  open,
  onOpenChange,
  conversation,
  messages,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conversation: ConversationSummary;
  messages: ChatMessage[];
}) {
  const pairs = useMemo(() => buildPairs(messages), [messages]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState("full");

  useEffect(() => {
    if (!open) setSelected(new Set());
  }, [open]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const handleExport = () => {
    let list = messages;
    let title: string | undefined;
    if (tab === "select") {
      const ids = new Set<string>();
      for (const p of pairs) {
        if (!selected.has(p.id)) continue;
        ids.add(p.question.id);
        if (p.answer) ids.add(p.answer.id);
      }
      if (!ids.size) return;
      list = messages.filter((m) => ids.has(m.id));
      title = `أسئلة مختارة (${selected.size} من ${pairs.length})`;
    }
    if (!exportConversationPdf(conversation, list, { title })) {
      toast.error("منع المتصفح فتح نافذة التصدير. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.");
      return;
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" dir="rtl">
        <DialogHeader>
          <DialogTitle className="text-right">تصدير PDF</DialogTitle>
          <DialogDescription className="text-xs">
            يُنشأ الملف في متصفحك (طباعة ← حفظ كـ PDF) مع المصادر المستشهد بها، ويُوسم بأنه رأي استشاري غير رسمي.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={setTab} className="w-full">
          <TabsList className="grid grid-cols-2 w-full">
            <TabsTrigger value="full">الجلسة كاملة</TabsTrigger>
            <TabsTrigger value="select">اختيار أسئلة</TabsTrigger>
          </TabsList>

          <TabsContent value="full" className="mt-4">
            <p className="text-sm text-muted-foreground">تصدير كل الرسائل ({messages.length}) مع الملخص والمصادر.</p>
          </TabsContent>

          <TabsContent value="select" className="mt-4">
            <div className="flex items-center justify-between mb-2 text-xs">
              <span className="text-muted-foreground">
                اختر الأسئلة وردودها ({selected.size}/{pairs.length})
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setSelected(new Set(pairs.map((p) => p.id)))} className="text-primary hover:underline">
                  تحديد الكل
                </button>
                <button type="button" onClick={() => setSelected(new Set())} className="text-muted-foreground hover:underline">
                  مسح
                </button>
              </div>
            </div>
            <ScrollArea className="h-[min(340px,50dvh)] rounded-lg border border-border bg-secondary/30 p-2">
              <div className="space-y-2">
                {pairs.length === 0 && <div className="text-sm text-muted-foreground text-center py-8">لا توجد أسئلة بعد.</div>}
                {pairs.map((p, idx) => (
                  <label
                    key={p.id}
                    htmlFor={`exp-${p.id}`}
                    className="flex gap-3 p-3 rounded-lg bg-background border border-border hover:border-primary/40 cursor-pointer transition-smooth"
                  >
                    <Checkbox id={`exp-${p.id}`} checked={selected.has(p.id)} onCheckedChange={() => toggle(p.id)} className="mt-1" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] font-bold text-primary mb-1">سؤال {idx + 1}</div>
                      <div className="text-sm font-semibold text-foreground line-clamp-2">{p.question.content}</div>
                      {p.answer && (
                        <div className="text-xs text-muted-foreground line-clamp-2 mt-1">
                          <span className="font-bold text-foreground/70">{ASSISTANT_NAME}: </span>
                          {p.answer.content.replace(/\[(?:S|D)\d+(?::\d+)?\]/g, "").replace(/[#*>`-]/g, " ").trim()}
                        </div>
                      )}
                    </div>
                  </label>
                ))}
              </div>
            </ScrollArea>
          </TabsContent>
        </Tabs>

        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button onClick={handleExport} disabled={tab === "select" && selected.size === 0} className="gap-1.5">
            <FileDown className="h-4 w-4" /> تصدير
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
