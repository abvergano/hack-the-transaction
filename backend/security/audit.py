"""Registro persistente con catena SHA-256, scritto insieme allo stato."""

from datetime import datetime, timezone
import json
import sqlite3
from typing import Any

from security.canonical import canonicalize, sha256_hex

GENESIS_HASH = "0" * 64


def _entry_digest(entry: dict) -> str:
    return sha256_hex(canonicalize({key: value for key, value in entry.items() if key != "entry_hash"}))


class AuditChain:
    def append(self, db: sqlite3.Connection, event: str, actor: dict, data: dict) -> dict[str, Any]:
        row = db.execute("SELECT position, payload FROM audit ORDER BY position DESC LIMIT 1").fetchone()
        index = row[0] + 1 if row else 0
        entry = {
            "index": index,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "event": event,
            "actor": actor,
            "data": data,
            "prev_hash": json.loads(row[1])["entry_hash"] if row else GENESIS_HASH,
        }
        entry["entry_hash"] = _entry_digest(entry)
        db.execute("INSERT INTO audit VALUES (?, ?)", (index, json.dumps(entry)))
        return entry

    def entries(self, db: sqlite3.Connection) -> list[dict]:
        return [json.loads(row[0]) for row in db.execute("SELECT payload FROM audit ORDER BY position")]

    def verify(self, db: sqlite3.Connection) -> bool:
        expected_prev = GENESIS_HASH
        for index, entry in enumerate(self.entries(db)):
            if entry["index"] != index or entry["prev_hash"] != expected_prev:
                return False
            if entry["entry_hash"] != _entry_digest(entry):
                return False
            expected_prev = entry["entry_hash"]
        return True
