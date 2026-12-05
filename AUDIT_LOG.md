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

---

## Audit Checkpoint #2 (Post-Sprint 4) — 2026-12-05 — Gemini (main @ ac3c0d1)

Perimetro: intero repository (`backend/`, `frontend/`, `shared/`, `pitch/`, `docs/`, configurazioni e storia git) dopo il merge delle PR Sprint 4 (`#10` e `#11`), confrontato con `SPEC.md`, `STATUS.md`, `docs/obp-api.md` e `shared/contracts.json`.

### Esito dei 5 punti di verifica

1. **Assenza di segreti nel repo tracciato — PASS**
   - `git ls-files` e `git log --all --stat` confermano che nessun `.env`, `.ed25519_key.b64`, `.sqlite3`, `.pem` né credenziali/password OBP sono tracciati o presenti nella storia git.
   - `.gitignore` (root), `backend/.gitignore` e `frontend/.gitignore` escludono correttamente `.env*` (eccetto `.env.example`), `.ed25519_key.b64*`, `intentlock.sqlite3*` e `*.pem`.
   - Nessun segreto in `NEXT_PUBLIC_*` (`frontend/.env.example` contiene solo `NEXT_PUBLIC_API_BASE_URL` e `NEXT_PUBLIC_DEMO_FALLBACK`).
   - Log, errori HTTP e DB protetti: `backend/security/keys.py:68` logga solo nome variabile e percorso file (mai i byte della chiave); `backend/security/store.py:67` persiste solo lo SHA-256 di `session_token`; `backend/obp/client.py:89-108` (`_public_identifier`, `_diagnostic`) impedisce la fuoriuscita di token DirectLogin, password o consumer key in risposte, audit o SQLite; `frontend/components/Dashboard.tsx:148` logga solo metadati pubblici di audit.

2. **Coerenza dei contratti (`shared/contracts.json` + `X-Session-Token`) — PASS**
   - Tutti i 9 schemi (`SessionCreateRequest`, `SessionCreateResponse`, `MandatePreviewRequest`, `MandateConfirmRequest`, `MandateObject`, `ShopSimulateRequest`, `ProposedTransaction`, `EvaluateAndPayRequest`, `FirewallVerdict`) risultano allineati tra `backend/api/schemas.py` (`StrictModel`, `extra="forbid"`), `backend/api/main.py`, `frontend/lib/contracts.ts` e `frontend/lib/api.ts`.
   - Verifica automatica eseguita: `npm run check:contracts` → `Contratti allineati (9 schemi).`
   - Protezione `X-Session-Token`: `POST /api/demo/new-session` è l'unica rotta `/api` pubblica; tutte le altre rotte operative (`/api/account/balance`, `/api/audit/history`, `/api/mandate/preview`, `/api/mandate/confirm`, `/api/agent/shop`, `/api/firewall/evaluate-and-pay`) passano dal router con `Depends(require_session)` (401 su token mancante/invalido) e il frontend allega sempre `X-Session-Token` (`frontend/lib/api.ts:110,240-269`).

3. **Tenuta crittografica e semantica — PASS**
   - **JSON canonico (RFC 8785 / JCS, zero float):** `backend/security/canonical.py` applica `sort_keys=True`, separatori compatti `(",", ":")`, UTF-8 senza escape e rigetta ricorsivamente qualunque `float` (`_reject_floats`). Gli importi viaggiano come stringhe decimali esatte e sono confrontati con `Decimal`.
   - **Firma Ed25519 & test manomissione:** separazione netta tra `ServiceSigner` (chiave privata persistita atomicamente con permessi `0o600` + `os.link` in `backend/.ed25519_key.b64` o via env) e `TrustedKeyRing` (sole chiavi pubbliche nel verificatore). In `backend/security/firewall.py:76-80`, `tamper_mandate_test=True` modifica `single_use = False` prima di `verify_mandate()`, invalidando hash SHA-256 e firma Ed25519 → `signature_verified: false`, `firewall_decision: "BLOCKED"`, `payment_status: "NOT_SENT"`.
   - **Semantica e idempotenza:** `ZeroTrustFirewall._check` verifica stato `CONFIRMED`, `single_use`, scadenza, `agent_passport_id`, `MERCHANT_DIRECTORY` (IBAN + dominio), catalogo server-side `CATALOG` e vincoli del mandato; `_payment_lock` + `BEGIN IMMEDIATE` + salvataggio pre-POST di `PENDING_VERIFICATION` prevengono doppi invii a OBP.
   - **Hash-chain SHA-256 su SQLite:** `backend/security/audit.py` concatena ogni evento a `prev_hash` (da `GENESIS_HASH`) nella stessa transazione SQLite dello stato; `AuditChain.verify(db)` (esposto su `GET /health` come `audit_chain_valid`) ricalcola tutti gli indici, `prev_hash` e digest canonici impedendo alterazioni silenziose.

4. **Gestione errori OBP live (`DEMO_FALLBACK=false`) — PASS**
   - `backend/obp/client.py:57` imposta `execution_mode = "LIVE_OBP"` con `DEMO_FALLBACK=false` (o vuoto) senza mai degradare silenziosamente a `SIMULATED_FALLBACK`.
   - Errori pre-invio (DirectLogin, saldo, conto beneficiario non configurato) producono HTTP `502`/`504` sanitizzati (`backend/api/main.py:95-107`) che il frontend espone in `ErrorPanel` senza sostituirli con dati mock (`frontend/lib/api.ts`, `Dashboard.tsx`).
   - Esiti post-invio (`backend/obp/client.py:166-217`, `firewall.py:166-196`): `COMPLETED` solo con `transaction_id` valido; challenge `SANDBOX_TAN` (`INITIATED` o `challenge`/`challenges`), `408`/`5xx`/redirect o timeout → `PENDING_VERIFICATION` con diagnostica esplicita; `4xx` (escluso `408`) o `REJECTED`/`FAILED`/`CANCELLED` → `REJECTED_BY_BANK`.
   - UI (`frontend/components/ui.tsx`, `Header.tsx`, `VerifierPanel.tsx`): badge e banner ad alto contrasto distinguono `LIVE_OBP` (nero) da `SIMULATED_FALLBACK` (ambra) e `Offline`; `PENDING_VERIFICATION` mostra alert dedicato con nastro giallo-nero, riferimento esplicito a `SANDBOX_TAN` e saldo marcato `da verificare`; `REJECTED_BY_BANK` mostra alert rosso `Rifiutato dalla banca`; il timbro verde `Approvato` è riservato esclusivamente a `APPROVED + COMPLETED`.

5. **Chiusura Pitch & Deploy — PASS CON RISERVA (2 note placeholder residue in `pitch/outline.md`)**
   - `pitch/slides.md`: completo e privo di placeholder; allineato all'app reale (flusso OBP v5.1.0, `SANDBOX_TAN`, `LIVE_OBP`, `PENDING_VERIFICATION`, `REJECTED_BY_BANK`, `GET /health`, Team AMMG, URL GitHub e Vercel `hack-the-transaction-frontend.vercel.app`, test di manomissione sull'uso singolo in Slide 4).
   - `pitch/outline.md`: passo 4 aggiornato e coerente con la manomissione `single_use = False` su JSON canonico RFC 8785 / Ed25519; **restano però 2 note placeholder tra parentesi quadre**:
     - `pitch/outline.md:85`: `[confermare dopo il test live del Checkpoint 1]`
     - `pitch/outline.md:93`: `[da validare con mentor/giuria]`
   - Configurazione deploy (`frontend/vercel.json`, `frontend/package.json`, `frontend/next.config.ts`) coerente con Next.js su Vercel.

### Finding bloccanti vs migliorie opzionali

- **Finding bloccanti (codice, sicurezza, contratti):** **Nessuno (0)**.
- **Pulizia rapida pre-pitch (non bloccante per il freeze del codice):** rimuovere le 2 note `[...]` residue in `pitch/outline.md:85` e `pitch/outline.md:93` (e opzionalmente citare `single_use = False` anche in Slide 4 di `pitch/slides.md`, dove ora è descritto in forma discorsiva).
- **Migliorie opzionali (post-hackathon / non bloccanti):**
  1. `frontend/lib/contracts.ts:330`: `SIGNED_DECIMAL` accetta fino a 9 cifre intere (`^-?\d{1,9}\.\d{2}$`) mentre `backend/api/schemas.py:12` non pone limite superiore (`^-?[0-9]+\.[0-9]{2}$`).
  2. `backend/security/firewall.py:19-26`: `MERCHANT_DIRECTORY` legge `OBP_MERCHANT_TRENITALIA_BANK_ID` e `OBP_MERCHANT_TRENITALIA_ACCOUNT_ID` a import-time (corretto avviando via `api.main`, che chiama `load_dotenv` prima dell'import; una lettura lazy sarebbe più resiliente).
  3. `backend/tests/`: aggiungere un test che alteri direttamente una riga della tabella SQLite `audit` per asserire `AuditChain.verify(db) is False`.
  4. `frontend/components/MandatePanel.tsx:286-295`: aggiungere `maxLength` HTML coerenti con i limiti del backend (`4000` / `256`).

*Nota verifiche eseguite:* `npm run check:contracts` eseguito con esito positivo; `pytest` e `next build`/`eslint` non eseguibili in questo ambiente locale per assenza di `.venv`/pacchetti Python di test e `frontend/node_modules` (copertura verificata tramite audit statico completo di codice e suite di test `test_flow.py`, `test_task5_session_key.py`, `test_obp_live_hardening.py`).

### Verdetto finale per il Feature Freeze

**GO AL FEATURE FREEZE** sul codice (`backend/`, `frontend/`, `shared/`). Tutti i requisiti critici di sicurezza, contratti, crittografia Ed25519/JCS, hash-chain SHA-256 e gestione errori OBP live sono soddisfatti senza finding bloccanti. Prima della salita sul palco restano solo la rimozione delle 2 note `[...]` in `pitch/outline.md` e lo smoke test E2E + video backup previsti in `STATUS.md`.
