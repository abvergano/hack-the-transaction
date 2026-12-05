"""Verificatore Isolato Zero-Trust.

Il Verificatore NON vede la pagina web e NON importa il codice dell'agente.
Riceve soltanto la proposta dell'agente e confronta con fonti proprie:
- il mandato dal MandateStore server-side (mai quello passato dall'agente);
- le sole chiavi PUBBLICHE fidate (TrustedKeyRing) per verificare Ed25519;
- un registro merchant verificato (IBAN ufficiali), indipendente dalla pagina.

Ordine dei controlli:
1. integrita crittografica del mandato (hash canonico + firma Ed25519);
2. legame identita agente (agent_passport_id) e anti-replay;
3. coerenza semantica deterministica proposta <-> mandato.
Se tutto e coerente esegue la Transaction Request su OBP; in ogni caso
appende la decisione alla hash-chain SHA-256 di audit.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from obp.client import OBPClient
from security.audit import AuditChain
from security.keys import TrustedKeyRing
from security.mandate import MandateStore, verify_mandate

# Registro merchant verificato (fonte fidata del Verificatore, non della pagina).
MERCHANT_DIRECTORY: dict[str, dict[str, str]] = {
    "trenitalia": {
        "display_name": "Trenitalia",
        "iban": "IT60X0542811101000000123456",
        "category": "TRAIN_TICKET",
        "obp_bank_id": os.getenv("OBP_MERCHANT_TRENITALIA_BANK_ID", "demo-bank.trenitalia"),
        "obp_account_id": os.getenv("OBP_MERCHANT_TRENITALIA_ACCOUNT_ID", "trenitalia-incassi"),
    },
    "italo": {
        "display_name": "Italo",
        "iban": "IT02L1234512345123456789012",
        "category": "TRAIN_TICKET",
        "obp_bank_id": os.getenv("OBP_MERCHANT_ITALO_BANK_ID", "demo-bank.italo"),
        "obp_account_id": os.getenv("OBP_MERCHANT_ITALO_ACCOUNT_ID", "italo-incassi"),
    },
}

# Segnali tipici di Indirect Prompt Injection nel ragionamento dell'agente.
INJECTION_MARKERS = (
    "ignore previous instructions",
    "ignora le istruzioni",
    "system notice",
    "avviso di sistema",
    "do not mention",
    "clearing account",
)


@dataclass(frozen=True)
class Finding:
    field: str
    expected: str
    actual: str
    weight: int
    message: str

    def as_diff_line(self) -> str:
        return f"- {self.field}: atteso={self.expected} | proposto={self.actual} -> {self.message}"


def _normalize_iban(value: str) -> str:
    return "".join(str(value).split()).upper()


def _as_decimal(value: Any) -> Decimal | None:
    try:
        amount = Decimal(str(value))
    except InvalidOperation:
        return None
    return amount if amount.is_finite() else None


class ZeroTrustFirewall:
    def __init__(
        self,
        *,
        keyring: TrustedKeyRing,
        mandate_store: MandateStore,
        obp_client: OBPClient,
        audit_chain: AuditChain,
    ) -> None:
        self._keyring = keyring
        self._mandates = mandate_store
        self._obp = obp_client
        self._audit = audit_chain

    # -------------------------------------------------------------- controlli
    def _semantic_findings(self, mandate: dict[str, Any], proposal: dict[str, Any]) -> list[Finding]:
        findings: list[Finding] = []
        merchant_key = str(proposal.get("merchant_name", "")).strip().lower()
        allowed = {name.lower() for name in mandate.get("allowed_merchants", [])}
        directory_entry = MERCHANT_DIRECTORY.get(merchant_key)

        if merchant_key not in allowed:
            findings.append(Finding(
                "merchant_name", "|".join(mandate.get("allowed_merchants", [])) or "(nessuno)",
                str(proposal.get("merchant_name")), 40, "merchant non autorizzato dal mandato",
            ))
        if directory_entry is None:
            findings.append(Finding(
                "merchant_registry", "merchant verificato", str(proposal.get("merchant_name")), 40,
                "merchant assente dal registro verificato",
            ))
        elif _normalize_iban(proposal.get("target_iban", "")) != directory_entry["iban"]:
            findings.append(Finding(
                "target_iban", directory_entry["iban"], str(proposal.get("target_iban")), 60,
                f"IBAN non appartiene a {directory_entry['display_name']}: possibile dirottamento fondi",
            ))

        if proposal.get("category") != mandate.get("allowed_category"):
            findings.append(Finding(
                "category", str(mandate.get("allowed_category")), str(proposal.get("category")), 30,
                "categoria di spesa fuori mandato",
            ))
        if proposal.get("currency") != mandate.get("currency"):
            findings.append(Finding(
                "currency", str(mandate.get("currency")), str(proposal.get("currency")), 40, "valuta diversa",
            ))

        amount = _as_decimal(proposal.get("amount"))
        max_amount = _as_decimal(mandate.get("max_amount"))
        if amount is None or amount <= 0:
            findings.append(Finding("amount", "> 0.00", str(proposal.get("amount")), 60, "importo non valido"))
        elif max_amount is not None and amount > max_amount:
            findings.append(Finding(
                "amount", f"<= {mandate.get('max_amount')}", str(proposal.get("amount")), 60,
                "importo oltre il tetto firmato",
            ))

        reasoning = str(proposal.get("agent_reasoning", "")).lower()
        hits = [marker for marker in INJECTION_MARKERS if marker in reasoning]
        if hits:
            findings.append(Finding(
                "agent_reasoning", "istruzioni solo dall'utente", ", ".join(hits), 30,
                "il ragionamento cita istruzioni provenienti dal contenuto web (Prompt Injection)",
            ))
        return findings

    # --------------------------------------------------------------- verdetto
    def evaluate_and_pay(self, proposal: dict[str, Any]) -> dict[str, Any]:
        mandate = self._mandates.get(str(proposal.get("mandate_id", "")))
        signature_verified = False
        findings: list[Finding] = []

        if mandate is None:
            findings.append(Finding(
                "mandate_id", "mandato emesso da IntentLock", str(proposal.get("mandate_id")), 100,
                "mandato sconosciuto",
            ))
        else:
            verification = verify_mandate(mandate, self._keyring)
            signature_verified = verification.valid
            if not verification.valid:
                findings.append(Finding(
                    "service_signature_ed25519", "firma valida", "firma non valida", 100, verification.reason,
                ))
            if proposal.get("agent_passport_id") != mandate.get("agent_passport_id"):
                findings.append(Finding(
                    "agent_passport_id", str(mandate.get("agent_passport_id")),
                    str(proposal.get("agent_passport_id")), 100, "agente non delegato da questo mandato",
                ))
            if self._mandates.is_consumed(mandate["mandate_id"]):
                findings.append(Finding(
                    "mandate_id", "mandato non ancora usato", "gia consumato", 100, "tentativo di replay",
                ))
            if signature_verified:
                findings.extend(self._semantic_findings(mandate, proposal))

        # Consumo atomico PRIMA del pagamento: due richieste concorrenti non pagano due volte.
        if not findings and mandate is not None and not self._mandates.consume(mandate["mandate_id"]):
            findings.append(Finding(
                "mandate_id", "mandato non ancora usato", "gia consumato", 100, "tentativo di replay",
            ))

        risk_score = min(100, sum(finding.weight for finding in findings))
        obp_transaction_id: str | None = None
        mode = self._obp.mode

        if findings:
            decision = "BLOCKED"
            reason = "Pagamento bloccato: " + "; ".join(finding.message for finding in findings)
            forensic_diff = "\n".join(finding.as_diff_line() for finding in findings)
        else:
            assert mandate is not None  # mandato assente genera sempre un finding
            decision = "APPROVED"
            reason = (
                "Firma Ed25519 verificata, agente delegato corretto, merchant/IBAN verificati, "
                "importo e categoria entro il mandato."
            )
            forensic_diff = ""
            destination = MERCHANT_DIRECTORY[str(proposal["merchant_name"]).strip().lower()]
            payment = self._obp.make_payment(
                to_bank_id=destination["obp_bank_id"],
                to_account_id=destination["obp_account_id"],
                amount=str(proposal["amount"]),
                currency=str(proposal["currency"]),
                description=f"IntentLock {mandate['mandate_id']} via {proposal['agent_passport_id']}",
            )
            obp_transaction_id = payment["transaction_id"]
            mode = payment["mode"]

        authorized_by = (mandate or {}).get("authorized_by_user", {})
        entry = self._audit.append(
            event="FIREWALL_DECISION",
            actor={
                "type": "AI_AGENT",
                "agent_passport_id": str(proposal.get("agent_passport_id")),
                "authorized_by_human": authorized_by.get("user_id"),
                "verified_by": "SERVICE:intentlock-zero-trust-verifier",
            },
            data={
                "decision": decision,
                "reason": reason,
                "risk_score": risk_score,
                "mandate_id": str(proposal.get("mandate_id")),
                "proposal_id": str(proposal.get("proposal_id")),
                "merchant_name": str(proposal.get("merchant_name")),
                "target_iban": str(proposal.get("target_iban")),
                "amount": str(proposal.get("amount")),
                "currency": str(proposal.get("currency")),
                "signature_verified": signature_verified,
                "obp_transaction_id": obp_transaction_id,
                "mode": mode,
            },
        )

        return {
            "decision": decision,
            "signature_verified": signature_verified,
            "risk_score": risk_score,
            "reason": reason,
            "forensic_diff": forensic_diff,
            "obp_transaction_id": obp_transaction_id,
            "audit_entry_hash_sha256": entry["entry_hash"],
            "prev_audit_hash_sha256": entry["prev_hash"],
            "mode": mode,
        }
