"""Sprint 4: stati OBP live espliciti (DEMO_FALLBACK=false) e nessun segreto in uscita."""

import json
import logging
import os

import httpx
import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from obp.client import OBPClient
from security.firewall import MERCHANT_DIRECTORY
from tests.test_flow import bank, create_mandate, evaluate, open_session, shop

TOKEN = "obp-test-token"
BALANCE = {"balance": {"amount": "1250.00", "currency": "EUR"}}


@pytest.fixture(autouse=True)
def merchant_account(monkeypatch):
    monkeypatch.setitem(MERCHANT_DIRECTORY["MERCH_TRENITALIA"], "bank_id", "recipient-bank")
    monkeypatch.setitem(MERCHANT_DIRECTORY["MERCH_TRENITALIA"], "account_id", "recipient-account")


def live_bank(payment, calls):
    """Banca finta: login e saldo sempre validi, il POST di pagamento risponde `payment`."""
    def handle(request):
        if request.url.path == "/my/logins/direct":
            return httpx.Response(200, json={"token": TOKEN})
        if request.method == "GET":
            assert request.url.path == "/obp/v5.1.0/banks/sender-bank/accounts/sender-account/owner/account"
            return httpx.Response(200, json=BALANCE)
        calls.append(request)
        return payment
    return bank(handle)


@pytest.mark.parametrize(("payment", "expected", "in_reason"), [
    (httpx.Response(201, json={
        "id": "tr-123", "status": "INITIATED", "transaction_ids": [""], "challenge": {"id": "ch-1"},
    }), "PENDING_VERIFICATION", ["SANDBOX_TAN", "tr-123"]),
    (httpx.Response(201, json={"id": "tr-9", "status": "INITIATED", "challenges": [{"id": "ch-1"}]}),
     "PENDING_VERIFICATION", ["SANDBOX_TAN"]),
    (httpx.Response(401, json={"message": "OBP-20001: User not logged in."}),
     "REJECTED_BY_BANK", ["401", "OBP-20001", "DirectLogin"]),
    (httpx.Response(400, json={"message": "OBP-40001: Insufficient funds."}),
     "REJECTED_BY_BANK", ["400", "OBP-40001"]),
    (httpx.Response(500, text="<html>boom</html>"), "PENDING_VERIFICATION", ["500"]),
    (httpx.Response(429), "REJECTED_BY_BANK", ["429"]),
    (httpx.Response(408), "PENDING_VERIFICATION", ["408"]),
    (httpx.Response(307, json={"status": "COMPLETED", "transaction_ids": ["obp-tx"]}),
     "PENDING_VERIFICATION", ["307"]),
])
def test_live_payment_states_are_explicit(tmp_path, payment, expected, in_reason):
    calls = []
    with TestClient(create_app(database=tmp_path / "live.sqlite3", obp=live_bank(payment, calls))) as api:
        open_session(api)
        proposal = shop(api, create_mandate(api))
        verdict = evaluate(api, proposal)
        assert verdict["firewall_decision"] == "APPROVED"
        assert verdict["execution_mode"] == "LIVE_OBP"
        assert verdict["payment_status"] == expected
        assert verdict["obp_transaction_id"] is None
        for fragment in in_reason:
            assert fragment in verdict["reason"]
        # Nessun secondo invio: il replay restituisce l'esito salvato.
        assert evaluate(api, proposal) == {**verdict, "idempotent_replay": True}
        assert len(calls) == 1


def test_payment_targets_configured_merchant_account(tmp_path):
    calls = []
    completed = httpx.Response(201, json={"status": "COMPLETED", "transaction_ids": ["obp-tx"]})
    with TestClient(create_app(database=tmp_path / "live.sqlite3", obp=live_bank(completed, calls))) as api:
        open_session(api)
        verdict = evaluate(api, shop(api, create_mandate(api)))
    assert (verdict["payment_status"], verdict["execution_mode"]) == ("COMPLETED", "LIVE_OBP")
    assert calls[0].url.path == (
        "/obp/v5.1.0/banks/sender-bank/accounts/sender-account/owner"
        "/transaction-request-types/SANDBOX_TAN/transaction-requests"
    )
    body = json.loads(calls[0].content)
    assert body["to"] == {"bank_id": "recipient-bank", "account_id": "recipient-account"}
    assert body["value"] == {"currency": "EUR", "amount": "65.00"}


def test_missing_merchant_account_is_a_structured_error_before_sending(tmp_path, monkeypatch):
    monkeypatch.setitem(MERCHANT_DIRECTORY["MERCH_TRENITALIA"], "account_id", "")
    calls = []
    with TestClient(create_app(database=tmp_path / "live.sqlite3", obp=live_bank(None, calls))) as api:
        open_session(api)
        proposal = shop(api, create_mandate(api))
        response = api.post("/api/firewall/evaluate-and-pay", json={
            "mandate_id": proposal["mandate_id"], "proposal_id": proposal["proposal_id"],
        })
    assert response.status_code == 502
    assert "Beneficiary" in response.json()["detail"]
    assert calls == []


def test_expired_token_is_refreshed_once_then_reported(tmp_path):
    state = {"valid": "token-1", "logins": 0, "login_ok": True}
    calls = []

    def handle(request):
        if request.url.path == "/my/logins/direct":
            state["logins"] += 1
            if not state["login_ok"]:
                return httpx.Response(401, json={"message": "OBP-20004: Invalid login credentials."})
            state["valid"] = f"token-{state['logins']}"
            return httpx.Response(200, json={"token": state["valid"]})
        if request.headers["Authorization"] != f'DirectLogin token="{state["valid"]}"':
            return httpx.Response(401, json={"message": "OBP-20001: User not logged in."})
        if request.method == "GET":
            return httpx.Response(200, json=BALANCE)
        calls.append(request)
        return httpx.Response(201, json={"status": "COMPLETED", "transaction_ids": ["obp-tx"]})

    with TestClient(create_app(database=tmp_path / "live.sqlite3", obp=bank(handle))) as api:
        open_session(api)
        proposal = shop(api, create_mandate(api))

        # Token scaduto lato OBP e nuovo login rifiutato: errore strutturato, nulla inviato.
        state["valid"], state["login_ok"] = "revoked", False
        for route in ("/api/account/balance", "/api/demo/new-session"):
            failed = api.request("GET" if "balance" in route else "POST", route)
            assert failed.status_code == 502
            assert "401" in failed.json()["detail"] and "DirectLogin" in failed.json()["detail"]
        failed = api.post("/api/firewall/evaluate-and-pay", json={
            "mandate_id": proposal["mandate_id"], "proposal_id": proposal["proposal_id"],
        })
        assert failed.status_code == 502 and "DirectLogin" in failed.json()["detail"]
        assert calls == []

        # Il login torna a funzionare: il token si rinnova da solo e il mandato è ancora usabile.
        state["login_ok"] = True
        verdict = evaluate(api, proposal)
        assert verdict["payment_status"] == "COMPLETED"
        assert not verdict["idempotent_replay"]
        assert len(calls) == 1


@pytest.mark.parametrize(("payment", "expected"), [
    (httpx.Response(400, json={"message": f"OBP-50000: {TOKEN} test-password test-key"}),
     "REJECTED_BY_BANK"),
    (httpx.Response(400, json={"message": "OBP-50000: " + "x" * 182 + TOKEN}),
     "REJECTED_BY_BANK"),
    (httpx.Response(201, json={"status": "INITIATED", "id": TOKEN, "challenge": {"id": "ch"}}),
     "PENDING_VERIFICATION"),
    (httpx.Response(201, json={"status": "COMPLETED", "transaction_ids": [TOKEN]}),
     "PENDING_VERIFICATION"),
])
def test_no_secret_reaches_responses_logs_or_sqlite(tmp_path, caplog, payment, expected):
    caplog.set_level(logging.DEBUG)
    bodies = []

    def handle(request):
        if request.url.path == "/my/logins/direct":
            return httpx.Response(200, json={"token": TOKEN})
        if request.method == "GET":
            return httpx.Response(200, json=BALANCE)
        return payment

    path = tmp_path / "live.sqlite3"
    with TestClient(create_app(database=path, obp=bank(handle))) as api:
        bodies.append(api.post("/api/demo/new-session", json={}).text)
        open_session(api)
        proposal = shop(api, create_mandate(api))
        verdict = evaluate(api, proposal)
        assert verdict["payment_status"] == expected
        assert verdict["obp_transaction_id"] is None
        if expected == "REJECTED_BY_BANK":
            assert "OBP-50000" in verdict["reason"]
        bodies += [json.dumps(verdict), api.get("/api/audit/history").text, api.get("/health").text,
                   api.get("/api/account/balance").text]

    private_key = (tmp_path / ".ed25519_key.b64").read_text(encoding="ascii").strip()
    session_token = api.headers["X-Session-Token"]
    database = b"".join(p.read_bytes() for p in tmp_path.glob("live.sqlite3*")).decode("latin-1")
    for secret in (TOKEN, TOKEN[:5], "test-password", "test-key", private_key):
        assert secret not in database
        assert secret not in caplog.text
        assert all(secret not in body for body in bodies)
    assert session_token not in database and session_token not in caplog.text


@pytest.mark.parametrize(("flag", "mode"), [("true", "SIMULATED_FALLBACK"), ("false", "LIVE_OBP"), ("", "LIVE_OBP")])
def test_mode_is_decided_by_demo_fallback_flag(monkeypatch, flag, mode):
    monkeypatch.setenv("DEMO_FALLBACK", flag)
    client = OBPClient.from_env()
    try:
        assert client.mode == mode
    finally:
        client.close()


def test_demo_fallback_true_never_contacts_obp(tmp_path, monkeypatch):
    monkeypatch.setenv("DEMO_FALLBACK", "true")
    for name in [key for key in os.environ if key.startswith("OBP_")]:
        monkeypatch.delenv(name)
    monkeypatch.setenv("OBP_API_HOST", "http://127.0.0.1:9")  # porta chiusa: ogni chiamata fallirebbe
    with TestClient(create_app(database=tmp_path / "demo.sqlite3", obp=OBPClient.from_env())) as api:
        open_session(api)
        verdict = evaluate(api, shop(api, create_mandate(api)))
    assert (verdict["payment_status"], verdict["execution_mode"]) == ("COMPLETED", "SIMULATED_FALLBACK")


def test_live_obp_calls_run_outside_the_db_transaction(tmp_path):
    """Durante le chiamate a OBP il DB resta scrivibile: nessun BEGIN IMMEDIATE aperto."""
    import sqlite3

    database, locked = tmp_path / "live.sqlite3", []

    def handle(request):
        if request.url.path == "/my/logins/direct":
            return httpx.Response(200, json={"token": TOKEN})
        probe = sqlite3.connect(database, timeout=0.1)
        try:
            probe.execute("BEGIN IMMEDIATE")
            probe.rollback()
        except sqlite3.OperationalError:
            locked.append(f"{request.method} {request.url.path}")
        finally:
            probe.close()
        if request.method == "GET":
            return httpx.Response(200, json=BALANCE)
        return httpx.Response(201, json={"status": "COMPLETED", "transaction_ids": ["tx-1"]})

    with TestClient(create_app(database=database, obp=bank(handle))) as api:
        open_session(api)
        verdict = evaluate(api, shop(api, create_mandate(api)))
        assert verdict["payment_status"] == "COMPLETED"
    assert locked == []
