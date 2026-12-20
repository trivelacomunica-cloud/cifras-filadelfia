-- Schema Supabase / PostgreSQL — Cifras · Culto Filadélfia (v5)
-- Execute no SQL Editor do Supabase caso deseje sincronizar este acervo em nuvem.

create extension if not exists pgcrypto;

create table if not exists public.artists (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  initial char(1) not null default '#',
  created_at timestamptz not null default now()
);

create table if not exists public.songs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  slug text not null,
  artist_id uuid references public.artists(id) on delete set null,
  key text not null default '',
  chart text not null,
  views integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (artist_id, slug)
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  type text not null default 'personalizado',
  description text not null default '',
  hero_image text not null default '/images/culto-especial.jpg',
  event_date date,
  created_at timestamptz not null default now()
);

create table if not exists public.event_songs (
  event_id uuid not null references public.events(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  position integer not null default 0,
  primary key (event_id, song_id)
);

create table if not exists public.suggestions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  artist_id uuid references public.artists(id) on delete set null,
  new_artist_name text,
  key text not null default '',
  chart text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

-- Função pública (RPC) para incrementar visualizações de cifras
create or replace function public.increment_song_views(target_song_id uuid)
returns void
language plpgsql
security definer
as $$
begin
  update public.songs
     set views = views + 1
   where id = target_song_id;
end;
$$;

-- RLS
alter table public.artists enable row level security;
alter table public.songs enable row level security;
alter table public.events enable row level security;
alter table public.event_songs enable row level security;
alter table public.suggestions enable row level security;

-- Leitura pública
create policy "Public read artists" on public.artists for select using (true);
create policy "Public read songs" on public.songs for select using (true);
create policy "Public read events" on public.events for select using (true);
create policy "Public read event_songs" on public.event_songs for select using (true);

-- Inserção pública de sugestões
create policy "Public submit suggestions" on public.suggestions for insert with check (status = 'pending');

-- Escrita apenas para admin autenticado
create policy "Admin write artists" on public.artists for all to authenticated using (true) with check (true);
create policy "Admin write songs" on public.songs for all to authenticated using (true) with check (true);
create policy "Admin write events" on public.events for all to authenticated using (true) with check (true);
create policy "Admin write event_songs" on public.event_songs for all to authenticated using (true) with check (true);
create policy "Admin read write suggestions" on public.suggestions for all to authenticated using (true) with check (true);
