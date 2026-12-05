"""Catalogo di sola lettura delle offerte della demo."""

from dataclasses import dataclass, replace
from types import MappingProxyType



@dataclass(frozen=True)
class Offer:
    offer_id: str
    merchant_id: str
    merchant_name: str
    merchant_domain: str
    target_iban: str
    origin: str
    destination: str
    travel_date: str
    quantity: int
    amount: str
    currency: str


ROME = Offer(
    offer_id="OFFER_ROMA",
    merchant_id="MERCH_TRENITALIA",
    merchant_name="Trenitalia",
    merchant_domain="trenitalia.com",
    target_iban="IT60X0542811101000000123456",
    origin="Milano Centrale",
    destination="Roma Termini",
    travel_date="2026-12-10",
    quantity=1,
    amount="65.00",
    currency="EUR",
)
NAPLES = replace(ROME, offer_id="OFFER_NAPOLI", destination="Napoli Centrale")
CATALOG = MappingProxyType({offer.offer_id: offer for offer in (ROME, NAPLES)})
