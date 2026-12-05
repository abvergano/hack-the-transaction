# IntentLock: frontend

Dashboard a 3 colonne della demo IntentLock: Next.js 16 (App Router) + Tailwind CSS 4.

```bash
npm install
npm run dev              # http://localhost:3000
npm run build            # build di produzione (la stessa che esegue Vercel)
npm run lint
npm run check:contracts  # confronta lib/contracts.ts con /shared/contracts.json
```

## Come funziona

| Colonna | Attore | Endpoint |
| --- | --- | --- |
| 1. Firma il mandato | Utente autenticato | `POST /api/mandate/create` |
| 2. Fai acquistare l'agente | Agente AI delegato | `POST /api/agent/shop` |
| 3. Verifica e paga | Verificatore isolato | `POST /api/firewall/evaluate-and-pay` |

Sotto le colonne, il registro di audit mostra per ogni evento chi ha agito (umano, servizio,
agente, verificatore), quando e perché, con la catena SHA-256 delle decisioni.

## Dati simulati e fallback

All'avvio la dashboard interroga `GET /health`. Se il backend non risponde entro 2 secondi,
ogni passo usa il backend simulato in `lib/mock-backend.ts`, che rispetta gli stessi contratti
e usa crittografia reale: mandato in JSON canonico, firma Ed25519 con una chiave effimera
generata in memoria (nessuna chiave nel codice), hash-chain SHA-256 delle decisioni.

Se il backend cade a metà flusso (errore HTTP, più di 4 secondi, risposta fuori contratto),
il mandato viene rifirmato con la chiave locale e la demo prosegue; il registro annota il
passaggio ai dati simulati.

| Variabile | Default | Effetto |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8000` | URL del backend; vuoto = solo simulazione |
| `NEXT_PUBLIC_DEMO_FALLBACK` | `true` | `false` mostra gli errori invece di simulare |

Le variabili `NEXT_PUBLIC_*` vengono fissate al momento della build: su Vercel vanno impostate
nelle Environment Variables del progetto prima del deploy.

## Deploy su Vercel

Nel progetto Vercel imposta **Root Directory = `frontend`**. Framework, comando di build e
output vengono rilevati in automatico.

## Punti aperti per il Task #3

- Il body di `POST /api/firewall/evaluate-and-pay` non è definito in `/shared/contracts.json`.
  Il frontend invia `{ "mandate": MandateObject, "proposal": ProposedTransaction }`
  (tipo `FirewallEvaluateRequest` in `lib/contracts.ts`).
- Il registro beneficiari (IBAN noti per esercente) usato dal confronto campo per campo è in
  `lib/demo-data.ts`: va allineato a quello del backend.
- Il payload firmato del mandato è il `MandateObject` senza `canonical_payload_sha256` e
  `service_signature_ed25519`: il backend dovrebbe usare la stessa convenzione.
