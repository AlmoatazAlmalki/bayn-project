import { Shield } from "lucide-react";

export function BainLogo({ size = 40 }: { size?: number }) {
  return (
    <div
      className="relative flex items-center justify-center rounded-2xl bg-gradient-primary shadow-glow"
      style={{ width: size, height: size }}
    >
      <Shield className="text-primary-foreground" style={{ width: size * 0.55, height: size * 0.55 }} strokeWidth={2.5} />
      <div className="absolute -bottom-1 -left-1 h-3 w-3 rounded-full bg-success border-2 border-background" aria-hidden />
    </div>
  );
}
