"""API IntentLock. Avvio: uvicorn api.main:app dalla directory backend."""

from contextlib import asynccontextmanager
import os
from pathlib import Path
import sys
from typing import Annotated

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
    AccountBalance, EvaluateAndPayRequest, FirewallVerdict, MandateConfirmRequest, MandateObject,
    MandatePreviewRequest, ProposedTransaction, SessionCreateRequest, SessionCreateResponse,
    ShopSimulateRequest,
)
from obp.client import OBPClient, OBPError, SIMULATED_FALLBACK
from security.audit import AuditChain
from security.firewall import NotFound, ZeroTrustFirewall, format_cents
from security.keys import ServiceSigner, TrustedKeyRing
from security.mandate import MandateService, has_expired
from security.store import (
    SessionChanged, Store, demo_balance, get_mandate, load_document, new_session, save_document,
    session_for_token,
)


def require_session(request: Request, x_session_token: Annotated[str | None, Header()] = None) -> str:
    """demo_session_id del token emesso da POST /api/demo/new-session, altrimenti 401."""
    demo_id = None
    if x_session_token:
        with request.app.state.store.transaction() as db:
            demo_id = session_for_token(db, x_session_token)
    if demo_id is None:
        raise HTTPException(401, "Missing or invalid session token: open a session with "
                                 "POST /api/demo/new-session.")
    return demo_id


DemoSession = Annotated[str, Depends(require_session)]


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

    # Ogni rotta del router richiede il token; FastAPI risolve la dipendenza una sola volta
    # per richiesta, anche quando l'handler la riceve come parametro (DemoSession).
    router = APIRouter(prefix="/api", dependencies=[Depends(require_session)])

    @app.exception_handler(SessionChanged)
    def session_changed(_request: Request, _exc: SessionChanged) -> JSONResponse:
        return JSONResponse({"detail": "The mandate belongs to a previous demo session."}, 409)

    @app.exception_handler(NotFound)
    def resource_not_found(_request: Request, _exc: NotFound) -> JSONResponse:
        return JSONResponse({"detail": "Mandate or proposal not found."}, 404)

    @app.exception_handler(OBPError)
    @app.exception_handler(httpx.HTTPError)
    def upstream_error(_request: Request, exc: Exception) -> JSONResponse:
        # Sollevati solo prima del POST di pagamento: dopo l'invio l'esito è sempre un FirewallVerdict.
        status = 502
        if isinstance(exc, httpx.TimeoutException):
            status = 504
            detail = "OBP timed out before the payment was sent."
        elif isinstance(exc, OBPError):
            detail = str(exc)
        else:
            detail = "OBP connection error."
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

    @app.post("/api/demo/new-session", response_model=SessionCreateResponse)
    def start_session(request: SessionCreateRequest | None = None) -> dict:
        """Unica rotta /api pubblica: emette token e demo_session_id nuovi.

        La nuova sessione parte pulita (saldo simulato 1250.00, nessun mandato);
        le sessioni precedenti restano nella hash-chain e nel DB.
        """
        label = request.label if request else None
        balance = obp_client.get_balance()["balance"] if obp_client.mode != SIMULATED_FALLBACK else None
        with app.state.store.transaction() as db:
            demo_id, token = new_session(db, label)
            if balance is None:
                balance = {"currency": "EUR", "amount": format_cents(demo_balance(db, demo_id))}
            audit.append(db, "DEMO_SESSION_STARTED", {"type": "HUMAN", "user_id": user_id}, {
                "demo_session_id": demo_id, "label": label, "execution_mode": obp_client.mode,
            })
        return {
            "session_token": token,
            "demo_session_id": demo_id,
            "user_id": user_id,
            "balance": balance["amount"],
            "currency": balance["currency"],
            "execution_mode": obp_client.mode,
        }

    @router.get("/account/balance", response_model=AccountBalance)
    def account_balance(demo_id: DemoSession) -> dict:
        if obp_client.mode != SIMULATED_FALLBACK:
            return obp_client.get_balance()
        with app.state.store.transaction() as db:
            return {
                "bank_id": "demo-bank.intentlock",
                "account_id": "demo-account-001",
                "owner": user_id,
                "balance": {"currency": "EUR", "amount": format_cents(demo_balance(db, demo_id))},
                "mode": SIMULATED_FALLBACK,
            }

    @router.get("/audit/history")
    def audit_history(demo_id: DemoSession) -> dict:
        # Solo le voci della sessione del token: prompt e vincoli delle altre sessioni non escono.
        with app.state.store.transaction() as db:
            return {"entries": [
                entry for entry in audit.entries(db) if entry["data"].get("demo_session_id") == demo_id
            ]}

    @router.post("/mandate/preview", response_model=MandateObject)
    def preview_mandate(request: MandatePreviewRequest, demo_id: DemoSession) -> dict:
        with app.state.store.transaction() as db:
            try:
                preview = mandate_service.preview(
                    {**request.model_dump(mode="json"), "session_id": demo_id}, user_id, demo_id,
                )
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
            save_document(db, "mandates", preview["mandate_id"], preview)
            audit.append(db, "MANDATE_PREVIEWED", {"type": "HUMAN", "user_id": user_id}, {
                "mandate_id": preview["mandate_id"], "demo_session_id": demo_id,
                "user_prompt": request.user_prompt, "constraints": preview["constraints"],
            })
            return preview

    @router.post("/mandate/confirm", response_model=MandateObject)
    def confirm_mandate(request: MandateConfirmRequest, demo_id: DemoSession) -> dict:
        if not request.confirmed_by_user:
            raise HTTPException(400, "The mandate is signed only with the user's explicit confirmation.")
        with app.state.store.transaction() as db:
            existing = get_mandate(db, request.mandate_id, user_id, demo_id)
            if existing is None:
                raise NotFound
            if has_expired(existing):
                raise HTTPException(409, "The mandate has expired.")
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
    def agent_shop(request: ShopSimulateRequest, demo_id: DemoSession) -> dict:
        with app.state.store.transaction() as db:
            mandate = get_mandate(db, request.mandate_id, user_id, demo_id)
            if mandate is None:
                raise NotFound
            if mandate["status"] != "CONFIRMED" or has_expired(mandate):
                raise HTTPException(409, "A confirmed, unexpired mandate is required.")
            if load_document(db, "verdicts", request.mandate_id) is not None:
                raise HTTPException(409, "The mandate has already been used.")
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
    def evaluate_and_pay(request: EvaluateAndPayRequest, demo_id: DemoSession) -> dict:
        return app.state.firewall.evaluate_and_pay(
            request.mandate_id, request.proposal_id, user_id, request.tamper_mandate_test, demo_id,
        )

    app.include_router(router)
    return app


app = create_app()
