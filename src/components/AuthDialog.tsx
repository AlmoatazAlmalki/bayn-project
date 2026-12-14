import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Loader2, LogIn, UserPlus, Mail } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";

// Google sign-in goes through Lovable's OAuth broker, which exists only on Lovable hosting.
// Set VITE_LOVABLE_OAUTH=false on other hosts (Vercel, local stack) to hide it.
const GOOGLE_VIA_LOVABLE = import.meta.env.VITE_LOVABLE_OAUTH !== "false";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function AuthDialog({ open, onOpenChange }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const signIn = async () => {
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      toast.error(error.message === "Invalid login credentials" ? "البريد أو كلمة السر غير صحيحة" : "تعذّر تسجيل الدخول. حاول مرة أخرى.");
      return;
    }
    toast.success("تم تسجيل الدخول");
    onOpenChange(false);
  };

  const signUp = async () => {
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: window.location.origin,
        data: { name },
      },
    });
    setBusy(false);
    if (error) {
      toast.error(/registered/i.test(error.message) ? "هذا البريد مسجّل مسبقاً." : /password/i.test(error.message) ? "كلمة السر لا تحقق متطلبات الأمان." : "تعذّر إنشاء الحساب. حاول مرة أخرى.");
      return;
    }
    if (data.session) toast.success("تم إنشاء الحساب وتسجيل الدخول.");
    else toast.success("تم إنشاء الحساب — تحقّق من بريدك للتفعيل.");
    onOpenChange(false);
  };

  const google = async () => {
    setBusy(true);
    const result = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: window.location.origin,
    });
    if (result.error) {
      toast.error("تعذّر تسجيل الدخول بـ Google");
      setBusy(false);
      return;
    }
    if (result.redirected) return;
    onOpenChange(false);
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md bg-card border-border" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-foreground">
            <LogIn className="h-5 w-5 text-primary" />
            الدخول إلى بَين
          </DialogTitle>
          <DialogDescription className="text-xs">
            يلزم تسجيل الدخول لاستخدام بَين: تُحفظ جلساتك ومستنداتك في حسابك ولا يصل إليها حساب آخر.
          </DialogDescription>
        </DialogHeader>

        {GOOGLE_VIA_LOVABLE && (
          <>
            <Button
              onClick={google}
              disabled={busy}
              variant="outline"
              className="w-full gap-2 font-bold"
            >
              <GoogleIcon />
              المتابعة بحساب Google
            </Button>

            <div className="relative my-1">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-border" />
              </div>
              <div className="relative flex justify-center text-[10px] uppercase">
                <span className="bg-card px-2 text-muted-foreground">أو بالبريد</span>
              </div>
            </div>
          </>
        )}

        <Tabs defaultValue="signin" className="w-full">
          <TabsList className="grid grid-cols-2 w-full">
            <TabsTrigger value="signin">تسجيل دخول</TabsTrigger>
            <TabsTrigger value="signup">حساب جديد</TabsTrigger>
          </TabsList>

          <TabsContent value="signin" className="space-y-3 pt-3">
            <div className="space-y-1.5">
              <Label htmlFor="signin-email" className="text-xs">البريد</Label>
              <Input id="signin-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" dir="ltr" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="signin-password" className="text-xs">كلمة السر</Label>
              <Input id="signin-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" />
            </div>
            <Button onClick={signIn} disabled={busy || !email || !password} className="w-full bg-gradient-primary text-primary-foreground">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Mail className="h-4 w-4 ms-2" /> دخول</>}
            </Button>
          </TabsContent>

          <TabsContent value="signup" className="space-y-3 pt-3">
            <div className="space-y-1.5">
              <Label htmlFor="signup-name" className="text-xs">الاسم</Label>
              <Input id="signup-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="اسمك الكامل" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="signup-email" className="text-xs">البريد</Label>
              <Input id="signup-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" dir="ltr" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="signup-password" className="text-xs">كلمة السر</Label>
              <Input id="signup-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="٨ أحرف على الأقل" dir="ltr" />
            </div>
            <Button onClick={signUp} disabled={busy || !email || password.length < 8} className="w-full bg-gradient-primary text-primary-foreground">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><UserPlus className="h-4 w-4 ms-2" /> إنشاء الحساب</>}
            </Button>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.6-6 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 12.95 4 4 12.95 4 24s8.95 20 20 20 20-8.95 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 16.1 19 13 24 13c3.1 0 5.9 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.6 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.4-4.5 2.4-7.2 2.4-5.3 0-9.7-3.4-11.3-8L6.1 32.6C9.3 39.5 16.1 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.5l6.2 5.2c-.4.4 6.6-4.8 6.6-14.7 0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
