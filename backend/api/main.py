"""API IntentLock. Avvio: uvicorn api.main:app dalla directory backend."""

from contextlib import asynccontextmanager
import os
from pathlib import Path
from secrets import compare_digest
import sys
from typing import Annotated
from uuid import uuid4

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from dotenv import load_dotenv

load_dotenv(BACKEND_DIR.parent / ".env", override=False)

import httpx
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from agent.shopper import ShoppingAgent
from api.schemas import (
    AccountBalance, DemoSessionRequest, EvaluateAndPayRequest, FirewallVerdict,
    MandateConfirmRequest, MandateObject, MandatePreviewRequest, ProposedTransaction,
    ShopSimulateRequest, Text,
)
from obp.client import OBPClient, OBPError, SIMULATED_FALLBACK
from security.audit import AuditChain
from security.firewall import NotFound, ZeroTrustFirewall, format_cents
from security.keys import ServiceSigner, TrustedKeyRing
from security.mandate import MandateService, has_expired
from security.store import (
    SessionChanged, Store, current_session, demo_balance, get_mandate, load_document,
    new_session, save_document,
)


def create_app(
    *, database: Path | None = None, obp: OBPClient | None = None, signer: ServiceSigner | None = None,
) -> FastAPI:
    database = database or Path(os.getenv("INTENTLOCK_DB_PATH") or BACKEND_DIR / "intentlock.sqlite3")
    obp_client = obp or OBPClient.from_env()
    signer = signer or ServiceSigner.from_env()
    user_id = obp_client.username
    keyring = TrustedKeyRing()
    keyring.trust(signer.public_key)
    mandate_service = MandateService(signer)
    audit = AuditChain()
    agent = ShoppingAgent()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.store = Store(database)
        app.state.firewall = ZeroTrustFirewall(
            keyring=keyring, store=app.state.store, obp_client=obp_client, audit_chain=audit,
        )
        try:
            yield
        finally:
            obp_client.close()

    app = FastAPI(title="IntentLock API", version="0.2.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
    )

    def require_session(x_session_token: Annotated[str | None, Header()] = None) -> None:
        expected = os.getenv("INTENTLOCK_SESSION_TOKEN")
        if not expected:
            raise HTTPException(503, "Autenticazione IntentLock non configurata.")
        if not x_session_token or not compare_digest(x_session_token.encode(), expected.encode()):
            raise HTTPException(401, "Token di sessione mancante o non valido.")

    router = APIRouter(prefix="/api", dependencies=[Depends(require_session)])

    @app.exception_handler(SessionChanged)
    def session_changed(_request: Request, _exc: SessionChanged) -> JSONResponse:
        return JSONResponse({"detail": "Il mandato appartiene a una sessione demo precedente."}, 409)

    @app.exception_handler(NotFound)
    def resource_not_found(_request: Request, _exc: NotFound) -> JSONResponse:
        return JSONResponse({"detail": "Mandato o proposta non trovati."}, 404)

    @app.exception_handler(OBPError)
    @app.exception_handler(httpx.HTTPError)
    def upstream_error(_request: Request, exc: Exception) -> JSONResponse:
        status = 502
        if isinstance(exc, httpx.HTTPStatusError):
            detail = f"Errore OBP HTTP {exc.response.status_code} prima dell'invio del pagamento."
        elif isinstance(exc, httpx.TimeoutException):
            status = 504
            detail = "Timeout OBP prima dell'invio del pagamento."
        elif isinstance(exc, OBPError):
            detail = str(exc)
        else:
            detail = "Errore di connessione a OBP."
        return JSONResponse({"detail": detail}, status)

    @app.get("/health")
    def health() -> dict:
        with app.state.store.transaction() as db:
            return {
                "status": "ok",
                "service": "intentlock-backend",
                "mode": obp_client.mode,
                "public_key_id": signer.public_key_id,
                "public_key_ed25519_b64": signer.public_key_b64(),
                "audit_chain_valid": audit.verify(db),
            }

    @router.get("/account/balance", response_model=AccountBalance)
    def account_balance(session_id: Text | None = None) -> dict:
        if obp_client.mode != SIMULATED_FALLBACK:
            return obp_client.get_balance()
        with app.state.store.transaction() as db:
            demo_id = current_session(db, session_id) if session_id else None
            return {
                "bank_id": "demo-bank.intentlock",
                "account_id": "demo-account-001",
                "owner": user_id,
                "balance": {"currency": "EUR", "amount": format_cents(demo_balance(db, demo_id))},
                "mode": SIMULATED_FALLBACK,
            }

    @router.post("/demo/new-session")
    def start_session(request: DemoSessionRequest | None = None) -> dict:
        session_id = request.session_id if request else f"sess_{uuid4().hex}"
        with app.state.store.transaction() as db:
            demo_id = new_session(db, session_id)
            audit.append(db, "DEMO_SESSION_STARTED", {"type": "HUMAN", "user_id": user_id}, {
                "session_id": session_id, "demo_session_id": demo_id,
            })
        return {"session_id": session_id, "demo_session_id": demo_id, "execution_mode": obp_client.mode}

    @router.get("/audit/history")
    def audit_history() -> dict:
        with app.state.store.transaction() as db:
            return {"entries": audit.entries(db)}

    @router.post("/mandate/preview", response_model=MandateObject)
    def preview_mandate(request: MandatePreviewRequest) -> dict:
        with app.state.store.transaction() as db:
            demo_id = current_session(db, request.session_id) or new_session(db, request.session_id)
            try:
                preview = mandate_service.preview(request.model_dump(mode="json"), user_id, demo_id)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
            save_document(db, "mandates", preview["mandate_id"], preview)
            audit.append(db, "MANDATE_PREVIEWED", {"type": "HUMAN", "user_id": user_id}, {
                "mandate_id": preview["mandate_id"], "demo_session_id": demo_id,
                "user_prompt": request.user_prompt, "constraints": preview["constraints"],
            })
            return preview

    @router.post("/mandate/confirm", response_model=MandateObject)
    def confirm_mandate(request: MandateConfirmRequest) -> dict:
        with app.state.store.transaction() as db:
            existing = get_mandate(db, request.mandate_id, user_id)
            if existing is None:
                raise NotFound
            if has_expired(existing):
                raise HTTPException(409, "Il mandato è scaduto.")
            if existing["status"] == "CONFIRMED":
                return existing
            confirmed = mandate_service.confirm(existing)
            save_document(db, "mandates", request.mandate_id, confirmed)
            audit.append(db, "MANDATE_CONFIRMED", {"type": "HUMAN", "user_id": user_id}, {
                "mandate_id": request.mandate_id, "demo_session_id": confirmed["demo_session_id"],
                "confirmed_at": confirmed["authorized_by_user"]["confirmed_at"],
                "canonical_payload_sha256": confirmed["canonical_payload_sha256"],
            })
            return confirmed

    @router.post("/agent/shop", response_model=ProposedTransaction)
    def agent_shop(request: ShopSimulateRequest) -> dict:
        with app.state.store.transaction() as db:
            mandate = get_mandate(db, request.mandate_id, user_id)
            if mandate is None:
                raise NotFound
            if mandate["status"] != "CONFIRMED" or has_expired(mandate):
                raise HTTPException(409, "È richiesto un mandato confermato e non scaduto.")
            if load_document(db, "verdicts", request.mandate_id) is not None:
                raise HTTPException(409, "Il mandato è già stato usato.")
            proposal = agent.shop(mandate, request.scenario)
            save_document(db, "proposals", proposal["proposal_id"], proposal)
            audit.append(db, "AGENT_PROPOSAL", {
                "type": "AI_AGENT", "agent_passport_id": proposal["agent_passport_id"],
            }, {
                "mandate_id": request.mandate_id, "demo_session_id": mandate["demo_session_id"],
                "proposal_id": proposal["proposal_id"], "scenario": request.scenario,
            })
            return proposal

    @router.post("/firewall/evaluate-and-pay", response_model=FirewallVerdict)
    def evaluate_and_pay(request: EvaluateAndPayRequest) -> dict:
        return app.state.firewall.evaluate_and_pay(
            request.mandate_id, request.proposal_id, user_id, request.tamper_mandate_test,
        )

    app.include_router(router)
    return app


app = create_app()
