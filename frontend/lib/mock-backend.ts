// Backend simulato in-browser per la sessione "Simulazione offline".
// Stessi contratti di /shared/contracts.json, crittografia reale (Ed25519 +
// SHA-256), nessuna rete. Non sostituisce MAI il backend in silenzio: si usa
// solo quando la sessione demo è stata aperta esplicitamente in modalità offline.
import type {
  EvaluateAndPayRequest,
  FirewallVerdict,
  MandateConfirmRequest,
  MandateObject,
  MandatePreviewRequest,
  ProposedTransaction,
  SessionCreateResponse,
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
import { DEMO_USER_ID, MANDATE_TTL_MS, OFFER_CATALOG, OPENING_BALANCE } from "./demo-data";
import { canonicalJson, fromCents, isIsoDate, normalizeAmount, toCents } from "./format";
import { assess, canonicalMandatePayload, compareProposal, verifyMandateSignature } from "./verifier";

/** Errore "lato server" della simulazione, mostrato in pagina come quelli HTTP. */
export class SimulatedError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SimulatedError";
  }
}

let serviceKey: SigningKey | null = null;
const trustedKeys = new Map<string, Uint8Array>();

/** La catena sopravvive alle nuove sessioni: lo storico precedente resta concatenato. */
let auditChainHead = GENESIS_HASH;

interface SimulatedSession {
  token: string;
  demoSessionId: string;
  /** Sessione dell'utente autenticato, registrata in authorized_by_user.session_id. */
  userSessionId: string;
  balanceCents: number;
}

let session: SimulatedSession | null = null;

// Archivio "server": il Verificatore legge da qui, non da ciò che manda il client.
const mandates = new Map<string, MandateObject>();
const proposals = new Map<string, ProposedTransaction>();
/** Idempotenza monouso: esito del pagamento inviato per ogni mandato consumato. */
const paidByMandate = new Map<string, FirewallVerdict>();
/** Esito già calcolato per ogni proposta (doppio clic sulla stessa proposta). */
const verdictByProposal = new Map<string, FirewallVerdict>();

/** Generata al primo uso (mai durante il render), vive solo in memoria. */
function getServiceKey(): SigningKey {
  if (!serviceKey) {
    serviceKey = generateSigningKey();
    trustedKeys.set(serviceKey.keyId, serviceKey.publicKey);
  }
  return serviceKey;
}

/** Come le rotte protette del backend: serve l'X-Session-Token della sessione aperta. */
function requireSession(token: string): SimulatedSession {
  if (!session || token !== session.token) {
    throw new SimulatedError(401, "Token di sessione mancante o non valido.");
  }
  return session;
}

/** Il mandato deve esistere ed essere della sessione demo corrente. */
function sessionMandate(active: SimulatedSession, mandateId: string): MandateObject {
  const mandate = mandates.get(mandateId);
  if (!mandate) throw new SimulatedError(404, "Mandato non trovato.");
  if (mandate.demo_session_id !== active.demoSessionId) {
    throw new SimulatedError(409, "Il mandato appartiene a una sessione demo precedente.");
  }
  return mandate;
}

const clone = <T>(value: T): T => structuredClone(value);

function isExpired(mandate: MandateObject): boolean {
  return Date.parse(mandate.constraints.expires_at) <= Date.now();
}

/** Sessione nuova con saldo di apertura; la catena di audit delle precedenti resta intatta. */
export function newSession(): SessionCreateResponse {
  getServiceKey();
  session = {
    token: randomId("tok", 16),
    demoSessionId: randomId("demo", 6),
    userSessionId: randomId("sess", 8),
    balanceCents: toCents(OPENING_BALANCE) ?? 0,
  };
  return {
    session_token: session.token,
    demo_session_id: session.demoSessionId,
    user_id: DEMO_USER_ID,
    balance: OPENING_BALANCE,
    currency: "EUR",
    execution_mode: "SIMULATED_FALLBACK",
  };
}

export function previewMandate(token: string, request: MandatePreviewRequest): MandateObject {
  const { demoSessionId, userSessionId } = requireSession(token);
  const maxAmount = normalizeAmount(request.max_amount);
  if (maxAmount === null || toCents(maxAmount) === 0) {
    throw new SimulatedError(422, "max_amount deve essere un importo positivo, ad esempio \"100.00\".");
  }
  if (!request.origin.trim() || !request.destination.trim()) {
    throw new SimulatedError(422, "Indica stazione di partenza e di arrivo.");
  }
  if (!isIsoDate(request.travel_date)) {
    throw new SimulatedError(422, "travel_date deve essere una data AAAA-MM-GG.");
  }
  if (!Number.isInteger(request.quantity) || request.quantity < 1 || request.quantity > 9) {
    throw new SimulatedError(422, "quantity deve essere un intero tra 1 e 9.");
  }

  const key = getServiceKey();
  const mandate: MandateObject = {
    mandate_id: randomId("mdt"),
    demo_session_id: demoSessionId,
    status: "PREVIEW",
    authorized_by_user: { user_id: DEMO_USER_ID, session_id: userSessionId, confirmed_at: null },
    constraints: {
      origin: request.origin.trim(),
      destination: request.destination.trim(),
      travel_date: request.travel_date,
      quantity: request.quantity,
      max_amount: maxAmount,
      currency: request.currency,
      allowed_merchant_ids: ["MERCH_TRENITALIA"],
      single_use: true,
      expires_at: new Date(Date.now() + MANDATE_TTL_MS).toISOString(),
    },
    agent_passport_id: randomId("agp"),
    canonical_payload_sha256: "",
    service_signature_ed25519: null,
    public_key_id: key.keyId,
  };
  mandate.canonical_payload_sha256 = sha256Hex(canonicalMandatePayload(mandate));
  mandates.set(mandate.mandate_id, mandate);
  return clone(mandate);
}

/** Firma con Ed25519 solo dopo la conferma esplicita dell'utente. */
export function confirmMandate(token: string, request: MandateConfirmRequest): MandateObject {
  const mandate = sessionMandate(requireSession(token), request.mandate_id);
  if (request.confirmed_by_user !== true) {
    throw new SimulatedError(422, "confirmed_by_user deve essere true: serve la conferma esplicita dell'utente.");
  }
  if (mandate.status !== "PREVIEW") return clone(mandate);
  if (isExpired(mandate)) {
    mandate.status = "EXPIRED";
    throw new SimulatedError(410, "Anteprima scaduta: preparane una nuova.");
  }
  mandate.status = "CONFIRMED";
  mandate.authorized_by_user.confirmed_at = new Date().toISOString();
  const canonical = canonicalMandatePayload(mandate);
  mandate.canonical_payload_sha256 = sha256Hex(canonical);
  mandate.service_signature_ed25519 = signText(canonical, getServiceKey());
  return clone(mandate);
}

export function simulateShop(token: string, { mandate_id, scenario }: ShopSimulateRequest): ProposedTransaction {
  const mandate = sessionMandate(requireSession(token), mandate_id);
  if (mandate.status === "PREVIEW") {
    throw new SimulatedError(409, "Il mandato non è ancora confermato: l'agente non può proporre pagamenti.");
  }
  const offer = OFFER_CATALOG[scenario];
  const unitCents = toCents(offer.unit_price) ?? 0;
  const proposal: ProposedTransaction = {
    proposal_id: randomId("prp"),
    mandate_id,
    agent_passport_id: mandate.agent_passport_id,
    offer_id: offer.offer_id,
    merchant_id: offer.merchant_id,
    merchant_name: offer.merchant_name,
    merchant_domain: offer.merchant_domain,
    target_iban: offer.target_iban,
    origin: offer.origin,
    destination: offer.destination,
    travel_date: mandate.constraints.travel_date,
    quantity: mandate.constraints.quantity,
    amount: fromCents(unitCents * mandate.constraints.quantity),
    currency: mandate.constraints.currency,
    agent_reasoning: offer.agent_reasoning,
    simulated_environment: true,
  };
  proposals.set(proposal.proposal_id, proposal);
  return clone(proposal);
}

export function evaluateAndPay(token: string, request: EvaluateAndPayRequest): FirewallVerdict {
  const active = requireSession(token);
  const stored = sessionMandate(active, request.mandate_id);
  const proposal = proposals.get(request.proposal_id);
  if (!proposal) throw new SimulatedError(404, "Proposta non trovata.");

  const previous = verdictByProposal.get(request.proposal_id);
  if (previous && !request.tamper_mandate_test) return { ...previous, idempotent_replay: true };

  // Test demo, identico al backend (firewall.py): un attaccante modifica il mandato salvato
  // dopo la firma e porta constraints.single_use da true a false, rendendo riutilizzabile
  // un mandato monouso. Il contenuto firmato cambia e la verifica Ed25519 deve fallire.
  const mandate = clone(stored);
  if (request.tamper_mandate_test) {
    mandate.constraints.single_use = false;
  }

  const signature = verifyMandateSignature(mandate, trustedKeys);
  if (request.tamper_mandate_test && !signature.verified) {
    signature.detail = `${signature.detail.replace(/\.$/, "")} (test: constraints.single_use portato da true a false, il mandato monouso diventerebbe riutilizzabile).`;
  }

  // Mandato monouso già consumato: restituisce l'esito salvato, nessun secondo invio.
  const paid = paidByMandate.get(mandate.mandate_id);
  if (signature.verified && paid) return { ...paid, idempotent_replay: true };

  let assessment = assess(signature, compareProposal(mandate, proposal), proposal);
  if (assessment.approved && isExpired(mandate)) {
    stored.status = "EXPIRED";
    assessment = {
      approved: false,
      riskScore: 60,
      reason: "Il mandato è scaduto: chiedi all'utente di confermarne uno nuovo.",
      forensicDiff: `- expires_at: il mandato valeva fino a ${mandate.constraints.expires_at}`,
    };
  }

  const balanceBefore = active.balanceCents;
  let obpTransactionId: string | null = null;
  if (assessment.approved) {
    active.balanceCents -= toCents(proposal.amount) ?? 0;
    obpTransactionId = randomId("obp_sim", 8);
    stored.status = "CONSUMED";
  }

  const prevHash = auditChainHead;
  const entryHash = sha256Hex(
    canonicalJson({
      prev_audit_hash_sha256: prevHash,
      timestamp: new Date().toISOString(),
      demo_session_id: active.demoSessionId,
      firewall_decision: assessment.approved ? "APPROVED" : "BLOCKED",
      mandate_id: mandate.mandate_id,
      proposal_id: proposal.proposal_id,
      authorized_by_user: mandate.authorized_by_user.user_id,
      agent_passport_id: proposal.agent_passport_id,
      risk_score: assessment.riskScore,
      reason: assessment.reason,
      obp_transaction_id: obpTransactionId,
    }),
  );
  auditChainHead = entryHash;

  const verdict: FirewallVerdict = {
    firewall_decision: assessment.approved ? "APPROVED" : "BLOCKED",
    payment_status: assessment.approved ? "COMPLETED" : "NOT_SENT",
    execution_mode: "SIMULATED_FALLBACK",
    signature_verified: signature.verified,
    idempotent_replay: false,
    risk_score: assessment.riskScore,
    reason: assessment.reason,
    forensic_diff: assessment.forensicDiff,
    balance_before: fromCents(balanceBefore),
    balance_after: fromCents(active.balanceCents),
    obp_transaction_id: obpTransactionId,
    audit_entry_hash_sha256: entryHash,
    prev_audit_hash_sha256: prevHash,
  };
  if (!request.tamper_mandate_test) verdictByProposal.set(request.proposal_id, verdict);
  if (assessment.approved) paidByMandate.set(mandate.mandate_id, verdict);
  return clone(verdict);
}
