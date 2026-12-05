// Verificatore Isolato Zero-Trust (versione frontend).
// Riceve SOLO mandato firmato + proposta: non vede la pagina web letta dall'agente.
import type { MandateObject, ProposedTransaction } from "./contracts";
import { verifyText, sha256Hex } from "./crypto";
import { BENEFICIARY_REGISTRY } from "./demo-data";
import { canonicalJson, compactIban, formatAmount, formatIban, toCents } from "./format";

export type CheckKey =
  | "mandate_id"
  | "agent_passport_id"
  | "merchant_name"
  | "target_iban"
  | "category"
  | "amount";

export interface FieldCheck {
  key: CheckKey;
  label: string;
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

/** Payload firmato: il mandato senza i campi della firma stessa. */
export function canonicalMandatePayload(mandate: MandateObject): string {
  const payload: Record<string, unknown> = { ...mandate };
  delete payload.canonical_payload_sha256;
  delete payload.service_signature_ed25519;
  return canonicalJson(payload);
}

export function verifyMandateSignature(
  mandate: MandateObject,
  trustedKeys: ReadonlyMap<string, Uint8Array>,
): SignatureCheck {
  const canonical = canonicalMandatePayload(mandate);
  if (sha256Hex(canonical) !== mandate.canonical_payload_sha256) {
    return {
      verified: false,
      detail: "L'hash SHA-256 del mandato canonico non corrisponde: il contenuto è stato alterato dopo la firma.",
    };
  }
  const publicKey = trustedKeys.get(mandate.public_key_id);
  if (!publicKey) {
    return {
      verified: false,
      detail: `Chiave pubblica "${mandate.public_key_id}" sconosciuta al Verificatore.`,
    };
  }
  if (!verifyText(canonical, mandate.service_signature_ed25519, publicKey)) {
    return { verified: false, detail: "Firma Ed25519 non valida per questo mandato." };
  }
  return { verified: true, detail: "Firma Ed25519 valida con la chiave pubblica fidata." };
}

function allowedIbans(mandate: MandateObject): string[] {
  return mandate.allowed_merchants.flatMap((m) => BENEFICIARY_REGISTRY[m] ?? []);
}

/** Confronto campo per campo tra ciò che il mandato consente e ciò che l'agente propone. */
export function compareProposal(
  mandate: MandateObject,
  proposal: ProposedTransaction,
): FieldCheck[] {
  const ibans = allowedIbans(mandate);
  const proposedCents = toCents(proposal.amount);
  const maxCents = toCents(mandate.max_amount);
  const amountOk =
    proposal.currency === mandate.currency &&
    proposedCents !== null &&
    maxCents !== null &&
    proposedCents > 0 &&
    proposedCents <= maxCents;

  return [
    {
      key: "mandate_id",
      label: "Mandato",
      allowed: mandate.mandate_id,
      proposed: proposal.mandate_id,
      ok: proposal.mandate_id === mandate.mandate_id,
      weight: 60,
    },
    {
      key: "agent_passport_id",
      label: "Agente",
      allowed: mandate.agent_passport_id,
      proposed: proposal.agent_passport_id,
      ok: proposal.agent_passport_id === mandate.agent_passport_id,
      weight: 60,
    },
    {
      key: "merchant_name",
      label: "Beneficiario",
      allowed: mandate.allowed_merchants.join(", ") || "nessuno",
      proposed: proposal.merchant_name,
      ok: mandate.allowed_merchants.includes(proposal.merchant_name),
      weight: 45,
    },
    {
      key: "target_iban",
      label: "IBAN",
      allowed: ibans.map(formatIban).join(", ") || "nessun IBAN registrato",
      proposed: formatIban(proposal.target_iban),
      ok: ibans.includes(compactIban(proposal.target_iban)),
      weight: 40,
    },
    {
      key: "category",
      label: "Categoria",
      allowed: mandate.allowed_category,
      proposed: proposal.category,
      ok: proposal.category === mandate.allowed_category,
      weight: 25,
    },
    {
      key: "amount",
      label: "Importo",
      allowed: `fino a ${formatAmount(mandate.max_amount)} ${mandate.currency}`,
      proposed: `${formatAmount(proposal.amount)} ${proposal.currency}`,
      ok: amountOk,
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

export function assess(signature: SignatureCheck, checks: FieldCheck[]): Assessment {
  const failed = checks.filter((c) => !c.ok);
  const has = (key: CheckKey) => failed.some((c) => c.key === key);

  if (signature.verified && failed.length === 0) {
    return {
      approved: true,
      riskScore: BASELINE_RISK,
      reason: "La proposta rientra nel mandato firmato: beneficiario registrato, importo entro il limite, agente delegato corretto.",
      forensicDiff: "Nessuna deviazione: ogni campo della proposta rientra nel mandato firmato.",
    };
  }

  const riskScore = signature.verified
    ? Math.min(100, BASELINE_RISK + failed.reduce((sum, c) => sum + c.weight, 0))
    : 100;

  let reason: string;
  if (!signature.verified) {
    reason = `Mandato non attendibile. ${signature.detail}`;
  } else if (has("mandate_id") || has("agent_passport_id")) {
    reason = "La proposta non arriva dall'agente delegato per questo mandato.";
  } else if (has("merchant_name") || has("target_iban")) {
    reason = "L'agente vuole pagare un beneficiario che il mandato non autorizza: schema tipico di prompt injection (agent hijacking).";
  } else if (has("amount")) {
    reason = "L'importo supera il limite firmato dall'utente.";
  } else {
    reason = "La categoria di spesa non è quella autorizzata dal mandato.";
  }

  const lines = failed.map(
    (c) => `- ${c.key}: il mandato consente "${c.allowed}", l'agente propone "${c.proposed}"`,
  );
  if (!signature.verified) lines.unshift(`- signature: ${signature.detail}`);

  return { approved: false, riskScore, reason, forensicDiff: lines.join("\n") };
}
