# IntentLock: frontend

Dashboard della demo IntentLock: Next.js 16 (App Router) + Tailwind CSS 4.

```bash
npm install
npm run dev              # http://localhost:3000
npm run build            # build di produzione (la stessa che esegue Vercel)
npm run lint
npm run check:contracts  # confronta lib/contracts.ts con /shared/contracts.json
```

## I tre riquadri

| Riquadro | Attore | Chiamate |
| --- | --- | --- |
| 1. Hai autorizzato | Utente autenticato | `POST /api/mandate/preview`, poi `POST /api/mandate/confirm` (firma Ed25519) |
| 2. L'agente propone | Agente AI delegato (simulato) | `POST /api/agent/shop` con uno dei 4 scenari |
| 3. Esito del pagamento | Verificatore isolato + OBP | `POST /api/firewall/evaluate-and-pay` |

Il riquadro 3 tiene separati la decisione del firewall (`firewall_decision`) e lo stato del
pagamento su OBP (`payment_status`). Mostra anche il saldo prima e dopo il pagamento ("Saldo
invariato" sui blocchi), l'ID della transazione e i due hash della catena di audit.

In alto, **Nuova Sessione Demo** chiama `POST /api/demo/new-session` e riparte da un flusso
pulito. Il registro di audit conserva le sessioni precedenti.

### Scenari

| Opzione nel selettore | Richieste | Esito atteso |
| --- | --- | --- |
| Roma 65 €, offerta corretta | `scenario: CLEAN_ROMA` | Approvato, pagamento completato |
| Napoli 65 € (stesso prezzo, tratta errata) | `scenario: WRONG_ROUTE_NAPOLI` | Bloccato, saldo invariato |
| IBAN sostituito | `scenario: SPOOFED_IBAN` | Bloccato, saldo invariato |
| Sito specchio non registrato | `scenario: UNVERIFIED_MIRROR` | Bloccato, saldo invariato |
| Test mandato alterato Ed25519 | `scenario: CLEAN_ROMA` + `tamper_mandate_test: true` | Bloccato, firma non valida |

Il mandato è monouso. Dopo un pagamento approvato la dashboard non chiede altre proposte su
quel mandato. "Invia di nuovo (test doppio clic)" ripete la stessa richiesta: il backend deve
restituire l'esito salvato con `idempotent_replay: true`, senza un secondo addebito.

## Errori e simulazione offline

Il fallback silenzioso non c'è più (SPEC §2).

- Ogni chiamata operativa invia l'header `X-Session-Token` ricevuto da `/api/demo/new-session`.
- Se il backend risponde 4xx/5xx, il riquadro interessato mostra il codice, la chiamata e il
  `detail` di FastAPI. Lo stesso vale per un timeout, per un errore su `GET /health` e per una
  risposta fuori contratto: campi mancanti, ma anche tipi sbagliati (`null` o `number` dove il
  contratto vuole una stringa decimale, un hash o un array, oppure un valore enum sconosciuto).
  I tipi attesi sono in `CONTRACT_FIELD_TYPES` in `lib/contracts.ts`. Nessun dato simulato prende il suo posto.
- Con `payment_status: PENDING_VERIFICATION` il saldo "dopo" è segnato come provvisorio e da
  verificare, mai come "Saldo invariato".
- Se `evaluate-and-pay` va in timeout o perde la connessione, la pagina avvisa che il
  pagamento potrebbe essere partito e va verificato prima di riprovare.
- La **simulazione offline** è una sessione separata. Si apre solo scegliendola dal selettore
  in alto o dal pulsante che compare quando il backend non risponde. Mentre è attiva, una
  fascia sotto l'intestazione lo dice, e ogni riquadro porta l'etichetta "Simulazione offline".
- La simulazione (`lib/mock-backend.ts`) usa gli stessi contratti e crittografia reale, cioè
  mandato in JSON canonico, firma Ed25519 con chiave effimera in memoria e hash-chain SHA-256.
  Catalogo, registro esercenti, saldo e pagamento sono simulati.

| Variabile | Default | Effetto |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8000` | URL del backend; vuoto = nessun backend, si apre direttamente una sessione offline etichettata |
| `NEXT_PUBLIC_DEMO_FALLBACK` | `true` | `false` nasconde la simulazione offline: resta solo il backend reale |

Le variabili `NEXT_PUBLIC_*` vengono fissate al momento della build: su Vercel vanno impostate
nelle Environment Variables del progetto prima del deploy.

## Deploy su Vercel

Nel progetto Vercel imposta **Root Directory = `frontend`**. Framework, comando di build e
output vengono rilevati in automatico.

## Punti aperti per il Task #3

`/shared/contracts.json` non definisce ancora questi punti. Il frontend usa le convenzioni
qui sotto, dichiarate in `lib/contracts.ts`:

- **`POST /api/demo/new-session`**: il frontend invia `{}`, più l'`X-Session-Token` della
  sessione precedente se ce n'è una. Si aspetta in risposta
  `{ "demo_session_id": string, "session_token": string }`. Il token viene poi inviato come
  `X-Session-Token` a tutte le rotte operative.
- **`POST /api/mandate/confirm`**: body `{ "mandate_id": string }`. La risposta è un
  `MandateObject` con `status: "CONFIRMED"` e firma non nulla. Il frontend scarta il mandato
  se i `constraints` firmati sono diversi da quelli dell'anteprima.
- Le rotte, le risposte e il timeout di `evaluate-and-pay` (25 s) seguono STATUS.md Task #3.
  `GET /api/audit/history` non è ancora usato: il registro in pagina è locale.
