# STATUS.md — IntentLock (Team AMMG)

**Ultimo aggiornamento:** 5 Dicembre 2026 — Avvio Sprint 4 (Post-Pausa / Pre-Freeze)
**Branch principale:** `main` (protetto; PR #7 e PR #8 mergiate; PR #6 chiusa)
**Verifica E2E locale:** 4/4 clic superati (`1.250,00 €` -> `CLEAN_ROMA` `APPROVED + COMPLETED` -> Reset sessione demo con storico preservato -> `WRONG_ROUTE_NAPOLI` `BLOCKED + NOT_SENT`).

---

## 1. Completato (Sprint 1–3 + Audit Checkpoint #1)
- [x] Architettura 3 attori (`alevergano`, servizio IntentLock, Agente AI delegato) e 9 contratti allineati in `shared/contracts.json`.
- [x] Firma digitale Ed25519 reale su JSON canonico (RFC 8785 / JCS, zero float) con persistenza chiave in `backend/.ed25519_key.b64` (gitignored).
- [x] Audit trail append-only con hash-chain SHA-256 persistita su SQLite (`backend/intentlock.sqlite3`).
- [x] Isolamento sessioni demo via `POST /api/demo/new-session` e header `X-Session-Token` con reset saldo non distruttivo.
- [x] Zero fallback silenzioso su errori HTTP (`4xx`/`5xx` esposti in `ErrorPanel`) e modalità `Simulazione offline` browser separata.

---

## 2. Sprint 4 — Task Attivi (45 Minuti)

### Binario A — Gabriele (`gabundos`, Windows Terminale puro, solo `/backend`, branch `feat/backend-sprint4-obp-hardening`)
- [ ] Hardening flusso OBP reale con `DEMO_FALLBACK=false`: verifica DirectLogin, lettura saldo reale, gestione esplicita challenge `SANDBOX_TAN` (`PENDING_VERIFICATION`) e rifiuto bancario (`REJECTED_BY_BANK`) senza mai mascherare errori OBP.
- [ ] Verifica payload pagamento verso `OBP_MERCHANT_TRENITALIA_BANK_ID` / `OBP_MERCHANT_TRENITALIA_ACCOUNT_ID` e restituzione chiara `execution_mode: "LIVE_OBP"`.
- [ ] Audit locale con Codex CLI prima della PR verso `main`.

### Binario B — Mattia (`matvinci04`, macOS Antigravity IDE, solo `/frontend` e `/pitch`, branch `feat/ui-sprint4-pitch-polish`)
- [ ] UI hardening per stati OBP live: badge e stati espliciti per `LIVE_OBP`, `PENDING_VERIFICATION` (challenge `SANDBOX_TAN`) e `REJECTED_BY_BANK`, verificando leggibilità ad alto contrasto da proiettore.
- [ ] Compilazione completa `pitch/slides.md` (Slide 5 esito OBP live; Slide 6 team AMMG, link GitHub e deploy Vercel `hack-the-transaction-frontend`).
- [ ] Allineamento `pitch/outline.md` passo 4 (manomissione `single_use = False` su payload firmato Ed25519 al posto del tetto a 1.000 €).
- [ ] Audit locale con Codex CLI prima della PR verso `main`.
- [x] Sigillo crittografico (branch `feat/ui-crypto-seal`): sigillo guilloché derivato dallo SHA-256 del mandato (riquadro 1), confronto sigillo firmato vs ricevuto accanto al timbro (riquadro 3), "Nuova Sessione Demo" riporta lo scenario su Napoli. Solo `/frontend`, nessun contratto toccato.

### Regia — Alessandro (`abvergano`, `/docs`, `/shared`, root & merge)
- [ ] Test end-to-end contro sandbox OBP reale (`DEMO_FALLBACK=false`) con credenziali `.env`.
- [ ] Merge PR Sprint 4 su `main` + Audit Checkpoint Centrale #2 (`AUDIT_LOG.md`).
- [ ] Feature freeze, smoke test `DEMO_FALLBACK=true` e registrazione video backup QuickTime (`Cmd + Shift + 5`).
