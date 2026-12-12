-- Arvestykker: egen tabel og egen privat billedmappe i det eksisterende Supabase-projekt.
-- Kun logins i "arvestykker_adgang" kan læse og skrive – det fælles team-login får ingen adgang.
-- Køres én gang i Supabase → SQL Editor.

create table if not exists public.arvestykker_adgang (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.arvestykker_adgang enable row level security;
-- ingen policies: tabellen kan kun rettes fra Supabase-dashboardet

create or replace function public.har_arvestykke_adgang() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.arvestykker_adgang where user_id = auth.uid()) $$;

create table if not exists public.arvestykker (
  id uuid primary key,
  nr integer not null,
  navn text not null default '',
  beskrivelse text not null default '',
  stammer_fra text not null default '',
  billeder jsonb not null default '[]'::jsonb,
  oprettet timestamptz not null default now(),
  opdateret timestamptz not null default now()
);
alter table public.arvestykker enable row level security;
drop policy if exists arvestykker_alt on public.arvestykker;
create policy arvestykker_alt on public.arvestykker for all to authenticated
  using (public.har_arvestykke_adgang()) with check (public.har_arvestykke_adgang());

insert into storage.buckets (id, name, public) values ('arvestykker', 'arvestykker', false)
  on conflict (id) do nothing;
drop policy if exists arvestykker_billeder on storage.objects;
create policy arvestykker_billeder on storage.objects for all to authenticated
  using (bucket_id = 'arvestykker' and public.har_arvestykke_adgang())
  with check (bucket_id = 'arvestykker' and public.har_arvestykke_adgang());

-- Fælles login: opret brugeren arvestykker@sp2-daasekontrol.dk under Authentication → Users (adgangskode = koden), og giv den adgang:
-- insert into public.arvestykker_adgang (user_id)
--   select id from auth.users where email in ('arvestykker@sp2-daasekontrol.dk')
--   on conflict do nothing;
