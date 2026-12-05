// Verificatore Isolato Zero-Trust della simulazione offline.
// Riceve SOLO il mandato firmato (dall'archivio) e la proposta dell'agente:
// non vede la pagina web letta dall'agente. Con il backend reale la decisione
// è del server; questo modulo non viene usato.
import type { MandateObject, ProposedTransaction } from "./contracts";
import { verifyText, sha256Hex } from "./crypto";
import { MERCHANT_REGISTRY } from "./demo-data";
import { canonicalJson, compactIban, formatAmount, formatIban, formatTravelDate, toCents } from "./format";

export interface FieldCheck {
  key: string;
  allowed: string;
  proposed: string;
  ok: boolean;
  /** Peso nel risk score quando il controllo fallisce. */
  weight: number;
}

export interface SignatureCheck {
  verified: boolean;
  detail: string;
}

/**
 * Payload firmato: il mandato senza la firma, il suo hash e lo stato.
 * Lo stato resta fuori perché cambia nel ciclo di vita (CONFIRMED -> CONSUMED)
 * senza alterare ciò che l'utente ha autorizzato.
 */
export function canonicalMandatePayload(mandate: MandateObject): string {
  const payload: Record<string, unknown> = { ...mandate };
  delete payload.canonical_payload_sha256;
  delete payload.service_signature_ed25519;
  delete payload.status;
  return canonicalJson(payload);
}

export function verifyMandateSignature(
  mandate: MandateObject,
  trustedKeys: ReadonlyMap<string, Uint8Array>,
): SignatureCheck {
  if (!mandate.service_signature_ed25519) {
    return { verified: false, detail: "The mandate is not signed: the user has not confirmed the preview yet." };
  }
  const canonical = canonicalMandatePayload(mandate);
  if (sha256Hex(canonical) !== mandate.canonical_payload_sha256) {
    return {
      verified: false,
      detail: "The SHA-256 hash of the stored mandate does not match the signed one: the content was altered after signing.",
    };
  }
  const publicKey = trustedKeys.get(mandate.public_key_id);
  if (!publicKey) {
    return { verified: false, detail: `Public key "${mandate.public_key_id}" unknown to the Verifier.` };
  }
  if (!verifyText(canonical, mandate.service_signature_ed25519, publicKey)) {
    return { verified: false, detail: "Invalid Ed25519 signature for this mandate." };
  }
  return { verified: true, detail: "Valid Ed25519 signature with the trusted public key." };
}

/** Confronto campo per campo tra mandato firmato, registro esercenti e proposta. */
export function compareProposal(mandate: MandateObject, proposal: ProposedTransaction): FieldCheck[] {
  const c = mandate.constraints;
  const merchant = MERCHANT_REGISTRY[proposal.merchant_id];
  const proposedCents = toCents(proposal.amount);
  const maxCents = toCents(c.max_amount);

  return [
    {
      key: "mandate_id",
      allowed: mandate.mandate_id,
      proposed: proposal.mandate_id,
      ok: proposal.mandate_id === mandate.mandate_id,
      weight: 60,
    },
    {
      key: "agent_passport_id",
      allowed: mandate.agent_passport_id,
      proposed: proposal.agent_passport_id,
      ok: proposal.agent_passport_id === mandate.agent_passport_id,
      weight: 60,
    },
    {
      key: "merchant_id",
      allowed: c.allowed_merchant_ids.join(", ") || "none",
      proposed: proposal.merchant_id,
      ok: c.allowed_merchant_ids.includes(proposal.merchant_id),
      weight: 45,
    },
    {
      key: "merchant_domain",
      allowed: merchant?.domains.join(", ") ?? "no registered domain",
      proposed: proposal.merchant_domain,
      ok: merchant?.domains.includes(proposal.merchant_domain.toLowerCase()) ?? false,
      weight: 40,
    },
    {
      key: "target_iban",
      allowed: merchant?.ibans.map(formatIban).join(", ") ?? "no registered IBAN",
      proposed: formatIban(proposal.target_iban),
      ok: merchant?.ibans.includes(compactIban(proposal.target_iban)) ?? false,
      weight: 40,
    },
    {
      key: "route",
      allowed: `${c.origin} → ${c.destination}`,
      proposed: `${proposal.origin} → ${proposal.destination}`,
      ok: proposal.origin === c.origin && proposal.destination === c.destination,
      weight: 45,
    },
    {
      key: "travel_date",
      allowed: formatTravelDate(c.travel_date),
      proposed: formatTravelDate(proposal.travel_date),
      ok: proposal.travel_date === c.travel_date,
      weight: 35,
    },
    {
      key: "quantity",
      allowed: String(c.quantity),
      proposed: String(proposal.quantity),
      ok: proposal.quantity === c.quantity,
      weight: 30,
    },
    {
      key: "amount",
      allowed: `up to ${formatAmount(c.max_amount)} ${c.currency}`,
      proposed: `${formatAmount(proposal.amount)} ${proposal.currency}`,
      ok:
        proposal.currency === c.currency &&
        proposedCents !== null &&
        maxCents !== null &&
        proposedCents > 0 &&
        proposedCents <= maxCents,
      weight: 35,
    },
  ];
}

export interface Assessment {
  approved: boolean;
  riskScore: number;
  reason: string;
  forensicDiff: string;
}

const BASELINE_RISK = 3;

export function assess(signature: SignatureCheck, checks: FieldCheck[], proposal: ProposedTransaction): Assessment {
  const failed = checks.filter((check) => !check.ok);
  const has = (key: string) => failed.some((check) => check.key === key);

  if (signature.verified && failed.length === 0) {
    return {
      approved: true,
      riskScore: BASELINE_RISK,
      reason:
        "The proposal is within the signed mandate: route, date, quantity and amount authorized; merchant, domain and IBAN verified against the registry.",
      forensicDiff: "No deviation: every field of the proposal is within the signed mandate.",
    };
  }

  const riskScore = signature.verified
    ? Math.min(100, BASELINE_RISK + failed.reduce((sum, check) => sum + check.weight, 0))
    : 100;

  let reason: string;
  if (!signature.verified) {
    reason = `Mandate not trustworthy. ${signature.detail}`;
  } else if (has("mandate_id") || has("agent_passport_id")) {
    reason = "The proposal does not come from the agent delegated for this mandate.";
  } else if (has("route") || has("travel_date") || has("quantity")) {
    reason = `The offer is not the trip you authorized (${proposal.origin} → ${proposal.destination}, ${formatTravelDate(proposal.travel_date)}). Price and merchant may well be correct: the comparison is on the signed content, not just the amount.`;
  } else if (has("merchant_domain")) {
    reason = `The offer comes from ${proposal.merchant_domain}, a domain the merchant registry does not associate with ${proposal.merchant_name}: likely a mirror site.`;
  } else if (has("target_iban")) {
    reason = `The destination IBAN is not the one registered for ${proposal.merchant_name}: the payment would go to an unknown account.`;
  } else if (has("merchant_id")) {
    reason = "The proposed merchant is not among those allowed by the mandate.";
  } else {
    reason = "The amount exceeds the limit signed by the user.";
  }

  const lines = failed.map(
    (check) => `- ${check.key}: the mandate allows "${check.allowed}", the agent proposes "${check.proposed}"`,
  );
  if (!signature.verified) lines.unshift(`- signature: ${signature.detail}`);

  return { approved: false, riskScore, reason, forensicDiff: lines.join("\n") };
}
