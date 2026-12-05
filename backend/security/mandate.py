"""Anteprima e firma Ed25519 del mandato strutturato."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

from security.canonical import canonicalize, sha256_hex
from security.keys import ServiceSigner, TrustedKeyRing

UNSIGNED_FIELDS = frozenset({"canonical_payload_sha256", "service_signature_ed25519"})


def signed_payload(mandate: dict) -> dict:
    return {key: value for key, value in mandate.items() if key not in UNSIGNED_FIELDS}


def has_expired(mandate: dict) -> bool:
    return datetime.fromisoformat(mandate["constraints"]["expires_at"]) <= datetime.now(timezone.utc)


class MandateService:
    def __init__(self, signer: ServiceSigner) -> None:
        self._signer = signer

    def preview(self, request: dict, user_id: str, demo_session_id: str) -> dict:
        if Decimal(request["max_amount"]) <= 0:
            raise ValueError("Il tetto di spesa deve essere positivo.")
        mandate = {
            "mandate_id": f"mnd_{uuid4().hex}",
            "demo_session_id": demo_session_id,
            "status": "PREVIEW",
            "authorized_by_user": {
                "user_id": user_id,
                "session_id": request["session_id"],
                "confirmed_at": None,
            },
            "constraints": {
                **{field: request[field] for field in (
                    "origin", "destination", "travel_date", "quantity", "max_amount", "currency"
                )},
                "allowed_merchant_ids": ["MERCH_TRENITALIA"],
                "single_use": True,
                "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(),
            },
            "agent_passport_id": f"agp_{uuid4().hex}",
            "public_key_id": self._signer.public_key_id,
        }
        return {
            **mandate,
            "canonical_payload_sha256": sha256_hex(canonicalize(mandate)),
            "service_signature_ed25519": None,
        }

    def confirm(self, preview: dict) -> dict:
        mandate = {
            **signed_payload(preview),
            "status": "CONFIRMED",
            "public_key_id": self._signer.public_key_id,
            "authorized_by_user": {
                **preview["authorized_by_user"],
                "confirmed_at": datetime.now(timezone.utc).isoformat(),
            },
        }
        canonical = canonicalize(mandate)
        return {
            **mandate,
            "canonical_payload_sha256": sha256_hex(canonical),
            "service_signature_ed25519": self._signer.sign(canonical),
        }


@dataclass(frozen=True)
class MandateVerification:
    valid: bool
    reason: str


def verify_mandate(mandate: dict, keyring: TrustedKeyRing) -> MandateVerification:
    try:
        canonical = canonicalize(signed_payload(mandate))
    except ValueError as exc:
        return MandateVerification(False, f"Mandato non canonicalizzabile: {exc}")
    if sha256_hex(canonical) != mandate["canonical_payload_sha256"]:
        return MandateVerification(False, "Hash SHA-256 del mandato non corrispondente.")
    if not keyring.verify(
        mandate["public_key_id"], canonical, mandate["service_signature_ed25519"] or "",
    ):
        return MandateVerification(False, "Firma Ed25519 non valida o chiave non fidata.")
    return MandateVerification(True, "Firma Ed25519 verificata.")
