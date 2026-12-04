# SPEC.md — Architettura e Contratti (Solo Tech Lead)

## 1. Obiettivo Prodotto
[Da compilare dopo la scelta dell'idea]

## 2. Stack Tecnico
- **Frontend:** Next.js / React + Tailwind (`/frontend`)
- **Backend:** FastAPI (Python) o Node/Express (`/backend`)
- **Contratti Condivisi:** JSON Schema / TypeScript types (`/shared`)
- **Banking API:** Open Bank Project Sandbox (`https://apisandbox.openbankproject.com`)

## 3. Endpoint OBP Selezionati (Max 5-8)
Vedi dettagli e payload in `docs/obp-api.md`.

## 4. Contratti API Interni (`/shared`)
- `POST /api/intent/authorize` -> verifica policy umana/agente e registra audit trail
- `POST /api/transaction/execute` -> esegue chiamata OBP o fallback mock
