import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Activity, Calendar, Clock } from "lucide-react";
import type { Conversation } from "@/lib/types";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  conversation?: Conversation;
}

const TYPE_LABEL: Record<string, string> = {
  created: "إنشاء الجلسة",
  opened: "فتح الجلسة",
  archived: "أُرشفت",
  restored: "أُستعيدت من الأرشيف",
  renamed: "إعادة تسمية تلقائية",
  compared: "مقارنة مع جلسة أخرى",
  ocr: "استخراج نص من صورة",
  call_saved: "حفظ مكالمة",
};

function fmt(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleString("ar-SA", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

export function ActivityLogDialog({ open, onOpenChange, conversation }: Props) {
  const events = (conversation?.activity ?? []).slice().reverse();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[80vh] flex flex-col bg-card border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-foreground">
            <Activity className="h-5 w-5 text-primary" />
            سجل النشاط
          </DialogTitle>
        </DialogHeader>

        {conversation && (
          <div className="text-xs text-muted-foreground space-y-1 border-b border-border pb-3">
            <div className="flex items-center gap-1.5">
              <Calendar className="h-3 w-3" /> أُنشئت: {fmt(conversation.createdAt)}
            </div>
            {conversation.lastSeenAt && (
              <div className="flex items-center gap-1.5">
                <Clock className="h-3 w-3" /> آخر دخول: {fmt(conversation.lastSeenAt)}
              </div>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-2">
          {events.length === 0 && (
            <div className="text-center text-xs text-muted-foreground py-6">لا يوجد نشاط مسجَّل بعد.</div>
          )}
          {events.map((e) => (
            <div key={e.id} className="flex items-start gap-3 p-2.5 rounded-xl bg-secondary/30 border border-border">
              <div className="h-2 w-2 rounded-full bg-primary mt-1.5 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-xs font-bold text-foreground">{TYPE_LABEL[e.type] ?? e.type}</div>
                {e.detail && <div className="text-[11px] text-muted-foreground mt-0.5">{e.detail}</div>}
                <div className="text-[10px] text-muted-foreground/80 mt-1">{fmt(e.at)}</div>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
