# Endpoint OBP Sandbox Selezionati (OBP v5.1.0)
Host: `https://apisandbox.openbankproject.com`
1. Direct Login: `POST /my/logins/direct` -> Header `Authorization: DirectLogin username="...",password="...",consumer_key="..."` -> ritorna `{"token": "..."}`.
2. Lista Conti: `GET /obp/v5.1.0/my/accounts` -> Header `Authorization: DirectLogin token="..."`.
3. Dettaglio Saldo: `GET /obp/v5.1.0/banks/{BANK_ID}/accounts/{ACCOUNT_ID}/account`.
4. Creazione Consenso / Mandato: `POST /obp/v5.1.0/banks/{BANK_ID}/accounts/{ACCOUNT_ID}/consents`.
5. Esecuzione Pagamento: `POST /obp/v5.1.0/banks/{BANK_ID}/accounts/{ACCOUNT_ID}/owner/transaction-request-types/SANDBOX_TAN/transaction-requests` con body `{"to": {"bank_id": "...", "account_id": "..."}, "value": {"currency": "EUR", "amount": "65.00"}, "description": "..."}`.

Nota operativa: `execution_mode` e deciso all'avvio (`DEMO_FALLBACK=true` -> `SIMULATED_FALLBACK`, altrimenti `LIVE_OBP`). Nessun downgrade silenzioso in caso di errore o timeout: `4xx`/rifiuto -> `REJECTED_BY_BANK`, timeout post-invio -> `PENDING_VERIFICATION` (senza retry automatici).
