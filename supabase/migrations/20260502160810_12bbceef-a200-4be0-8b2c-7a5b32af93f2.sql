UPDATE storage.buckets SET public = true WHERE id = 'avatars';
DROP POLICY IF EXISTS "Avatars readable by authenticated users" ON storage.objects;