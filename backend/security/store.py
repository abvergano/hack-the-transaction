"""Stato persistente delle sessioni, dei mandati e degli esiti."""

from contextlib import contextmanager
import json
import sqlite3
from pathlib import Path
from uuid import uuid4


class Store:
    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.transaction() as db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS sessions (
                    session_id TEXT PRIMARY KEY, demo_session_id TEXT NOT NULL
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
    """Il client ha aperto una nuova sessione demo."""


def current_session(db: sqlite3.Connection, session_id: str) -> str | None:
    row = db.execute(
        "SELECT demo_session_id FROM sessions WHERE session_id = ?", (session_id,),
    ).fetchone()
    return row[0] if row else None


def new_session(db: sqlite3.Connection, session_id: str) -> str:
    demo_session_id = f"demo_{uuid4().hex}"
    db.execute(
        "INSERT INTO sessions VALUES (?, ?) ON CONFLICT(session_id) "
        "DO UPDATE SET demo_session_id = excluded.demo_session_id",
        (session_id, demo_session_id),
    )
    return demo_session_id


def get_mandate(db: sqlite3.Connection, mandate_id: str, user_id: str) -> dict | None:
    mandate = load_document(db, "mandates", mandate_id)
    if mandate is None or mandate["authorized_by_user"]["user_id"] != user_id:
        return None
    if current_session(db, mandate["authorized_by_user"]["session_id"]) != mandate["demo_session_id"]:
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
