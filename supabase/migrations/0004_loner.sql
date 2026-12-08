-- Rubato Performance, 0004: lönekostnaden i budgeten till Fortnox nivå (december 2026)
-- Körs en gång i Supabase SQL Editor. Ändrar bara raden Löner/Konsulter i dokumentet budget2027/kostnader.
--
-- Löner inklusive arbetsgivaravgift och semesterlöneskuld, enligt Fortnox juni–november 2026:
--   brutto 120,5 tkr/mån (konto 7210 och 7220) + arbetsgivaravgift 37,9 tkr (31,42 %) + semesterlöneskuld 4,0 tkr = 162,4 tkr/mån
-- Konsulter 195 tkr/mån. Nyanställd från februari +39,4 tkr (30 tkr + avgift), från april +65,7 tkr (50 tkr + avgift).
--   jan 357 400, feb–mar 396 826, apr–dec 462 536

update public.performance
set data = jsonb_set(
  jsonb_set(data, '{rader,loner,m}', '[357400,396826,396826,462536,462536,462536,462536,462536,462536,462536,462536,462536]'::jsonb),
  '{rader,loner,not}',
  to_jsonb('Total kostnad. Löner inklusive arbetsgivaravgift och semesterlöneskuld 162 tkr/mån (Fortnox jun–nov 2026), konsulter 195 tkr/mån. Nyanställd från februari +39 tkr och från april +66 tkr, lön plus arbetsgivaravgift'::text)
)
where collection = 'budget2027' and id = 'kostnader' and data #> '{rader,loner}' is not null;

-- Kontroll: ska visa 357400 för januari och 5313876 för helåret (127 tkr mer än tidigare)
select data #> '{rader,loner,m,0}' as januari,
       (select sum(x::numeric) from jsonb_array_elements_text(data #> '{rader,loner,m}') x) as helar
from public.performance where collection = 'budget2027' and id = 'kostnader';
