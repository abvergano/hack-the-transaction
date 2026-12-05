"""JSON canonico deterministico (sottoinsieme RFC 8785 / JCS) e helper hash.

Ed25519 firma *byte*, non oggetti: due serializzazioni diverse dello stesso
mandato produrrebbero firme non verificabili. Regole applicate:
- chiavi ordinate, separatori compatti (",", ":"), UTF-8 senza escape;
- niente float: gli importi viaggiano come stringhe decimali esatte ("100.00"),
  cosi evitiamo le regole di serializzazione numerica ES6 di JCS e gli errori
  binari dei float (0.1 + 0.2 != 0.3).
Nota: JCS ordina le chiavi per code unit UTF-16; per chiavi ASCII/BMP (tutte
le nostre) coincide con l'ordinamento per code point di Python.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any


class CanonicalizationError(ValueError):
    """Il payload contiene tipi non ammessi nel JSON canonico del mandato."""


def _reject_floats(value: Any, path: str = "$") -> None:
    if isinstance(value, bool) or value is None or isinstance(value, (str, int)):
        return
    if isinstance(value, float):
        raise CanonicalizationError(
            f"{path}: i float non sono ammessi, usa stringhe decimali (es. \"100.00\")"
        )
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise CanonicalizationError(f"{path}: chiave non stringa {key!r}")
            _reject_floats(item, f"{path}.{key}")
        return
    if isinstance(value, (list, tuple)):
        for index, item in enumerate(value):
            _reject_floats(item, f"{path}[{index}]")
        return
    raise CanonicalizationError(f"{path}: tipo non serializzabile {type(value).__name__}")


def canonicalize(payload: Any) -> bytes:
    """Restituisce i byte UTF-8 del JSON canonico di `payload`."""
    _reject_floats(payload)
    return json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
