"""Verifica il mandato server-side e registra l'esito prima di consentire un replay."""

from dataclasses import asdict
from decimal import Decimal
import os
import sqlite3
from threading import Lock
from uuid import uuid4

import httpx

from catalog import CATALOG
from obp.client import LIVE_OBP, OBPClient, OBPError
from security.audit import AuditChain
from security.mandate import has_expired, verify_mandate
from security.keys import TrustedKeyRing
from security.store import Store, demo_balance, get_mandate, load_document, save_document, set_demo_balance

MERCHANT_DIRECTORY = {
    "MERCH_TRENITALIA": {
        "iban": "IT60X0542811101000000123456",
        "domain": "trenitalia.com",
        "bank_id": os.getenv("OBP_MERCHANT_TRENITALIA_BANK_ID", ""),
        "account_id": os.getenv("OBP_MERCHANT_TRENITALIA_ACCOUNT_ID", ""),
    },
}
PENDING_REASON = "Esito da verificare prima di riprovare."


def format_cents(cents: int) -> str:
    return format(Decimal(cents) / 100, ".2f")


class NotFound(Exception):
    """Il mandato o la proposta non appartiene alla sessione."""


class ZeroTrustFirewall:
    def __init__(
        self, *, keyring: TrustedKeyRing, store: Store, obp_client: OBPClient, audit_chain: AuditChain,
    ) -> None:
        self._keyring = keyring
        self._store = store
        self._obp = obp_client
        self._audit = audit_chain
        self._payment_lock = Lock()

    def _record(
        self, db: sqlite3.Connection, key: str, mandate: dict, proposal: dict, verdict: dict,
    ) -> dict:
        entry = self._audit.append(
            db, "FIREWALL_DECISION",
            {
                "type": "AI_AGENT",
                "agent_passport_id": mandate["agent_passport_id"],
                "authorized_by_human": mandate["authorized_by_user"]["user_id"],
            },
            {
                **verdict,
                "demo_session_id": mandate["demo_session_id"],
                "mandate_id": mandate["mandate_id"],
                "proposal_id": proposal["proposal_id"],
            },
        )
        saved = {
            **verdict,
            "audit_entry_hash_sha256": entry["entry_hash"],
            "prev_audit_hash_sha256": entry["prev_hash"],
        }
        save_document(db, "verdicts", key, saved)
        return saved

    def _check(self, mandate: dict, proposal: dict, tamper: bool) -> tuple[bool, list[str]]:
        constraints = mandate["constraints"]
        checked = mandate
        if tamper:
            checked = {**mandate, "constraints": {**constraints, "single_use": False}}
        verification = verify_mandate(checked, self._keyring)
        if not verification.valid:
            return False, [verification.reason]

        findings = []
        if mandate["status"] != "CONFIRMED" or not constraints["single_use"]:
            findings.append("Il mandato non è confermato per uso singolo.")
        if has_expired(mandate):
            findings.append("Il mandato è scaduto.")
        if proposal["agent_passport_id"] != mandate["agent_passport_id"]:
            findings.append("Agente privo di delega per il mandato.")
        merchant = MERCHANT_DIRECTORY.get(proposal["merchant_id"])
        if merchant is None or proposal["merchant_id"] not in constraints["allowed_merchant_ids"]:
            findings.append("merchant_id: esercente non autorizzato.")
        else:
            if proposal["target_iban"] != merchant["iban"]:
                findings.append("target_iban: IBAN diverso dal registro verificato.")
            if proposal["merchant_domain"] != merchant["domain"]:
                findings.append("merchant_domain: dominio assente dal registro verificato.")
        offer = CATALOG.get(proposal["offer_id"])
        if offer is None or any(proposal[field] != expected for field, expected in asdict(offer).items()):
            findings.append("offer_id: i dati della proposta non corrispondono al catalogo.")
        for field in ("origin", "destination", "travel_date", "quantity", "currency"):
            if proposal[field] != constraints[field]:
                findings.append(f"{field}: valore diverso da quello autorizzato.")
        if not 0 < Decimal(proposal["amount"]) <= Decimal(constraints["max_amount"]):
            findings.append("amount: importo fuori dal tetto autorizzato.")
        return True, findings

    def evaluate_and_pay(
        self, mandate_id: str, proposal_id: str, user_id: str, tamper_mandate_test: bool,
        demo_session_id: str,
    ) -> dict:
        with self._payment_lock:
            return self._evaluate(mandate_id, proposal_id, user_id, tamper_mandate_test, demo_session_id)

    def _evaluate(
        self, mandate_id: str, proposal_id: str, user_id: str, tamper: bool, demo_session_id: str,
    ) -> dict:
        with self._store.transaction() as db:
            mandate = get_mandate(db, mandate_id, user_id, demo_session_id)
            proposal = load_document(db, "proposals", proposal_id)
            if mandate is None or proposal is None or proposal["mandate_id"] != mandate_id:
                raise NotFound

            blocked_key = f"{mandate_id}:{proposal_id}:{tamper}"
            blocked = load_document(db, "verdicts", blocked_key)
            existing = blocked or load_document(db, "verdicts", mandate_id)
            if existing is not None:
                return {**existing, "idempotent_replay": True}

            signature_verified, findings = self._check(mandate, proposal, tamper)
            live = self._obp.mode == LIVE_OBP
            if live:
                balance = self._obp.get_balance()["balance"]["amount"]
            else:
                cents = demo_balance(db, mandate["demo_session_id"])
                balance = format_cents(cents)
            verdict = {
                "firewall_decision": "BLOCKED" if findings else "APPROVED",
                "payment_status": "NOT_SENT",
                "execution_mode": self._obp.mode,
                "signature_verified": signature_verified,
                "idempotent_replay": False,
                "risk_score": 100 if findings else 0,
                "reason": "Pagamento bloccato." if findings else "Mandato e offerta verificati.",
                "forensic_diff": "\n".join(findings),
                "balance_before": balance,
                "balance_after": balance,
                "obp_transaction_id": None,
            }
            if findings:
                return self._record(db, blocked_key, mandate, proposal, verdict)

            if not live:
                amount_cents = int(Decimal(proposal["amount"]) * 100)
                if amount_cents > cents:
                    verdict.update(payment_status="REJECTED_BY_BANK", reason="Saldo simulato insufficiente.")
                else:
                    set_demo_balance(db, mandate["demo_session_id"], cents - amount_cents)
                    verdict.update(
                        payment_status="COMPLETED",
                        reason="Pagamento simulato completato.",
                        balance_after=format_cents(cents - amount_cents),
                        obp_transaction_id=f"demo-tx-{uuid4().hex}",
                    )
                return self._record(db, mandate_id, mandate, proposal, verdict)

            merchant = MERCHANT_DIRECTORY[proposal["merchant_id"]]
            if not (merchant["bank_id"] and merchant["account_id"]):
                raise OBPError("Conto OBP del beneficiario non configurato.")
            payment_request = self._obp.prepare_payment()
            # L'esito provvisorio viene salvato prima del POST, anche in caso di riavvio.
            self._record(db, mandate_id, mandate, proposal, {
                **verdict,
                "payment_status": "PENDING_VERIFICATION",
                "reason": f"{PENDING_REASON} Saldo riportato: ultima lettura prima dell'invio.",
            })

        result = self._obp.make_payment(
            payment_request,
            to_bank_id=merchant["bank_id"],
            to_account_id=merchant["account_id"],
            amount=proposal["amount"],
            currency=proposal["currency"],
            description=f"IntentLock {mandate_id}",
        )
        verdict.update(
            payment_status=result.status,
            reason=result.reason,
            obp_transaction_id=result.transaction_id,
        )
        if result.status in ("COMPLETED", "PENDING_VERIFICATION"):
            try:
                verdict["balance_after"] = self._obp.get_balance()["balance"]["amount"]
            except (httpx.HTTPError, OBPError):
                verdict["reason"] += " Saldo dopo l'invio non disponibile. Riportato l'ultimo saldo verificato."
        with self._store.transaction() as db:
            return self._record(db, mandate_id, mandate, proposal, verdict)
