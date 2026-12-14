import { useState, type RefObject } from "react";
import { Composer, type ComposerHandle } from "./Composer";
import { Eye, FilePlus, FileText, Layers, LogIn, MessageSquare, ScrollText, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import type { DocumentInfo, QuotedRef } from "@/lib/types";

// Example questions (military legal scope). They are prompts only — answers depend on
// what the knowledge base actually contains.
const ASK_POOL: { label: string; prompt: string }[] = [
  { label: "تأديب", prompt: "ما هي حقوق العسكري أثناء التحقيق التأديبي؟" },
  { label: "تحقيق", prompt: "ما الإجراءات القانونية عند الاستدعاء للتحقيق؟" },
  { label: "تقاعد", prompt: "متى يحق للضابط طلب التقاعد المبكر وما شروطه؟" },
  { label: "اختصاص", prompt: "متى تنعقد الولاية للمحاكم العسكرية؟" },
  { label: "إجازات", prompt: "ما أنواع الإجازات النظامية للعسكري ومدّتها؟" },
  { label: "ترقية", prompt: "ما شروط الترقية ومتى تُحجب نظاماً؟" },
  { label: "غياب", prompt: "ما عقوبة الغياب بدون إذن في النظام العسكري؟" },
  { label: "تعويضات", prompt: "ما التعويضات المستحقة عند الإصابة أثناء الخدمة؟" },
  { label: "نقل", prompt: "ما الضوابط النظامية للنقل بين الوحدات؟" },
  { label: "استقالة", prompt: "ما إجراءات وشروط الاستقالة من الخدمة العسكرية؟" },
  { label: "تظلّم", prompt: "كيف أرفع تظلّماً نظامياً ضد قرار إداري؟" },
  { label: "مكافآت", prompt: "ما المكافآت والبدلات المستحقة نظاماً للعسكري؟" },
  { label: "إنهاء خدمة", prompt: "ما حالات إنهاء الخدمة العسكرية وآثارها؟" },
];

function nextIndex(len: number, current: number): number {
  if (len <= 1) return 0;
  const i = Math.floor(Math.random() * (len - 1));
  return i >= current ? i + 1 : i;
}

function greeting(): string {
  const h = new Date().getHours();
  return h >= 5 && h < 12 ? "صباح الخير" : "مساء الخير";
}

interface Props {
  composerRef: RefObject<ComposerHandle>;
  signedIn: boolean;
  busy?: boolean;
  onSend: (text: string, attachments: DocumentInfo[], quote: QuotedRef | null) => Promise<boolean>;
  onStop: () => void;
  ensureConversation: () => Promise<string>;
  onSignIn: () => void;
  onOpenRegulations: () => void;
  onOpenHistory: () => void;
}

interface ActionCard {
  key: string;
  title: string;
  desc: string;
  icon: React.ElementType;
  tone: string;
  run: (api: { composer: ComposerHandle | null; openRegs: () => void; openHistory: () => void }) => void;
}

const CARDS: ActionCard[] = [
  {
    key: "review",
    title: "مراجعة مستند",
    desc: "ارفع مستنداً واطرح أسئلتك عنه أو اطلب تلخيصه",
    icon: Eye,
    tone: "bg-accent/15 text-accent",
    run: ({ composer }) => {
      composer?.setText("راجع هذا المستند ولخّص أهم ما فيه، وبيّن النقاط التي تحتاج تدقيقاً قانونياً:");
      composer?.openFilePicker();
    },
  },
  {
    key: "upload",
    title: "حمّل ملفك",
    desc: "PDF أو صورة أو Word أو نص — حتى 10 ميغابايت",
    icon: FilePlus,
    tone: "bg-primary/15 text-primary",
    run: ({ composer }) => composer?.openFilePicker(),
  },
  {
    key: "draft",
    title: "مسودة أولية",
    desc: "هيكل مذكرة أو تظلّم تراجعه وتعدّله بنفسك",
    icon: FileText,
    tone: "bg-success/15 text-success",
    run: ({ composer }) => composer?.setText("ساعدني في إعداد هيكل مسودة أولية لـ: "),
  },
  {
    key: "files",
    title: "جلساتي",
    desc: "الجلسات السابقة المحفوظة في حسابك",
    icon: Layers,
    tone: "bg-warning/15 text-warning",
    run: ({ openHistory }) => openHistory(),
  },
  {
    key: "sources",
    title: "المصادر النظامية",
    desc: "الأنظمة المستوردة في قاعدة المعرفة وتواريخها",
    icon: ScrollText,
    tone: "bg-destructive/10 text-destructive",
    run: ({ openRegs }) => openRegs(),
  },
];

export function HomeHero({ composerRef, signedIn, busy, onSend, onStop, ensureConversation, onSignIn, onOpenRegulations, onOpenHistory }: Props) {
  const { profile, user } = useAuth();
  const name = profile?.display_name || user?.email?.split("@")[0];
  const [askIdx, setAskIdx] = useState(() => Math.floor(Math.random() * ASK_POOL.length));
  const askItem = ASK_POOL[askIdx];

  const api = {
    get composer() {
      return composerRef.current;
    },
    openRegs: onOpenRegulations,
    openHistory: onOpenHistory,
  };
  const guard = (fn: () => void) => () => (signedIn ? fn() : onSignIn());

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-8 sm:py-12">
      <div className="max-w-4xl mx-auto animate-fade-up">
        <div className="text-center mb-6 sm:mb-8">
          <div className="text-xs sm:text-sm text-muted-foreground mb-1.5 font-medium">
            {greeting()}
            {name && (
              <>
                ، <span className="text-primary font-bold">{name}</span>
              </>
            )}
          </div>
          <h2 className="text-2xl sm:text-4xl font-extrabold gradient-text leading-tight">كيف يمكنني مساعدتك اليوم؟</h2>
        </div>

        {!signedIn && (
          <div className="mb-5 rounded-2xl border border-primary/30 bg-primary/5 p-4 flex flex-col sm:flex-row items-start sm:items-center gap-3 justify-between">
            <p className="text-xs sm:text-sm leading-relaxed text-foreground/85">
              سجّل الدخول لبدء استشارة. تُحفظ جلساتك ومستنداتك في حسابك فقط، ولا تُرسل أسئلتك إلى أي خدمة قبل الدخول.
            </p>
            <Button size="sm" onClick={onSignIn} className="gap-1.5 flex-shrink-0">
              <LogIn className="h-4 w-4" /> تسجيل الدخول
            </Button>
          </div>
        )}

        <div className="mb-2">
          <Composer
            ref={composerRef}
            busy={busy}
            disabled={!signedIn}
            disabledReason="سجّل الدخول لاستخدام المحادثة ورفع الملفات والإدخال الصوتي."
            onSend={onSend}
            onStop={onStop}
            ensureConversation={ensureConversation}
            placeholder="اسأل بَين… مثال: ما حقوقي أثناء التحقيق التأديبي؟"
          />
        </div>
        <p className="text-[11px] text-muted-foreground text-center mb-7 sm:mb-9 leading-relaxed">
          الإجابات رأي استشاري أولي يستند إلى المصادر المستوردة في قاعدة المعرفة، وليست قراراً أو حكماً رسمياً.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {CARDS.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.key}
                type="button"
                onClick={guard(() => c.run(api))}
                className="group glass-panel rounded-2xl p-4 sm:p-5 text-right hover:border-primary/50 hover:shadow-glow hover:-translate-y-0.5 transition-smooth"
              >
                <div className={`h-11 w-11 rounded-xl flex items-center justify-center mb-3 ${c.tone}`}>
                  <Icon className="h-5 w-5" aria-hidden />
                </div>
                <div className="text-sm font-extrabold text-foreground mb-1">{c.title}</div>
                <div className="text-[11px] sm:text-xs text-muted-foreground leading-relaxed">{c.desc}</div>
              </button>
            );
          })}

          <div className="group glass-panel rounded-2xl p-4 sm:p-5 text-right hover:border-primary/50 hover:shadow-glow transition-smooth relative ring-decor">
            <div className="flex items-center justify-between mb-3">
              <div className="h-11 w-11 rounded-xl flex items-center justify-center bg-primary/15 text-primary">
                <MessageSquare className="h-5 w-5" aria-hidden />
              </div>
              <button
                type="button"
                onClick={() => setAskIdx((i) => nextIndex(ASK_POOL.length, i))}
                title="اقتراح آخر"
                aria-label="اقتراح سؤال آخر"
                className="h-9 w-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-primary hover:bg-primary/10 transition-smooth"
              >
                <Shuffle className="h-3.5 w-3.5" />
              </button>
            </div>
            <button type="button" onClick={guard(() => composerRef.current?.setText(askItem.prompt))} className="w-full text-right">
              <span className="flex items-center gap-1.5 mb-1">
                <span className="text-[10px] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded-md">{askItem.label}</span>
                <span className="text-sm font-extrabold text-foreground">اسأل بَين</span>
              </span>
              <span key={askIdx} className="block text-[11px] sm:text-xs text-muted-foreground leading-relaxed animate-fade-up">
                {askItem.prompt}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
