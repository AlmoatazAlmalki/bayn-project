-- pgTAP tests: per-user isolation, server-side lock, PIN attempt limiting, quotas.
-- Run with:  npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email, raw_user_meta_data, aud, role)
values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local', '{}', 'authenticated', 'authenticated'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.local',   '{}', 'authenticated', 'authenticated');

insert into public.conversations (id, user_id, title, summary, category)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'سر أليس', 'ملخص حساس', 'تحقيق وإحالة'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'جلسة بوب', null, 'استشارة عامة');

insert into public.messages (conversation_id, user_id, role, content)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'user', 'تفاصيل قضية أليس'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'assistant', 'رد على أليس'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'user', 'تفاصيل قضية بوب');

insert into public.documents (id, user_id, conversation_id, name, mime, kind, size_bytes, sha256, storage_path, page_count, status)
values ('dddddddd-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
        'aaaaaaaa-0000-0000-0000-000000000001', 'مذكرة.pdf', 'application/pdf', 'pdf', 1000, 'x',
        '11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001/dddddddd-0000-0000-0000-000000000001', 1, 'ready');
insert into public.document_pages (document_id, user_id, page, text, method, quality)
values ('dddddddd-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 1, 'نص المستند', 'text', 'good');

create or replace function pg_temp.act_as(p_uid uuid, p_session text default 's-1', p_auth_age_seconds int default 3600)
returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_uid, 'role', 'authenticated', 'session_id', p_session,
    'amr', json_build_array(json_build_object('method', 'password',
            'timestamp', extract(epoch from now())::bigint - p_auth_age_seconds))
  )::text, true);
end $$;
grant execute on function pg_temp.act_as(uuid, text, int) to authenticated;

-- ------------------------------------------------------------ isolation
select pg_temp.act_as('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.messages), 1, 'Bob only sees his own messages');
select is((select count(*)::int from public.messages where conversation_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0,
  'Bob cannot read Alice''s messages even by id');
select is((select count(*)::int from public.list_conversations(false)), 1, 'Bob lists only his conversations');
select is((select count(*)::int from public.documents), 0, 'Bob cannot see Alice''s documents');
select is((select count(*)::int from public.document_pages), 0, 'Bob cannot see Alice''s document pages');
select throws_ok(
  $$ select title from public.conversations $$,
  '42501', null, 'Direct read of conversation titles is denied (column privilege)');
select throws_ok(
  $$ select messages from public.conversations $$,
  '42501', null, 'Legacy jsonb payload column is not readable by clients');
select is((select (public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '482915'))->>'error'),
  'not_found', 'Bob cannot unlock Alice''s conversation');
select is((select (public.lock_conversation('aaaaaaaa-0000-0000-0000-000000000001'))->>'ok'),
  'false', 'Bob cannot lock Alice''s conversation');
update public.conversations set title = 'hijack' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select is((select count(*)::int from public.messages where content like '%hijack%'), 0, 'noop');
delete from public.conversations where id = 'aaaaaaaa-0000-0000-0000-000000000001';
reset role;
select is((select title from public.conversations where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'سر أليس', 'Bob''s update/delete attempts did not touch Alice''s conversation');

-- ------------------------------------------------------------ PIN rules
select pg_temp.act_as('11111111-1111-1111-1111-111111111111');
select is((public.lock_conversation('aaaaaaaa-0000-0000-0000-000000000001'))->>'error', 'no_pin',
  'Locking requires a PIN first');
select is((public.set_lock_pin('1234'))->>'error', 'invalid_format', 'PIN shorter than 6 digits rejected');
select is((public.set_lock_pin('123456'))->>'error', 'weak_pin', 'Sequential PIN rejected');
select is((public.set_lock_pin('111111'))->>'error', 'weak_pin', 'Repeated-digit PIN rejected');
select is((public.set_lock_pin('482915'))->>'ok', 'true', 'Valid PIN accepted');
reset role;
select isnt((select pin_hash from public.lock_settings where user_id = '11111111-1111-1111-1111-111111111111'),
  '482915', 'PIN is stored hashed, not in plain text');
select ok((select pin_hash like '$2%' from public.lock_settings where user_id = '11111111-1111-1111-1111-111111111111'),
  'PIN hash is bcrypt');

-- ------------------------------------------------------------ lock gating
select pg_temp.act_as('11111111-1111-1111-1111-111111111111');
select is((public.lock_conversation('aaaaaaaa-0000-0000-0000-000000000001'))->>'ok', 'true', 'Owner locks conversation');
select is((select count(*)::int from public.messages), 0, 'Locked conversation messages are hidden from the API');
select is((select count(*)::int from public.documents), 0, 'Locked conversation documents are hidden');
select is((select count(*)::int from public.document_pages), 0, 'Locked conversation document text is hidden');
select is((select title from public.list_conversations(false) limit 1), 'جلسة مقفلة', 'Locked title is masked in the list');
select is((select summary from public.list_conversations(false) limit 1), null, 'Locked summary (preview) is masked');
select throws_ok(
  $$ update public.conversations set title = 'x' where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'Locked conversation cannot be renamed without unlocking');
select throws_ok(
  $$ update public.conversations set locked = false where id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'Lock flag cannot be cleared by a direct update');

select is((public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '000001'))->>'error', 'invalid_pin',
  'Wrong PIN rejected');
select is((public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '482915'))->>'ok', 'true',
  'Correct PIN unlocks');
select is((select count(*)::int from public.messages), 2, 'Messages visible after unlock in the same session');

-- another session of the same account does not inherit the unlock
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 's-2');
select is((select count(*)::int from public.messages), 0, 'Unlock is bound to the auth session that entered the PIN');

select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 's-1');
select is((public.relock_conversation('aaaaaaaa-0000-0000-0000-000000000001'))->>'ok', 'true', 'Re-lock');
select is((select count(*)::int from public.messages), 0, 'Messages hidden again after re-lock');

-- ------------------------------------------------------------ brute force
select public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '000001');
select public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '000002');
select public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '000003');
select public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '000004');
select is((public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '000005'))->>'error', 'blocked',
  'Fifth consecutive wrong PIN blocks further attempts');
select is((public.unlock_conversation('aaaaaaaa-0000-0000-0000-000000000001', '482915'))->>'error', 'blocked',
  'Even the correct PIN is refused while blocked');
select is((public.set_lock_pin('739204'))->>'error', 'blocked', 'PIN cannot be reset while blocked');

-- forgotten PIN: fresh sign-in is required
reset role;
update public.lock_settings set blocked_until = null, failed_attempts = 0
 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 's-3', 3600);
select is((public.set_lock_pin('739204'))->>'error', 'reauth_required',
  'Resetting the PIN without the old one needs a recent sign-in');
select pg_temp.act_as('11111111-1111-1111-1111-111111111111', 's-4', 30);
select is((public.set_lock_pin('739204'))->>'ok', 'true', 'Fresh sign-in can reset a forgotten PIN');

-- ------------------------------------------------------------ quotas
reset role;
select ok(
  public.consume_quota('11111111-1111-1111-1111-111111111111', 'test', 2, 60)
  and public.consume_quota('11111111-1111-1111-1111-111111111111', 'test', 2, 60)
  and not public.consume_quota('11111111-1111-1111-1111-111111111111', 'test', 2, 60),
  'consume_quota enforces the per-user window limit');

select * from finish();
rollback;
