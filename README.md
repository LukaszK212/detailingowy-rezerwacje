# Detailingowy — system rezerwacji

Strona rezerwacji online + panel właściciela dla Detailingowy (Bystrzyca Kłodzka). Wygląd dopasowany do detailingowy.eu.
Gotowe do hostowania na **Netlify**: strony statyczne z `public/`, API jako Netlify Function, rezerwacje w Netlify Blobs
(wbudowana baza Netlify, nic dodatkowego nie trzeba zakładać).

- Rezerwacja dla klientów: `/` (też `/rezerwacja`)
- Panel właściciela: `/panel`

## Wdrożenie na Netlify

> Uwaga: **przeciągnięcie folderu na stronę Netlify (Netlify Drop) nie wystarczy** — w ten sposób Netlify nie uruchamia
> funkcji, więc rezerwacje by nie działały. Użyj jednego z dwóch sposobów poniżej.

### Sposób A — przez GitHub (polecany)

1. Wrzuć folder `detailingowy-rezerwacje` do nowego repozytorium na GitHubie (plik `.env` jest w `.gitignore` i nie trafi do repo).
2. Netlify → **Add new project → Import an existing project → GitHub** → wybierz repozytorium.
   Ustawienia budowania zostaną wczytane z `netlify.toml` (publish: `public`, functions: `netlify/functions`) — nic nie zmieniaj.
3. Przed pierwszym deployem (albo zaraz po nim) dodaj zmienną środowiskową:
   **Project configuration → Environment variables → Add a variable**
   - `OWNER_PASSWORD` = hasło do panelu właściciela (min. 8 znaków)
4. **Deploys → Trigger deploy → Deploy project** (żeby funkcja dostała hasło).
5. Gotowe: `https://<nazwa>.netlify.app/` i `https://<nazwa>.netlify.app/panel`.

Każdy kolejny `git push` wdraża nową wersję automatycznie.

### Sposób B — z komputera przez Netlify CLI

```powershell
cd detailingowy-rezerwacje
npx netlify-cli login
npx netlify-cli init
npx netlify-cli env:set OWNER_PASSWORD "twoje-haslo-do-panelu"
npx netlify-cli deploy --prod
```

### Po wdrożeniu — szybki test

1. Wejdź na stronę główną, zarezerwuj dowolny termin.
2. Wejdź na `/panel`, zaloguj się hasłem z `OWNER_PASSWORD` — rezerwacja powinna być w kalendarzu.
3. Testowe rezerwacje anuluj w panelu (status „Anulowana” zwalnia termin).

### Własna domena

Netlify → **Domain management → Add a domain** → np. `rezerwacja.detailingowy.eu`
(u rejestratora domeny dodaj rekord CNAME `rezerwacja` → `<nazwa>.netlify.app`). HTTPS Netlify włącza sam.

### Gdzie są dane

Rezerwacje i blokady są w Netlify Blobs (sklep `rezerwacje`, klucz `db`) — w panelu Netlify: **Blobs**.
Zapis jest warunkowy (ETag), więc dwie osoby nie zarezerwują tego samego terminu jednocześnie.

## Uruchomienie lokalne (do testów)

```powershell
cd detailingowy-rezerwacje
npm install
copy .env.example .env   # i ustaw OWNER_PASSWORD
npm start
```

http://localhost:3100/ i http://localhost:3100/panel — lokalnie dane zapisują się w `data/rezerwacje.json`.
To ten sam kod API co na Netlify (`lib/api.js`), zmienia się tylko miejsce zapisu (`lib/storage.js`).

## Jak to działa

**Klient** (4 kroki): wielkość auta + usługi → dzień w kalendarzu i godzina → dane kontaktowe → potwierdzenie z numerem rezerwacji i plikiem do kalendarza (.ics).

- Godziny otwarcia: pn–pt 9–18, sob 10–14, niedziela zamknięte (`config/business.json`).
- Warsztat przyjmuje jedno auto naraz — system nie pozwoli na nakładające się terminy.
- Zabiegi do 8 h: wybór godziny co 30 min. Dłuższe (korekta pełna, ceramika, PPF): auto oddawane rano, zajmuje N kolejnych dni roboczych.
- Rezerwacja najwcześniej 12 h do przodu, najdalej 60 dni.
- Usługi, które się wykluczają (np. ceramika zawiera mycie i korektę one-step), nie dają się połączyć.
- Link `/?usluga=ceramika` otwiera rezerwację z zaznaczoną usługą.

**Właściciel** (`/panel`): statystyki, kalendarz tygodniowy, lista z wyszukiwarką, zmiana statusu, korekta ceny,
prywatne notatki, zadzwoń/SMS jednym kliknięciem, rezerwacje telefoniczne, blokady terminów (urlop, święta).

## Ceny i czasy (do zmiany w `config/services.json`)

| Usługa | Cena od | Czas |
|---|---|---|
| Mycie detailingowe | 250 zł | 3 h |
| Mycie + dekontaminacja | 450 zł | 5 h |
| Korekta lakieru · one-step | 1 200 zł | 8 h |
| Korekta lakieru · pełna | 2 200 zł | 2 dni |
| Powłoka ceramiczna (z przygotowaniem) | 2 800 zł | 2 dni |
| Folia PPF · pakiet przód | 3 800 zł | 3 dni |
| Detailing wnętrza + pranie tapicerki | 650 zł | 6 h |
| Renowacja reflektorów | 300 zł | 2 h |
| Pielęgnacja skór | 350 zł | 3 h |

Dopłata za wielkość auta: średnie +15%, SUV/kombi/van +30% (`config/business.json` → `carSizes`).
Po zmianie konfiguracji zrób nowy deploy.

## Przycisk „Zarezerwuj” na detailingowy.eu

Gotowy kod (HTML + CSS w stylu strony) jest w `przycisk-zarezerwuj.html` — podmień adres na docelowy i wklej na stronę.

## Na później

- Przypomnienia SMS/e-mail (celowo niepodpięte). Telefon, e-mail i termin są już zapisywane.
- Powiadomienie właściciela o nowej rezerwacji.
- Regulamin i polityka prywatności — podlinkować przy zgodzie w formularzu.
