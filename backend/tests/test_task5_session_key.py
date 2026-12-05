"""Task #5: sessione pubblica con token, contratti preview/confirm, chiave Ed25519 persistente."""

import base64
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from security.keys import ServiceSigner, _load_or_create_key_file
from tests.test_flow import PREVIEW, assert_contract, bank, create_mandate, evaluate, open_session, shop


@pytest.fixture
def app_factory(tmp_path):
    """Crea app sullo stesso DB: due chiamate simulano un riavvio di uvicorn."""
    database = tmp_path / "task5.sqlite3"
    return lambda: create_app(database=database, obp=bank())


# --------------------------------------------------------------- 1. new-session pubblica
@pytest.mark.parametrize("body", [{}, None, {"label": "demo giuria"}])
def test_new_session_is_public_and_matches_contract(app_factory, body):
    with TestClient(app_factory()) as anonymous:
        kwargs = {} if body is None else {"json": body}
        response = anonymous.post("/api/demo/new-session", **kwargs)  # nessun X-Session-Token
    assert response.status_code == 200, response.text
    session = response.json()
    assert_contract("SessionCreateResponse", session)
    assert (session["balance"], session["currency"]) == ("1250.00", "EUR")
    assert session["user_id"] == "alevergano"
    assert session["execution_mode"] == "SIMULATED_FALLBACK"
    assert len(session["session_token"]) >= 40


def test_each_session_gets_its_own_token_stored_only_as_hash(app_factory, tmp_path):
    with TestClient(app_factory()) as client:
        first, second = open_session(client), open_session(client)
    assert first["session_token"] != second["session_token"]
    assert first["demo_session_id"] != second["demo_session_id"]
    raw_db = (tmp_path / "task5.sqlite3").read_bytes()
    assert first["session_token"].encode() not in raw_db  # nel DB solo lo SHA-256


# --------------------------------------------------------------- 2. preview / confirm
def test_preview_accepts_long_text_fields(client):
    long_request = {**PREVIEW, "user_prompt": "Biglietto Milano-Roma, posto finestrino. " * 60}
    assert len(long_request["user_prompt"]) > 2000
    response = client.post("/api/mandate/preview", json=long_request)
    assert response.status_code == 200, response.text
    assert client.post("/api/mandate/preview", json={**PREVIEW, "origin": "M" * 200}).status_code == 200
    # Resta un tetto contro input abusivi.
    assert client.post("/api/mandate/preview", json={**PREVIEW, "user_prompt": "x" * 5000}).status_code == 422


def test_preview_session_comes_from_token_not_body(client):
    preview = client.post("/api/mandate/preview", json=PREVIEW).json()
    assert preview["authorized_by_user"]["session_id"] == preview["demo_session_id"]
    assert client.post("/api/mandate/preview", json={**PREVIEW, "session_id": "x"}).status_code == 422


def test_confirm_requires_explicit_user_confirmation(client):
    preview = client.post("/api/mandate/preview", json=PREVIEW).json()
    declined = client.post("/api/mandate/confirm", json={"mandate_id": preview["mandate_id"], "confirmed_by_user": False})
    assert declined.status_code == 400
    missing = client.post("/api/mandate/confirm", json={"mandate_id": preview["mandate_id"]})
    assert missing.status_code == 422
    # Il mandato rifiutato resta un'anteprima non firmata: l'agente non puo usarlo.
    assert client.post("/api/agent/shop", json={"mandate_id": preview["mandate_id"],
                                                 "scenario": "CLEAN_ROMA"}).status_code == 409


# --------------------------------------------------------------- 3. chiave Ed25519 persistente
def test_restart_keeps_signatures_valid(app_factory):
    with TestClient(app_factory()) as before_restart:
        open_session(before_restart)
        proposal = shop(before_restart, create_mandate(before_restart))
        token = {"X-Session-Token": before_restart.headers["X-Session-Token"]}

    with TestClient(app_factory(), headers=token) as after_restart:  # nuova chiave? no: stesso file
        verdict = evaluate(after_restart, proposal)
    assert verdict["signature_verified"] is True
    assert verdict["firewall_decision"] == "APPROVED"


def test_without_key_file_a_restart_would_break_signatures(app_factory):
    """Controprova: e proprio il file a tenere valide le firme dopo il riavvio."""
    with TestClient(app_factory()) as before_restart:
        open_session(before_restart)
        proposal = shop(before_restart, create_mandate(before_restart))
        token = {"X-Session-Token": before_restart.headers["X-Session-Token"]}

    Path(os.environ["INTENTLOCK_ED25519_KEY_FILE"]).unlink()
    with TestClient(app_factory(), headers=token) as after_restart:
        verdict = evaluate(after_restart, proposal)
    assert verdict["signature_verified"] is False
    assert verdict["firewall_decision"] == "BLOCKED"


def test_key_file_created_once_and_env_var_wins(monkeypatch):
    key_file = Path(os.environ["INTENTLOCK_ED25519_KEY_FILE"])
    assert not key_file.exists()
    first = ServiceSigner.from_env()
    assert key_file.exists()
    assert ServiceSigner.from_env().public_key_id == first.public_key_id  # riletta, non rigenerata

    explicit = Ed25519PrivateKey.generate()
    raw = explicit.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw,
                                 serialization.NoEncryption())
    monkeypatch.setenv("INTENTLOCK_ED25519_PRIVATE_KEY_B64", base64.b64encode(raw).decode())
    from_env = ServiceSigner.from_env()
    assert from_env.public_key_id == ServiceSigner(explicit).public_key_id != first.public_key_id


def test_concurrent_workers_agree_on_one_key(tmp_path):
    key_file = tmp_path / "workers" / ".ed25519_key.b64"
    with ThreadPoolExecutor(max_workers=8) as pool:
        keys = set(pool.map(lambda _: _load_or_create_key_file(key_file), range(8)))
    assert len(keys) == 1
    assert [path.name for path in key_file.parent.iterdir()] == [key_file.name]  # nessun .tmp residuo


# --------------------------------------------------------------- 4. flusso end-to-end
def test_end_to_end_flow_with_session_reset(app_factory):
    """new-session -> preview -> confirm -> shop -> evaluate-and-pay -> new-session (reset)."""
    with TestClient(app_factory()) as client:
        first = open_session(client)
        old_token = client.headers["X-Session-Token"]
        mandate = create_mandate(client)
        verdict = evaluate(client, shop(client, mandate))
        assert (verdict["firewall_decision"], verdict["payment_status"]) == ("APPROVED", "COMPLETED")
        assert (verdict["balance_before"], verdict["balance_after"]) == ("1250.00", "1185.00")
        history_before = client.get("/api/audit/history").json()["entries"]

        second = open_session(client)  # "Nuova Sessione Demo"
        assert second["demo_session_id"] != first["demo_session_id"]
        assert second["balance"] == "1250.00"
        assert client.get("/api/account/balance").json()["balance"]["amount"] == "1250.00"
        history_after = client.get("/api/audit/history").json()["entries"]
        # Storico conservato nella catena, ma ogni sessione legge solo le proprie voci.
        assert [entry["event"] for entry in history_after] == ["DEMO_SESSION_STARTED"]
        assert history_after[0]["prev_hash"] == history_before[-1]["entry_hash"]
        assert all(entry["data"]["demo_session_id"] == first["demo_session_id"] for entry in history_before)
        assert client.get("/health").json()["audit_chain_valid"] is True

        # Il mandato della sessione precedente non e utilizzabile con il nuovo token...
        stale = client.post("/api/agent/shop", json={"mandate_id": mandate["mandate_id"], "scenario": "CLEAN_ROMA"})
        assert stale.status_code == 409
        # ...mentre la sessione precedente resta consultabile con il suo token.
        old = client.get("/api/account/balance", headers={"X-Session-Token": old_token}).json()
        assert old["balance"]["amount"] == "1185.00"

        # La nuova sessione e davvero pulita: un nuovo acquisto riparte da 1250.00.
        again = evaluate(client, shop(client, create_mandate(client)))
        assert (again["balance_before"], again["balance_after"]) == ("1250.00", "1185.00")


@pytest.fixture
def client(app_factory):
    with TestClient(app_factory()) as test_client:
        open_session(test_client)
        yield test_client


def test_store_has_no_static_secret_dependency(app_factory, monkeypatch):
    """Il vecchio segreto statico non serve piu: le rotte funzionano senza INTENTLOCK_SESSION_TOKEN."""
    monkeypatch.delenv("INTENTLOCK_SESSION_TOKEN", raising=False)
    with TestClient(app_factory()) as client:
        open_session(client)
        assert client.get("/api/audit/history").status_code == 200

