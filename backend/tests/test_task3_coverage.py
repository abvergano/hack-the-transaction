"""Copertura aggiuntiva del Task #3: casi gestiti dal codice ma non ancora testati.

Riusa gli helper di tests/test_flow.py per passare dagli stessi percorsi HTTP.
"""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import httpx
import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from security.firewall import MERCHANT_DIRECTORY
from tests import test_flow as base


@pytest.fixture(autouse=True)
def session_token(monkeypatch):
    monkeypatch.setenv("INTENTLOCK_SESSION_TOKEN", base.TOKEN["X-Session-Token"])


@pytest.fixture
def client(tmp_path):
    app = create_app(database=tmp_path / "test.sqlite3", obp=base.bank())
    with TestClient(app, headers=base.TOKEN) as test_client:
        yield test_client


def test_concurrent_double_click_in_simulated_mode_pays_once(client):
    """La demo gira in SIMULATED_FALLBACK: 8 clic simultanei, un solo addebito."""
    proposal = base.shop(client, base.create_mandate(client))
    with ThreadPoolExecutor(max_workers=8) as pool:
        verdicts = list(pool.map(lambda _: base.evaluate(client, proposal), range(8)))

    assert sum(not verdict["idempotent_replay"] for verdict in verdicts) == 1
    assert {verdict["payment_status"] for verdict in verdicts} == {"COMPLETED"}
    assert len({verdict["obp_transaction_id"] for verdict in verdicts}) == 1
    balance = client.get("/api/account/balance", params={"session_id": base.PREVIEW["session_id"]}).json()
    assert Decimal("1250.00") - Decimal(balance["balance"]["amount"]) == Decimal("65.00")


@pytest.mark.parametrize(("case", "expected"), [
    ("http_502", "PENDING_VERIFICATION"),
    ("http_429", "PENDING_VERIFICATION"),
    ("http_408", "PENDING_VERIFICATION"),
    ("initiated", "PENDING_VERIFICATION"),
    ("connect_error", "NOT_SENT"),
])
def test_more_live_payment_outcomes(monkeypatch, tmp_path, case, expected):
    monkeypatch.setitem(MERCHANT_DIRECTORY["MERCH_TRENITALIA"], "bank_id", "recipient-bank")
    monkeypatch.setitem(MERCHANT_DIRECTORY["MERCH_TRENITALIA"], "account_id", "recipient-account")
    payment_attempts = []

    def handle(request):
        if request.url.path == "/my/logins/direct":
            return httpx.Response(200, json={"token": "obp-test-token"})
        if request.method == "GET":
            return httpx.Response(200, json={"balance": {"amount": "1250.00", "currency": "EUR"}})
        payment_attempts.append(request)
        if case == "connect_error":
            raise httpx.ConnectError("connessione rifiutata", request=request)
        if case == "initiated":
            return httpx.Response(201, json={"status": "INITIATED", "id": "tr-1"})
        return httpx.Response(int(case.removeprefix("http_")), json={"message": case})

    with TestClient(create_app(database=tmp_path / "live.sqlite3", obp=base.bank(handle)),
                    headers=base.TOKEN) as api:
        proposal = base.shop(api, base.create_mandate(api))
        verdict = base.evaluate(api, proposal)

    assert len(payment_attempts) == 1  # nessun reinvio automatico
    assert verdict["firewall_decision"] == "APPROVED"
    assert verdict["execution_mode"] == "LIVE_OBP"
    assert verdict["payment_status"] == expected
    assert verdict["obp_transaction_id"] is None


def test_audit_history_records_who_authorized_what(client):
    """AGENTS.md: ogni transazione registra chi autorizza (umano vs agente AI)."""
    mandate = base.create_mandate(client)
    proposal = base.shop(client, mandate, "SPOOFED_IBAN")
    verdict = base.evaluate(client, proposal)

    entries = client.get("/api/audit/history").json()["entries"]
    by_event = {entry["event"]: entry for entry in entries}
    assert by_event["MANDATE_CONFIRMED"]["actor"] == {"type": "HUMAN", "user_id": "alevergano"}
    assert by_event["AGENT_PROPOSAL"]["actor"]["type"] == "AI_AGENT"
    decision = by_event["FIREWALL_DECISION"]
    assert decision["actor"] == {
        "type": "AI_AGENT",
        "agent_passport_id": mandate["agent_passport_id"],
        "authorized_by_human": "alevergano",
    }
    assert decision["data"]["firewall_decision"] == "BLOCKED"
    assert decision["data"]["mandate_id"] == mandate["mandate_id"]
    assert decision["entry_hash"] == verdict["audit_entry_hash_sha256"]
    assert all(entry["timestamp"] for entry in entries)
