# SchoolHub

Moderni šolski sistem za učence, učitelje in administratorje. Frontend je statičen HTML/CSS/JavaScript, podatki in realnem času pa prihajajo iz Supabase/PostgreSQL.

## Funkcije

- Prijava, registracija učencev in varno upravljanje sej
- Vloge `student`, `teacher`, `admin`
- Administrator lahko spreminja vloge in dostop do posameznih modulov
- Urnik, domače naloge, ocene, predmeti, kvizi, obvestila, koledar in profil
- Učitelji/admini lahko dodajajo naloge, ocene, teste, kvize, obvestila in dogodke
- Realtime posodobitve podatkov preko Supabase Realtime
- Row Level Security (RLS) za zasebnost ocen in osebnih podatkov

## Nastavitev Supabase

1. Ustvari nov projekt na Supabase.
2. V Supabase SQL editorju zaženi `supabase/migrations/001_schoolhub.sql`.
3. Nastavi enkratno bootstrap skrivnost (priporočeno najmanj 32 naključnih znakov):

```sql
ALTER DATABASE postgres
SET app.settings.schoolhub_bootstrap_secret = 'Zamenjaj-z-nakljucno-skrivnostjo';
```

4. V Supabase Authentication nastavi URL strani in po želji e-poštno potvrditveno prijavo.
5. V Supabase Project Settings > API kopiraj Project URL in anon/public key.

> Skrivnost za bootstrap se hrani samo v Supabase konfiguraciji. Ne vstavljaj je v frontend.

## Prvi administrator

1. Odpri SchoolHub in izberi zavihek **Prvi administrator**.
2. Vpiši ime, e-pošto, geslo in bootstrap skrivnost iz koraka 3.
3. Šele prvi uporabnik lahko prevzame vlogo administratorja. Po tem se bootstrap funkcija zavrne.

Če je v Supabase omogočena potrditvena e-pošta, najprej potrdi račun, se prijavi in ponovno uporabi zavihek **Prvi administrator**. V tem primeru uporabi isti e-poštni račun in skrivnost.

## Lokalni razvoj

Kopiraj `config.example.js` kot `config.js` in vstavi javni Supabase URL/anon key:

```bash
cp config.example.js config.js
python3 -m http.server 8080
```

Nato odpri `http://localhost:8080`.

## Vercel

1. Uvozi repozitorij v Vercel.
2. Dodaj okoljske spremenljivke:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
3. Vercel bo iz `/api/config` varno posredoval samo javni Supabase config.

`SUPABASE_ANON_KEY` je javna nastavitev. Nikoli ne dodaj `service_role` ključa v frontend ali `config.js`.

## Varnost

- Ocene lahko berejo samo njihov učenec, učitelji in administratorji.
- Učenci se lahko registrirajo, vendar se vloga privzeto nastavi na `student`.
- Vloge in dostop do modulov lahko spremeni samo administrator.
- Admin/teacher lahko dodaja naloge, ocene, predmete, kvize, obvestila in koledarske dogodke.
- RLS pravila omejujejo dostop na ravni baze.
