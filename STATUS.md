# STATUS.md — Lavagna Operativa Live (Sprint 1)

## IN PROGRESS
- [ ] **Task #1 (Backend Core — OBP + AI Agent & Security — Claude Max da Terminale puro):** Inizializza FastAPI in `/backend/api/main.py` (con `/health` e `/api/account/balance` + CORS aperto), client OBP in `/backend/obp/client.py` (login, saldo, pagamento + `DEMO_FALLBACK=true`), Mandato SHA-256 + Agent Passport ID in `/backend/security/mandate.py`, Shopping Agent con switch Prompt Injection in `/backend/agent/shopper.py` e Verificatore Isolato Zero-Trust in `/backend/security/firewall.py`, collegati agli endpoint `/api/mandate/create`, `/api/agent/shop` e `/api/firewall/evaluate-and-pay` rispettando `docs/obp-api.md` e `shared/contracts.json`.
- [ ] **Task #2 (Mattia — Frontend, UX & Pitch — Antigravity IDE):** Inizializza Next.js + Tailwind in `/frontend` con la dashboard a 3 colonne di IntentLock collegata ai contratti in `/shared/contracts.json` (con dati mock funzionanti subito, build pulita per Vercel) e crea la struttura slide in `/pitch/outline.md`.

## TODO
- [ ] **Task #3:** Collegamento live frontend <-> backend + endpoint `/api/audit/history` e `/api/demo/reset`.
- [ ] **Task #4:** Scenari multipli, catena hash SHA-256, polish grafico da proiettore e slide pitch.

## IN AUDIT (Codex)
- (vuoto)

## DONE
- [x] Setup monorepo, regole multi-AI, credenziali OBP e specifiche IntentLock
