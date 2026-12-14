import { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LogIn, LogOut, User, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AuthDialog } from "./AuthDialog";
import { ProfileDialog } from "./ProfileDialog";

interface Props {
  onOpenPrivacy?: () => void;
}

export function UserMenu({ onOpenPrivacy }: Props) {
  const { user, profile, signOut } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  if (!user) {
    return (
      <>
        <Button
          size="sm"
          variant="outline"
          aria-label="تسجيل الدخول"
          onClick={() => setAuthOpen(true)}
          className="gap-1.5 text-xs"
        >
          <LogIn className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">دخول</span>
        </Button>
        <AuthDialog open={authOpen} onOpenChange={setAuthOpen} />
      </>
    );
  }

  const displayName = profile?.display_name || user.email?.split("@")[0] || "حسابي";
  const initials = (displayName || "?").slice(0, 1).toUpperCase();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="قائمة الحساب" className="flex items-center gap-1.5 rounded-full hover:bg-secondary/60 px-1 py-1 transition-smooth">
            <Avatar className="h-7 w-7 border border-primary/30">
              {profile?.avatar_url && <AvatarImage src={profile.avatar_url} alt={displayName} />}
              <AvatarFallback className="text-xs bg-secondary">{initials}</AvatarFallback>
            </Avatar>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="flex flex-col">
            <span className="text-sm">{displayName}</span>
            {profile?.rank && <span className="text-[10px] text-muted-foreground">{profile.rank}</span>}
            <span className="text-[10px] text-muted-foreground truncate">{user.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setProfileOpen(true)}>
            <User className="h-4 w-4 ms-2" /> الملف الشخصي
          </DropdownMenuItem>
          {onOpenPrivacy && (
            <DropdownMenuItem onClick={onOpenPrivacy}>
              <ShieldCheck className="h-4 w-4 ms-2" /> الخصوصية والقفل
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => signOut()} className="text-danger focus:text-danger">
            <LogOut className="h-4 w-4 ms-2" /> تسجيل الخروج
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
    </>
  );
}
