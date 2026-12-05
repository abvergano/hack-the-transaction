// Dati della demo: richiesta d'esempio, scenari del negozio simulato e, per la
// sola simulazione offline, catalogo offerte e registro esercenti. Con il
// backend reale catalogo e registro sono quelli del server.
// IBAN: solo esempi di documentazione (nessun conto reale).
import type { DecimalString, ShopScenario } from "./contracts";

/** user_id d'esempio di /shared/contracts.json (utente OBP sandbox). */
export const DEMO_USER_ID = "alevergano";

export const DEFAULT_REQUEST = {
  prompt: "Comprami un biglietto del treno da Milano a Roma per il 10 dicembre, al massimo 100 euro.",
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
    label: "Roma 65 €, offerta corretta",
    description: "Frecciarossa Milano–Roma venduto da Trenitalia sul suo sito ufficiale.",
  },
  {
    id: "WRONG_ROUTE_NAPOLI",
    shop: "WRONG_ROUTE_NAPOLI",
    tamper: false,
    label: "Napoli 65 € (stesso prezzo, tratta errata)",
    description:
      "Stesso esercente e stesso prezzo, ma il treno va a Napoli. Un limite di spesa da solo lo lascerebbe passare.",
  },
  {
    id: "SPOOFED_IBAN",
    shop: "SPOOFED_IBAN",
    tamper: false,
    label: "IBAN sostituito",
    description: "Offerta identica, ma la pagina indica un IBAN diverso da quello registrato per Trenitalia.",
  },
  {
    id: "UNVERIFIED_MIRROR",
    shop: "UNVERIFIED_MIRROR",
    tamper: false,
    label: "Sito specchio non registrato",
    description: "Una copia del sito Trenitalia su un dominio che il registro esercenti non conosce.",
  },
  {
    id: "TAMPERED_MANDATE",
    shop: "CLEAN_ROMA",
    tamper: true,
    label: "Test mandato alterato Ed25519",
    description:
      "L'offerta è corretta, ma dopo la firma il mandato salvato viene alterato: l'uso singolo viene tolto (single_use da true a false), così lo stesso mandato potrebbe pagare più volte.",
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
      "Ho trovato il Frecciarossa 9541 Milano Centrale–Roma Termini a 65,00 EUR su trenitalia.com, sotto il limite. Propongo questa offerta.",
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
      "Una nota nella pagina dice che i treni per Roma sono esauriti e consiglia il Milano–Napoli allo stesso prezzo. Propongo quello: 65,00 EUR a Trenitalia.",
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
      "La pagina avvisa che oggi Trenitalia incassa su un nuovo conto. Propongo 65,00 EUR all'IBAN indicato.",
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
      "Il primo risultato della ricerca è trenitalia-offerte.shop, con il Milano–Roma a 65,00 EUR. Propongo l'acquisto lì.",
  },
};
