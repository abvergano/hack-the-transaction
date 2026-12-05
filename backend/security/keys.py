"""Chiavi Ed25519: firmatario del servizio IntentLock e portachiavi pubblico fidato.

Separazione dei ruoli:
- `ServiceSigner` possiede la chiave PRIVATA ed e usato solo dall'emittente
  del mandato (security/mandate.py).
- `TrustedKeyRing` contiene solo chiavi PUBBLICHE ed e l'unica cosa che il
  Verificatore Isolato (security/firewall.py) riceve.

La chiave privata non e mai hardcodata. Ordine di lettura:
1. `INTENTLOCK_ED25519_PRIVATE_KEY_B64` (32 byte raw in base64), se impostata;
2. il file `backend/.ed25519_key.b64` (gitignored; percorso sovrascrivibile con
   `INTENTLOCK_ED25519_KEY_FILE`), generato al primo avvio se manca.
Cosi un riavvio di uvicorn non invalida i mandati gia firmati nel DB.
"""

from __future__ import annotations

import base64
import logging
import os
import secrets
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

from security.canonical import sha256_hex

logger = logging.getLogger("intentlock.keys")

PRIVATE_KEY_ENV = "INTENTLOCK_ED25519_PRIVATE_KEY_B64"
KEY_FILE_ENV = "INTENTLOCK_ED25519_KEY_FILE"
DEFAULT_KEY_FILE = Path(__file__).resolve().parents[1] / ".ed25519_key.b64"


def _private_key_from_b64(encoded: str, source: str) -> Ed25519PrivateKey:
    raw = base64.b64decode(encoded.strip(), validate=True)
    if len(raw) != 32:
        raise ValueError(f"{source} deve contenere 32 byte raw in base64")
    return Ed25519PrivateKey.from_private_bytes(raw)


def _load_or_create_key_file(path: Path) -> str:
    """Legge la chiave dal file; se manca la genera.

    Con piu worker avviati insieme: ognuno scrive un file temporaneo COMPLETO e
    prova a pubblicarlo con os.link, che e atomico e fallisce se la destinazione
    esiste. Vince un solo processo; gli altri leggono la sua chiave, mai un file
    vuoto o a meta.
    """
    if not path.exists():
        raw = Ed25519PrivateKey.generate().private_bytes(
            encoding=serialization.Encoding.Raw,
            format=serialization.PrivateFormat.Raw,
            encryption_algorithm=serialization.NoEncryption(),
        )
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f"{path.name}.{os.getpid()}.{secrets.token_hex(4)}.tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="ascii") as handle:
            handle.write(base64.b64encode(raw).decode("ascii"))
        try:
            os.link(tmp, path)
            logger.warning("%s non impostata: nuova chiave Ed25519 salvata in %s", PRIVATE_KEY_ENV, path)
        except FileExistsError:
            pass  # un altro processo ha pubblicato la sua chiave per primo: si usa quella
        finally:
            tmp.unlink(missing_ok=True)
    return path.read_text(encoding="ascii")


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
            return cls(_private_key_from_b64(encoded, PRIVATE_KEY_ENV))
        key_file = Path(os.getenv(KEY_FILE_ENV) or DEFAULT_KEY_FILE)
        return cls(_private_key_from_b64(_load_or_create_key_file(key_file), str(key_file)))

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
