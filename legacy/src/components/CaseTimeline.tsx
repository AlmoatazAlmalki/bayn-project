import type { TimelineEvent } from "@/lib/types";
import { useState } from "react";
import { Calendar, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  events: TimelineEvent[];
  onAdd: (ev: TimelineEvent) => void;
  onRemove: (id: string) => void;
}

export function CaseTimeline({ events, onAdd, onRemove }: Props) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");

  const submit = () => {
    if (!title.trim()) return;
    onAdd({
      id: crypto.randomUUID(),
      title: title.trim(),
      date: new Date(date).toISOString(),
      note: note.trim() || undefined,
    });
    setTitle("");
    setNote("");
    setOpen(false);
  };

  return (
    <div className="glass-panel rounded-xl p-3">
      <div className="flex items-center justify-between mb-3">
        <div className="text-xs font-bold text-foreground/90 flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5 text-primary" />
          الخط الزمني للقضية
        </div>
        <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} className="h-7 text-[11px] gap-1">
          {open ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
          {open ? "إغلاق" : "حدث جديد"}
        </Button>
      </div>

      {open && (
        <div className="space-y-2 mb-3 p-2.5 bg-secondary/50 rounded-lg border border-border animate-fade-up">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="عنوان الحدث (مثال: جلسة تحقيق)"
            className="w-full bg-background/60 border border-border rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary/50"
          />
          <div className="flex gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="flex-1 bg-background/60 border border-border rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary/50"
            />
            <Button size="sm" onClick={submit} className="h-8 bg-gradient-primary text-primary-foreground">
              إضافة
            </Button>
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="ملاحظة قصيرة (اختياري)"
            className="w-full bg-background/60 border border-border rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary/50"
          />
        </div>
      )}

      {events.length === 0 ? (
        <div className="text-[11px] text-muted-foreground text-center py-4">
          لا توجد أحداث. أضف مواعيد التحقيق أو الجلسات لتتبع القضية.
        </div>
      ) : (
        <ol className="relative space-y-3 pe-3 border-e-2 border-border/60">
          {events.map((e) => (
            <li key={e.id} className="relative group">
              <span className="absolute -end-[7px] top-1.5 h-3 w-3 rounded-full bg-gradient-primary ring-2 ring-background" />
              <div className="flex justify-between items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-foreground truncate">{e.title}</div>
                  <div className="text-[10px] text-primary font-semibold mt-0.5">
                    {new Intl.DateTimeFormat("ar", { dateStyle: "long" }).format(new Date(e.date))}
                  </div>
                  {e.note && <div className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{e.note}</div>}
                </div>
                <button
                  onClick={() => onRemove(e.id)}
                  className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-danger transition-smooth"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
