"""Verifica end-to-end con banca simulata a livello di trasporto HTTP."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
from pathlib import Path
import sys
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from api.main import create_app
from obp.client import OBPClient
from security.firewall import MERCHANT_DIRECTORY
from security.keys import ServiceSigner
from security.mandate import MandateService

CONTRACTS = json.loads((BACKEND_DIR.parent / "shared/contracts.json").read_text(encoding="utf-8"))
PREVIEW = {**CONTRACTS["MandatePreviewRequest"], "user_prompt": "Compra un biglietto Milano–Roma"}


def open_session(client) -> dict:
    """POST /api/demo/new-session (pubblica) e adozione del token nel client."""
    response = client.post("/api/demo/new-session", json={}, headers={"X-Session-Token": ""})
    assert response.status_code == 200, response.text
    session = response.json()
    assert_contract("SessionCreateResponse", session)
    client.headers["X-Session-Token"] = session["session_token"]
    return session


def bank(handler=None) -> OBPClient:
    return OBPClient(
        host="https://obp.example",
        consumer_key="test-key",
        username="alevergano",
        password="test-password",
        bank_id="sender-bank",
        account_id="sender-account",
        demo_fallback=handler is None,
        transport=httpx.MockTransport(handler) if handler else None,
    )


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(database=tmp_path / "test.sqlite3", obp=bank())) as test_client:
        open_session(test_client)
        yield test_client


def assert_contract(name, payload):
    def assert_keys(template, value):
        assert value.keys() == template.keys()
        for key, child in template.items():
            if isinstance(child, dict):
                assert_keys(child, value[key])

    assert_keys(CONTRACTS[name], payload)


def post(client, route, payload):
    response = client.post(route, json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def create_mandate(client, **constraints):
    preview = post(client, "/api/mandate/preview", {**PREVIEW, **constraints})
    assert_contract("MandateObject", preview)
    assert preview["status"] == "PREVIEW"
    assert preview["service_signature_ed25519"] is None
    assert preview["authorized_by_user"]["confirmed_at"] is None

    mandate = post(client, "/api/mandate/confirm", {"mandate_id": preview["mandate_id"], "confirmed_by_user": True})
    assert_contract("MandateObject", mandate)
    assert mandate["constraints"] == preview["constraints"]
    assert mandate["status"] == "CONFIRMED"
    assert mandate["service_signature_ed25519"]
    assert mandate["authorized_by_user"]["confirmed_at"]
    return mandate


def shop(client, mandate, scenario="CLEAN_ROMA"):
    proposal = post(client, "/api/agent/shop", {"mandate_id": mandate["mandate_id"], "scenario": scenario})
    assert_contract("ProposedTransaction", proposal)
    assert proposal["agent_passport_id"] == mandate["agent_passport_id"]
    assert proposal["simulated_environment"] is True
    return proposal


def evaluate(client, proposal, *, tamper=False):
    verdict = post(client, "/api/firewall/evaluate-and-pay", {
        "mandate_id": proposal["mandate_id"],
        "proposal_id": proposal["proposal_id"],
        "tamper_mandate_test": tamper,
    })
    assert_contract("FirewallVerdict", verdict)
    return verdict


def test_routes_require_session_token(client):
    with TestClient(create_app(database=client.app.state.store.path, obp=bank())) as anonymous:
        assert anonymous.get("/health").status_code == 200
        assert anonymous.get("/api/account/balance").status_code == 401
        assert anonymous.get("/api/audit/history", headers={"X-Session-Token": "wrong"}).status_code == 401
        assert anonymous.post("/api/mandate/preview", json=PREVIEW).status_code == 401
        # Unica rotta /api pubblica: apre la sessione senza token, con body {} o assente.
        assert anonymous.post("/api/demo/new-session", json={}).status_code == 200
        assert anonymous.post("/api/demo/new-session").status_code == 200


def test_preview_required_and_proposal_bound_to_mandate(client):
    preview = post(client, "/api/mandate/preview", PREVIEW)
    assert client.post("/api/agent/shop", json={
        "mandate_id": preview["mandate_id"], "scenario": "CLEAN_ROMA",
    }).status_code == 409
    proposal = shop(client, create_mandate(client))
    other = create_mandate(client)
    assert client.post("/api/firewall/evaluate-and-pay", json={
        "mandate_id": other["mandate_id"], "proposal_id": proposal["proposal_id"],
    }).status_code == 404


def test_approved_purchase_and_persistent_idempotency(client):
    mandate = create_mandate(client)
    proposal = shop(client, mandate)
    verdict = evaluate(client, proposal)
    assert verdict["firewall_decision"] == "APPROVED"
    assert verdict["payment_status"] == "COMPLETED"
    assert verdict["execution_mode"] == "SIMULATED_FALLBACK"
    assert verdict["signature_verified"]
    assert not verdict["idempotent_replay"]
    assert Decimal(verdict["balance_before"]) - Decimal(verdict["balance_after"]) == Decimal("65.00")
    assert verdict["obp_transaction_id"]

    token = {"X-Session-Token": client.headers["X-Session-Token"]}
    with TestClient(create_app(database=client.app.state.store.path, obp=bank()), headers=token) as restarted:
        assert evaluate(restarted, proposal) == {**verdict, "idempotent_replay": True}
        balance = restarted.get("/api/account/balance").json()
        assert balance["balance"]["amount"] == verdict["balance_after"]


@pytest.mark.parametrize(("scenario", "tamper", "finding"), [
    ("WRONG_ROUTE_NAPOLI", False, "destination"),
    ("SPOOFED_IBAN", False, "target_iban"),
    ("UNVERIFIED_MIRROR", False, "merchant_domain"),
    ("CLEAN_ROMA", True, "SHA-256"),
])
def test_blocked_scenarios(client, scenario, tamper, finding):
    proposal = shop(client, create_mandate(client), scenario)
    verdict = evaluate(client, proposal, tamper=tamper)
    assert verdict["firewall_decision"] == "BLOCKED"
    assert verdict["payment_status"] == "NOT_SENT"
    assert verdict["signature_verified"] is not tamper
    assert finding in verdict["forensic_diff"]
    assert verdict["balance_before"] == verdict["balance_after"]
    assert verdict["obp_transaction_id"] is None
    assert evaluate(client, proposal, tamper=tamper) == {**verdict, "idempotent_replay": True}
    if tamper:
        assert evaluate(client, proposal)["payment_status"] == "COMPLETED"


@pytest.mark.parametrize(("changes", "finding"), [
    ({"quantity": 2}, "quantity"),
    ({"travel_date": "2026-12-11"}, "travel_date"),
    ({"max_amount": "64.99"}, "amount"),
])
def test_structured_constraints(client, changes, finding):
    mandate = create_mandate(client, **changes)
    verdict = evaluate(client, shop(client, mandate))
    assert verdict["firewall_decision"] == "BLOCKED"
    assert finding in verdict["forensic_diff"]


def test_expired_mandate_blocks_existing_proposal(client):
    proposal = shop(client, create_mandate(client))
    future = datetime.now(timezone.utc) + timedelta(minutes=16)
    with patch("security.mandate.datetime", wraps=datetime) as clock:
        clock.now.return_value = future
        verdict = evaluate(client, proposal)
    assert verdict["payment_status"] == "NOT_SENT"
    assert "expired" in verdict["forensic_diff"]


def test_new_session_preserves_chain_and_resets_balance(client):
    mandate = create_mandate(client)
    proposal = shop(client, mandate)
    evaluate(client, proposal)
    old = client.get("/api/audit/history").json()["entries"]
    new_session = open_session(client)
    assert new_session["demo_session_id"] != mandate["demo_session_id"]
    assert new_session["balance"] == "1250.00"
    # La nuova sessione vede solo le proprie voci, ma la catena prosegue da quella precedente.
    entries = client.get("/api/audit/history").json()["entries"]
    assert [entry["event"] for entry in entries] == ["DEMO_SESSION_STARTED"]
    assert entries[0]["prev_hash"] == old[-1]["entry_hash"]
    assert client.get("/health").json()["audit_chain_valid"]
    assert client.get("/api/account/balance").json()["balance"]["amount"] == "1250.00"
    assert client.post("/api/firewall/evaluate-and-pay", json={
        "mandate_id": mandate["mandate_id"], "proposal_id": proposal["proposal_id"],
    }).status_code == 409


@pytest.mark.parametrize(("case", "expected"), [
    ("403", "REJECTED_BY_BANK"),
    ("read_timeout", "PENDING_VERIFICATION"),
    ("ambiguous_json", "PENDING_VERIFICATION"),
    ("completed", "COMPLETED"),
    ("rejected_json", "REJECTED_BY_BANK"),
])
def test_live_payment_outcomes_without_fallback(monkeypatch, tmp_path, case, expected):
    monkeypatch.setitem(MERCHANT_DIRECTORY["MERCH_TRENITALIA"], "bank_id", "recipient-bank")
    monkeypatch.setitem(MERCHANT_DIRECTORY["MERCH_TRENITALIA"], "account_id", "recipient-account")
    payment_calls = []

    def handle(request):
        if request.url.path == "/my/logins/direct":
            return httpx.Response(200, json={"token": "obp-test-token"})
        if request.method == "GET":
            amount = "1185.00" if case == "completed" and payment_calls else "1250.00"
            return httpx.Response(200, json={"balance": {"amount": amount, "currency": "EUR"}})
        payment_calls.append(json.loads(request.content))
        if case == "403":
            return httpx.Response(403, json={"message": "Forbidden"})
        if case == "read_timeout":
            raise httpx.ReadTimeout("post-send timeout", request=request)
        if case == "ambiguous_json":
            return httpx.Response(200, json={"status": "COMPLETED", "id": "request-id"})
        if case == "rejected_json":
            return httpx.Response(200, json={"status": "REJECTED"})
        return httpx.Response(201, json={"status": "COMPLETED", "transaction_ids": ["obp-tx"]})

    path = tmp_path / "live.sqlite3"
    with TestClient(create_app(database=path, obp=bank(handle))) as api:
        open_session(api)
        proposal = shop(api, create_mandate(api))
        with ThreadPoolExecutor(max_workers=2) as pool:
            verdicts = list(pool.map(lambda _: evaluate(api, proposal), range(2)))
        assert len(payment_calls) == 1
        assert payment_calls[0]["value"] == {"amount": "65.00", "currency": "EUR"}
        assert {verdict["idempotent_replay"] for verdict in verdicts} == {True, False}
        first = next(verdict for verdict in verdicts if not verdict["idempotent_replay"])
        assert first["firewall_decision"] == "APPROVED"
        assert first["execution_mode"] == "LIVE_OBP"
        assert first["payment_status"] == expected
        assert first["obp_transaction_id"] == ("obp-tx" if expected == "COMPLETED" else None)
        assert all(verdict["payment_status"] == expected for verdict in verdicts)
        assert first["balance_after"] == ("1185.00" if expected == "COMPLETED" else "1250.00")

    with TestClient(create_app(database=path, obp=bank(handle)), headers=dict(api.headers)) as restarted:
        assert evaluate(restarted, proposal) == {**first, "idempotent_replay": True}
        assert len(payment_calls) == 1


def test_upstream_balance_http_error_is_not_simulated(tmp_path):
    balance_reads = []

    def handle(request):
        if request.url.path == "/my/logins/direct":
            return httpx.Response(200, json={"token": "obp-test-token"})
        balance_reads.append(request)
        if len(balance_reads) == 1:  # lettura del saldo all'apertura della sessione
            return httpx.Response(200, json={"balance": {"amount": "1250.00", "currency": "EUR"}})
        return httpx.Response(403, json={"message": "Forbidden"})

    with TestClient(create_app(database=tmp_path / "live.sqlite3", obp=bank(handle))) as client:
        assert open_session(client)["execution_mode"] == "LIVE_OBP"
        response = client.get("/api/account/balance")
        assert response.status_code == 502
        assert "403" in response.json()["detail"]
        # Anche l'apertura di una sessione non maschera l'errore OBP con un saldo simulato.
        failed = client.post("/api/demo/new-session", json={})
        assert failed.status_code == 502
        assert "403" in failed.json()["detail"]
