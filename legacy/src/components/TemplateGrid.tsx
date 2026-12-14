import { LEGAL_TEMPLATES } from "@/lib/templates";
import * as Icons from "lucide-react";
import { Sparkles } from "lucide-react";

interface Props {
  onPick: (prompt: string) => void;
}

export function TemplateGrid({ onPick }: Props) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <Sparkles className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-bold text-foreground">قوالب جاهزة للبدء السريع</h3>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {LEGAL_TEMPLATES.map((t) => {
          const Icon = (Icons as any)[t.icon] ?? Icons.FileText;
          return (
            <button
              key={t.id}
              onClick={() => onPick(t.prompt)}
              className="group text-right glass-panel rounded-xl p-3.5 hover:border-primary/50 hover:shadow-glow transition-smooth"
            >
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center flex-shrink-0 group-hover:bg-gradient-primary group-hover:text-primary-foreground transition-smooth">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-foreground">{t.title}</div>
                  <div className="text-[11px] text-muted-foreground mt-1 leading-relaxed line-clamp-2">{t.description}</div>
                  <div className="text-[10px] text-primary/80 font-semibold mt-1.5">{t.category}</div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
