"""Stato persistente delle sessioni, dei mandati e degli esiti."""

from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import secrets
import sqlite3
from pathlib import Path
from uuid import uuid4


class Store:
    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.transaction() as db:
            # Solo lo SHA-256 del token: chi legge il DB non ottiene token utilizzabili.
            db.execute("""
                CREATE TABLE IF NOT EXISTS session_tokens (
                    token_sha256 TEXT PRIMARY KEY, demo_session_id TEXT NOT NULL UNIQUE,
                    label TEXT, created_at TEXT NOT NULL
                )
            """)
            for table in ("mandates", "proposals", "verdicts"):
                db.execute(f"""
                    CREATE TABLE IF NOT EXISTS {table} (
                        id TEXT PRIMARY KEY, payload TEXT NOT NULL
                    )
                """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS balances (
                    demo_session_id TEXT PRIMARY KEY, cents INTEGER NOT NULL
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS audit (
                    position INTEGER PRIMARY KEY, payload TEXT NOT NULL
                )
            """)

    @contextmanager
    def transaction(self):
        db = sqlite3.connect(self.path, timeout=15)
        try:
            with db:
                db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()


class SessionChanged(Exception):
    """Il mandato appartiene a una sessione demo diversa da quella del token."""


def _token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_session(db: sqlite3.Connection, label: str | None = None) -> tuple[str, str]:
    """Apre una sessione demo pulita: restituisce (demo_session_id, session_token)."""
    demo_session_id = f"demo_{uuid4().hex}"
    token = secrets.token_urlsafe(32)  # 256 bit casuali
    db.execute(
        "INSERT INTO session_tokens VALUES (?, ?, ?, ?)",
        (_token_digest(token), demo_session_id, label, datetime.now(timezone.utc).isoformat()),
    )
    return demo_session_id, token


def session_for_token(db: sqlite3.Connection, token: str) -> str | None:
    row = db.execute(
        "SELECT demo_session_id FROM session_tokens WHERE token_sha256 = ?", (_token_digest(token),),
    ).fetchone()
    return row[0] if row else None


def get_mandate(db: sqlite3.Connection, mandate_id: str, user_id: str, demo_session_id: str) -> dict | None:
    mandate = load_document(db, "mandates", mandate_id)
    if mandate is None or mandate["authorized_by_user"]["user_id"] != user_id:
        return None
    if mandate["demo_session_id"] != demo_session_id:
        raise SessionChanged
    return mandate


_DOCUMENT_TABLES = frozenset({"mandates", "proposals", "verdicts"})


def load_document(db: sqlite3.Connection, table: str, identifier: str) -> dict | None:
    if table not in _DOCUMENT_TABLES:
        raise ValueError(f"Tabella sconosciuta: {table}")
    row = db.execute(f"SELECT payload FROM {table} WHERE id = ?", (identifier,)).fetchone()
    return json.loads(row[0]) if row else None


def save_document(db: sqlite3.Connection, table: str, identifier: str, payload: dict) -> None:
    if table not in _DOCUMENT_TABLES:
        raise ValueError(f"Tabella sconosciuta: {table}")
    db.execute(
        f"INSERT INTO {table} VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
        (identifier, json.dumps(payload)),
    )


def demo_balance(db: sqlite3.Connection, demo_session_id: str | None) -> int:
    row = db.execute(
        "SELECT cents FROM balances WHERE demo_session_id = ?", (demo_session_id,),
    ).fetchone()
    return row[0] if row else 125_000


def set_demo_balance(db: sqlite3.Connection, demo_session_id: str, cents: int) -> None:
    db.execute(
        "INSERT INTO balances VALUES (?, ?) ON CONFLICT(demo_session_id) "
        "DO UPDATE SET cents = excluded.cents",
        (demo_session_id, cents),
    )
