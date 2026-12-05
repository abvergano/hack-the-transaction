"""Isolamento dei test: nessun test legge o scrive la chiave Ed25519 reale di backend/."""

import os
from pathlib import Path
import sys
import tempfile

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# Impostata prima dell'import di api.main, che crea un'app (e una chiave) a livello di modulo.
os.environ["INTENTLOCK_ED25519_KEY_FILE"] = str(Path(tempfile.mkdtemp(prefix="intentlock-key-")) / "key.b64")


@pytest.fixture(autouse=True)
def isolated_signing_key(monkeypatch, tmp_path):
    """Ogni test ha il proprio file chiave; le app create nello stesso test lo condividono."""
    monkeypatch.delenv("INTENTLOCK_ED25519_PRIVATE_KEY_B64", raising=False)
    monkeypatch.setenv("INTENTLOCK_ED25519_KEY_FILE", str(tmp_path / ".ed25519_key.b64"))
