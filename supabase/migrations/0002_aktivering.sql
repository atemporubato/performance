-- Rubato Performance, schema 0002: aktiveringar per produkt
-- Körs en gång i Supabase (SQL Editor → New query → klistra in → Run), efter 0001.
-- Alla inloggade med Rubato-konto får läsa och lägga till. Den som lagt till en rad, eller admin, får ändra och ta bort.

create table if not exists public.aktivering (
  id uuid primary key default gen_random_uuid(),
  produkt text not null,                     -- produktens namn i Shopify, t.ex. "Corduroy Slacks in Navy"
  typ text not null check (typ in ('Nyhetsbrev', 'Content', 'Startsida', 'Meta', 'Gifting', 'Giveaway', 'Övrigt')),
  datum date not null,
  kommentar text,
  antal integer,                             -- antal plagg vid gifting och giveaway
  grupp uuid,                                -- samma aktivering på flera produkter (t.ex. ett nyhetsbrev)
  skapad_av uuid not null default auth.uid(),
  skapad_namn text,
  skapad timestamptz not null default now()
);
create index if not exists aktivering_produkt on public.aktivering (produkt);

alter table public.aktivering enable row level security;
drop policy if exists aktivering_las on public.aktivering;
drop policy if exists aktivering_ny on public.aktivering;
drop policy if exists aktivering_andra on public.aktivering;
drop policy if exists aktivering_ta_bort on public.aktivering;
create policy aktivering_las on public.aktivering for select to authenticated using (public.ar_rubato());
create policy aktivering_ny on public.aktivering for insert to authenticated with check (public.ar_rubato() and skapad_av = auth.uid());
create policy aktivering_andra on public.aktivering for update to authenticated using (skapad_av = auth.uid() or public.perf_admin()) with check (public.ar_rubato());
create policy aktivering_ta_bort on public.aktivering for delete to authenticated using (skapad_av = auth.uid() or public.perf_admin());

do $$ begin
  alter publication supabase_realtime add table public.aktivering;
exception when duplicate_object then null; end $$;
