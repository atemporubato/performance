-- Rubato Performance, schema 0003: veckopulsen (veckans ekonomirapport)
-- Körs en gång i Supabase (SQL Editor → New query → klistra in → Run), efter 0001.
-- En rad per vecka. auto = siffrorna som hämtas från Shopify och Meta, manuell = texter, saldon och
-- utbetalningar som admin skriver. Alla inloggade med Rubato-konto läser färdiga rapporter; admin ser
-- också utkast och är den enda som ändrar.

create table if not exists public.veckopuls (
  vecka text primary key,                    -- ISO-vecka, t.ex. "2026-49"
  datum date not null,                       -- rapportveckans måndag
  auto jsonb not null default '{}'::jsonb,
  manuell jsonb not null default '{}'::jsonb,
  klar boolean not null default false,
  skapad timestamptz not null default now(),
  andrad timestamptz not null default now(),
  andrad_av text
);

alter table public.veckopuls enable row level security;
drop policy if exists veckopuls_las on public.veckopuls;
drop policy if exists veckopuls_skriv on public.veckopuls;
create policy veckopuls_las on public.veckopuls for select to authenticated using (public.ar_rubato() and (klar or public.perf_admin()));
create policy veckopuls_skriv on public.veckopuls for update to authenticated using (public.perf_admin()) with check (public.perf_admin());
