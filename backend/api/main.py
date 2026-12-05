"""IntentLock API (FastAPI, porta 8000).

Avvio (dalla cartella /backend):
    .venv/Scripts/python -m uvicorn api.main:app --reload --port 8000
"""

from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from dotenv import load_dotenv  # noqa: E402

# Il .env va caricato PRIMA di importare i moduli che leggono l'ambiente.
# override=False: le variabili gia esportate (es. nei test) hanno la precedenza.
load_dotenv(BACKEND_DIR.parent / ".env", override=False)

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from agent.shopper import ShoppingAgent  # noqa: E402
from api.schemas import (  # noqa: E402
    AccountBalance,
    FirewallVerdict,
    MandateCreateRequest,
    MandateObject,
    ProposedTransaction,
    ShopSimulateRequest,
)
from obp.client import OBPClient  # noqa: E402
from security.audit import AuditChain  # noqa: E402
from security.firewall import ZeroTrustFirewall  # noqa: E402
from security.keys import ServiceSigner, TrustedKeyRing  # noqa: E402
from security.mandate import MandateError, MandateService, MandateStore  # noqa: E402

# ------------------------------------------------------------------ wiring
obp_client = OBPClient.from_env()
signer = ServiceSigner.from_env()          # chiave privata: solo emittente
keyring = TrustedKeyRing()                 # chiavi pubbliche: solo verificatore
keyring.trust(signer.public_key)
mandate_service = MandateService(signer)
mandate_store = MandateStore()
audit_chain = AuditChain()
shopping_agent = ShoppingAgent()
firewall = ZeroTrustFirewall(
    keyring=keyring,
    mandate_store=mandate_store,
    obp_client=obp_client,
    audit_chain=audit_chain,
)

app = FastAPI(title="IntentLock API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # CORS aperto: localhost + Vercel (nessun cookie, quindi niente credentials)
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "service": "intentlock-backend",
        "mode": obp_client.mode,
        "public_key_id": signer.public_key_id,
        "public_key_ed25519_b64": signer.public_key_b64(),
        "audit_chain_valid": audit_chain.verify(),
    }


@app.get("/api/account/balance", response_model=AccountBalance)
def account_balance() -> dict:
    return obp_client.get_balance()


@app.post("/api/mandate/create", response_model=MandateObject)
def create_mandate(request: MandateCreateRequest) -> dict:
    try:
        mandate = mandate_service.create(
            user_id=obp_client.username,  # utente autenticato su OBP
            session_id=request.session_id,
            user_prompt=request.user_prompt,
            max_amount=request.max_amount,
            currency=request.currency,
        )
    except MandateError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    consent = obp_client.create_consent(mandate)
    mandate_store.put(mandate)
    audit_chain.append(
        event="MANDATE_CREATED",
        actor={"type": "HUMAN", "user_id": mandate["authorized_by_user"]["user_id"],
               "session_id": request.session_id},
        data={
            "mandate_id": mandate["mandate_id"],
            "confirmed_prompt_text": request.user_prompt,
            "max_amount": mandate["max_amount"],
            "currency": mandate["currency"],
            "agent_passport_id": mandate["agent_passport_id"],
            "canonical_payload_sha256": mandate["canonical_payload_sha256"],
            "public_key_id": mandate["public_key_id"],
            "obp_consent_id": consent["consent_id"],
            "mode": consent["mode"],
        },
    )
    return mandate


@app.post("/api/agent/shop", response_model=ProposedTransaction)
def agent_shop(request: ShopSimulateRequest) -> dict:
    mandate = mandate_store.get(request.mandate_id)
    if mandate is None:
        raise HTTPException(status_code=404, detail="mandato non trovato")
    proposal = shopping_agent.shop(mandate, request.inject_attack)
    audit_chain.append(
        event="AGENT_PROPOSAL",
        actor={"type": "AI_AGENT", "agent_passport_id": proposal["agent_passport_id"]},
        data={
            "proposal_id": proposal["proposal_id"],
            "mandate_id": proposal["mandate_id"],
            "merchant_name": proposal["merchant_name"],
            "target_iban": proposal["target_iban"],
            "amount": proposal["amount"],
            "currency": proposal["currency"],
            "inject_attack": request.inject_attack,
        },
    )
    return proposal


@app.post("/api/firewall/evaluate-and-pay", response_model=FirewallVerdict)
def evaluate_and_pay(proposal: ProposedTransaction) -> dict:
    return firewall.evaluate_and_pay(proposal.model_dump())
