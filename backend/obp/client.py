"""Accesso alla sandbox OBP. La modalità live non passa mai alla simulazione."""

from dataclasses import dataclass
from decimal import Decimal
import os
import re

import httpx

API_VERSION = "v5.1.0"
LIVE_OBP = "LIVE_OBP"
SIMULATED_FALLBACK = "SIMULATED_FALLBACK"
PLACEHOLDERS = {"", "inserisci_qui"}


class OBPError(RuntimeError):
    """Risposta OBP non utilizzabile o configurazione live incompleta."""


@dataclass(frozen=True)
class PaymentResult:
    status: str
    reason: str
    transaction_id: str | None = None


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
        # 10s: la sandbox OBP lenta supera i 4s e finiva in PENDING_VERIFICATION; il frontend attende 25s sul pagamento.
        timeout_s: float = 10.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.username = username
        self._consumer_key = consumer_key
        self._password = password
        self._bank_id = bank_id
        self._account_id = account_id
        self._token: str | None = None
        self.mode = SIMULATED_FALLBACK if demo_fallback else LIVE_OBP
        self._http = httpx.Client(base_url=host.rstrip("/"), timeout=timeout_s, transport=transport)

    @classmethod
    def from_env(cls) -> "OBPClient":
        return cls(
            host=os.getenv("OBP_API_HOST", "https://apisandbox.openbankproject.com"),
            consumer_key=os.getenv("OBP_CONSUMER_KEY", ""),
            username=os.getenv("OBP_USERNAME", "alevergano"),
            password=os.getenv("OBP_PASSWORD", ""),
            demo_fallback=os.getenv("DEMO_FALLBACK", "").strip().lower() in {"1", "true", "yes", "on"},
            bank_id=os.getenv("OBP_BANK_ID") or None,
            account_id=os.getenv("OBP_ACCOUNT_ID") or None,
        )

    def close(self) -> None:
        self._http.close()

    def login(self) -> str:
        if any(value.strip() in PLACEHOLDERS for value in (self._consumer_key, self.username, self._password)):
            raise OBPError("Credenziali OBP live mancanti.")
        header = (
            f'DirectLogin username="{self.username}",password="{self._password}",'
            f'consumer_key="{self._consumer_key}"'
        )
        response = self._http.post("/my/logins/direct", headers={"Authorization": header})
        token = self._checked(response, "il DirectLogin").get("token")
        if not isinstance(token, str) or not token:
            raise OBPError("Direct Login senza token.")
        self._token = token
        return token

    @staticmethod
    def _object(response: httpx.Response) -> dict:
        try:
            data = response.json()
        except ValueError as exc:
            raise OBPError("Risposta OBP con JSON non valido.") from exc
        if not isinstance(data, dict):
            raise OBPError("Risposta OBP con formato inatteso.")
        return data

    def _public_identifier(self, value: object, request_token: str | None = None) -> str | None:
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}", value):
            return None
        if any(secret and secret in value for secret in (request_token, self._token, self._password, self._consumer_key)):
            return None
        return value

    def _diagnostic(self, response: httpx.Response, request_token: str | None = None) -> str:
        """Espone stato e codice OBP, senza propagare il testo libero della banca."""
        try:
            body = response.json()
        except ValueError:
            body = None
        message = body.get("message") if isinstance(body, dict) else None
        match = re.match(r"^\s*(OBP-[0-9]{5})(?=[:\s]|$)", message) if isinstance(message, str) else None
        code = self._public_identifier(match[1], request_token) if match else None
        text = f"HTTP {response.status_code}" + (f": {code}" if code else "")
        if response.status_code == 401:
            text += " - token DirectLogin scaduto o credenziali non valide"
        return text

    def _checked(self, response: httpx.Response, action: str) -> dict:
        if not response.is_success:
            raise OBPError(f"OBP ha rifiutato {action} ({self._diagnostic(response)}).")
        return self._object(response)

    def _auth_headers(self, token: str | None = None) -> dict[str, str]:
        return {"Authorization": f'DirectLogin token="{token or self._token or self.login()}"'}

    def _get(self, path: str) -> dict:
        response = self._http.get(path, headers=self._auth_headers())
        if response.status_code == 401:
            self._token = None
            response = self._http.get(path, headers=self._auth_headers())
        return self._checked(response, "la lettura del conto")

    def _resolve_account(self) -> tuple[str, str]:
        if not (self._bank_id and self._account_id):
            data = self._get(f"/obp/{API_VERSION}/my/accounts")
            try:
                account = data["accounts"][0]
                self._bank_id, self._account_id = account["bank_id"], account["id"]
            except (KeyError, IndexError, TypeError) as exc:
                raise OBPError("Nessun conto OBP disponibile.") from exc
        if self._public_identifier(self._bank_id) is None or self._public_identifier(self._account_id) is None:
            raise OBPError("Conto OBP non valido.")
        return self._bank_id, self._account_id

    def get_balance(self) -> dict:
        bank_id, account_id = self._resolve_account()
        data = self._get(f"/obp/{API_VERSION}/banks/{bank_id}/accounts/{account_id}/account")
        try:
            balance = data.get("balance") or data["balances"][0]
            amount = Decimal(str(balance["amount"]))
            if not amount.is_finite() or amount != round(amount, 2):
                raise ValueError
            currency = balance["currency"]
            if not isinstance(currency, str) or not re.fullmatch(r"[A-Z]{3}", currency):
                raise ValueError
        except (KeyError, IndexError, TypeError, ArithmeticError, ValueError) as exc:
            raise OBPError("Saldo OBP in formato inatteso.") from exc
        return {
            "bank_id": bank_id,
            "account_id": account_id,
            "owner": self.username,
            "balance": {"currency": currency, "amount": format(amount, ".2f")},
            "mode": LIVE_OBP,
        }

    def prepare_payment(self) -> tuple[str, str]:
        bank_id, account_id = self._resolve_account()
        path = (
            f"/obp/{API_VERSION}/banks/{bank_id}/accounts/{account_id}/owner"
            "/transaction-request-types/SANDBOX_TAN/transaction-requests"
        )
        return path, self._token or self.login()

    def make_payment(
        self,
        payment_request: tuple[str, str],
        *,
        to_bank_id: str,
        to_account_id: str,
        amount: str,
        currency: str,
        description: str,
    ) -> PaymentResult:
        path, request_token = payment_request
        body = {
            "to": {"bank_id": to_bank_id, "account_id": to_account_id},
            "value": {"currency": currency, "amount": amount},
            "description": description,
        }
        pending = PaymentResult("PENDING_VERIFICATION", "Esito da verificare prima di riprovare.")
        try:
            # Una richiesta di pagamento non viene mai ritentata in automatico.
            response = self._http.post(path, headers=self._auth_headers(request_token), json=body)
            if not response.is_success:
                diagnostic = self._diagnostic(response, request_token)
                if response.is_client_error and response.status_code != 408:
                    return PaymentResult("REJECTED_BY_BANK", f"Pagamento rifiutato da OBP ({diagnostic}).")
                # 408, 5xx e redirect non confermano l'esito del pagamento.
                return PaymentResult("PENDING_VERIFICATION", f"{pending.reason} OBP ha risposto {diagnostic}.")
            data = self._object(response)
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
            return PaymentResult("NOT_SENT", "Connessione a OBP non stabilita.")
        except (httpx.HTTPError, OBPError):
            return pending

        status = data.get("status")
        if status in ("REJECTED", "FAILED", "CANCELLED"):
            return PaymentResult("REJECTED_BY_BANK", f"Pagamento rifiutato da OBP ({status}).")
        transaction_ids = data.get("transaction_ids")
        raw_transaction_id = (
            transaction_ids[0]
            if isinstance(transaction_ids, list) and transaction_ids
            else data.get("transaction_id")
        )
        transaction_id = self._public_identifier(raw_transaction_id, request_token)
        if status == "COMPLETED" and transaction_id:
            return PaymentResult("COMPLETED", "Pagamento confermato da OBP.", transaction_id)
        if status == "INITIATED" or data.get("challenge") or data.get("challenges"):
            request_id = self._public_identifier(data.get("id"), request_token)
            reference = f" (transaction request {request_id})" if request_id else ""
            return PaymentResult(
                "PENDING_VERIFICATION",
                f"OBP richiede la challenge SANDBOX_TAN{reference}: pagamento non ancora eseguito. {pending.reason}",
            )
        return pending
