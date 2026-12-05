"""Client Open Bank Project (sandbox) con fallback demo automatico.

Regola da docs/obp-api.md: se `DEMO_FALLBACK=true`, se mancano le credenziali o
se una chiamata OBP fallisce / supera 4s, si restituisce subito una risposta
simulata realistica marcata `"mode": "DEMO_FALLBACK"`. Ogni risposta riporta il
`mode` effettivo (LIVE_OBP | DEMO_FALLBACK), cosi la UI non mente mai.
Le credenziali arrivano solo da variabili d'ambiente (.env), mai dal codice.
"""

from __future__ import annotations

import logging
import os
import threading
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

import httpx

logger = logging.getLogger("intentlock.obp")

LIVE_OBP = "LIVE_OBP"
DEMO_FALLBACK = "DEMO_FALLBACK"
API_VERSION = "v5.1.0"
PLACEHOLDER_VALUES = {"", "inserisci_qui"}

DEMO_BANK_ID = "demo-bank.intentlock"
DEMO_ACCOUNT_ID = "demo-account-001"
DEMO_OPENING_BALANCE = Decimal("1250.00")


class OBPError(RuntimeError):
    """Errore applicativo OBP (risposta inattesa o rifiutata)."""


def _env_flag(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class OBPClient:
    def __init__(
        self,
        *,
        host: str,
        consumer_key: str,
        username: str,
        password: str,
        demo_fallback: bool,
        bank_id: str | None = None,
        account_id: str | None = None,
        timeout_s: float = 4.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.host = host.rstrip("/")
        self.username = username
        self._consumer_key = consumer_key
        self._password = password
        self.demo_fallback = demo_fallback
        self._bank_id = bank_id
        self._account_id = account_id
        self._token: str | None = None
        self._http = httpx.Client(base_url=self.host, timeout=timeout_s, transport=transport)
        self._lock = threading.Lock()
        self._demo_balance = DEMO_OPENING_BALANCE

    @classmethod
    def from_env(cls) -> "OBPClient":
        return cls(
            host=os.getenv("OBP_API_HOST", "https://apisandbox.openbankproject.com"),
            consumer_key=os.getenv("OBP_CONSUMER_KEY", ""),
            username=os.getenv("OBP_USERNAME", "alevergano"),
            password=os.getenv("OBP_PASSWORD", ""),
            demo_fallback=_env_flag("DEMO_FALLBACK", default=True),
            bank_id=os.getenv("OBP_BANK_ID") or None,
            account_id=os.getenv("OBP_ACCOUNT_ID") or None,
        )

    # ------------------------------------------------------------------ stato
    @property
    def live_enabled(self) -> bool:
        has_credentials = all(
            value.strip() not in PLACEHOLDER_VALUES
            for value in (self._consumer_key, self.username, self._password)
        )
        return not self.demo_fallback and has_credentials

    @property
    def mode(self) -> str:
        return LIVE_OBP if self.live_enabled else DEMO_FALLBACK

    def close(self) -> None:
        self._http.close()

    # ---------------------------------------------------------------- HTTP live
    def login(self) -> str:
        """Direct Login: restituisce (e memorizza) il token OBP."""
        header = (
            f'DirectLogin username="{self.username}",password="{self._password}",'
            f'consumer_key="{self._consumer_key}"'
        )
        response = self._http.post(
            "/my/logins/direct",
            headers={"Authorization": header, "Content-Type": "application/json"},
        )
        response.raise_for_status()
        token = response.json().get("token")
        if not token:
            raise OBPError("Direct Login senza token nella risposta")
        self._token = token
        return token

    def _auth_headers(self) -> dict[str, str]:
        if self._token is None:
            self.login()
        return {"Authorization": f'DirectLogin token="{self._token}"', "Content-Type": "application/json"}

    def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        response = self._http.request(method, path, headers=self._auth_headers(), **kwargs)
        if response.status_code == 401:  # token scaduto: un solo retry
            self._token = None
            response = self._http.request(method, path, headers=self._auth_headers(), **kwargs)
        response.raise_for_status()
        return response.json()

    def _resolve_account(self) -> tuple[str, str]:
        if self._bank_id and self._account_id:
            return self._bank_id, self._account_id
        data = self._request("GET", f"/obp/{API_VERSION}/my/accounts")
        accounts = data.get("accounts") or []
        if not accounts:
            raise OBPError("nessun conto disponibile per l'utente OBP")
        self._bank_id = accounts[0]["bank_id"]
        self._account_id = accounts[0]["id"]
        return self._bank_id, self._account_id

    def _run_live(self, operation: str, live_call, demo_call) -> dict[str, Any]:
        if not self.live_enabled:
            return demo_call()
        try:
            return live_call()
        except (httpx.HTTPError, OBPError, KeyError, ValueError, TypeError) as exc:
            logger.warning("OBP %s fallita (%s): uso DEMO_FALLBACK", operation, exc)
            return demo_call()

    # ----------------------------------------------------------------- saldo
    def get_balance(self) -> dict[str, Any]:
        def live() -> dict[str, Any]:
            bank_id, account_id = self._resolve_account()
            data = self._request("GET", f"/obp/{API_VERSION}/banks/{bank_id}/accounts/{account_id}/account")
            balance = data.get("balance") or (data.get("balances") or [{}])[0]
            return {
                "bank_id": bank_id,
                "account_id": account_id,
                "owner": self.username,
                "balance": {"currency": balance["currency"], "amount": str(balance["amount"])},
                "mode": LIVE_OBP,
            }

        def demo() -> dict[str, Any]:
            with self._lock:
                amount = str(self._demo_balance)
            return {
                "bank_id": DEMO_BANK_ID,
                "account_id": DEMO_ACCOUNT_ID,
                "owner": self.username,
                "balance": {"currency": "EUR", "amount": amount},
                "mode": DEMO_FALLBACK,
            }

        return self._run_live("get_balance", live, demo)

    # -------------------------------------------------------------- consenso
    def create_consent(self, mandate: dict[str, Any]) -> dict[str, Any]:
        """Registra il consenso legato al mandato (OBP o registro locale sincronizzato)."""

        def live() -> dict[str, Any]:
            bank_id, account_id = self._resolve_account()
            data = self._request(
                "POST",
                f"/obp/{API_VERSION}/banks/{bank_id}/accounts/{account_id}/consents",
                json={
                    "everything": False,
                    "description": f"IntentLock mandate {mandate['mandate_id']}",
                    "max_amount": mandate["max_amount"],
                    "currency": mandate["currency"],
                },
            )
            return {
                "consent_id": data.get("consent_id") or data.get("id"),
                "status": data.get("status", "INITIATED"),
                "mode": LIVE_OBP,
            }

        def demo() -> dict[str, Any]:
            return {"consent_id": f"demo-consent-{uuid.uuid4().hex[:12]}", "status": "ACCEPTED", "mode": DEMO_FALLBACK}

        return self._run_live("create_consent", live, demo)

    # ------------------------------------------------------------- pagamento
    def make_payment(
        self,
        *,
        to_bank_id: str,
        to_account_id: str,
        amount: str,
        currency: str,
        description: str,
    ) -> dict[str, Any]:
        body = {
            "to": {"bank_id": to_bank_id, "account_id": to_account_id},
            "value": {"currency": currency, "amount": amount},
            "description": description,
        }

        def live() -> dict[str, Any]:
            bank_id, account_id = self._resolve_account()
            data = self._request(
                "POST",
                f"/obp/{API_VERSION}/banks/{bank_id}/accounts/{account_id}/owner"
                "/transaction-request-types/SANDBOX_TAN/transaction-requests",
                json=body,
            )
            transaction_ids = data.get("transaction_ids") or []
            return {
                "transaction_id": transaction_ids[0] if transaction_ids else data["id"],
                "status": data.get("status", "COMPLETED"),
                "mode": LIVE_OBP,
            }

        def demo() -> dict[str, Any]:
            with self._lock:
                self._demo_balance -= Decimal(amount)
            return {
                "transaction_id": f"demo-tx-{uuid.uuid4().hex[:12]}",
                "status": "COMPLETED",
                "mode": DEMO_FALLBACK,
                "executed_at": _now(),
            }

        return self._run_live("make_payment", live, demo)
