# STATUS.md — Lavagna Operativa Live (Sprint 3: 11:55 - 12:40)

## IN PROGRESS
- [ ] **Task #5 (Gabriele — Backend Core — Windows Terminale puro, solo `/backend`):**
  1. Rendi `POST /api/demo/new-session` pubblico (accetta body `{}` o opzionale `SessionCreateRequest` senza header `X-Session-Token`) e restituisci esattamente `SessionCreateResponse` (`session_token`, `demo_session_id`, `user_id`, `balance: "1250.00"`, `currency: "EUR"`, `execution_mode`) azzerando stato/saldo della nuova sessione ma conservando le sessioni precedenti nella hash-chain SHA-256.
  2. Allinea `POST /api/mandate/preview` (`MandatePreviewRequest`, togliendo limiti di lunghezza troppo stretti sui campi testuali che causano 422) e `POST /api/mandate/confirm` (`MandateConfirmRequest`) ai contratti in `shared/contracts.json`, leggendo `X-Session-Token` dall'header.
  3. Persisti automaticamente la chiave Ed25519 in `backend/.ed25519_key.b64` se `INTENTLOCK_ED25519_PRIVATE_KEY_B64` non e nel `.env`, cosi i riavvii di `uvicorn` non invalidano le firme esistenti.
  4. Verifica con un test end-to-end completo (new-session -> preview -> confirm -> shop -> evaluate-and-pay -> new-session reset) e lascia `uvicorn` attivo su `http://localhost:8000`.
- [ ] **Task #6 (Mattia — Frontend & Pitch — Antigravity IDE, solo `/frontend` e `/pitch`):**
  1. Allinea `frontend/lib/api.ts` ai nuovi contratti in `shared/contracts.json` (`SessionCreateRequest` con body `{}`, `SessionCreateResponse` salvando `session_token` e `demo_session_id` nello stato della dashboard, `MandatePreviewRequest`, `MandateConfirmRequest`).
  2. Collega il caricamento iniziale e il pulsante **"Nuova Sessione Demo"** a `POST /api/demo/new-session`: deve adottare il nuovo `session_token` e `demo_session_id` dal backend riportando in live il saldo a `1250.00 €` senza cancellare lo storico precedente.
  3. Allinea il testo descrittivo dello scenario **"Test Mandato Alterato Ed25519"** con l'alterazione reale eseguita dal backend, verifica `npm run build` pulito e completa `/pitch/slides.md`.

## TODO
- [ ] **Task #7 (Sprint 4 — 12:45 - 14:00):** Verifica con sandbox OBP reale + Checkpoint Centrale #2 + polish visivo da proiettore.

## IN AUDIT (Codex)
- [x] Checkpoint #1 completato (`AUDIT_LOG.md` committato su `main`)

## DONE
- [x] Setup monorepo, regole multi-AI, credenziali OBP e Sprint 1
- [x] Sprint 2: Firma Ed25519, JSON canonico, idempotenza monouso e catalogo offerte 4 scenari
