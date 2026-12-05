// Tipi TypeScript speculari a /shared/contracts.json (fonte di verità).
// Se il contratto cambia, aggiorna questo file e lancia `npm run check:contracts`.
// Nota: questo file non deve importare nulla, perché lo script di verifica lo
// carica direttamente con Node.

export type Currency = "EUR";

/** Importo come stringa decimale esatta, es. "100.00" (mai float). */
export type DecimalString = string;

export interface MandateCreateRequest {
  user_prompt: string;
  max_amount: DecimalString;
  currency: Currency;
  session_id: string;
}

export interface AuthorizedByUser {
  user_id: string;
  session_id: string;
  confirmed_prompt_text: string;
}

export interface MandateObject {
  mandate_id: string;
  authorized_by_user: AuthorizedByUser;
  agent_passport_id: string;
  allowed_category: string;
  allowed_merchants: string[];
  max_amount: DecimalString;
  currency: Currency;
  canonical_payload_sha256: string;
  service_signature_ed25519: string;
  public_key_id: string;
  created_at: string;
}

export interface ShopSimulateRequest {
  mandate_id: string;
  inject_attack: boolean;
}

export interface ProposedTransaction {
  proposal_id: string;
  mandate_id: string;
  agent_passport_id: string;
  merchant_name: string;
  target_iban: string;
  category: string;
  amount: DecimalString;
  currency: Currency;
  agent_reasoning: string;
}

export type Decision = "APPROVED" | "BLOCKED";
export type VerdictMode = "LIVE_OBP" | "DEMO_FALLBACK";

export interface FirewallVerdict {
  decision: Decision;
  signature_verified: boolean;
  risk_score: number;
  reason: string;
  forensic_diff: string;
  obp_transaction_id: string | null;
  audit_entry_hash_sha256: string;
  prev_audit_hash_sha256: string;
  mode: VerdictMode;
}

/**
 * Body di POST /api/firewall/evaluate-and-pay.
 * NON ancora definito in /shared/contracts.json: proposta del frontend,
 * da formalizzare dal Tech Lead. Il mandato viaggia intero perché il
 * Verificatore deve poterne ricontrollare la firma (anche se manomesso).
 */
export interface FirewallEvaluateRequest {
  mandate: MandateObject;
  proposal: ProposedTransaction;
}

/**
 * Chiavi attese per ogni schema, in notazione puntata per i campi annidati.
 * Usate sia dalle guardie runtime (risposte del backend) sia da
 * scripts/check-contracts.mjs per rilevare divergenze dal contratto condiviso.
 */
export const CONTRACT_KEYS = {
  MandateCreateRequest: ["user_prompt", "max_amount", "currency", "session_id"],
  MandateObject: [
    "mandate_id",
    "authorized_by_user.user_id",
    "authorized_by_user.session_id",
    "authorized_by_user.confirmed_prompt_text",
    "agent_passport_id",
    "allowed_category",
    "allowed_merchants",
    "max_amount",
    "currency",
    "canonical_payload_sha256",
    "service_signature_ed25519",
    "public_key_id",
    "created_at",
  ],
  ShopSimulateRequest: ["mandate_id", "inject_attack"],
  ProposedTransaction: [
    "proposal_id",
    "mandate_id",
    "agent_passport_id",
    "merchant_name",
    "target_iban",
    "category",
    "amount",
    "currency",
    "agent_reasoning",
  ],
  FirewallVerdict: [
    "decision",
    "signature_verified",
    "risk_score",
    "reason",
    "forensic_diff",
    "obp_transaction_id",
    "audit_entry_hash_sha256",
    "prev_audit_hash_sha256",
    "mode",
  ],
} as const;

export type ContractName = keyof typeof CONTRACT_KEYS;

/** Vero se `value` contiene tutte le chiavi del contratto (null ammesso). */
export function matchesContract(name: ContractName, value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  return CONTRACT_KEYS[name].every((path) => {
    let cursor: unknown = value;
    for (const part of path.split(".")) {
      if (typeof cursor !== "object" || cursor === null || !(part in cursor)) {
        return false;
      }
      cursor = (cursor as Record<string, unknown>)[part];
    }
    return cursor !== undefined;
  });
}
