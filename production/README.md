# SOS Rider — sorgente ufficiale di produzione

Frontend 11.5.20, backend 11.4.4, tariffario `sos-4band-20261118`.

- App ufficiale: https://app.sosrider.it/ — Worker `sos-rider-app`.
- Sito ufficiale: https://sosrider.it/ — Worker `sos-cassa`, sorgente `site/` sul ramo `main` (commit 07be1313b8c1e67d714b07a1ec598c0241b4002c).
- QR ufficiale: https://app.sosrider.it/go/ (anche https://sosrider.it/go/).
- API pubblica: https://app.sosrider.it/api/status. Service binding `API` verso il backend V11 già esistente `sos-rider-v11-staging`. Il nome interno è storico: usa lo stesso database operativo, non duplicare le credenziali o i dati.
- Sorgente frontend `production/frontend/`, backend `production/backend/worker.js`. Non usare le vecchie copie V10 o preview per i deploy.

## Build app
Da `production/`: `node build-worker.mjs`, poi `npx wrangler deploy --config wrangler.production.json`. Prima del deploy controllare la versione attiva e verificare la configurazione Cloudflare. Non modificare la configurazione del backend o i dati durante un aggiornamento frontend.

## Correzione WhatsApp 11.5.20

Il QR app separa locale, cliente, telefoni e indirizzi. L’import accetta anche il vecchio modello e richiede di verificare i pagamenti ambigui. Il tariffario e il backend non cambiano.

## Stato delle verifiche
HTTP 200 per app, API, disponibilità, manifest e QR; API me senza autenticazione 401; preventivo sintetico e-bike 0,47 km EUR 4,50; caricamento app e pulsanti verificati. Non sono stati creati ordini. Restano da verificare login reale, allowlist redirect Supabase per registrazione/recupero password, notifiche push su smartphone e ciclo consegna completo.

## Migrazione dispositivo
Il cambio di origine separa sessioni, notifiche e storage locale. Esportare backup cassa/storico dalla vecchia app e importarlo nella nuova; accedere nuovamente e registrare il push. Non eliminare le versioni storiche prima del backup. Vecchi QR stampati con URL preview devono essere verificati/aggiornati.

## Versioni Cloudflare al momento del cutover
- sos-rider-app: 0c7b7947-0391-49a7-8b55-405a51f67b3a
- sos-cassa: bd33b75e-c852-4124-ae7e-687105f68e1a (precedente 7a0164ec-b254-4f6c-87f9-51cbf9411e9a)
- sos-rider-v11-staging: 082845c4-237a-4bed-bcd0-3c7e0ddd57a4 (precedente 53e2594c-5bf0-43f5-b9f5-bbd52f36c6df)
- sos-rider-v11-full-staging: 795859ed-d9db-4c72-9be8-b5e256b17a8b (precedente a19204b9-9990-49e0-8c4f-4ad5c800db08)
