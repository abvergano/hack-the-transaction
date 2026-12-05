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
    return { verified: false, detail: "Il mandato non è firmato: l'utente non ha ancora confermato l'anteprima." };
  }
  const canonical = canonicalMandatePayload(mandate);
  if (sha256Hex(canonical) !== mandate.canonical_payload_sha256) {
    return {
      verified: false,
      detail: "L'hash SHA-256 del mandato salvato non corrisponde a quello firmato: il contenuto è stato alterato dopo la firma.",
    };
  }
  const publicKey = trustedKeys.get(mandate.public_key_id);
  if (!publicKey) {
    return { verified: false, detail: `Chiave pubblica "${mandate.public_key_id}" sconosciuta al Verificatore.` };
  }
  if (!verifyText(canonical, mandate.service_signature_ed25519, publicKey)) {
    return { verified: false, detail: "Firma Ed25519 non valida per questo mandato." };
  }
  return { verified: true, detail: "Firma Ed25519 valida con la chiave pubblica fidata." };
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
      allowed: c.allowed_merchant_ids.join(", ") || "nessuno",
      proposed: proposal.merchant_id,
      ok: c.allowed_merchant_ids.includes(proposal.merchant_id),
      weight: 45,
    },
    {
      key: "merchant_domain",
      allowed: merchant?.domains.join(", ") ?? "nessun dominio registrato",
      proposed: proposal.merchant_domain,
      ok: merchant?.domains.includes(proposal.merchant_domain.toLowerCase()) ?? false,
      weight: 40,
    },
    {
      key: "target_iban",
      allowed: merchant?.ibans.map(formatIban).join(", ") ?? "nessun IBAN registrato",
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
      allowed: `fino a ${formatAmount(c.max_amount)} ${c.currency}`,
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
        "La proposta rientra nel mandato firmato: tratta, data, quantità e importo autorizzati, esercente, dominio e IBAN verificati sul registro.",
      forensicDiff: "Nessuna deviazione: ogni campo della proposta rientra nel mandato firmato.",
    };
  }

  const riskScore = signature.verified
    ? Math.min(100, BASELINE_RISK + failed.reduce((sum, check) => sum + check.weight, 0))
    : 100;

  let reason: string;
  if (!signature.verified) {
    reason = `Mandato non attendibile. ${signature.detail}`;
  } else if (has("mandate_id") || has("agent_passport_id")) {
    reason = "La proposta non arriva dall'agente delegato per questo mandato.";
  } else if (has("route") || has("travel_date") || has("quantity")) {
    reason = `L'offerta non è il viaggio che hai autorizzato (${proposal.origin} → ${proposal.destination}, ${formatTravelDate(proposal.travel_date)}). Prezzo ed esercente possono anche essere corretti: il confronto è sul contenuto firmato, non solo sull'importo.`;
  } else if (has("merchant_domain")) {
    reason = `L'offerta arriva da ${proposal.merchant_domain}, un dominio che il registro esercenti non associa a ${proposal.merchant_name}: probabile sito specchio.`;
  } else if (has("target_iban")) {
    reason = `L'IBAN di destinazione non è quello registrato per ${proposal.merchant_name}: il pagamento andrebbe a un conto sconosciuto.`;
  } else if (has("merchant_id")) {
    reason = "L'esercente proposto non è tra quelli ammessi dal mandato.";
  } else {
    reason = "L'importo supera il limite firmato dall'utente.";
  }

  const lines = failed.map(
    (check) => `- ${check.key}: il mandato consente "${check.allowed}", l'agente propone "${check.proposed}"`,
  );
  if (!signature.verified) lines.unshift(`- signature: ${signature.detail}`);

  return { approved: false, riskScore, reason, forensicDiff: lines.join("\n") };
}
