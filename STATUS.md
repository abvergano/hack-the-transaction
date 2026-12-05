# STATUS.md — Lavagna Operativa Live (Sprint 2 — Fix Audit & Catalogo Intento)

## IN PROGRESS
- [ ] **Task #3 (Gabriele — Backend Core — Windows Terminale puro, solo `/backend`):**
  1. Allinea `/backend/api/main.py` a `shared/contracts.json` eliminando il 422 (`EvaluateAndPayRequest` accetta `mandate_id` + `proposal_id` + `tamper_mandate_test` e recupera il mandato dal proprio archivio server).
  2. Implementa flusso mandato in 2 step (`POST /api/mandate/preview` -> `POST /api/mandate/confirm` che firma con Ed25519 solo dopo conferma utente) + catalogo offerte fidato lato server con 4 scenari: `CLEAN_ROMA` (65.00 EUR Roma OK), `WRONG_ROUTE_NAPOLI` (65.00 EUR Napoli BLOCCATO a parita di prezzo/esercente), `SPOOFED_IBAN` (IBAN diverso dal registro fidato BLOCCATO), `UNVERIFIED_MIRROR` (sito specchio non registrato BLOCCATO).
  3. Separa `firewall_decision` da `payment_status` (`COMPLETED`, `PENDING_VERIFICATION` su timeout post-invio, `REJECTED_BY_BANK` su 403/rifiuto), aggiungi idempotenza monouso persistente su `mandate_id` (doppio clic restituisce lo stesso esito senza doppio pagamento), tracciamento `balance_before`/`balance_after`, `GET /api/audit/history`, `POST /api/demo/new-session` (apre nuova sessione conservando lo storico precedente) e protezione rotte con header `X-Session-Token`.
- [x] **Task #4 (Mattia — Frontend & Pitch — Antigravity IDE, solo `/frontend` e `/pitch`):**
  1. Correggi `frontend/lib/api.ts` allineandolo a `shared/contracts.json` (inviando `X-Session-Token` e `EvaluateAndPayRequest`) e **rimuovi il fallback silenzioso sugli errori HTTP**: se il backend restituisce 4xx/5xx mostra l'errore in pagina; rendi la modalita offline simulata uno switch/sessione esplicitamente separata.
  2. Riorganizza la dashboard in 3 riquadri chiarissimi per la giuria: **«Hai autorizzato»** (anteprima -> conferma vincoli + Firma Ed25519), **«L'agente propone»** (offerta dal catalogo + badge Agente AI Delegato + etichetta scenario simulato), **«Esito del pagamento»** (verdetto firewall separato da stato OBP, **Saldo Prima -> Dopo** e **"Saldo invariato"** sui blocchi, ID transazione).
  3. Aggiungi selettore dei 4 scenari (incluso **"Napoli 65€ (stesso prezzo, tratta errata)"** e **"Test Mandato Alterato Ed25519"**), tasto **"Nuova Sessione Demo"** (che preserva lo storico) e prepara le 6 slide del pitch in `/pitch/slides.md` con Gemini #2.

## TODO
- [ ] **Task #5 (Checkpoint 1 — ore 12:15):** Test live con sandbox OBP reale + audit Codex centrale.

## IN AUDIT (Codex)
- (vuoto)

## DONE
- [x] Setup monorepo, regole multi-AI, credenziali OBP e Sprint 1
