"""Modelli Pydantic speculari a /shared/contracts.json (contract-first).

Importi sempre stringhe decimali con 2 cifre ("100.00"): mai float.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Amount = Annotated[str, Field(pattern=r"^\d{1,9}\.\d{2}$", examples=["100.00"])]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$", examples=["EUR"])]
HexSha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MandateCreateRequest(_Strict):
    user_prompt: str = Field(min_length=1, max_length=500)
    max_amount: Amount
    currency: Currency = "EUR"
    session_id: str = Field(min_length=1, max_length=128)


class AuthorizedByUser(_Strict):
    user_id: str
    session_id: str
    confirmed_prompt_text: str


class MandateObject(_Strict):
    mandate_id: str
    authorized_by_user: AuthorizedByUser
    agent_passport_id: str
    allowed_category: str
    allowed_merchants: list[str]
    max_amount: Amount
    currency: Currency
    canonical_payload_sha256: HexSha256
    service_signature_ed25519: str
    public_key_id: str
    created_at: str


class ShopSimulateRequest(_Strict):
    mandate_id: str
    inject_attack: bool = False


class ProposedTransaction(_Strict):
    proposal_id: str
    mandate_id: str
    agent_passport_id: str
    merchant_name: str
    target_iban: str
    category: str
    amount: Amount
    currency: Currency
    agent_reasoning: str


class FirewallVerdict(_Strict):
    decision: Literal["APPROVED", "BLOCKED"]
    signature_verified: bool
    risk_score: int = Field(ge=0, le=100)
    reason: str
    forensic_diff: str
    obp_transaction_id: str | None
    audit_entry_hash_sha256: HexSha256
    prev_audit_hash_sha256: HexSha256
    mode: Literal["LIVE_OBP", "DEMO_FALLBACK"]


class Money(BaseModel):
    currency: str
    amount: str


class AccountBalance(BaseModel):
    bank_id: str
    account_id: str
    owner: str
    balance: Money
    mode: Literal["LIVE_OBP", "DEMO_FALLBACK"]
