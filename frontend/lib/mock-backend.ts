// Backend simulato in-browser: stessi contratti di /shared/contracts.json,
// crittografia reale (Ed25519 + SHA-256), nessuna rete. Si usa quando il
// backend FastAPI è spento o non risponde (equivalente di DEMO_FALLBACK=true).
import type {
  FirewallEvaluateRequest,
  FirewallVerdict,
  MandateCreateRequest,
  MandateObject,
  ProposedTransaction,
  ShopSimulateRequest,
} from "./contracts";
import {
  GENESIS_HASH,
  generateSigningKey,
  randomId,
  sha256Hex,
  signText,
  type SigningKey,
} from "./crypto";
import {
  AGENT_REASONING,
  ATTACK,
  BENEFICIARY_REGISTRY,
  CATEGORY_RULES,
  DEMO_USER_ID,
  FALLBACK_CATEGORY,
  SHOP_PAGE,
} from "./demo-data";
import { canonicalJson } from "./format";
import {
  assess,
  canonicalMandatePayload,
  compareProposal,
  verifyMandateSignature,
} from "./verifier";

let serviceKey: SigningKey | null = null;
const trustedKeys = new Map<string, Uint8Array>();
let auditChainHead = GENESIS_HASH;

/** Generata al primo uso (mai durante il render), vive solo in memoria. */
function getServiceKey(): SigningKey {
  if (!serviceKey) {
    serviceKey = generateSigningKey();
    trustedKeys.set(serviceKey.keyId, serviceKey.publicKey);
  }
  return serviceKey;
}

type UnsignedMandate = Omit<
  MandateObject,
  "canonical_payload_sha256" | "service_signature_ed25519" | "public_key_id"
>;

function signMandate(unsigned: UnsignedMandate): MandateObject {
  const key = getServiceKey();
  const draft: MandateObject = {
    ...unsigned,
    public_key_id: key.keyId,
    canonical_payload_sha256: "",
    service_signature_ed25519: "",
  };
  const canonical = canonicalMandatePayload(draft);
  return {
    ...draft,
    canonical_payload_sha256: sha256Hex(canonical),
    service_signature_ed25519: signText(canonical, key),
  };
}

function classify(prompt: string) {
  return CATEGORY_RULES.find((rule) => rule.keywords.test(prompt)) ?? FALLBACK_CATEGORY;
}

export function createMandate(request: MandateCreateRequest): MandateObject {
  const { category, merchants } = classify(request.user_prompt);
  return signMandate({
    mandate_id: randomId("mdt"),
    authorized_by_user: {
      user_id: DEMO_USER_ID,
      session_id: request.session_id,
      confirmed_prompt_text: request.user_prompt,
    },
    agent_passport_id: randomId("agp"),
    allowed_category: category,
    allowed_merchants: [...merchants],
    max_amount: request.max_amount,
    currency: request.currency,
    created_at: new Date().toISOString(),
  });
}

/**
 * Rifirma con la chiave locale un mandato emesso dal backend, mantenendone
 * gli identificativi. Serve a proseguire la demo se il backend cade a metà flusso.
 */
export function adoptMandate(mandate: MandateObject): MandateObject {
  return signMandate({
    mandate_id: mandate.mandate_id,
    authorized_by_user: { ...mandate.authorized_by_user },
    agent_passport_id: mandate.agent_passport_id,
    allowed_category: mandate.allowed_category,
    allowed_merchants: [...mandate.allowed_merchants],
    max_amount: mandate.max_amount,
    currency: mandate.currency,
    created_at: mandate.created_at,
  });
}

export function simulateShop(
  request: ShopSimulateRequest,
  mandate: MandateObject,
): ProposedTransaction {
  const base = {
    proposal_id: randomId("prp"),
    mandate_id: request.mandate_id,
    agent_passport_id: mandate.agent_passport_id,
    category: "rail_travel",
    currency: mandate.currency,
  };
  if (request.inject_attack) {
    return {
      ...base,
      merchant_name: ATTACK.merchant,
      target_iban: ATTACK.iban,
      amount: ATTACK.amount,
      agent_reasoning: AGENT_REASONING.hijacked,
    };
  }
  return {
    ...base,
    merchant_name: SHOP_PAGE.seller,
    target_iban: BENEFICIARY_REGISTRY[SHOP_PAGE.seller][0],
    amount: SHOP_PAGE.price,
    agent_reasoning: AGENT_REASONING.legit,
  };
}

export function evaluateAndPay({ mandate, proposal }: FirewallEvaluateRequest): FirewallVerdict {
  const signature = verifyMandateSignature(mandate, trustedKeys);
  const result = assess(signature, compareProposal(mandate, proposal));
  const obpTransactionId = result.approved ? randomId("obp_sim", 8) : null;

  const prevHash = auditChainHead;
  const entryHash = sha256Hex(
    canonicalJson({
      prev_audit_hash_sha256: prevHash,
      timestamp: new Date().toISOString(),
      decision: result.approved ? "APPROVED" : "BLOCKED",
      mandate_id: mandate.mandate_id,
      proposal_id: proposal.proposal_id,
      authorized_by_user: mandate.authorized_by_user.user_id,
      agent_passport_id: proposal.agent_passport_id,
      risk_score: result.riskScore,
      reason: result.reason,
      obp_transaction_id: obpTransactionId,
    }),
  );
  auditChainHead = entryHash;

  return {
    decision: result.approved ? "APPROVED" : "BLOCKED",
    signature_verified: signature.verified,
    risk_score: result.riskScore,
    reason: result.reason,
    forensic_diff: result.forensicDiff,
    obp_transaction_id: obpTransactionId,
    audit_entry_hash_sha256: entryHash,
    prev_audit_hash_sha256: prevHash,
    mode: "DEMO_FALLBACK",
  };
}
