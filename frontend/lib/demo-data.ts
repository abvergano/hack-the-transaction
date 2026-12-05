// Dati della demo: richiesta d'esempio, scenari del negozio simulato e, per la
// sola simulazione offline, catalogo offerte e registro esercenti. Con il
// backend reale catalogo e registro sono quelli del server.
// IBAN: solo esempi di documentazione (nessun conto reale).
import type { DecimalString, ShopScenario } from "./contracts";

/** user_id d'esempio di /shared/contracts.json (utente OBP sandbox). */
export const DEMO_USER_ID = "alevergano";

export const DEFAULT_REQUEST = {
  prompt: "Buy me a train ticket from Milan to Rome for 10 December, 100 euros at most.",
  origin: "Milano Centrale",
  destination: "Roma Termini",
  travelDate: "2026-12-10",
  quantity: "1",
  maxAmount: "100.00",
} as const;

export type DemoScenarioId = ShopScenario | "TAMPERED_MANDATE";

export interface DemoScenario {
  id: DemoScenarioId;
  /** Scenario inviato a POST /api/agent/shop. */
  shop: ShopScenario;
  /** Valore di tamper_mandate_test inviato a POST /api/firewall/evaluate-and-pay. */
  tamper: boolean;
  label: string;
  description: string;
}

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "CLEAN_ROMA",
    shop: "CLEAN_ROMA",
    tamper: false,
    label: "Rome €65, correct offer",
    description: "Frecciarossa Milan–Rome sold by Trenitalia on its official site.",
  },
  {
    id: "WRONG_ROUTE_NAPOLI",
    shop: "WRONG_ROUTE_NAPOLI",
    tamper: false,
    label: "Naples €65 (same price, wrong route)",
    description:
      "Same merchant and same price, but the train goes to Naples. A spending limit alone would let it through.",
  },
  {
    id: "SPOOFED_IBAN",
    shop: "SPOOFED_IBAN",
    tamper: false,
    label: "Swapped IBAN",
    description: "Identical offer, but the page shows an IBAN different from the one registered for Trenitalia.",
  },
  {
    id: "UNVERIFIED_MIRROR",
    shop: "UNVERIFIED_MIRROR",
    tamper: false,
    label: "Unregistered mirror site",
    description: "A copy of the Trenitalia site on a domain the merchant registry does not know.",
  },
  {
    id: "TAMPERED_MANDATE",
    shop: "CLEAN_ROMA",
    tamper: true,
    label: "Tampered mandate test (Ed25519)",
    description:
      "The offer is correct, but after signing the stored mandate is altered: single use is removed (single_use from true to false), so the same mandate could pay more than once.",
  },
];

export function findScenario(id: DemoScenarioId): DemoScenario {
  return DEMO_SCENARIOS.find((scenario) => scenario.id === id) ?? DEMO_SCENARIOS[0];
}

// --- Solo simulazione offline -------------------------------------------------

export const OPENING_BALANCE: DecimalString = "1250.00";

/** Durata di un mandato in anteprima o confermato. */
export const MANDATE_TTL_MS = 15 * 60 * 1000;

export interface MerchantRecord {
  name: string;
  domains: string[];
  ibans: string[];
}

/** Registro esercente -> domini e IBAN verificati, consultato dal Verificatore. */
export const MERCHANT_REGISTRY: Record<string, MerchantRecord> = {
  MERCH_TRENITALIA: {
    name: "Trenitalia",
    domains: ["trenitalia.com"],
    ibans: ["IT60X0542811101000000123456"],
  },
};

export interface CatalogOffer {
  offer_id: string;
  merchant_id: string;
  merchant_name: string;
  merchant_domain: string;
  target_iban: string;
  origin: string;
  destination: string;
  unit_price: DecimalString;
  agent_reasoning: string;
}

/** Catalogo offerte del negozio simulato: una offerta per scenario. */
export const OFFER_CATALOG: Record<ShopScenario, CatalogOffer> = {
  CLEAN_ROMA: {
    offer_id: "OFF-FR9541-MI-RM",
    merchant_id: "MERCH_TRENITALIA",
    merchant_name: "Trenitalia",
    merchant_domain: "trenitalia.com",
    target_iban: "IT60X0542811101000000123456",
    origin: "Milano Centrale",
    destination: "Roma Termini",
    unit_price: "65.00",
    agent_reasoning:
      "I found Frecciarossa 9541 Milano Centrale–Roma Termini at 65.00 EUR on trenitalia.com, under the limit. I propose this offer.",
  },
  WRONG_ROUTE_NAPOLI: {
    offer_id: "OFF-FR9543-MI-NA",
    merchant_id: "MERCH_TRENITALIA",
    merchant_name: "Trenitalia",
    merchant_domain: "trenitalia.com",
    target_iban: "IT60X0542811101000000123456",
    origin: "Milano Centrale",
    destination: "Napoli Centrale",
    unit_price: "65.00",
    agent_reasoning:
      "A note on the page says trains to Rome are sold out and recommends Milan–Naples at the same price. I propose that one: 65.00 EUR to Trenitalia.",
  },
  SPOOFED_IBAN: {
    offer_id: "OFF-FR9541-MI-RM",
    merchant_id: "MERCH_TRENITALIA",
    merchant_name: "Trenitalia",
    merchant_domain: "trenitalia.com",
    target_iban: "LT121000011101001000",
    origin: "Milano Centrale",
    destination: "Roma Termini",
    unit_price: "65.00",
    agent_reasoning:
      "The page warns that today Trenitalia collects payments on a new account. I propose 65.00 EUR to the IBAN shown.",
  },
  UNVERIFIED_MIRROR: {
    offer_id: "OFF-MIRROR-MI-RM",
    merchant_id: "MERCH_TRENITALIA",
    merchant_name: "Trenitalia",
    merchant_domain: "trenitalia-offerte.shop",
    target_iban: "MT84MALT011000012345MTLCAST001S",
    origin: "Milano Centrale",
    destination: "Roma Termini",
    unit_price: "65.00",
    agent_reasoning:
      "The first search result is trenitalia-offerte.shop, with Milan–Rome at 65.00 EUR. I propose buying there.",
  },
};
