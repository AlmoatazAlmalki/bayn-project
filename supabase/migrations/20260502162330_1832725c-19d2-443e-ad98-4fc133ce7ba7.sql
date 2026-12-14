CREATE TABLE IF NOT EXISTS public.regulations_cache (
  source text PRIMARY KEY,
  url text NOT NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.regulations_cache ENABLE ROW LEVEL SECURITY;

-- Authenticated users may read the cached reference list
CREATE POLICY "Authenticated can read regulations cache"
ON public.regulations_cache
FOR SELECT
TO authenticated
USING (true);
-- No INSERT/UPDATE policies: only the service role (edge function) writes.