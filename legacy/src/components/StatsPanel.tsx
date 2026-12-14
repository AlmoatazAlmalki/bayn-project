import type { Conversation } from "@/lib/types";
import { useMemo } from "react";
import { AlertTriangle, FileText, ShieldCheck, TrendingUp, Activity } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  conversations: Conversation[];
}

export function StatsPanel({ conversations }: Props) {
  const stats = useMemo(() => {
    const total = conversations.length;
    const high = conversations.filter((c) => c.riskLevel === "high").length;
    const medium = conversations.filter((c) => c.riskLevel === "medium").length;
    const low = conversations.filter((c) => c.riskLevel === "low").length;
    const messages = conversations.reduce((s, c) => s + c.messages.length, 0);

    const byCat = new Map<string, number>();
    for (const c of conversations) byCat.set(c.category, (byCat.get(c.category) ?? 0) + 1);
    const categories = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

    const last7 = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      const key = d.toDateString();
      const count = conversations.filter((c) => new Date(c.createdAt).toDateString() === key).length;
      return { label: new Intl.DateTimeFormat("ar", { weekday: "short" }).format(d), count };
    });
    const max7 = Math.max(1, ...last7.map((d) => d.count));

    return { total, high, medium, low, messages, categories, last7, max7 };
  }, [conversations]);

  const cards = [
    { label: "إجمالي القضايا", value: stats.total, icon: FileText, tone: "primary" as const },
    { label: "مخاطر مرتفعة", value: stats.high, icon: AlertTriangle, tone: "danger" as const },
    { label: "مخاطر متوسطة", value: stats.medium, icon: TrendingUp, tone: "warning" as const },
    { label: "تحت السيطرة", value: stats.low, icon: ShieldCheck, tone: "success" as const },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="glass-panel rounded-xl p-3">
              <div className="flex items-center justify-between">
                <div className={cn(
                  "h-8 w-8 rounded-lg flex items-center justify-center",
                  c.tone === "primary" && "bg-primary/15 text-primary",
                  c.tone === "danger" && "bg-danger/15 text-danger",
                  c.tone === "warning" && "bg-warning/15 text-warning",
                  c.tone === "success" && "bg-success/15 text-success",
                )}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="text-2xl font-extrabold text-foreground">{c.value}</div>
              </div>
              <div className="text-[11px] text-muted-foreground mt-1">{c.label}</div>
            </div>
          );
        })}
      </div>

      <div className="glass-panel rounded-xl p-3">
        <div className="flex items-center justify-between mb-3">
          <div className="text-xs font-bold text-foreground/90 flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-primary" /> آخر 7 أيام
          </div>
          <div className="text-[10px] text-muted-foreground">{stats.messages} رسالة</div>
        </div>
        <div className="flex items-end gap-1.5 h-16">
          {stats.last7.map((d, i) => (
            <div key={i} className="flex-1 flex flex-col items-center gap-1">
              <div
                className="w-full bg-gradient-primary rounded-t-md transition-all duration-500"
                style={{ height: `${(d.count / stats.max7) * 100}%`, minHeight: d.count > 0 ? 6 : 2, opacity: d.count > 0 ? 1 : 0.25 }}
              />
              <div className="text-[9px] text-muted-foreground">{d.label}</div>
            </div>
          ))}
        </div>
      </div>

      {stats.categories.length > 0 && (
        <div className="glass-panel rounded-xl p-3">
          <div className="text-xs font-bold text-foreground/90 mb-2.5">توزيع الفئات</div>
          <div className="space-y-2">
            {stats.categories.map(([cat, n]) => {
              const pct = (n / stats.total) * 100;
              return (
                <div key={cat}>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-foreground/80">{cat}</span>
                    <span className="text-muted-foreground">{n}</span>
                  </div>
                  <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-primary rounded-full transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
