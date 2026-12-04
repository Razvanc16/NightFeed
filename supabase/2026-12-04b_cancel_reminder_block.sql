-- 1) Anunț automat când un eveniment se anulează, se restaurează sau își schimbă data
-- 2) Memento cu ~3 ore înainte
-- 3) Blocarea unui utilizator
-- Totul rulează în bază, deci merge și dacă gazda închide aplicația imediat.
begin;

-- Schema "private" nu e expusă prin API.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Coada de push: baza scrie aici, iar funcția edge "push-flush" o golește.
-- Funcția nu primește conținut din afară, deci nu are nevoie de o cheie secretă:
-- cine o apelează nu poate decât să trimită ce era oricum de trimis.
-- ---------------------------------------------------------------------------
create table if not exists private.push_queue (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  title text not null,
  body text,
  url text,
  created_at timestamptz not null default now()
);
revoke all on private.push_queue from public, anon, authenticated;

create or replace function public.claim_push_queue()
returns setof private.push_queue
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Un push vechi de peste o oră e mai mult derutant decât util.
  delete from private.push_queue where created_at < now() - interval '1 hour';
  return query
    delete from private.push_queue q
    where q.id in (select id from private.push_queue order by id limit 200 for update skip locked)
    returning q.*;
end $$;
revoke execute on function public.claim_push_queue() from public, anon, authenticated;
grant execute on function public.claim_push_queue() to service_role;

create or replace function private.kick_push_flush()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform net.http_post(
    url := 'https://rjeyiovwmkmltenmyhij.supabase.co/functions/v1/push-flush',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb
  );
  return null;
exception when others then
  raise warning 'push-flush: %', sqlerrm;
  return null;
end $$;

drop trigger if exists trg_kick_push_flush on private.push_queue;
create trigger trg_kick_push_flush after insert on private.push_queue
for each statement execute function private.kick_push_flush();

-- ---------------------------------------------------------------------------
-- 1) Anulare / restaurare / schimbare de dată
-- ---------------------------------------------------------------------------
create or replace function private.notify_participants(
  p_event_id uuid, p_host uuid, p_type text, p_title text, p_body text, p_url text, p_with_pending boolean
) returns void
language sql
security definer
set search_path = ''
as $$
  with people as (
    select a.user_id from public.attendances a where a.event_id = 'posted_' || p_event_id::text
    union
    select r.requester_id from public.attendance_requests r
    where r.event_id = p_event_id and (r.status = 'accepted' or (p_with_pending and r.status = 'pending'))
  ), sent as (
    insert into public.notifications (user_id, type, title, body, url, actor_id, event_id)
    select p.user_id, p_type, p_title, p_body, p_url, p_host, 'posted_' || p_event_id::text
    from people p
    where p.user_id is not null and p.user_id is distinct from p_host
      -- arhivat/restaurat de mai multe ori la rând: nu repetăm același mesaj
      and not exists (
        select 1 from public.notifications n
        where n.user_id = p.user_id and n.event_id = 'posted_' || p_event_id::text
          and n.title = p_title and n.body = p_body and n.created_at > now() - interval '5 minutes')
    returning user_id, title, body, url
  )
  insert into private.push_queue (user_id, title, body, url) select user_id, title, body, url from sent;
$$;

create or replace function private.on_event_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  kind text := case when old.type = 'official' then 'Eveniment' else 'Petrecere' end;
  was_live boolean := not coalesce(old.archived, false) and old.admin_deleted_at is null;
  is_live boolean;
begin
  if tg_op = 'DELETE' then
    if was_live and old.event_date > now() then
      perform private.notify_participants(old.id, old.user_id, 'event_cancelled',
        kind || case when kind = 'Petrecere' then ' anulată' else ' anulat' end,
        format('„%s” (%s) nu mai are loc.', old.title, to_char(old.event_date at time zone 'Europe/Bucharest', 'DD.MM, HH24:MI')),
        '/', true);
    end if;
    return old;
  end if;

  is_live := not coalesce(new.archived, false) and new.admin_deleted_at is null;
  if was_live and not is_live and old.event_date > now() then
    perform private.notify_participants(new.id, new.user_id, 'event_cancelled',
      kind || case when kind = 'Petrecere' then ' anulată' else ' anulat' end,
      format('„%s” (%s) nu mai are loc.', old.title, to_char(old.event_date at time zone 'Europe/Bucharest', 'DD.MM, HH24:MI')),
      '/', true);
  elsif not was_live and is_live and new.event_date > now() then
    perform private.notify_participants(new.id, new.user_id, 'event_update', 'Se ține totuși',
      format('„%s” are loc pe %s.', new.title, to_char(new.event_date at time zone 'Europe/Bucharest', 'DD.MM, HH24:MI')),
      '/e/' || new.id, true);
  elsif is_live and new.event_date is distinct from old.event_date and new.event_date > now() then
    perform private.notify_participants(new.id, new.user_id, 'event_update', 'Dată schimbată',
      format('„%s” s-a mutat pe %s.', new.title, to_char(new.event_date at time zone 'Europe/Bucharest', 'DD.MM, HH24:MI')),
      '/e/' || new.id, true);
  end if;
  return new;
exception when others then
  -- O notificare eșuată nu are voie să blocheze editarea sau ștergerea.
  raise warning 'on_event_change: %', sqlerrm;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists trg_event_changed on public.posted_events;
create trigger trg_event_changed after update on public.posted_events
for each row execute function private.on_event_change();

-- BEFORE: după ștergere, cererile de participare dispar în cascadă.
drop trigger if exists trg_event_deleted on public.posted_events;
create trigger trg_event_deleted before delete on public.posted_events
for each row execute function private.on_event_change();

-- ---------------------------------------------------------------------------
-- 2) Memento cu ~3 ore înainte (cron la 10 minute)
-- ---------------------------------------------------------------------------
create table if not exists private.sent_reminders (
  event_id uuid not null references public.posted_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_date timestamptz not null, -- dacă data se schimbă, mementoul se trimite din nou
  primary key (event_id, user_id, event_date)
);
revoke all on private.sent_reminders from public, anon, authenticated;

create or replace function private.send_event_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  with ev as (
    select pe.* from public.posted_events pe
    where pe.event_date between now() + interval '15 minutes' and now() + interval '3 hours'
      and not coalesce(pe.archived, false) and pe.admin_deleted_at is null
      and (pe.type <> 'official' or pe.verified)
  ), guests as (
    -- cine s-a înscris în ultima jumătate de oră nu are ce să uite
    select ev.id, a.user_id from ev join public.attendances a on a.event_id = 'posted_' || ev.id::text
    where a.created_at < now() - interval '30 minutes'
    union
    select ev.id, r.requester_id from ev join public.attendance_requests r on r.event_id = ev.id and r.status = 'accepted'
    where r.created_at < now() - interval '30 minutes'
  ), people as (
    select g.id, g.user_id, false as is_host from guests g join ev on ev.id = g.id where g.user_id is distinct from ev.user_id
    union all
    select ev.id, ev.user_id, true from ev where ev.user_id is not null and exists (select 1 from guests g where g.id = ev.id)
  ), fresh as (
    insert into private.sent_reminders (event_id, user_id, event_date)
    select p.id, p.user_id, ev.event_date from people p join ev on ev.id = p.id
    on conflict do nothing
    returning event_id, user_id
  ), sent as (
    insert into public.notifications (user_id, type, title, body, url, event_id)
    select f.user_id, 'event_reminder',
      'Începe la ' || to_char(ev.event_date at time zone 'Europe/Bucharest', 'HH24:MI'),
      case when f.user_id = ev.user_id
        then format('„%s”, evenimentul tău, începe în curând.', ev.title)
        else format('„%s” începe în curând. Vezi detaliile în aplicație.', ev.title) end,
      '/e/' || ev.id, 'posted_' || ev.id::text
    from fresh f join ev on ev.id = f.event_id
    returning user_id, title, body, url
  )
  insert into private.push_queue (user_id, title, body, url) select user_id, title, body, url from sent;
  get diagnostics n = row_count;
  return n;
end $$;

select cron.schedule('event-reminders', '*/10 * * * *', 'select private.send_event_reminders();');

-- ---------------------------------------------------------------------------
-- 3) Blocare
-- ---------------------------------------------------------------------------
create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_idx on public.user_blocks (blocked_id);
alter table public.user_blocks enable row level security;
revoke all on public.user_blocks from anon, authenticated;
grant select, insert, delete on public.user_blocks to authenticated;

-- Doar cine a blocat vede rândul: cel blocat nu poate afla din bază.
drop policy if exists "blocks_select_own" on public.user_blocks;
create policy "blocks_select_own" on public.user_blocks for select to authenticated using (blocker_id = auth.uid());
drop policy if exists "blocks_insert_own" on public.user_blocks;
create policy "blocks_insert_own" on public.user_blocks for insert to authenticated with check (blocker_id = auth.uid());
drop policy if exists "blocks_delete_own" on public.user_blocks;
create policy "blocks_delete_own" on public.user_blocks for delete to authenticated using (blocker_id = auth.uid());

-- Oamenii cu care am o blocare, în oricare sens.
create or replace function private.blocked_ids()
returns uuid[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(x.id), '{}'::uuid[]) from (
    select blocked_id as id from public.user_blocks where blocker_id = auth.uid()
    union select blocker_id from public.user_blocks where blocked_id = auth.uid()
  ) x;
$$;

-- Doar cei care m-au blocat pe mine.
create or replace function private.blocked_by_ids()
returns uuid[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(blocker_id), '{}'::uuid[]) from public.user_blocks where blocked_id = auth.uid();
$$;

create or replace function private.event_owner(p_event_id text)
returns uuid language sql stable security definer set search_path = ''
as $$
  select pe.user_id from public.posted_events pe where 'posted_' || pe.id::text = p_event_id;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.blocked_ids(), private.blocked_by_ids(), private.event_owner(text) to authenticated;

-- Citire: evenimentele și comentariile dispar în ambele sensuri; profilul celui
-- care blochează dispare pentru cel blocat (invers nu, ca să poată debloca).
drop policy if exists "hide_blocked" on public.posted_events;
create policy "hide_blocked" on public.posted_events as restrictive for select to authenticated
using (not coalesce(user_id = any ((select private.blocked_ids())::uuid[]), false));

drop policy if exists "hide_blocked" on public.comments;
create policy "hide_blocked" on public.comments as restrictive for select to authenticated
using (not coalesce(user_id = any ((select private.blocked_ids())::uuid[]), false));

drop policy if exists "hide_blocked" on public.profiles;
create policy "hide_blocked" on public.profiles as restrictive for select to authenticated
using (not coalesce(user_id = any ((select private.blocked_by_ids())::uuid[]), false));

-- Scriere: nimic pe evenimentele celuilalt, niciun follow, nicio notificare.
do $$
declare t text;
begin
  foreach t in array array['comments', 'likes', 'attendances'] loop
    execute format('drop policy if exists "no_blocked_insert" on public.%I', t);
    execute format('create policy "no_blocked_insert" on public.%I as restrictive for insert to authenticated with check (not coalesce(private.event_owner(event_id) = any ((select private.blocked_ids())::uuid[]), false))', t);
  end loop;
end $$;

drop policy if exists "no_blocked_insert" on public.follows;
create policy "no_blocked_insert" on public.follows as restrictive for insert to authenticated
with check (not coalesce(following_id = any ((select private.blocked_ids())::uuid[]), false));

drop policy if exists "no_blocked_insert" on public.notifications;
create policy "no_blocked_insert" on public.notifications as restrictive for insert to authenticated
with check (not coalesce(user_id = any ((select private.blocked_ids())::uuid[]), false));

-- Cererile de participare: aceeași gardă ca înainte + verificarea blocării.
create or replace function public.guard_attendance_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new; -- service_role / administrare
  end if;
  if tg_op = 'INSERT' then
    if new.status is distinct from 'pending' then
      raise exception 'cererea trebuie sa fie in asteptare';
    end if;
    if not exists (select 1 from public.posted_events pe where pe.id = new.event_id and pe.user_id = new.host_id) then
      raise exception 'gazda nu corespunde evenimentului';
    end if;
    if new.host_id = any (private.blocked_ids()) then
      raise exception 'evenimentul nu este disponibil';
    end if;
  elsif new.event_id is distinct from old.event_id
     or new.requester_id is distinct from old.requester_id
     or new.host_id is distinct from old.host_id then
    raise exception 'se poate schimba doar statusul cererii';
  end if;
  return new;
end $$;
revoke execute on function public.guard_attendance_request() from public, anon, authenticated;

-- La blocare se rupe tot ce exista între cei doi: follow, cereri, participări,
-- bilete. Așa, un invitat deja acceptat nu mai vede nici adresa.
create or replace function private.on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare a uuid := new.blocker_id; b uuid := new.blocked_id;
begin
  delete from public.follows where (follower_id = a and following_id = b) or (follower_id = b and following_id = a);
  delete from public.attendance_requests where (requester_id = a and host_id = b) or (requester_id = b and host_id = a);
  delete from public.attendances x using public.posted_events pe
    where x.event_id = 'posted_' || pe.id::text and ((x.user_id = a and pe.user_id = b) or (x.user_id = b and pe.user_id = a));
  delete from public.event_checkins x using public.posted_events pe
    where x.event_id = 'posted_' || pe.id::text and ((x.user_id = a and pe.user_id = b) or (x.user_id = b and pe.user_id = a));
  return new;
end $$;
revoke execute on function private.on_block() from public, anon, authenticated;

drop trigger if exists trg_on_block on public.user_blocks;
create trigger trg_on_block after insert on public.user_blocks
for each row execute function private.on_block();

commit;

notify pgrst, 'reload schema';
