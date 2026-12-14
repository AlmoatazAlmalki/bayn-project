import { Home, Plus, History, ScrollText, GitCompare, Archive, Sun, Moon, LogIn, ShieldCheck } from "lucide-react";
import { BainLogo } from "./BainLogo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTheme } from "@/lib/theme";
import { useAuth } from "@/lib/auth";
import { useState } from "react";
import { AuthDialog } from "./AuthDialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

interface Props {
  onHome: () => void;
  onNew: () => void;
  onOpenHistory: () => void;
  onOpenRegulations: () => void;
  onOpenCompare: () => void;
  onOpenPrivacy: () => void;
  onToggleArchived: () => void;
  showArchived?: boolean;
}

interface NavItemProps {
  icon: React.ElementType;
  label: string;
  active?: boolean;
  onClick?: () => void;
}

function NavItem({ icon: Icon, label, active, onClick }: NavItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-smooth text-right",
        active
          ? "bg-primary/15 text-primary font-bold"
          : "text-foreground/80 hover:bg-secondary/60 hover:text-foreground",
      )}
    >
      <Icon className="h-4 w-4 flex-shrink-0" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
    </button>
  );
}

export function AppSidebar({
  onHome,
  onNew,
  onOpenHistory,
  onOpenRegulations,
  onOpenCompare,
  onOpenPrivacy,
  onToggleArchived,
  showArchived,
}: Props) {
  const { theme, toggle } = useTheme();
  const { user, profile, signOut } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const displayName = profile?.display_name || user?.email?.split("@")[0] || "زائر";
  const initials = (displayName || "?").slice(0, 1).toUpperCase();

  return (
    <aside className="h-full w-full flex flex-col bg-card/60 backdrop-blur-xl border-l border-border" dir="rtl">
      {/* Logo */}
      <div className="px-4 py-5 flex items-center gap-2.5 border-b border-border/60">
        <BainLogo size={32} />
        <div className="flex flex-col">
          <span className="text-base font-extrabold gradient-text leading-none">بَين</span>
          <span className="text-[10px] text-muted-foreground mt-0.5">المستشار العسكري</span>
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5" aria-label="التنقل الرئيسي">
        <NavItem icon={Home} label="الرئيسية" active onClick={onHome} />
        <NavItem icon={Plus} label="جلسة جديدة" onClick={onNew} />
        <NavItem icon={History} label="سجل الجلسات" onClick={onOpenHistory} />
        <NavItem icon={ScrollText} label="المصادر النظامية" onClick={onOpenRegulations} />
        <NavItem icon={GitCompare} label="مقارنة جلستين" onClick={onOpenCompare} />
        <NavItem
          icon={Archive}
          label={showArchived ? "إظهار النشطة" : "الأرشيف"}
          onClick={onToggleArchived}
        />

        <div className="pt-4 mt-3 border-t border-border/60 space-y-0.5">
          <NavItem icon={ShieldCheck} label="الخصوصية والقفل" onClick={onOpenPrivacy} />
        </div>
      </nav>

      {/* Footer: theme + account */}
      <div className="px-2.5 py-3 border-t border-border/60 space-y-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={toggle}
          className="w-full justify-start gap-2 text-xs text-foreground/80"
        >
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          {theme === "dark" ? "وضع فاتح" : "وضع داكن"}
        </Button>

        {user ? (
          <div className="flex items-center gap-2 px-2 py-2 rounded-xl bg-secondary/50">
            <Avatar className="h-8 w-8 border border-primary/30">
              {profile?.avatar_url && <AvatarImage src={profile.avatar_url} alt={displayName} />}
              <AvatarFallback className="text-xs bg-secondary">{initials}</AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold truncate">{displayName}</div>
              <button
                type="button"
                onClick={() => signOut()}
                className="text-[10px] text-muted-foreground hover:text-destructive"
              >
                تسجيل الخروج
              </button>
            </div>
          </div>
        ) : (
          <>
            <Button
              size="sm"
              onClick={() => setAuthOpen(true)}
              className="w-full gap-2 bg-gradient-primary text-primary-foreground"
            >
              <LogIn className="h-4 w-4" /> تسجيل الدخول
            </Button>
            <AuthDialog open={authOpen} onOpenChange={setAuthOpen} />
          </>
        )}
      </div>
    </aside>
  );
}
