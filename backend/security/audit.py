"""Audit trail tamper-evident: catena di hash SHA-256 (hash-chain).

Ogni voce include `prev_hash` della voce precedente e il proprio `entry_hash`
calcolato sul JSON canonico di tutti gli altri campi. Modificare una voce
storica invalida il suo hash e quindi tutti i collegamenti successivi.
Ogni voce registra chi agisce (HUMAN / AI_AGENT / SERVICE), quando e perche.
"""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any

from security.canonical import canonicalize, sha256_hex

GENESIS_HASH = "0" * 64


def _entry_digest(entry: dict[str, Any]) -> str:
    body = {key: value for key, value in entry.items() if key != "entry_hash"}
    return sha256_hex(canonicalize(body))


class AuditChain:
    def __init__(self) -> None:
        self._entries: list[dict[str, Any]] = []
        self._lock = threading.Lock()

    @property
    def head_hash(self) -> str:
        return self._entries[-1]["entry_hash"] if self._entries else GENESIS_HASH

    def append(self, event: str, actor: dict[str, Any], data: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            entry: dict[str, Any] = {
                "index": len(self._entries),
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "event": event,
                "actor": actor,
                "data": data,
                "prev_hash": self.head_hash,
            }
            entry["entry_hash"] = _entry_digest(entry)
            self._entries.append(entry)
            return dict(entry)

    def entries(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(entry) for entry in self._entries]

    def verify(self) -> bool:
        expected_prev = GENESIS_HASH
        for entry in self.entries():
            if entry["prev_hash"] != expected_prev or entry["entry_hash"] != _entry_digest(entry):
                return False
            expected_prev = entry["entry_hash"]
        return True
