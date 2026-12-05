# AUDIT_LOG.md — Revisioni Sicurezza & Bug (Codex -> Gemini -> Claude)

## Audit #1 — 2026-12-05 — Claude (main @ 2c6e880)

Perimetro: `backend/`, `frontend/`, `shared/` confrontati con `SPEC.md` e `shared/contracts.json`.
Ogni problema qui sotto è stato riprodotto eseguendo il backend con le stesse richieste che invia il frontend.

### CRITICI: la demo sul backend reale non parte

**A1. Prima sessione live → 401** (Task #3 + Task #4)
- `frontend/lib/api.ts:196-207`: `openSession` chiama `POST /api/demo/new-session` senza `X-Session-Token` (alla prima apertura `previous` è `null`) e si aspetta che sia il backend a generare il token.
- `backend/api/main.py:70-77`: anche questa rotta richiede il segreto statico `INTENTLOCK_SESSION_TOKEN`.
- Risultato: `401 Token di sessione mancante o non valido`, quindi nessuna sessione live.

**A2. `new-session` → 422**
- Il frontend invia il body `{}` (`api.ts:202`), mentre il backend accetta `DemoSessionRequest | None`, dove `session_id` è obbligatorio (`schemas.py:22-23`, `main.py:129`).
- Risultato: `422 body.session_id: Field required`. Senza body risponde 200.

**A3. Risposta di `new-session` fuori contratto**
- Il backend restituisce `{session_id, demo_session_id, execution_mode}` (`main.py:136`), ma il frontend vuole anche `session_token` (`api.ts:190-193`).
- Risultato: errore "Risposta del backend fuori contratto".
- Causa: `DemoSession` e `MandateConfirmRequest` mancano in `shared/contracts.json`. Per questo `npm run check:contracts` dà "allineati" mentre le due parti divergono.

**Fix A1-A3 (decide il Tech Lead, poi va aggiornato `shared/contracts.json`):**
- `POST /api/demo/new-session` diventa la sola rotta senza token e accetta `{session_id?}`.
- Il backend genera un token casuale per sessione, lo salva nella tabella `sessions` e lo restituisce come `session_token`.
- `require_session` controlla il token su quella tabella.
- Il segreto statico **non** va messo in una variabile `NEXT_PUBLIC_*`, perché finirebbe nel bundle JS pubblico.

### ALTI

**A4. "Nuova Sessione Demo" non azzera il saldo né i mandati in live**
- Il frontend genera una sola volta un `session_id` proprio (`Dashboard.tsx:274`, `randomId("sess")`). Lo usa nei preview ma non lo manda mai a `new-session`.
- Il backend lega `demo_session_id` a `session_id` (`store.py:59-66`), quindi `new-session` apre una sessione diversa e quella dei mandati resta invariata.
- Riprodotto: pagamento 1 da 1250.00 a 1185.00, poi Nuova Sessione, poi pagamento 2 da 1185.00 a 1120.00, con la stessa `demo_session_id`. Il `demo_session_id` mostrato nell'header non corrisponde a quello dei mandati.
- Fix: nei preview il frontend usa il `session_id` restituito da `new-session`, oppure invia il proprio `session_id` a `new-session`.

### MEDI

**B1. Chiave Ed25519 effimera con DB persistente: blocchi falsi dopo un riavvio o con più worker**
- Senza `INTENTLOCK_ED25519_PRIVATE_KEY_B64`, ogni processo genera una chiave nuova (`keys.py:53-65`). Le chiavi effimere nascono anche a ogni `create_app()`, perché il modulo esegue `app = create_app()` (`main.py:207`).
- I mandati salvati in SQLite restano firmati con la vecchia chiave.
- Riprodotto: mandato confermato, riavvio, offerta CLEAN_ROMA → `BLOCKED`, `signature_verified=false`, "Firma Ed25519 non valida". Succede con `uvicorn --reload` o con `--workers N`.
- Fix: aggiungere la variabile a `.env.example` e impostarla per la demo.

**B2. `.env.example` incompleto**
- Manca `INTENTLOCK_SESSION_TOKEN`: senza, tutte le rotte `/api` rispondono 503 (`main.py:71-73`). Vale finché resta il segreto statico.
- Mancano `OBP_MERCHANT_TRENITALIA_BANK_ID` e `OBP_MERCHANT_TRENITALIA_ACCOUNT_ID`: senza, in `LIVE_OBP` ogni pagamento approvato finisce in 502 "Conto OBP del beneficiario non configurato" (`firewall.py:163-165`).
- Manca `INTENTLOCK_ED25519_PRIVATE_KEY_B64` (vedi B1).

### BASSI

**C1. Il test "mandato alterato" non descrive cosa fa il backend**
- L'interfaccia e il mock offline portano il limite a dieci volte il valore firmato (`demo-data.ts:67`, `mock-backend.ts:187-190`).
- Il backend invece imposta `single_use` a `false` (`firewall.py:76-77`).
- Il blocco funziona in entrambi i casi, ma in modalità live la giuria legge una spiegazione sbagliata.

**C2. La simulazione offline e il backend decidono in modo diverso**
- Il mock copia `travel_date` e `quantity` dal mandato e moltiplica il prezzo (`mock-backend.ts:162-164`).
- Il backend usa un catalogo fisso: 2026-12-10, quantità 1 (`catalog.py:23-36`).
- Con 2 biglietti, o con una data diversa, la stessa richiesta viene APPROVED offline e BLOCKED in live.

**C3. 422 evitabili sulla lunghezza dei campi**
- I campi del form non hanno `maxLength` (`MandatePanel.tsx:285-293`).
- Il backend rifiuta `user_prompt` oltre 500 caratteri e le stazioni oltre 128 (`schemas.py:8,27`).
- L'errore viene mostrato correttamente, ma basta un limite nel form per evitarlo.

### Verificato, nessun problema
- **Firma Ed25519**: il server ricalcola JSON canonico e SHA-256 e verifica la firma solo con il keyring pubblico. Con mandato alterato o chiave non fidata l'esito è `BLOCKED` con `signature_verified=false`.
- **Idempotenza monouso**: lock, `BEGIN IMMEDIATE` ed esito `PENDING_VERIFICATION` salvato prima del POST a OBP. Con 2 richieste concorrenti parte 1 sola chiamata OBP, e il replay resta uguale anche dopo un riavvio.
- **Saldi**: in simulazione 1250.00 → 1185.00. Blocchi e rifiuti lasciano il saldo invariato. `PENDING` viene mostrato come provvisorio e mai come "invariato".
- **Esiti OBP**: 403 → `REJECTED_BY_BANK`, timeout dopo l'invio → `PENDING_VERIFICATION`. `COMPLETED` arriva solo con un `transaction_id`.
- **Altre rotte**: i body di preview, confirm, shop ed evaluate rispettano i modelli `extra="forbid"`, quindi nessun 422.
- **Token e segreti**: nessun segreto nei file tracciati né nella storia git, `.env` è ignorato, il token DirectLogin non compare nelle risposte di errore.
- **Test**: backend 18/18 passati, `check:contracts` OK.

**Non verificato**: build, lint e typecheck del frontend (`node_modules` non installati); sandbox OBP reale (Task #5).
