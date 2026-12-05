"""Richieste e risposte IntentLock definite in shared/contracts.json."""

from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
Amount = Annotated[str, Field(pattern=r"^[0-9]{1,9}\.[0-9]{2}$")]
BalanceAmount = Annotated[str, Field(pattern=r"^-?[0-9]+\.[0-9]{2}$")]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]
HexSha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Scenario = Literal["CLEAN_ROMA", "WRONG_ROUTE_NAPOLI", "SPOOFED_IBAN", "UNVERIFIED_MIRROR"]
ExecutionMode = Literal["LIVE_OBP", "SIMULATED_FALLBACK"]
PaymentStatus = Literal["COMPLETED", "PENDING_VERIFICATION", "REJECTED_BY_BANK", "NOT_SENT"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DemoSessionRequest(StrictModel):
    session_id: Text


class MandatePreviewRequest(DemoSessionRequest):
    user_prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    origin: Text
    destination: Text
    travel_date: date
    quantity: Annotated[int, Field(strict=True, gt=0)]
    max_amount: Amount
    currency: Currency


class MandateConfirmRequest(StrictModel):
    mandate_id: Text


class AuthorizedByUser(StrictModel):
    user_id: str
    session_id: str
    confirmed_at: str | None


class MandateConstraints(StrictModel):
    origin: str
    destination: str
    travel_date: str
    quantity: int
    max_amount: Amount
    currency: Currency
    allowed_merchant_ids: list[str]
    single_use: Literal[True]
    expires_at: str


class MandateObject(StrictModel):
    mandate_id: str
    demo_session_id: str
    status: Literal["PREVIEW", "CONFIRMED", "CONSUMED", "EXPIRED"]
    authorized_by_user: AuthorizedByUser
    constraints: MandateConstraints
    agent_passport_id: str
    canonical_payload_sha256: HexSha256
    service_signature_ed25519: str | None
    public_key_id: str


class ShopSimulateRequest(StrictModel):
    mandate_id: Text
    scenario: Scenario


class ProposedTransaction(StrictModel):
    proposal_id: str
    mandate_id: str
    agent_passport_id: str
    offer_id: str
    merchant_id: str
    merchant_name: str
    merchant_domain: str
    target_iban: str
    origin: str
    destination: str
    travel_date: str
    quantity: int
    amount: Amount
    currency: Currency
    agent_reasoning: str
    simulated_environment: Literal[True]


class EvaluateAndPayRequest(StrictModel):
    mandate_id: Text
    proposal_id: Text
    tamper_mandate_test: StrictBool = False


class FirewallVerdict(StrictModel):
    firewall_decision: Literal["APPROVED", "BLOCKED"]
    payment_status: PaymentStatus
    execution_mode: ExecutionMode
    signature_verified: bool
    idempotent_replay: bool
    risk_score: int = Field(ge=0, le=100)
    reason: str
    forensic_diff: str
    balance_before: BalanceAmount
    balance_after: BalanceAmount
    obp_transaction_id: str | None
    audit_entry_hash_sha256: HexSha256
    prev_audit_hash_sha256: HexSha256


class Money(StrictModel):
    currency: Currency
    amount: BalanceAmount


class AccountBalance(StrictModel):
    bank_id: str
    account_id: str
    owner: str
    balance: Money
    mode: ExecutionMode
