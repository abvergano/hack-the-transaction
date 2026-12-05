# STATUS.md — Lavagna Operativa Live (Sprint 1)

## IN PROGRESS
- [ ] **Task #1 (Gabriele — Backend Core — Claude Max da Terminale puro):** Inizializza FastAPI in `/backend/api/main.py` (con `/health`, `/api/account/balance` e CORS aperto), client OBP in `/backend/obp/client.py` (login, saldo, pagamento + `DEMO_FALLBACK=true`), Mandato canonico (JSON deterministico stile RFC 8785 + importi stringa) firmato con Ed25519 (`cryptography`) con separazione utente/servizio/agente in `/backend/security/mandate.py`, Shopping Agent con switch Prompt Injection in `/backend/agent/shopper.py` e Verificatore Isolato Zero-Trust (che verifica la firma Ed25519 con chiave pubblica + audit hash-chain SHA-256) in `/backend/security/firewall.py`, collegati a `/api/mandate/create`, `/api/agent/shop` e `/api/firewall/evaluate-and-pay` rispettando `docs/obp-api.md` e `shared/contracts.json`.
- [ ] **Task #2 (Mattia — Frontend, UX & Pitch — Antigravity IDE):** Inizializza Next.js + Tailwind in `/frontend` con la dashboard a 3 colonne di IntentLock coerente a `/shared/contracts.json` (mostrando i 3 livelli: Utente autenticato, Firma Ed25519 Verificata del servizio e Badge Agente AI Delegato, con dati mock funzionanti subito e `npm run build` pulito per Vercel) e crea `/pitch/outline.md`.

## TODO
- [ ] **Task #3:** Collegamento live frontend <-> backend + endpoint `/api/audit/history` e `/api/demo/reset`.
- [ ] **Task #4:** Scenari multipli (incluso test manomissione mandato che fa fallire Ed25519), polish da proiettore e slide pitch.

## IN AUDIT (Codex)
- (vuoto)

## DONE
- [x] Setup monorepo, regole multi-AI, credenziali OBP e specifiche IntentLock (con firma Ed25519 + JSON canonico)
