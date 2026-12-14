DROP POLICY IF EXISTS "Avatars readable only by direct path" ON storage.objects;

CREATE POLICY "Avatars readable by authenticated users"
ON storage.objects
FOR SELECT
TO authenticated
USING (bucket_id = 'avatars');