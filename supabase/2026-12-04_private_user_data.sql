-- Datele utilizatorilor nu mai pot fi citite fără cont, iar Instagramul și
-- contactele organizatorilor nu mai pot fi citite de orice utilizator.
-- Totul într-o tranzacție: dacă un pas dă eroare, nu se schimbă nimic.
begin;

-- 1) Fără cont (rolul anon): nimic din tabelele cu date despre oameni.
--    Reguli RESTRICTIVE, nu revoke: dacă altă regulă citește una din tabele,
--    primește zero rânduri, nu o eroare. Evenimentele rămân publice, ca să
--    meargă linkurile nightfeed.ro/e/<id>.
do $$
declare t text;
begin
  foreach t in array array['profiles', 'attendances', 'follows', 'likes', 'comments', 'comment_likes', 'usernames'] loop
    if not (select relrowsecurity from pg_class where oid = format('public.%I', t)::regclass) then
      raise exception 'RLS nu e activ pe %', t;
    end if;
    execute format('drop policy if exists "no_anon_read" on public.%I', t);
    execute format('create policy "no_anon_read" on public.%I as restrictive for select to anon using (false)', t);
  end loop;
end $$;

-- 2) Instagram: tabelă separată, citită doar de proprietar și de gazdele
--    cărora le-a trimis o cerere de participare.
create table if not exists public.profile_private (
  user_id uuid primary key references auth.users(id) on delete cascade,
  instagram text,
  updated_at timestamptz not null default now()
);
alter table public.profile_private enable row level security;
revoke all on public.profile_private from anon, authenticated;
grant select on public.profile_private to authenticated;

drop policy if exists "profile_private_select" on public.profile_private;
create policy "profile_private_select" on public.profile_private
for select to authenticated using (
  user_id = auth.uid()
  or exists (
    select 1 from public.attendance_requests ar
    where ar.requester_id = profile_private.user_id
      and ar.host_id = auth.uid()
  )
);

insert into public.profile_private (user_id, instagram)
select p.user_id, btrim(p.instagram)
from public.profiles p
join auth.users u on u.id = p.user_id
where btrim(coalesce(p.instagram, '')) <> ''
on conflict (user_id) do nothing;

update public.profiles set instagram = null where instagram is not null;

-- Aplicația salvează în continuare profilul într-un singur pas; triggerul mută
-- Instagramul în tabela privată, deci în profiles nu mai rămâne niciodată.
create or replace function public.move_profile_instagram()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.instagram is not null then
    if auth.uid() is not null and auth.uid() <> new.user_id then
      raise exception 'not authorized';
    end if;
    insert into public.profile_private (user_id, instagram)
    values (new.user_id, nullif(btrim(new.instagram), ''))
    on conflict (user_id) do update set instagram = excluded.instagram, updated_at = now();
    new.instagram := null;
  end if;
  return new;
end $$;

create or replace function public.delete_profile_private()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.profile_private where user_id = old.user_id;
  return old;
end $$;

revoke execute on function public.move_profile_instagram() from public, anon, authenticated;
revoke execute on function public.delete_profile_private() from public, anon, authenticated;

drop trigger if exists trg_move_profile_instagram on public.profiles;
create trigger trg_move_profile_instagram before insert or update on public.profiles
for each row execute function public.move_profile_instagram();

drop trigger if exists trg_delete_profile_private on public.profiles;
create trigger trg_delete_profile_private after delete on public.profiles
for each row execute function public.delete_profile_private();

-- Cererile de participare nu mai pot fi falsificate. Regulile verificau doar
-- cine trimite cererea, deci cineva o putea insera direct "acceptată" (și afla
-- adresa ascunsă) sau se putea trece pe sine drept gazdă pentru alt utilizator.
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
  elsif new.event_id is distinct from old.event_id
     or new.requester_id is distinct from old.requester_id
     or new.host_id is distinct from old.host_id then
    raise exception 'se poate schimba doar statusul cererii';
  end if;
  return new;
end $$;
revoke execute on function public.guard_attendance_request() from public, anon, authenticated;

drop trigger if exists trg_a_guard_request on public.attendance_requests;
create trigger trg_a_guard_request before insert or update on public.attendance_requests
for each row execute function public.guard_attendance_request();

-- 3) Contactul organizatorului (nume, telefon, email) la evenimentele oficiale:
--    doar organizatorul lui și adminii (prin funcțiile admin_*).
drop view if exists public.posted_events_feed;
create view public.posted_events_feed
with (security_invoker = true)
as
select
  pe.id, pe.user_id, pe.title, pe.type, pe.date, pe.event_date, pe.price,
  pe.age_restricted, pe.description, pe.tags, pe.ticket_link, pe.cover_url,
  pe.verified, pe.created_at, pe.code, pe.lat_approx, pe.lng_approx, pe.archived,
  pe.location_visible, pe.vibe, pe.max_participants,
  el.venue, el.lat, el.lng
from public.posted_events pe
left join public.event_locations el on el.event_id = pe.id
where pe.admin_deleted_at is null;

revoke all on public.posted_events_feed from anon, authenticated;
grant select on public.posted_events_feed to anon, authenticated;

-- ATENȚIE: o coloană nouă adăugată în posted_events trebuie de acum permisă
-- explicit: grant select (coloana) on public.posted_events to anon, authenticated;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ') into cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'posted_events'
    and column_name not in ('contact_name', 'contact_phone', 'contact_email', 'contact_social');
  execute 'revoke select on public.posted_events from public, anon, authenticated';
  execute format('grant select (%s) on public.posted_events to anon, authenticated', cols);
end $$;

create or replace function public.get_my_event_contact(target_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'contact_name', pe.contact_name, 'contact_phone', pe.contact_phone,
    'contact_email', pe.contact_email, 'contact_social', pe.contact_social)
  from public.posted_events pe
  where pe.id = target_event_id and pe.user_id = auth.uid();
$$;
revoke execute on function public.get_my_event_contact(uuid) from public, anon;
grant execute on function public.get_my_event_contact(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
