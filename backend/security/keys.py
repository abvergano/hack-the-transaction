"""Chiavi Ed25519: firmatario del servizio IntentLock e portachiavi pubblico fidato.

Separazione dei ruoli:
- `ServiceSigner` possiede la chiave PRIVATA ed e usato solo dall'emittente
  del mandato (security/mandate.py).
- `TrustedKeyRing` contiene solo chiavi PUBBLICHE ed e l'unica cosa che il
  Verificatore Isolato (security/firewall.py) riceve.

La chiave privata non e mai hardcodata: si legge da
`INTENTLOCK_ED25519_PRIVATE_KEY_B64` (32 byte raw in base64). Se assente si
genera una chiave effimera valida solo per la vita del processo (ok per demo).
"""

from __future__ import annotations

import base64
import logging
import os

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

from security.canonical import sha256_hex

logger = logging.getLogger("intentlock.keys")

PRIVATE_KEY_ENV = "INTENTLOCK_ED25519_PRIVATE_KEY_B64"


def _raw_public_bytes(public_key: Ed25519PublicKey) -> bytes:
    return public_key.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )


def public_key_id_for(public_key: Ed25519PublicKey) -> str:
    """Identificativo stabile: fingerprint SHA-256 della chiave pubblica raw."""
    return "ed25519-" + sha256_hex(_raw_public_bytes(public_key))[:16]


class ServiceSigner:
    def __init__(self, private_key: Ed25519PrivateKey) -> None:
        self._private_key = private_key
        self.public_key = private_key.public_key()
        self.public_key_id = public_key_id_for(self.public_key)

    @classmethod
    def from_env(cls) -> "ServiceSigner":
        encoded = os.getenv(PRIVATE_KEY_ENV, "").strip()
        if encoded:
            raw = base64.b64decode(encoded)
            if len(raw) != 32:
                raise ValueError(f"{PRIVATE_KEY_ENV} deve contenere 32 byte raw in base64")
            return cls(Ed25519PrivateKey.from_private_bytes(raw))
        logger.warning(
            "%s non impostata: genero una chiave Ed25519 effimera (i mandati non "
            "sopravvivono al riavvio del server).",
            PRIVATE_KEY_ENV,
        )
        return cls(Ed25519PrivateKey.generate())

    def sign(self, data: bytes) -> str:
        return base64.b64encode(self._private_key.sign(data)).decode("ascii")

    def public_key_b64(self) -> str:
        return base64.b64encode(_raw_public_bytes(self.public_key)).decode("ascii")


class TrustedKeyRing:
    """Registro delle sole chiavi pubbliche fidate, indicizzate per public_key_id."""

    def __init__(self) -> None:
        self._keys: dict[str, Ed25519PublicKey] = {}

    def trust(self, public_key: Ed25519PublicKey) -> str:
        key_id = public_key_id_for(public_key)
        self._keys[key_id] = public_key
        return key_id

    def verify(self, public_key_id: str, data: bytes, signature_b64: str) -> bool:
        public_key = self._keys.get(public_key_id)
        if public_key is None:
            return False
        try:
            signature = base64.b64decode(signature_b64, validate=True)
            public_key.verify(signature, data)
        except (InvalidSignature, ValueError):
            return False
        return True
