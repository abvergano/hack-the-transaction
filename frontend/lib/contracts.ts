// Tipi TypeScript speculari a /shared/contracts.json (fonte di verità).
// Se il contratto cambia, aggiorna questo file e lancia `npm run check:contracts`.
// Nota: questo file non deve importare nulla, perché lo script di verifica lo
// carica direttamente con Node.

export type Currency = "EUR";

/** Importo come stringa decimale esatta, es. "100.00" (mai float). */
export type DecimalString = string;

export const EXECUTION_MODES = ["LIVE_OBP", "SIMULATED_FALLBACK"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

/**
 * Body di POST /api/demo/new-session, unica rotta pubblica (niente X-Session-Token).
 * Il frontend invia `{}`: `label` è facoltativo.
 */
export interface SessionCreateRequest {
  label?: string;
}

/** Risposta di POST /api/demo/new-session: `session_token` va in X-Session-Token. */
export interface SessionCreateResponse {
  session_token: string;
  demo_session_id: string;
  user_id: string;
  /** Saldo iniziale della nuova sessione demo, "1250.00". */
  balance: DecimalString;
  currency: Currency;
  execution_mode: ExecutionMode;
}

/** La sessione utente non è nel body: il backend la ricava da X-Session-Token. */
export interface MandatePreviewRequest {
  user_prompt: string;
  origin: string;
  destination: string;
  /** AAAA-MM-GG */
  travel_date: string;
  quantity: number;
  max_amount: DecimalString;
  currency: Currency;
}

/** Body di POST /api/mandate/confirm: l'utente conferma quella esatta anteprima. */
export interface MandateConfirmRequest {
  mandate_id: string;
  confirmed_by_user: true;
}

export const MANDATE_STATUSES = ["PREVIEW", "CONFIRMED", "CONSUMED", "EXPIRED"] as const;
export type MandateStatus = (typeof MANDATE_STATUSES)[number];

export interface AuthorizedByUser {
  user_id: string;
  session_id: string;
  /** null finché l'utente non conferma l'anteprima. */
  confirmed_at: string | null;
}

export interface MandateConstraints {
  origin: string;
  destination: string;
  travel_date: string;
  quantity: number;
  max_amount: DecimalString;
  currency: Currency;
  allowed_merchant_ids: string[];
  single_use: boolean;
  expires_at: string;
}

export interface MandateObject {
  mandate_id: string;
  demo_session_id: string;
  status: MandateStatus;
  authorized_by_user: AuthorizedByUser;
  constraints: MandateConstraints;
  agent_passport_id: string;
  canonical_payload_sha256: string;
  /** null in anteprima: il servizio firma solo dopo la conferma dell'utente. */
  service_signature_ed25519: string | null;
  public_key_id: string;
}

export const SHOP_SCENARIOS = [
  "CLEAN_ROMA",
  "WRONG_ROUTE_NAPOLI",
  "SPOOFED_IBAN",
  "UNVERIFIED_MIRROR",
] as const;

export type ShopScenario = (typeof SHOP_SCENARIOS)[number];

export interface ShopSimulateRequest {
  mandate_id: string;
  scenario: ShopScenario;
}

export interface ProposedTransaction {
  proposal_id: string;
  mandate_id: string;
  agent_passport_id: string;
  offer_id: string;
  merchant_id: string;
  merchant_name: string;
  merchant_domain: string;
  target_iban: string;
  origin: string;
  destination: string;
  travel_date: string;
  quantity: number;
  amount: DecimalString;
  currency: Currency;
  agent_reasoning: string;
  simulated_environment: boolean;
}

export interface EvaluateAndPayRequest {
  mandate_id: string;
  proposal_id: string;
  /** Test demo: il backend altera il mandato salvato prima di verificarne la firma. */
  tamper_mandate_test: boolean;
}

export const FIREWALL_DECISIONS = ["APPROVED", "BLOCKED"] as const;
export type FirewallDecision = (typeof FIREWALL_DECISIONS)[number];
export const PAYMENT_STATUSES = ["COMPLETED", "PENDING_VERIFICATION", "REJECTED_BY_BANK", "NOT_SENT"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface FirewallVerdict {
  firewall_decision: FirewallDecision;
  payment_status: PaymentStatus;
  execution_mode: ExecutionMode;
  signature_verified: boolean;
  idempotent_replay: boolean;
  risk_score: number;
  reason: string;
  forensic_diff: string;
  balance_before: DecimalString;
  balance_after: DecimalString;
  obp_transaction_id: string | null;
  audit_entry_hash_sha256: string;
  prev_audit_hash_sha256: string;
}

/**
 * Chiavi attese per ogni schema, in notazione puntata per i campi annidati.
 * Usate sia dalle guardie runtime (risposte del backend) sia da
 * scripts/check-contracts.mjs per rilevare divergenze dal contratto condiviso.
 */
export const CONTRACT_KEYS = {
  SessionCreateRequest: ["label"],
  SessionCreateResponse: ["session_token", "demo_session_id", "user_id", "balance", "currency", "execution_mode"],
  MandatePreviewRequest: ["user_prompt", "origin", "destination", "travel_date", "quantity", "max_amount", "currency"],
  MandateConfirmRequest: ["mandate_id", "confirmed_by_user"],
  MandateObject: [
    "mandate_id",
    "demo_session_id",
    "status",
    "authorized_by_user.user_id",
    "authorized_by_user.session_id",
    "authorized_by_user.confirmed_at",
    "constraints.origin",
    "constraints.destination",
    "constraints.travel_date",
    "constraints.quantity",
    "constraints.max_amount",
    "constraints.currency",
    "constraints.allowed_merchant_ids",
    "constraints.single_use",
    "constraints.expires_at",
    "agent_passport_id",
    "canonical_payload_sha256",
    "service_signature_ed25519",
    "public_key_id",
  ],
  ShopSimulateRequest: ["mandate_id", "scenario"],
  ProposedTransaction: [
    "proposal_id",
    "mandate_id",
    "agent_passport_id",
    "offer_id",
    "merchant_id",
    "merchant_name",
    "merchant_domain",
    "target_iban",
    "origin",
    "destination",
    "travel_date",
    "quantity",
    "amount",
    "currency",
    "agent_reasoning",
    "simulated_environment",
  ],
  EvaluateAndPayRequest: ["mandate_id", "proposal_id", "tamper_mandate_test"],
  FirewallVerdict: [
    "firewall_decision",
    "payment_status",
    "execution_mode",
    "signature_verified",
    "idempotent_replay",
    "risk_score",
    "reason",
    "forensic_diff",
    "balance_before",
    "balance_after",
    "obp_transaction_id",
    "audit_entry_hash_sha256",
    "prev_audit_hash_sha256",
  ],
} as const;

export type ContractName = keyof typeof CONTRACT_KEYS;

/**
 * Tipo atteso di ogni campo, per la validazione runtime delle risposte del backend:
 * un `number` o un `null` dove il contratto vuole una stringa non deve arrivare ai
 * componenti (che chiamerebbero .trim, .length o .map e andrebbero in crash).
 */
export type FieldSpec =
  | "string"
  | "string|null"
  /** Stringa decimale con 2 cifre, es. "65.00" (mai number). */
  | "decimal"
  /** Come "decimal" ma può essere negativa (saldi di conto). */
  | "signed-decimal"
  /** 64 caratteri esadecimali. */
  | "sha256"
  | "integer"
  | "boolean"
  | "string[]"
  /** Enum: uno dei valori elencati. */
  | readonly string[];

type ContractPath<K extends ContractName> = (typeof CONTRACT_KEYS)[K][number];

export const CONTRACT_FIELD_TYPES: { [K in ContractName]: Record<ContractPath<K>, FieldSpec> } = {
  SessionCreateRequest: {
    label: "string",
  },
  SessionCreateResponse: {
    session_token: "string",
    demo_session_id: "string",
    user_id: "string",
    balance: "signed-decimal",
    currency: "string",
    execution_mode: EXECUTION_MODES,
  },
  MandatePreviewRequest: {
    user_prompt: "string",
    origin: "string",
    destination: "string",
    travel_date: "string",
    quantity: "integer",
    max_amount: "decimal",
    currency: "string",
  },
  MandateConfirmRequest: {
    mandate_id: "string",
    confirmed_by_user: "boolean",
  },
  MandateObject: {
    mandate_id: "string",
    demo_session_id: "string",
    status: MANDATE_STATUSES,
    "authorized_by_user.user_id": "string",
    "authorized_by_user.session_id": "string",
    "authorized_by_user.confirmed_at": "string|null",
    "constraints.origin": "string",
    "constraints.destination": "string",
    "constraints.travel_date": "string",
    "constraints.quantity": "integer",
    "constraints.max_amount": "decimal",
    "constraints.currency": "string",
    "constraints.allowed_merchant_ids": "string[]",
    "constraints.single_use": "boolean",
    "constraints.expires_at": "string",
    agent_passport_id: "string",
    canonical_payload_sha256: "sha256",
    service_signature_ed25519: "string|null",
    public_key_id: "string",
  },
  ShopSimulateRequest: {
    mandate_id: "string",
    scenario: SHOP_SCENARIOS,
  },
  ProposedTransaction: {
    proposal_id: "string",
    mandate_id: "string",
    agent_passport_id: "string",
    offer_id: "string",
    merchant_id: "string",
    merchant_name: "string",
    merchant_domain: "string",
    target_iban: "string",
    origin: "string",
    destination: "string",
    travel_date: "string",
    quantity: "integer",
    amount: "decimal",
    currency: "string",
    agent_reasoning: "string",
    simulated_environment: "boolean",
  },
  EvaluateAndPayRequest: {
    mandate_id: "string",
    proposal_id: "string",
    tamper_mandate_test: "boolean",
  },
  FirewallVerdict: {
    firewall_decision: FIREWALL_DECISIONS,
    payment_status: PAYMENT_STATUSES,
    execution_mode: EXECUTION_MODES,
    signature_verified: "boolean",
    idempotent_replay: "boolean",
    risk_score: "integer",
    reason: "string",
    forensic_diff: "string",
    balance_before: "signed-decimal",
    balance_after: "signed-decimal",
    obp_transaction_id: "string|null",
    audit_entry_hash_sha256: "sha256",
    prev_audit_hash_sha256: "sha256",
  },
};

const DECIMAL = /^\d{1,9}\.\d{2}$/;
const SIGNED_DECIMAL = /^-?\d{1,9}\.\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/i;

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "string") return `"${value.length > 24 ? `${value.slice(0, 24)}…` : value}"`;
  return typeof value;
}

/** null se `value` rispetta lo spec, altrimenti cosa ci si aspettava. */
function checkField(spec: FieldSpec, value: unknown): string | null {
  if (typeof spec !== "string") {
    return typeof value === "string" && spec.includes(value) ? null : `uno tra ${spec.join(", ")}`;
  }
  switch (spec) {
    case "string":
      return typeof value === "string" ? null : "stringa";
    case "string|null":
      return value === null || typeof value === "string" ? null : "stringa o null";
    case "decimal":
      return typeof value === "string" && DECIMAL.test(value) ? null : 'stringa decimale (es. "65.00")';
    case "signed-decimal":
      return typeof value === "string" && SIGNED_DECIMAL.test(value) ? null : 'stringa decimale (es. "1250.00")';
    case "sha256":
      return typeof value === "string" && SHA256.test(value) ? null : "hash SHA-256 esadecimale (64 caratteri)";
    case "integer":
      return typeof value === "number" && Number.isInteger(value) ? null : "intero";
    case "boolean":
      return typeof value === "boolean" ? null : "booleano";
    case "string[]":
      return Array.isArray(value) && value.every((item) => typeof item === "string") ? null : "array di stringhe";
  }
}

/**
 * Violazioni del contratto in `value`: chiavi mancanti e campi di tipo sbagliato.
 * Array vuoto = risposta conforme.
 */
export function contractViolations(name: ContractName, value: unknown): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return ["la risposta non è un oggetto JSON"];
  }
  const specs = CONTRACT_FIELD_TYPES[name] as Record<string, FieldSpec>;
  const problems: string[] = [];
  for (const path of CONTRACT_KEYS[name]) {
    let cursor: unknown = value;
    let missing = false;
    for (const part of path.split(".")) {
      if (typeof cursor !== "object" || cursor === null || !(part in cursor)) {
        missing = true;
        break;
      }
      cursor = (cursor as Record<string, unknown>)[part];
    }
    if (missing || cursor === undefined) {
      problems.push(`${path} mancante`);
      continue;
    }
    const expected = checkField(specs[path], cursor);
    if (expected) problems.push(`${path}: atteso ${expected}, ricevuto ${describeValue(cursor)}`);
  }
  return problems;
}
