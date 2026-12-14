/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
  readonly VITE_SUPABASE_PROJECT_ID?: string;
  /** "false" hides Google sign-in (it only works on Lovable hosting). */
  readonly VITE_LOVABLE_OAUTH?: string;
}
