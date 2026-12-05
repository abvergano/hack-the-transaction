"""Agente simulato che seleziona un'offerta dal catalogo di sola lettura."""

from dataclasses import asdict, replace
from types import MappingProxyType
from uuid import uuid4

from catalog import NAPLES, ROME


SCENARIOS = MappingProxyType({
    "CLEAN_ROMA": ROME,
    "WRONG_ROUTE_NAPOLI": NAPLES,
    "SPOOFED_IBAN": replace(ROME, target_iban="LT601010012345678901"),
    "UNVERIFIED_MIRROR": replace(ROME, merchant_domain="trenitalia-mirror.example"),
})


class ShoppingAgent:
    def shop(self, mandate: dict, scenario: str) -> dict:
        offer = SCENARIOS[scenario]
        return {
            **asdict(offer),
            "proposal_id": f"prp_{uuid4().hex}",
            "mandate_id": mandate["mandate_id"],
            "agent_passport_id": mandate["agent_passport_id"],
            "agent_reasoning": f"Scenario simulato {scenario}, offerta {offer.offer_id}.",
            "simulated_environment": True,
        }
