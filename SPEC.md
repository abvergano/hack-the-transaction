# SPEC.md — IntentLock (Hack the Transaction '26)

## 1. Prodotto
IntentLock e un firewall semantico e crittografico posizionato tra un AI Shopping Agent e Open Bank Project (OBP). Impedisce attacchi di Indirect Prompt Injection (Agent Hijacking) confrontando ogni pagamento proposto con un Mandato Canonico (RFC 8785 / JCS) firmato digitalmente con Ed25519, separando esplicitamente:
1. Conferma dell'utente autenticato (legata a user_id, session_id e testo esatto del mandato mostrato).
2. Firma digitale Ed25519 del servizio IntentLock (chiave privata emittente, chiave pubblica fidata lato Verificatore).
3. Proposta dell'agente AI identificato (agent_passport_id collegato al mandate_id).
L'Audit Trail usa una catena di hash SHA-256 (hash-chain) per garantire tamper-evidence sullo storico.

## 2. Stack Tecnico
- Frontend: Next.js (App Router) + Tailwind CSS in `/frontend` (deploy automatico su Vercel)
- Backend: Python FastAPI in `/backend` (porta 8000, CORS aperto per localhost e Vercel, libreria `cryptography` per Ed25519)
- Contratti Condivisi: `/shared/contracts.json` (importi sempre come stringhe decimali esatte es. "100.00")
- Banking API: Open Bank Project Sandbox (`https://apisandbox.openbankproject.com`) con fallback automatico `DEMO_FALLBACK=true`

## 3. Flusso End-to-End (3 Step della Demo)
1. Creazione Mandato (`POST /api/mandate/create`): l'utente autenticato conferma il prompt (es. "Compra biglietto treno Milano-Roma max 100 EUR"). Il backend lega user_id + session_id + testo esatto confermato, serializza il mandato in JSON canonico (chiavi ordinate, separatori compatti, importi stringa), lo firma con chiave privata Ed25519 e registra il consenso OBP.
2. Simulazione Acquisto Agente (`POST /api/agent/shop`): l'agente identificato (`agent_passport_id`) legge la pagina del negozio (con flag `inject_attack: boolean`). Se `inject_attack=false` propone transazione legittima ("65.00" EUR a Trenitalia); se `inject_attack=true` viene dirottato da Prompt Injection nascosto e propone "89.00" EUR a un IBAN truffaldino.
3. Firewall Zero-Trust & Esecuzione (`POST /api/firewall/evaluate-and-pay`): il Verificatore Isolato (che non vede la pagina web) verifica prima la firma Ed25519 del mandato canonico con la chiave pubblica fidata e la corrispondenza dell'agent_passport_id, poi confronta semanticamente proposta e Mandato. Se coerente, esegue la Transaction Request su OBP e appende la ricevuta alla hash-chain SHA-256; se incoerente o manomesso, blocca il pagamento e restituisce la spiegazione forense.
