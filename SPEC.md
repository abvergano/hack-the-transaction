# SPEC.md — IntentLock (Hack the Transaction '26)

## 1. Prodotto & Architettura
IntentLock e un firewall semantico e crittografico tra un AI Shopping Agent e Open Bank Project (OBP).
Separa esplicitamente 3 attori e 3 stati:
1. Conferma utente autenticato (`alevergano`, `session_id`): prima prepara un'anteprima strutturata dei vincoli (tratta, data, quantita, tetto, esercenti ammessi, scadenza, uso singolo), poi l'utente conferma quella esatta versione e il servizio IntentLock la firma con **Ed25519** su JSON canonico (RFC 8785 / chiavi ordinate, stringhe decimali).
2. Agente AI identificato (`agent_passport_id` interno al backend, legato al `mandate_id`): seleziona un `offer_id` da un catalogo offerte controllato dal server (dichiarando in demo che agente e scenario negozio sono simulati).
3. Verificatore Isolato Zero-Trust + Esecutore OBP: verifica firma Ed25519, scadenza, uso singolo (idempotenza su doppio clic), catalogo offerte e registro esercente->IBAN. Distingue chiaramente:
   - `firewall_decision`: `APPROVED` | `BLOCKED`
   - `payment_status`: `COMPLETED` | `PENDING_VERIFICATION` | `REJECTED_BY_BANK` | `NOT_SENT`
   - `execution_mode`: `LIVE_OBP` | `SIMULATED_FALLBACK`

## 2. Regole Critiche di Integrazione & Audit
- **Zero fallback silenzioso su errori API:** Se il backend risponde 4xx/5xx (es. 422), il frontend DEVE mostrare l'errore reale e non mascherarlo dietro dati mock. La modalita simulata offline e una sessione separata ed esplicitamente etichettata.
- **Gestione Timeout & Errori OBP:** Un 403/rifiuto bancario produce `REJECTED_BY_BANK` (mai `COMPLETED`). Un timeout dopo l'invio produce `PENDING_VERIFICATION` ("Esito da verificare prima di riprovare").
- **Idempotenza Monouso:** Ogni `mandate_id` consente al massimo un invio a OBP; richieste duplicate restituiscono l'esito gia salvato.
- **Sessioni Demo & Hash-Chain:** `/api/demo/new-session` apre una nuova `demo_session_id` pulita conservando le sessioni precedenti nella hash-chain SHA-256.
- **Protezione Rotte:** Le rotte operative richiedono header `X-Session-Token` valido.

## 4. Decisione Architetturale Sessione & Chiave Ed25519 (Sprint 3)
- **Apertura Sessione Pubblica (`POST /api/demo/new-session`):** Accetta body vuoto `{}` (o `{"label": "..."}`) senza richiedere `X-Session-Token` preventivo. Il backend genera un `session_token` univoco + `demo_session_id` nuovo (con saldo iniziale `"1250.00"` EUR e storico sessioni precedenti conservato nella hash-chain SHA-256) e li restituisce al frontend. Nessun segreto va mai in `NEXT_PUBLIC_*`.
- **Rotte Protette:** Tutte le rotte successive (`/api/account/balance`, `/api/mandate/preview`, `/api/mandate/confirm`, `/api/agent/shop`, `/api/firewall/evaluate-and-pay`, `/api/audit/history`) richiedono l'header `X-Session-Token` emesso da `/api/demo/new-session`.
- **Persistenza Chiave Ed25519:** Se `INTENTLOCK_ED25519_PRIVATE_KEY_B64` non e impostata nel `.env`, il backend salva la chiave generata al primo avvio in un file locale gitignored (`backend/.ed25519_key.b64`), cosi un riavvio del server non invalida i mandati gia confermati.
