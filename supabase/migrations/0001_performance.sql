-- Rubato Performance, schema 0001
-- Körs en gång i PLM:s Supabase-projekt (SQL Editor → New query → klistra in → Run).
-- Använder PLM:s användartabell (anvandare) och funktionerna ar_rubato() och satt_andrad().
-- Allt ligger i en egen tabell, så PLM:s data påverkas inte.

create table if not exists public.performance (
  collection text not null,
  id text not null,
  data jsonb not null default '{}',
  skapad timestamptz not null default now(),
  andrad timestamptz not null default now(),
  primary key (collection, id)
);

-- Bara admin i PLM:s användartabell får ändra siffrorna
create or replace function public.perf_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.ar_rubato() and exists (select 1 from public.anvandare where id = auth.uid() and roll = 'admin');
$$;

alter table public.performance enable row level security;
drop policy if exists performance_las on public.performance;
drop policy if exists performance_skriv on public.performance;
create policy performance_las on public.performance for select to authenticated using (public.ar_rubato());
create policy performance_skriv on public.performance for all to authenticated using (public.perf_admin()) with check (public.perf_admin());

drop trigger if exists performance_andrad on public.performance;
create trigger performance_andrad before update on public.performance for each row execute function public.satt_andrad();

do $$ begin
  alter publication supabase_realtime add table public.performance;
exception when duplicate_object then null; end $$;

-- Djup sammanslagning av JSON, som doc.update i Claude: objekt slås ihop nyckel för nyckel, allt annat ersätts
create or replace function public.perf_merge(a jsonb, b jsonb)
returns jsonb language plpgsql immutable as $$
declare k text; r jsonb;
begin
  if jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then
    r := a;
    for k in select jsonb_object_keys(b) loop
      if r ? k then r := jsonb_set(r, array[k], public.perf_merge(r -> k, b -> k));
      else r := r || jsonb_build_object(k, b -> k); end if;
    end loop;
    return r;
  end if;
  return b;
end $$;

create or replace function public.perf_update(p_collection text, p_id text, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.perf_admin() then raise exception 'Ingen behörighet' using errcode = '42501'; end if;
  update public.performance set data = public.perf_merge(data, p_patch) where collection = p_collection and id = p_id returning data into r;
  if r is null then raise exception 'Dokumentet % / % finns inte', p_collection, p_id; end if;
  return r;
end $$;
