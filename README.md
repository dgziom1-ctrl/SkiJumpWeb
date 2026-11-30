# Puchar Skoczni Online

Przeglądarkowe skoki narciarskie dla grupy znajomych: pokoje do 10 osób, transmisja w stylu telewizyjnym,
czat, typer, komentator i puchar na wybranych skoczniach. Fizyka i sterowanie pochodzą z projektu
[Telemark](https://github.com/visvaya/telemark) (GPL-3.0-or-later, Maciej Budzyński), wersja 0.25.22,
commit `9e81ddab`. Dokumentacja fizyki i formatów: [docs/](docs/).

## Uruchomienie

Wymagany Node 26.12.1 lub nowszy (zob. `.node-version`) i git.

```
npm run build
npm start
```

`npm run build` sam instaluje zależności (pnpm), sprawdza typy, buduje grę (`dist/`), silnik liczący skoki
na serwerze (`telemark-engine/`) i archiwum źródeł. `npm start` uruchamia serwer na porcie 4173.

Do pracy nad samą grą bez multiplayera: `pnpm install`, potem `pnpm dev`.

## Testy

| Polecenie | Co sprawdza |
| --- | --- |
| `pnpm test` | fizyka, rozgrywka, renderowanie |
| `pnpm test:scripts` | skrypty wydania |
| `pnpm test:server` | pokoje, API, strumień (po `npm run build`) |
| `pnpm lint`, `pnpm format:check`, `pnpm typecheck` | styl i typy |

Testy przeglądarkowe z Telemarka (`e2e/`) nie zostały dostosowane do zmienionego menu i nie są częścią CI.

## Układ

| Katalog | Zawartość |
| --- | --- |
| `src/` | gra; multiplayer w `src/ui/online-screen.tsx`, `src/ui/online/`, teksty w `src/text/online-text.ts` |
| `server/` | serwer HTTP, pokoje, komentator, rekordy i ranking |
| `media/` | komentarz, Music Kity, intro |
| `public/` | ikony, manifest, grafiki transmisji |

## Serwer

| Zmienna | Znaczenie | Domyślnie |
| --- | --- | --- |
| `PORT` | port | 4173 |
| `DATA_DIR` | gdzie zapisywać pokoje, rekordy i ranking | `data/` |
| `TRUST_PROXY=1` | adres klienta z nagłówków proxy (na Renderze włączone samo) | wyłączone |

- Pokoje, rekordy i ranking przetrwają restart tylko wtedy, gdy `DATA_DIR` leży na trwałym dysku.
  Na Renderze bez dysku (Persistent Disk) znikają przy każdym wdrożeniu.
- Nie ma kont. Ranking rozróżnia graczy po nicku, więc każdy może użyć cudzego.
- Serwer sam liczy wynik skoku i każda próba ma inny seed. Nie chroni to przed botem, który wylicza
  idealne sterowanie.
- `node tools/online-server.mjs` i `node tools/link.mjs` zostały dla dotychczasowej konfiguracji hostingu.

## Dług techniczny

- `.oxlintrc.json` ma listę wyłączeń lintera dla kodu transmisji przeniesionego ze skryptów łatających.
- `src/ui/online.css` to dawne warstwy stylów w jednym pliku: późniejsze reguły nadpisują wcześniejsze.

## Licencje

Kod: GPL-3.0-or-later ([LICENSE](LICENSE)). Czcionka Silkscreen: OFL.

Licencja GPL **nie obejmuje** zawartości `media/` i `public/tv-assets/`. Music Kity to fragmenty cudzych
utworów, a grafiki i intro zawierają cudze znaki, materiały i wizerunek. Przed publicznym udostępnianiem
upewnij się, że masz na nie zgody.

Projekt nie jest powiązany z Mediamond (Deluxe Ski Jump 2) ani z żadną stacją telewizyjną.
