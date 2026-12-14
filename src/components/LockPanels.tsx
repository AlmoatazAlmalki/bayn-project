import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, Loader2, Lock, ShieldCheck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getLockStatus, lockErrorMessage, setLockPin, type LockResult } from "@/lib/api/conversations";
import type { LockStatus } from "@/lib/types";

const digitsOnly = (s: string) => s.replace(/[^\d٠-٩]/g, "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).slice(0, 12);

function PinInput({ id, value, onChange, autoFocus, label }: { id: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; label: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input
        id={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(digitsOnly(e.target.value))}
        dir="ltr"
        className="text-center tracking-[0.5em] text-lg"
        maxLength={12}
      />
    </div>
  );
}

/** Shown instead of a locked conversation's content until the PIN is verified by the server. */
export function LockGate({ onUnlock, onForgot }: { onUnlock: (pin: string) => Promise<LockResult>; onForgot: () => void }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedUntil, setBlockedUntil] = useState<string | null>(null);

  useEffect(() => {
    getLockStatus().then((s) => setBlockedUntil(s.blockedUntil)).catch(() => {});
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pin.length < 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await onUnlock(pin);
      if (!r.ok) {
        setError(lockErrorMessage(r));
        setBlockedUntil(r.blocked_until ?? null);
        setPin("");
      }
    } catch {
      setError("تعذّر التحقق الآن. تحقّق من اتصالك ثم أعد المحاولة.");
    } finally {
      setBusy(false);
    }
  };

  const blocked = !!blockedUntil && new Date(blockedUntil) > new Date();
  return (
    <div className="flex-1 flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-card border border-border rounded-2xl p-6 shadow-card text-center space-y-4" aria-labelledby="lock-title">
        <div className="mx-auto h-12 w-12 rounded-2xl bg-primary/15 flex items-center justify-center">
          <Lock className="h-6 w-6 text-primary" aria-hidden />
        </div>
        <div>
          <h2 id="lock-title" className="text-base font-bold">جلسة مقفلة</h2>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
            محتوى هذه الجلسة ومستنداتها محجوب على الخادم. أدخل رمز القفل لفتحها في هذا الجهاز لمدة 15 دقيقة.
          </p>
        </div>
        <PinInput id="unlock-pin" label="رمز القفل" value={pin} onChange={setPin} autoFocus />
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {blocked && !error && <p role="alert" className="text-xs text-destructive">المحاولات موقوفة مؤقتاً بسبب تكرار الرمز الخاطئ.</p>}
        <Button type="submit" disabled={busy || pin.length < 6 || blocked} className="w-full gap-2">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} فتح الجلسة
        </Button>
        <button type="button" onClick={onForgot} className="text-[11px] text-muted-foreground hover:text-primary underline-offset-2 hover:underline">
          نسيت الرمز؟
        </button>
      </form>
    </div>
  );
}

/** Confirms the PIN for a sensitive action (e.g. removing a lock permanently). */
export function PinConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: (pin: string) => Promise<LockResult>;
}) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setPin("");
      setError(null);
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await onConfirm(pin);
      if (r.ok) onOpenChange(false);
      else {
        setError(lockErrorMessage(r));
        setPin("");
      }
    } catch {
      setError("تعذّر التحقق الآن.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm" dir="rtl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <PinInput id="confirm-pin" label="رمز القفل" value={pin} onChange={setPin} autoFocus />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <Button type="submit" disabled={busy || pin.length < 6} className="w-full">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : confirmLabel}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** PIN management + an honest description of what the lock does and what data leaves the app. */
export function PrivacyDialog({
  open,
  onOpenChange,
  initialTab = "pin",
  onPinSet,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialTab?: "pin" | "scope" | "data";
  onPinSet?: () => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const [status, setStatus] = useState<LockStatus | null>(null);
  const [current, setCurrent] = useState("");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [forgot, setForgot] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setCurrent("");
    setPin("");
    setConfirm("");
    setMessage(null);
    setForgot(false);
    getLockStatus().then(setStatus).catch(() => setStatus(null));
  }, [open, initialTab]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (pin !== confirm) {
      setMessage({ ok: false, text: "الرمزان غير متطابقين." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const r = await setLockPin(pin, status?.hasPin && !forgot ? current : undefined);
      if (r.ok) {
        setMessage({ ok: true, text: status?.hasPin ? "تم تغيير رمز القفل وأُعيد قفل كل الجلسات." : "تم تعيين رمز القفل." });
        setStatus({ hasPin: true, failedAttempts: 0, blockedUntil: null });
        setCurrent("");
        setPin("");
        setConfirm("");
        onPinSet?.();
      } else {
        setMessage({ ok: false, text: lockErrorMessage(r) });
      }
    } catch {
      setMessage({ ok: false, text: "تعذّر حفظ الرمز الآن." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" aria-hidden /> الخصوصية والقفل</DialogTitle>
          <DialogDescription>إدارة رمز قفل الجلسات الحساسة ومعرفة حدود الحماية.</DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="grid grid-cols-3 w-full">
            <TabsTrigger value="pin">رمز القفل</TabsTrigger>
            <TabsTrigger value="scope">نطاق الحماية</TabsTrigger>
            <TabsTrigger value="data">معالجة البيانات</TabsTrigger>
          </TabsList>

          <TabsContent value="pin" className="pt-3">
            <form onSubmit={save} className="space-y-3">
              <p className="text-xs text-muted-foreground leading-relaxed">
                {status?.hasPin ? "لديك رمز قفل مفعّل. لتغييره أدخل الرمز الحالي." : "عيّن رمزاً من 6 إلى 12 رقماً لاستخدامه في قفل الجلسات الحساسة."}{" "}
                يُخزَّن الرمز على الخادم مُجزّأً (bcrypt) ولا يُحفظ نصاً صريحاً، وتُوقف المحاولات مؤقتاً بعد 5 أخطاء متتالية.
              </p>
              {status?.hasPin && !forgot && <PinInput id="pin-current" label="الرمز الحالي" value={current} onChange={setCurrent} autoFocus />}
              <PinInput id="pin-new" label="الرمز الجديد" value={pin} onChange={setPin} autoFocus={!status?.hasPin} />
              <PinInput id="pin-confirm" label="تأكيد الرمز" value={confirm} onChange={setConfirm} />
              {message && <p role="status" className={message.ok ? "text-xs text-success" : "text-xs text-destructive"}>{message.text}</p>}
              <Button type="submit" className="w-full" disabled={busy || pin.length < 6 || confirm.length < 6 || (!!status?.hasPin && !forgot && current.length < 6)}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : status?.hasPin ? "تغيير الرمز" : "تعيين الرمز"}
              </Button>
              {status?.hasPin && (
                <div className="text-[11px] text-muted-foreground leading-relaxed border-t border-border pt-3">
                  {forgot ? (
                    <>نسيت الرمز؟ يُسمح بتعيين رمز جديد دون الرمز القديم خلال 10 دقائق من تسجيل الدخول فقط. إذا ظهرت رسالة «إعادة تسجيل الدخول»، سجّل الخروج ثم الدخول وارجع هنا.</>
                  ) : (
                    <button type="button" onClick={() => setForgot(true)} className="text-primary hover:underline">نسيت الرمز الحالي؟</button>
                  )}
                </div>
              )}
            </form>
          </TabsContent>

          <TabsContent value="scope" className="pt-3 space-y-3 text-sm leading-relaxed">
            <div>
              <h3 className="font-bold text-sm mb-1">ما الذي يفعله القفل</h3>
              <ul className="list-disc ps-5 space-y-1 text-xs text-foreground/85">
                <li>يحجب الخادم رسائل الجلسة ومستنداتها والنص المستخرج منها، ويُخفي عنوانها وملخصها في القائمة والبحث، حتى عن حسابك نفسه، إلى أن يُدخَل الرمز.</li>
                <li>لا يمكن المحادثة أو رفع الملفات أو تنزيلها أو المقارنة أو التصدير لجلسة مقفلة قبل فتحها.</li>
                <li>الفتح صالح لمدة 15 دقيقة وفي جلسة الدخول الحالية فقط؛ لا ينتقل إلى جهاز أو متصفح آخر، ويُلغى عند تسجيل الخروج أو عند الضغط على «إعادة القفل».</li>
                <li>عند القفل يُمسح المحتوى من ذاكرة الواجهة، ولا تحفظ بَين نصوص الجلسات في تخزين المتصفح.</li>
              </ul>
            </div>
            <div>
              <h3 className="font-bold text-sm mb-1">حدود الحماية</h3>
              <ul className="list-disc ps-5 space-y-1 text-xs text-foreground/85">
                <li>القفل ليس تشفيراً من طرف إلى طرف: البيانات محفوظة في قاعدة بيانات المنصة، ويمكن لمسؤولي البنية التقنية ذوي الصلاحيات الكاملة الوصول إليها.</li>
                <li>لا يحمي من شخص يعرف رمزك، ولا من شاشة مفتوحة أثناء فترة الفتح.</li>
                <li>نص الجلسة يُرسل إلى مزود الذكاء الاصطناعي عند طرح الأسئلة فيها (انظر «معالجة البيانات»).</li>
              </ul>
            </div>
          </TabsContent>

          <TabsContent value="data" className="pt-3 space-y-3 text-xs leading-relaxed text-foreground/85">
            <ul className="list-disc ps-5 space-y-1.5">
              <li><b>الأسئلة والإجابات:</b> تُرسل أسئلتك مع آخر رسائل الجلسة والمقاطع ذات الصلة من مستنداتك والنصوص النظامية المسترجعة إلى مزود نموذج الذكاء الاصطناعي المهيّأ على الخادم لتوليد الرد، ثم يُحفظ الرد في حسابك.</li>
              <li><b>المستندات:</b> تُحفظ في تخزين خاص غير عام مرتبط بحسابك وجلستك، ويُستخرج نصها على الخادم. الصور والصفحات الممسوحة تُرسل إلى نموذج رؤية لاستخراج النص (OCR).</li>
              <li><b>الصوت:</b> يُرسل التسجيل إلى مزود تحويل الكلام إلى نص ولا يحفظه تطبيق بَين؛ يبقى في ذاكرة المتصفح فقط حتى اكتمال التحويل أو الإلغاء.</li>
              <li><b>السجلات:</b> لا تُسجَّل نصوص الاستشارات أو المستندات أو الصوت في سجلات الخادم؛ تُسجَّل رموز الأخطاء وأعداد فقط.</li>
              <li><b>سياسات الاحتفاظ لدى المزودين</b> تخضع لإعدادات حساب المنصة لديهم وليست تحت تحكم التطبيق؛ راجع مسؤول المنصة لمعرفة الإعداد المفعّل.</li>
            </ul>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
