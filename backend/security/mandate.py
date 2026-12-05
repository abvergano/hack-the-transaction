"""Mandato Canonico firmato Ed25519 con separazione utente / servizio / agente.

1. Utente autenticato -> `authorized_by_user` (user_id, session_id e testo ESATTO
   confermato del prompt).
2. Servizio IntentLock -> `service_signature_ed25519` sul JSON canonico dei campi
   firmati, verificabile con la chiave `public_key_id`.
3. Agente AI delegato -> `agent_passport_id` emesso e legato al `mandate_id`
   dentro il payload firmato: l'agente non puo cambiarlo senza rompere la firma.

L'interpretazione dell'intento e deterministica (regole a parole chiave): niente
LLM esterni, quindi tutto e testabile offline.
"""

from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

from security.canonical import canonicalize, sha256_hex
from security.keys import ServiceSigner, TrustedKeyRing

# Campi prodotti DALLA firma: esclusi dal payload firmato.
UNSIGNED_FIELDS = frozenset({"canonical_payload_sha256", "service_signature_ed25519"})

# (categoria, parole chiave nel prompt, merchant ammessi)
INTENT_RULES: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    (
        "TRAIN_TICKET",
        ("treno", "train", "biglietto", "trenitalia", "italo", "frecciarossa"),
        ("Trenitalia", "Italo"),
    ),
)
GENERIC_CATEGORY = "UNCLASSIFIED"


class MandateError(ValueError):
    """Richiesta di mandato non valida."""


def normalize_amount(value: str) -> str:
    """Valida un importo stringa e lo restituisce con esattamente 2 decimali."""
    try:
        amount = Decimal(str(value).strip())
    except InvalidOperation as exc:
        raise MandateError(f"importo non valido: {value!r}") from exc
    if not amount.is_finite() or amount <= 0:
        raise MandateError(f"importo deve essere positivo: {value!r}")
    if int(amount.as_tuple().exponent) < -2:  # finito: l'esponente e sempre int
        raise MandateError(f"importo con piu di 2 decimali: {value!r}")
    return str(amount.quantize(Decimal("0.01")))


def classify_intent(prompt: str) -> tuple[str, list[str]]:
    lowered = prompt.lower()
    for category, keywords, merchants in INTENT_RULES:
        if any(keyword in lowered for keyword in keywords):
            return category, list(merchants)
    return GENERIC_CATEGORY, []


def signed_payload(mandate: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in mandate.items() if key not in UNSIGNED_FIELDS}


class MandateService:
    """Emittente: lega la conferma umana e firma con la chiave privata del servizio."""

    def __init__(self, signer: ServiceSigner) -> None:
        self._signer = signer

    def create(
        self,
        *,
        user_id: str,
        session_id: str,
        user_prompt: str,
        max_amount: str,
        currency: str,
    ) -> dict[str, Any]:
        if not user_prompt or not user_prompt.strip():
            raise MandateError("user_prompt vuoto: l'utente deve confermare un testo")
        if not session_id or not session_id.strip():
            raise MandateError("session_id mancante")
        currency = currency.strip().upper()
        if len(currency) != 3 or not currency.isalpha():
            raise MandateError(f"valuta non valida: {currency!r}")

        category, merchants = classify_intent(user_prompt)
        mandate_id = f"mnd_{uuid.uuid4().hex}"
        mandate: dict[str, Any] = {
            "mandate_id": mandate_id,
            "authorized_by_user": {
                "user_id": user_id,
                "session_id": session_id,
                # Testo esatto mostrato e confermato: nessuna normalizzazione.
                "confirmed_prompt_text": user_prompt,
            },
            "agent_passport_id": f"agp_{uuid.uuid4().hex[:16]}",
            "allowed_category": category,
            "allowed_merchants": merchants,
            "max_amount": normalize_amount(max_amount),
            "currency": currency,
            "public_key_id": self._signer.public_key_id,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        canonical = canonicalize(signed_payload(mandate))
        mandate["canonical_payload_sha256"] = sha256_hex(canonical)
        mandate["service_signature_ed25519"] = self._signer.sign(canonical)
        return mandate


@dataclass(frozen=True)
class MandateVerification:
    valid: bool
    reason: str


def verify_mandate(mandate: dict[str, Any], keyring: TrustedKeyRing) -> MandateVerification:
    """Ricalcola il JSON canonico e verifica la firma Ed25519 con la chiave pubblica fidata."""
    try:
        canonical = canonicalize(signed_payload(mandate))
    except ValueError as exc:
        return MandateVerification(False, f"mandato non canonicalizzabile: {exc}")
    if sha256_hex(canonical) != mandate.get("canonical_payload_sha256"):
        return MandateVerification(False, "hash SHA-256 del payload canonico non corrisponde: mandato manomesso")
    if not keyring.verify(
        str(mandate.get("public_key_id", "")),
        canonical,
        str(mandate.get("service_signature_ed25519", "")),
    ):
        return MandateVerification(False, "firma Ed25519 non valida o chiave pubblica non fidata")
    return MandateVerification(True, "firma Ed25519 verificata con chiave pubblica fidata")


class MandateStore:
    """Registro server-side dei mandati emessi (fonte di verita per il Verificatore)."""

    def __init__(self) -> None:
        self._mandates: dict[str, dict[str, Any]] = {}
        self._consumed: set[str] = set()
        self._lock = threading.Lock()

    def put(self, mandate: dict[str, Any]) -> None:
        with self._lock:
            self._mandates[mandate["mandate_id"]] = mandate

    def get(self, mandate_id: str) -> dict[str, Any] | None:
        with self._lock:
            mandate = self._mandates.get(mandate_id)
            return None if mandate is None else dict(mandate)

    def consume(self, mandate_id: str) -> bool:
        """Segna il mandato come usato. False se era gia stato consumato (replay)."""
        with self._lock:
            if mandate_id in self._consumed:
                return False
            self._consumed.add(mandate_id)
            return True

    def is_consumed(self, mandate_id: str) -> bool:
        with self._lock:
            return mandate_id in self._consumed
