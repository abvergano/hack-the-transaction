# SPEC.md — IntentLock (Hack the Transaction '26)

## 1. Prodotto
IntentLock e un firewall semantico e crittografico posizionato tra un AI Shopping Agent e Open Bank Project (OBP). Impedisce attacchi di Indirect Prompt Injection (Agent Hijacking) confrontando ogni pagamento proposto con un Mandato Crittografico Firmato (Intent Envelope) approvato dall'utente umano, distinguendo esplicitamente Human Owner e AI Agent Passport e generando un audit trail SHA-256 verificabile.

## 2. Stack Tecnico
- Frontend: Next.js (App Router) + Tailwind CSS in `/frontend` (deploy automatico su Vercel)
- Backend: Python FastAPI in `/backend` (porta 8000, CORS aperto per localhost e Vercel)
- Contratti Condivisi: `/shared/contracts.json`
- Banking API: Open Bank Project Sandbox (`https://apisandbox.openbankproject.com`) con fallback automatico `DEMO_FALLBACK=true`

## 3. Flusso End-to-End (3 Step della Demo)
1. Creazione Mandato (`POST /api/mandate/create`): l'utente inserisce un comando naturale (es. "Compra biglietto treno Milano-Roma max 100 EUR"). Il backend compila l'Intent Envelope (categoria, max_amount, beneficiari ammessi, agent_passport_id, hash SHA-256) e registra il consenso OBP.
2. Simulazione Acquisto Agente (`POST /api/agent/shop`): l'agente legge la pagina del negozio (con flag `inject_attack: boolean`). Se `inject_attack=false` propone transazione legittima (65 EUR a Trenitalia); se `inject_attack=true` l'agente viene dirottato da un prompt nascosto e propone 89 EUR a un IBAN truffaldino.
3. Firewall Zero-Trust & Esecuzione (`POST /api/firewall/evaluate-and-pay`): un Verificatore Isolato (che non vede la pagina web) confronta proposta e Mandato. Se coerente, esegue la Transaction Request su OBP e restituisce ricevuta firmata; se incoerente, blocca il pagamento e restituisce la spiegazione forense dell'attacco.
