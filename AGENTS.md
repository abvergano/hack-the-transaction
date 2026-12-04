# Regole Operative del Progetto — Hack the Transaction '26

## Regola Zero (Obbligatoria per ogni AI)
Prima di scrivere o modificare qualsiasi riga di codice, leggi sempre:
1. `SPEC.md` (architettura, stack e contratti JSON)
2. `STATUS.md` (task assegnati e stato attuale)
3. `AUDIT_LOG.md` (eventuali fix richiesti)

## Confini di Cartella (Anti-Conflitto)
- Modifica SOLO i file dentro la cartella assegnata al tuo task in `STATUS.md` (`/backend`, `/frontend` o `/shared`).
- Non toccare `SPEC.md` senza approvazione esplicita del Tech Lead.
- Non fare mai commit su `main`: lavora sempre su un branch `feat/<nome-task>`.

## Standard Qualità (Estratto ecc + ponytail)
- **Contract-First:** Ogni endpoint o payload deve rispettare rigorosamente gli schemi in `/shared`.
- **Sicurezza & Trust:** Mai hardcodare token, credenziali OBP o chiavi API. Logga sempre chi autorizza ogni transazione (human vs AI agent) con timestamp e motivo.
- **Resilienza Demo:** Prevedi sempre la gestione degli errori HTTP e rispetta il flag `DEMO_FALLBACK=true` per servire dati mock validi se la sandbox esterna rallenta.
- **Commit Atomici:** Un task = un branch pulito + aggiornamento della riga corrispondente in `STATUS.md` prima di aprire la PR.
