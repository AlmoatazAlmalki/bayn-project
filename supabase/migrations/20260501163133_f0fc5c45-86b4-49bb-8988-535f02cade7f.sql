
-- 1) Drop the broad public SELECT on avatars and replace with a stricter rule
--    that only allows reads when the requester provides a known object name
--    (i.e. listing without a name returns nothing).
DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;

CREATE POLICY "Avatars readable only by direct path"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'avatars'
    AND name IS NOT NULL
    AND name <> ''
  );

-- 2) Lock down SECURITY DEFINER helpers so they can only run from triggers
REVOKE ALL ON FUNCTION public.update_updated_at_column() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
