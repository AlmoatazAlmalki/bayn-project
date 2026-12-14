-- ============================================================================
-- بَين — core data model hardening (additive migration, no data is dropped)
--
--  1. messages            : one row per chat message (replaces conversations.messages jsonb)
--  2. server-side lock    : hashed lock PIN, attempt limiting, session-bound unlock grants
--  3. documents           : uploaded files + extracted page text (private storage bucket)
--  4. usage_events        : per-user quotas for AI / OCR / speech / uploads
--  5. legal knowledge base: provenance-tracked legal sources + searchable chunks
--
-- Legacy data: conversations.messages / timeline / activity jsonb columns are KEPT
-- untouched (column access is revoked from clients); their messages are copied into
-- public.messages so nothing is lost.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ----------------------------------------------------------------------------
-- Helpers
-- ----------------------------------------------------------------------------
create or replace function public.try_timestamptz(p text)
returns timestamptz
language plpgsql
immutable
set search_path = public
as $$
begin
  return p::timestamptz;
exception when others then
  return null;
end;
$$;

create or replace function public.try_uuid(p text)
returns uuid
language plpgsql
immutable
set search_path = public
as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;

-- Arabic normalisation shared by the knowledge-base index and queries:
-- strips diacritics/tatweel, unifies alef/ya/ta-marbuta forms and Arabic-Indic digits.
create or replace function public.ar_normalize(t text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select btrim(regexp_replace(
    translate(
      regexp_replace(coalesce(t, ''), '[ً-ٰٟـ]', '', 'g'),
      'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩',
      'اااايهوي0123456789'
    ),
    '\s+', ' ', 'g'
  ));
$$;

-- ----------------------------------------------------------------------------
-- 1. Messages
-- ----------------------------------------------------------------------------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '',
  status text not null default 'complete'
    check (status in ('complete', 'streaming', 'error', 'cancelled')),
  -- client-generated idempotency key shared by a user message and its reply
  request_id uuid,
  citations jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  attachments jsonb not null default '[]'::jsonb,
  quote jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists messages_conv_request_role_uniq
  on public.messages (conversation_id, request_id, role)
  where request_id is not null;
create index if not exists messages_conv_created_idx
  on public.messages (conversation_id, created_at);

drop trigger if exists trg_messages_updated_at on public.messages;
create trigger trg_messages_updated_at
before update on public.messages
for each row execute function public.update_updated_at_column();

-- Copy legacy jsonb messages into the new table (attachments keep metadata only:
-- the inline base64 data URLs are not copied). Error bubbles become status='error'
-- so they are never replayed to the model as conversation history.
insert into public.messages (id, conversation_id, user_id, role, content, status, attachments, quote, created_at)
select
  case when (m->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       then (m->>'id')::uuid else gen_random_uuid() end,
  c.id,
  c.user_id,
  case when m->>'role' = 'user' then 'user' else 'assistant' end,
  coalesce(m->>'content', ''),
  case when coalesce(m->>'content', '') like '⚠️%' then 'error' else 'complete' end,
  coalesce((
    select jsonb_agg(jsonb_build_object('name', a->>'name', 'kind', a->>'kind', 'legacy', true))
    from jsonb_array_elements(case when jsonb_typeof(m->'attachments') = 'array' then m->'attachments' else '[]'::jsonb end) a
  ), '[]'::jsonb),
  case when jsonb_typeof(m->'quote') = 'object' then m->'quote' else null end,
  coalesce(public.try_timestamptz(m->>'createdAt'), c.created_at) + (e.ord * interval '1 microsecond')
from public.conversations c
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(c.messages) = 'array' then c.messages else '[]'::jsonb end
) with ordinality as e(m, ord)
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- 2. Server-side lock
-- ----------------------------------------------------------------------------
create table if not exists public.lock_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  failed_attempts int not null default 0,
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.lock_grants (
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  session_id text not null,
  expires_at timestamptz not null,
  primary key (user_id, conversation_id, session_id)
);

-- No policies: these tables are reachable only through the SECURITY DEFINER functions below.
alter table public.lock_settings enable row level security;
alter table public.lock_grants enable row level security;
revoke all on public.lock_settings, public.lock_grants from anon, authenticated;

create or replace function public.current_session_id()
returns text
language sql
stable
set search_path = public
as $$
  select coalesce(auth.jwt() ->> 'session_id', '');
$$;

-- True when the caller owns the conversation and it is either not locked or has been
-- unlocked with the PIN in the caller's current auth session within the grant window.
create or replace function public.conversation_unlocked(p_conversation uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.conversations c
    where c.id = p_conversation
      and c.user_id = auth.uid()
      and (
        not c.locked
        or exists (
          select 1 from public.lock_grants g
          where g.user_id = c.user_id
            and g.conversation_id = c.id
            and g.session_id = public.current_session_id()
            and g.expires_at > now()
        )
      )
  );
$$;

-- Was the caller authenticated (password / OAuth / OTP) within the last p_seconds?
create or replace function public.recent_auth(p_seconds int default 600)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce((
    select max((e ->> 'timestamp')::bigint)
    from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) e
  ), 0) >= extract(epoch from now())::bigint - p_seconds;
$$;

create or replace function public.pin_is_weak(p text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p ~ '^(\d)\1+$'
      or position(p in '01234567890123456789') > 0
      or position(p in '98765432109876543210') > 0;
$$;

create or replace function public.lock_status()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'has_pin', s.user_id is not null,
    'failed_attempts', coalesce(s.failed_attempts, 0),
    'blocked_until', case when s.blocked_until > now() then s.blocked_until end
  )
  from (select auth.uid() as uid) me
  left join public.lock_settings s on s.user_id = me.uid;
$$;

-- Records a failed PIN attempt. 5 failures => 5 min block, doubling up to 60 min.
create or replace function public.lock_register_failure(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempts int;
  v_until timestamptz;
begin
  update public.lock_settings
     set failed_attempts = failed_attempts + 1,
         blocked_until = case
           when failed_attempts + 1 >= 5
             then now() + make_interval(mins => least(60, 5 * power(2, failed_attempts + 1 - 5)::int))
           else blocked_until end,
         updated_at = now()
   where user_id = p_user
   returning failed_attempts, blocked_until into v_attempts, v_until;
  return jsonb_build_object(
    'ok', false,
    'error', case when v_until > now() then 'blocked' else 'invalid_pin' end,
    'remaining_attempts', greatest(0, 5 - v_attempts),
    'blocked_until', case when v_until > now() then v_until end
  );
end;
$$;

create or replace function public.set_lock_pin(p_new text, p_current text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.lock_settings%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  if p_new is null or p_new !~ '^\d{6,12}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_format');
  end if;
  if public.pin_is_weak(p_new) then
    return jsonb_build_object('ok', false, 'error', 'weak_pin');
  end if;

  select * into v_row from public.lock_settings where user_id = v_uid for update;
  if found then
    if v_row.blocked_until > now() then
      return jsonb_build_object('ok', false, 'error', 'blocked', 'blocked_until', v_row.blocked_until);
    end if;
    -- Changing an existing PIN needs the current PIN, or a fresh sign-in (forgotten PIN).
    if p_current is not null and v_row.pin_hash = crypt(p_current, v_row.pin_hash) then
      null;
    elsif public.recent_auth(600) and p_current is null then
      null;
    elsif p_current is null then
      return jsonb_build_object('ok', false, 'error', 'reauth_required');
    else
      return public.lock_register_failure(v_uid);
    end if;
  end if;

  insert into public.lock_settings (user_id, pin_hash, failed_attempts, blocked_until, updated_at)
  values (v_uid, crypt(p_new, gen_salt('bf', 10)), 0, null, now())
  on conflict (user_id) do update
    set pin_hash = excluded.pin_hash, failed_attempts = 0, blocked_until = null, updated_at = now();

  -- A PIN change re-locks everything.
  delete from public.lock_grants where user_id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.lock_conversation(p_conversation uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  if not exists (select 1 from public.lock_settings where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'no_pin');
  end if;
  update public.conversations set locked = true where id = p_conversation and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  delete from public.lock_grants where user_id = v_uid and conversation_id = p_conversation;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.unlock_conversation(p_conversation uuid, p_pin text, p_minutes int default 15)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_locked boolean;
  v_row public.lock_settings%rowtype;
  v_expires timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  select locked into v_locked from public.conversations where id = p_conversation and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if not v_locked then
    return jsonb_build_object('ok', true);
  end if;
  select * into v_row from public.lock_settings where user_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_pin');
  end if;
  if v_row.blocked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'blocked', 'blocked_until', v_row.blocked_until);
  end if;
  if p_pin is null or v_row.pin_hash <> crypt(p_pin, v_row.pin_hash) then
    return public.lock_register_failure(v_uid);
  end if;

  update public.lock_settings set failed_attempts = 0, blocked_until = null, updated_at = now()
   where user_id = v_uid;
  v_expires := now() + make_interval(mins => greatest(1, least(coalesce(p_minutes, 15), 60)));
  insert into public.lock_grants (user_id, conversation_id, session_id, expires_at)
  values (v_uid, p_conversation, public.current_session_id(), v_expires)
  on conflict (user_id, conversation_id, session_id) do update set expires_at = excluded.expires_at;
  return jsonb_build_object('ok', true, 'expires_at', v_expires);
end;
$$;

-- Hide an unlocked conversation again (ends the grant immediately).
create or replace function public.relock_conversation(p_conversation uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  delete from public.lock_grants where user_id = auth.uid() and conversation_id = p_conversation;
  select jsonb_build_object('ok', true);
$$;

-- Ends every unlock grant of the caller (used on sign-out / idle).
create or replace function public.relock_all()
returns jsonb
language sql
security definer
set search_path = public
as $$
  delete from public.lock_grants where user_id = auth.uid();
  select jsonb_build_object('ok', true);
$$;

-- Permanently removes the lock from a conversation (requires the PIN again).
create or replace function public.remove_conversation_lock(p_conversation uuid, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.lock_settings%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  if not exists (select 1 from public.conversations where id = p_conversation and user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into v_row from public.lock_settings where user_id = v_uid for update;
  if not found then
    update public.conversations set locked = false where id = p_conversation and user_id = v_uid;
    return jsonb_build_object('ok', true);
  end if;
  if v_row.blocked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'blocked', 'blocked_until', v_row.blocked_until);
  end if;
  if p_pin is null or v_row.pin_hash <> crypt(p_pin, v_row.pin_hash) then
    return public.lock_register_failure(v_uid);
  end if;
  update public.lock_settings set failed_attempts = 0, blocked_until = null, updated_at = now() where user_id = v_uid;
  update public.conversations set locked = false where id = p_conversation and user_id = v_uid;
  delete from public.lock_grants where user_id = v_uid and conversation_id = p_conversation;
  return jsonb_build_object('ok', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- Conversations: column-level access + lock-aware guard
-- ----------------------------------------------------------------------------
-- Clients may no longer read title/summary/category/legacy payloads directly:
-- list_conversations() masks them for locked conversations.
revoke select, insert, update on public.conversations from anon, authenticated;
grant select (id, user_id, pinned, archived, locked, auto_titled, last_seen_at, created_at, updated_at)
  on public.conversations to authenticated;
grant insert (id, user_id, title, category, risk_level)
  on public.conversations to authenticated;
grant update (title, summary, category, risk_level, pinned, archived, auto_titled, last_seen_at)
  on public.conversations to authenticated;

create or replace function public.conversations_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Only direct client writes are checked; SECURITY DEFINER functions and the
  -- service role (edge functions, after their own checks) pass through.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.user_id is distinct from old.user_id or new.id is distinct from old.id then
    raise exception 'immutable column' using errcode = '42501';
  end if;
  if new.locked is distinct from old.locked then
    raise exception 'use the lock functions to change the lock' using errcode = '42501';
  end if;
  if old.locked and not public.conversation_unlocked(old.id) and (
       new.title is distinct from old.title
    or new.summary is distinct from old.summary
    or new.category is distinct from old.category
    or new.risk_level is distinct from old.risk_level
  ) then
    raise exception 'conversation is locked' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conversations_guard on public.conversations;
create trigger trg_conversations_guard
before update on public.conversations
for each row execute function public.conversations_guard();

drop policy if exists "Owners can delete conversations" on public.conversations;
create policy "Owners can delete unlocked conversations"
  on public.conversations for delete
  to authenticated
  using (auth.uid() = user_id and public.conversation_unlocked(id));

drop policy if exists "Owners can update conversations" on public.conversations;
create policy "Owners can update conversations"
  on public.conversations for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create or replace function public.list_conversations(p_archived boolean default false)
returns table (
  id uuid,
  title text,
  summary text,
  category text,
  risk_level text,
  pinned boolean,
  archived boolean,
  locked boolean,
  unlocked boolean,
  auto_titled boolean,
  message_count int,
  last_seen_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id,
    case when u.ok then c.title else 'جلسة مقفلة' end,
    case when u.ok then c.summary else null end,
    case when u.ok then c.category else 'مقفلة' end,
    case when u.ok then c.risk_level else 'low' end,
    c.pinned,
    c.archived,
    c.locked,
    u.ok,
    c.auto_titled,
    case when u.ok then (select count(*)::int from public.messages m where m.conversation_id = c.id and m.status <> 'error') else 0 end,
    c.last_seen_at,
    c.created_at,
    c.updated_at
  from public.conversations c
  cross join lateral (select public.conversation_unlocked(c.id) as ok) u
  where c.user_id = auth.uid()
    and c.archived = coalesce(p_archived, false)
  order by c.pinned desc, c.updated_at desc;
$$;

-- ----------------------------------------------------------------------------
-- Messages RLS
-- ----------------------------------------------------------------------------
alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;

drop policy if exists "Owners read messages of unlocked conversations" on public.messages;
create policy "Owners read messages of unlocked conversations"
  on public.messages for select
  to authenticated
  using (auth.uid() = user_id and public.conversation_unlocked(conversation_id));
-- Inserts/updates are performed by the legal-advisor edge function (service role)
-- after it has verified ownership and the lock state.

-- ----------------------------------------------------------------------------
-- 3. Documents
-- ----------------------------------------------------------------------------
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  name text not null,
  mime text not null,
  kind text not null check (kind in ('pdf', 'image', 'text', 'docx')),
  size_bytes int not null check (size_bytes > 0),
  sha256 text not null,
  storage_path text,
  page_count int not null default 0,
  page_label text not null default 'page' check (page_label in ('page', 'section')),
  status text not null default 'processing'
    check (status in ('processing', 'ready', 'partial', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists documents_conv_idx on public.documents (conversation_id, created_at);

drop trigger if exists trg_documents_updated_at on public.documents;
create trigger trg_documents_updated_at
before update on public.documents
for each row execute function public.update_updated_at_column();

create table if not exists public.document_pages (
  document_id uuid not null references public.documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  page int not null check (page >= 1),
  text text not null default '',
  method text not null default 'none' check (method in ('text', 'ocr', 'none')),
  quality text not null default 'pending' check (quality in ('good', 'low', 'unreadable', 'pending')),
  primary key (document_id, page)
);

alter table public.documents enable row level security;
alter table public.document_pages enable row level security;
revoke all on public.documents, public.document_pages from anon, authenticated;
grant select on public.documents, public.document_pages to authenticated;

drop policy if exists "Owners read documents of unlocked conversations" on public.documents;
create policy "Owners read documents of unlocked conversations"
  on public.documents for select
  to authenticated
  using (auth.uid() = user_id and public.conversation_unlocked(conversation_id));

drop policy if exists "Owners read pages of accessible documents" on public.document_pages;
create policy "Owners read pages of accessible documents"
  on public.document_pages for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.documents d
      where d.id = document_id and public.conversation_unlocked(d.conversation_id)
    )
  );

-- Private bucket; objects live at {user_id}/{conversation_id}/{document_id}
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents', 'documents', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Owners read their documents in unlocked conversations" on storage.objects;
create policy "Owners read their documents in unlocked conversations"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.conversation_unlocked(public.try_uuid((storage.foldername(name))[2]))
  );
-- No insert/update/delete policies: uploads and deletions go through the
-- documents edge function, which validates type, size, ownership and lock state.

-- ----------------------------------------------------------------------------
-- 4. Usage quotas
-- ----------------------------------------------------------------------------
create table if not exists public.usage_events (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  units int not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists usage_events_user_kind_idx on public.usage_events (user_id, kind, created_at desc);
alter table public.usage_events enable row level security;
revoke all on public.usage_events from anon, authenticated;

create or replace function public.consume_quota(
  p_user uuid, p_kind text, p_limit int, p_window_seconds int, p_units int default 1
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_kind, 0));
  select coalesce(sum(units), 0) into v_used
    from public.usage_events
   where user_id = p_user and kind = p_kind
     and created_at > now() - make_interval(secs => p_window_seconds);
  if v_used + p_units > p_limit then
    return false;
  end if;
  insert into public.usage_events (user_id, kind, units) values (p_user, p_kind, p_units);
  -- opportunistic cleanup of old rows for this user/kind
  delete from public.usage_events
   where user_id = p_user and kind = p_kind and created_at < now() - interval '2 days';
  return true;
end;
$$;
revoke all on function public.consume_quota(uuid, text, int, int, int) from public, anon, authenticated;
grant execute on function public.consume_quota(uuid, text, int, int, int) to service_role;

-- ----------------------------------------------------------------------------
-- 5. Legal knowledge base (empty by default — only imported official texts)
-- ----------------------------------------------------------------------------
create table if not exists public.legal_sources (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  jurisdiction text not null,
  issuer text,
  source_url text not null,
  issued_on text,
  version_label text,
  retrieved_at timestamptz not null,
  content_sha256 text not null,
  status text not null default 'active' check (status in ('active', 'superseded', 'draft')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.legal_chunks (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.legal_sources(id) on delete cascade,
  ordinal int not null,
  article_ref text,
  heading text,
  content text not null,
  search tsvector generated always as (
    to_tsvector('arabic', public.ar_normalize(coalesce(heading, '') || ' ' || coalesce(article_ref, '') || ' ' || content))
  ) stored,
  unique (source_id, ordinal)
);
create index if not exists legal_chunks_search_idx on public.legal_chunks using gin (search);

alter table public.legal_sources enable row level security;
alter table public.legal_chunks enable row level security;
revoke all on public.legal_sources, public.legal_chunks from anon, authenticated;
grant select on public.legal_sources, public.legal_chunks to authenticated;

drop policy if exists "Authenticated read active legal sources" on public.legal_sources;
create policy "Authenticated read active legal sources"
  on public.legal_sources for select to authenticated using (true);
drop policy if exists "Authenticated read legal chunks" on public.legal_chunks;
create policy "Authenticated read legal chunks"
  on public.legal_chunks for select to authenticated using (true);

create or replace function public.search_legal(p_query text, p_limit int default 6)
returns table (
  chunk_id uuid,
  source_id uuid,
  source_slug text,
  source_title text,
  source_url text,
  issuer text,
  jurisdiction text,
  issued_on text,
  version_label text,
  retrieved_at timestamptz,
  article_ref text,
  heading text,
  content text,
  rank real
)
language sql
stable
set search_path = public
as $$
  with q as (
    select nullif(replace(plainto_tsquery('arabic', public.ar_normalize(p_query))::text, ' & ', ' | '), '') as qs
  )
  select ch.id, s.id, s.slug, s.title, s.source_url, s.issuer, s.jurisdiction, s.issued_on,
         s.version_label, s.retrieved_at, ch.article_ref, ch.heading, ch.content,
         ts_rank_cd(ch.search, q.qs::tsquery) as rank
  from q
  join public.legal_chunks ch on q.qs is not null and ch.search @@ q.qs::tsquery
  join public.legal_sources s on s.id = ch.source_id and s.status = 'active'
  order by rank desc
  limit greatest(1, least(coalesce(p_limit, 6), 12));
$$;

-- ----------------------------------------------------------------------------
-- One-time import of guest (browser-only) conversations on first sign-in.
-- Text only: inline attachment data is discarded. Existing ids are skipped.
-- ----------------------------------------------------------------------------
create or replace function public.import_legacy_conversations(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conv jsonb;
  v_id uuid;
  v_imported int := 0;
  v_skipped int := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  if jsonb_typeof(p_payload) <> 'array' or jsonb_array_length(p_payload) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid_payload');
  end if;
  for v_conv in select * from jsonb_array_elements(p_payload) loop
    if (v_conv->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_id := (v_conv->>'id')::uuid;
    if exists (select 1 from public.conversations where id = v_id) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into public.conversations (id, user_id, title, category, risk_level, pinned, archived, created_at, updated_at)
    values (
      v_id, v_uid,
      left(coalesce(nullif(v_conv->>'title', ''), 'جلسة مستوردة'), 120),
      left(coalesce(nullif(v_conv->>'category', ''), 'استشارة عامة'), 60),
      case when v_conv->>'riskLevel' in ('low', 'medium', 'high') then v_conv->>'riskLevel' else 'low' end,
      coalesce((v_conv->>'pinned')::boolean, false),
      coalesce((v_conv->>'archived')::boolean, false),
      coalesce(public.try_timestamptz(v_conv->>'createdAt'), now()),
      coalesce(public.try_timestamptz(v_conv->>'updatedAt'), now())
    );
    insert into public.messages (conversation_id, user_id, role, content, status, created_at)
    select v_id, v_uid,
           case when m->>'role' = 'user' then 'user' else 'assistant' end,
           left(coalesce(m->>'content', ''), 20000),
           case when coalesce(m->>'content', '') like '⚠️%' then 'error' else 'complete' end,
           coalesce(public.try_timestamptz(m->>'createdAt'), now()) + (e.ord * interval '1 microsecond')
    from jsonb_array_elements(
      case when jsonb_typeof(v_conv->'messages') = 'array' then v_conv->'messages' else '[]'::jsonb end
    ) with ordinality as e(m, ord)
    limit 500;
    v_imported := v_imported + 1;
  end loop;
  return jsonb_build_object('ok', true, 'imported', v_imported, 'skipped', v_skipped);
end;
$$;

-- ----------------------------------------------------------------------------
-- Function privileges
-- ----------------------------------------------------------------------------
revoke all on function public.lock_register_failure(uuid) from public, anon, authenticated;
revoke all on function public.conversations_guard() from public, anon, authenticated;
revoke all on function public.try_timestamptz(text) from public, anon;

do $$
declare f text;
begin
  foreach f in array array[
    'public.lock_status()',
    'public.set_lock_pin(text, text)',
    'public.lock_conversation(uuid)',
    'public.unlock_conversation(uuid, text, int)',
    'public.relock_conversation(uuid)',
    'public.relock_all()',
    'public.remove_conversation_lock(uuid, text)',
    'public.list_conversations(boolean)',
    'public.import_legacy_conversations(jsonb)',
    'public.search_legal(text, int)',
    'public.conversation_unlocked(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
