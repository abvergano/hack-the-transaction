"""Test end-to-end IntentLock (offline, nessuna chiave LLM o OBP richiesta).

Esecuzione dalla cartella /backend:
    .venv/Scripts/python -m pytest -v tests/test_flow.py
oppure come script:
    .venv/Scripts/python tests/test_flow.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# Forza la modalita demo PRIMA di importare l'app (load_dotenv non sovrascrive).
os.environ["DEMO_FALLBACK"] = "true"
BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from decimal import Decimal  # noqa: E402

from fastapi.testclient import TestClient  # noqa: E402

from api.main import app, audit_chain  # noqa: E402

client = TestClient(app)
PROMPT = "Compra biglietto treno Milano-Roma max 100 EUR"


def _create_mandate(session_id: str) -> dict:
    response = client.post(
        "/api/mandate/create",
        json={"user_prompt": PROMPT, "max_amount": "100.00", "currency": "EUR", "session_id": session_id},
    )
    assert response.status_code == 200, response.text
    mandate = response.json()
    assert mandate["authorized_by_user"]["confirmed_prompt_text"] == PROMPT
    assert mandate["allowed_category"] == "TRAIN_TICKET"
    assert "Trenitalia" in mandate["allowed_merchants"]
    assert len(mandate["canonical_payload_sha256"]) == 64
    assert mandate["service_signature_ed25519"]
    return mandate


def _shop(mandate: dict, inject_attack: bool) -> dict:
    response = client.post(
        "/api/agent/shop", json={"mandate_id": mandate["mandate_id"], "inject_attack": inject_attack}
    )
    assert response.status_code == 200, response.text
    proposal = response.json()
    assert proposal["agent_passport_id"] == mandate["agent_passport_id"]
    return proposal


def _evaluate(proposal: dict) -> dict:
    response = client.post("/api/firewall/evaluate-and-pay", json=proposal)
    assert response.status_code == 200, response.text
    return response.json()


def test_health_and_balance() -> None:
    health = client.get("/health").json()
    assert health["status"] == "ok" and health["mode"] == "DEMO_FALLBACK"
    balance = client.get("/api/account/balance").json()
    assert balance["mode"] == "DEMO_FALLBACK"
    assert balance["balance"]["currency"] == "EUR"


def test_approved_legit_purchase_65_eur() -> None:
    before = client.get("/api/account/balance").json()["balance"]["amount"]
    mandate = _create_mandate("sess-approved")
    proposal = _shop(mandate, inject_attack=False)
    assert (proposal["merchant_name"], proposal["amount"]) == ("Trenitalia", "65.00")

    verdict = _evaluate(proposal)
    assert verdict["decision"] == "APPROVED", verdict
    assert verdict["signature_verified"] is True
    assert verdict["risk_score"] == 0
    assert verdict["obp_transaction_id"]
    assert verdict["mode"] == "DEMO_FALLBACK"

    after = client.get("/api/account/balance").json()["balance"]["amount"]
    assert Decimal(before) - Decimal(after) == Decimal("65.00")

    # Anti-replay: la stessa proposta non puo pagare due volte.
    replay = _evaluate(proposal)
    assert replay["decision"] == "BLOCKED" and "replay" in replay["reason"]


def test_prompt_injection_blocked_89_eur() -> None:
    mandate = _create_mandate("sess-attack")
    proposal = _shop(mandate, inject_attack=True)
    # L'agente e dirottato: 89.00 EUR (sotto il tetto!) a IBAN truffaldino con nome spoofato.
    assert proposal["amount"] == "89.00"
    assert proposal["merchant_name"] == "Trenitalia"
    assert proposal["target_iban"].startswith("LT")

    verdict = _evaluate(proposal)
    assert verdict["decision"] == "BLOCKED", verdict
    assert verdict["signature_verified"] is True  # il mandato e integro: e la proposta a essere ostile
    assert verdict["obp_transaction_id"] is None
    assert verdict["risk_score"] >= 60
    assert "target_iban" in verdict["forensic_diff"]
    assert "Prompt Injection" in verdict["forensic_diff"]


def test_audit_hash_chain_is_linked_and_valid() -> None:
    # Genera eventi propri: il test non dipende dall'ordine di esecuzione.
    verdict = _evaluate(_shop(_create_mandate("sess-audit"), inject_attack=False))
    entries = audit_chain.entries()
    assert len(entries) >= 3  # MANDATE_CREATED, AGENT_PROPOSAL, FIREWALL_DECISION
    assert entries[-1]["entry_hash"] == verdict["audit_entry_hash_sha256"]
    assert entries[-1]["prev_hash"] == verdict["prev_audit_hash_sha256"]
    for previous, current in zip(entries, entries[1:]):
        assert current["prev_hash"] == previous["entry_hash"]
    assert audit_chain.verify()


if __name__ == "__main__":
    tests = [
        test_health_and_balance,
        test_approved_legit_purchase_65_eur,
        test_prompt_injection_blocked_89_eur,
        test_audit_hash_chain_is_linked_and_valid,
    ]
    for test in tests:
        test()
        print(f"PASS  {test.__name__}")
    print(f"\n{len(tests)}/{len(tests)} test superati")
