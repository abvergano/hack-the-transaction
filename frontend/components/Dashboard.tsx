"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ApiError,
  BACKEND_CONFIGURED,
  OFFLINE_ALLOWED,
  confirmMandate,
  describeError,
  evaluateAndPay,
  openSession,
  previewMandate,
  checkHealth,
  proposePurchase,
  type Mode,
  type Session,
} from "@/lib/api";
import type { FirewallVerdict, MandateObject, MandatePreviewRequest, ProposedTransaction } from "@/lib/contracts";
import { DEFAULT_REQUEST, DEMO_USER_ID, findScenario, type DemoScenarioId } from "@/lib/demo-data";
import {
  canonicalJson,
  formatAmount,
  formatIban,
  formatTime,
  formatTravelDate,
  isIsoDate,
  middleTruncate,
  normalizeAmount,
  toCents,
} from "@/lib/format";
import { AgentPanel } from "./AgentPanel";
import { AuditTrail, type AuditEvent } from "./AuditTrail";
import { Header, type BackendStatus, type BalanceView } from "./Header";
import { MandatePanel, type MandateDraft, type SignatureState } from "./MandatePanel";
import { ErrorPanel, ExecutionBanner, Hash, SecondaryButton, type ShownError } from "./ui";
import { VerifierPanel } from "./VerifierPanel";

type Panel = "mandate" | "agent" | "verify";
type Busy = "session" | "preview" | "confirm" | "shop" | "verify" | null;

/** Scenario selezionato all'apertura di ogni sessione: la demo parte da un caso bloccato. */
const DEFAULT_SCENARIO: DemoScenarioId = "WRONG_ROUTE_NAPOLI";

const NO_MOCK_HINT = "No simulated data was used in its place.";
// Il contratto ammette solo LIVE_OBP e SIMULATED_FALLBACK: in offline il registro dice cosa succede davvero.
const OFFLINE_EXECUTION = "simulated in browser";
const PAYMENT_UNKNOWN_HINT =
  "The payment may already have been sent: check the outcome before retrying. With the same mandate the backend must return the stored outcome, with no second charge.";

/** Errore reale di GET /health (HTTP, timeout o rete) per il banner della sessione. */
function healthError(failure: ApiError): ShownError {
  const shown = describeError(failure);
  return {
    ...shown,
    detail: `${shown.detail}. No session open on the real backend.`,
    hint: OFFLINE_ALLOWED
      ? `${NO_MOCK_HINT} You can retry or explicitly open a session in offline simulation.`
      : NO_MOCK_HINT,
  };
}

/** MandatePreviewRequest: la sessione utente non va nel body, il backend la ricava da X-Session-Token. */
function buildPreviewRequest(draft: MandateDraft): MandatePreviewRequest | string {
  const prompt = draft.prompt.trim();
  if (!prompt) return "Write what the agent should buy.";
  if (!draft.origin.trim() || !draft.destination.trim()) return "Enter the departure and arrival stations.";
  if (!isIsoDate(draft.travelDate)) return "Choose a valid travel date.";
  const quantity = Number(draft.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9) return "The number of tickets must be between 1 and 9.";
  const maxAmount = normalizeAmount(draft.maxAmount);
  if (maxAmount === null || toCents(maxAmount) === 0) return "Enter a valid limit, for example 100 or 99.50.";
  return {
    user_prompt: prompt,
    origin: draft.origin.trim(),
    destination: draft.destination.trim(),
    travel_date: draft.travelDate,
    quantity,
    max_amount: maxAmount,
    currency: "EUR",
  };
}

function constraintSummary(mandate: MandateObject): string {
  const c = mandate.constraints;
  const tickets = c.quantity === 1 ? "1 ticket" : `${c.quantity} tickets`;
  return `${c.origin} → ${c.destination}, ${formatTravelDate(c.travel_date)}, ${tickets}, up to ${formatAmount(c.max_amount)} ${c.currency}`;
}

const PAYMENT_LOG: Record<string, string> = {
  COMPLETED: "payment completed",
  PENDING_VERIFICATION: "payment outcome to verify",
  REJECTED_BY_BANK: "payment rejected by the bank",
  NOT_SENT: "payment not sent",
};

/**
 * Voce del registro per un verdetto. Il verde ("pass") spetta solo a COMPLETED:
 * un'approvazione del firewall seguita da rifiuto, mancato invio o esito incerto non lo è.
 */
function verdictLog(decision: FirewallVerdict): { action: string; outcome: NonNullable<AuditEvent["outcome"]> } {
  if (decision.firewall_decision !== "APPROVED") {
    return { action: decision.idempotent_replay ? "Returned the stored outcome" : "Blocked the payment", outcome: "block" };
  }
  const byPayment: Record<FirewallVerdict["payment_status"], { action: string; outcome: NonNullable<AuditEvent["outcome"]> }> = {
    COMPLETED: { action: "Approved the payment", outcome: "pass" },
    PENDING_VERIFICATION: { action: "Approved, bank outcome to verify", outcome: "pending" },
    REJECTED_BY_BANK: { action: "Approved, the bank rejected", outcome: "block" },
    NOT_SENT: { action: "Approved, not sent to the bank", outcome: "error" },
  };
  const entry = byPayment[decision.payment_status] ?? { action: "Approved the payment", outcome: "pending" };
  return decision.idempotent_replay ? { ...entry, action: "Returned the stored outcome" } : entry;
}

// La query string non cambia senza ricaricare la pagina: nessuna sottoscrizione.
const subscribeNever = () => () => {};

export function Dashboard() {
  /** Modalità presentazione (?pitch). Letta solo nel browser: prerender e idratazione partono da false. */
  const pitch = useSyncExternalStore(
    subscribeNever,
    () => new URLSearchParams(window.location.search).has("pitch"),
    () => false,
  );
  const [backend, setBackend] = useState<BackendStatus>(BACKEND_CONFIGURED ? "checking" : "unconfigured");
  const [session, setSession] = useState<Session | null>(null);
  const [sessionNumber, setSessionNumber] = useState(0);
  /** Modalità scelta dall'utente: è quella della sessione aperta o di quella che si sta aprendo. */
  const [targetMode, setTargetMode] = useState<Mode>(BACKEND_CONFIGURED ? "live" : "offline");
  const [sessionError, setSessionError] = useState<{ error: ShownError; mode: Mode } | null>(null);
  /** Saldo della sessione aperta: parte da quello di new-session, poi segue balance_after dei verdetti. */
  const [balance, setBalance] = useState<BalanceView | null>(null);

  const [draft, setDraft] = useState<MandateDraft>({
    ...DEFAULT_REQUEST,
    maxAmount: formatAmount(DEFAULT_REQUEST.maxAmount),
  });
  const [prompt, setPrompt] = useState("");
  const [preview, setPreview] = useState<MandateObject | null>(null);
  const [mandate, setMandate] = useState<MandateObject | null>(null);
  const [scenarioId, setScenarioId] = useState<DemoScenarioId>(DEFAULT_SCENARIO);
  const [proposal, setProposal] = useState<{ data: ProposedTransaction; scenarioId: DemoScenarioId } | null>(null);
  const [verdict, setVerdict] = useState<FirewallVerdict | null>(null);
  /** Il firewall ha approvato: il mandato monouso è stato speso (anche se la banca rifiuta). */
  const [consumed, setConsumed] = useState(false);

  const [busy, setBusy] = useState<Busy>(null);
  const [errors, setErrors] = useState<Partial<Record<Panel, ShownError>>>({});
  const [events, setEvents] = useState<AuditEvent[]>([]);

  const sessionRef = useRef<Session | null>(null);
  const sessionCount = useRef(0);
  const eventSeq = useRef(0);

  const log = useCallback((event: Omit<AuditEvent, "id" | "at" | "mode"> & { mode?: Mode | null }) => {
    eventSeq.current += 1;
    const entry: AuditEvent = {
      ...event,
      mode: event.mode === undefined ? (sessionRef.current?.mode ?? null) : event.mode,
      id: eventSeq.current,
      at: new Date().toISOString(),
    };
    console.info("[IntentLock audit]", entry);
    setEvents((previous) => [entry, ...previous]);
  }, []);

  const fail = useCallback(
    (panel: Panel, caught: unknown, hint?: string) => {
      const shown = describeError(caught);
      const live = sessionRef.current?.mode === "live";
      const error: ShownError = { ...shown, hint: hint ?? (live ? NO_MOCK_HINT : undefined) };
      setErrors((previous) => ({ ...previous, [panel]: error }));
      log({
        actor: "system",
        action: shown.title,
        detail: [shown.endpoint, shown.detail].filter(Boolean).join(": "),
        outcome: "error",
      });
    },
    [log],
  );

  const resetFlow = useCallback(() => {
    setPrompt("");
    setPreview(null);
    setMandate(null);
    setProposal(null);
    setVerdict(null);
    setConsumed(false);
    setErrors({});
    // Ogni sessione riparte dallo scenario d'apertura della demo: se restasse Roma, il primo
    // verdetto sarebbe un'approvazione e il mandato monouso finirebbe prima dei casi bloccati.
    setScenarioId(DEFAULT_SCENARIO);
  }, []);

  /**
   * POST /api/demo/new-session: il backend emette session_token e demo_session_id nuovi,
   * usati da qui in poi in X-Session-Token. Flusso e saldo ripartono da capo; il registro
   * in pagina e la catena SHA-256 conservano le sessioni precedenti.
   */
  const openDemoSession = useCallback(
    async (mode: Mode, reason: string) => {
      setBusy("session");
      setTargetMode(mode);
      setSessionError(null);
      try {
        const next = await openSession(mode);
        sessionRef.current = next;
        sessionCount.current += 1;
        const number = sessionCount.current;
        setSession(next);
        setSessionNumber(number);
        setBalance({ amount: next.openingBalance, currency: next.currency, provisional: false });
        resetFlow();
        log({
          actor: "system",
          action: "Demo session opened",
          detail: `${reason} User ${next.userId}, opening balance ${formatAmount(next.openingBalance)} ${next.currency}, execution ${next.mode === "offline" ? OFFLINE_EXECUTION : next.executionMode}.`,
          mode,
          sessionStart: { number, demoSessionId: next.demoSessionId },
        });
      } catch (caught) {
        const shown = describeError(caught);
        const previous = sessionRef.current;
        const fallbackNote = previous
          ? `Demo session ${sessionCount.current} (${previous.mode === "live" ? "real backend" : "offline simulation"}) stays active.`
          : "";
        setSessionError({
          mode,
          error: {
            ...shown,
            title: mode === "live" ? "Could not open a session on the real backend" : shown.title,
            hint: [mode === "live" ? NO_MOCK_HINT : "", fallbackNote].filter(Boolean).join(" "),
          },
        });
        if (previous) setTargetMode(previous.mode);
        log({
          actor: "system",
          action: shown.title,
          detail: [shown.endpoint, shown.detail].filter(Boolean).join(": "),
          mode,
          outcome: "error",
        });
      } finally {
        setBusy(null);
      }
    },
    [log, resetFlow],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const failure = await checkHealth();
      if (cancelled) return;
      if (!BACKEND_CONFIGURED) {
        if (OFFLINE_ALLOWED) {
          await openDemoSession("offline", "No backend configured: session in offline simulation.");
        }
        return;
      }
      if (failure) {
        setBackend(failure.kind === "http" ? "error" : "unreachable");
        setSessionError({ mode: "live", error: healthError(failure) });
        log({ actor: "system", action: describeError(failure).title, detail: `GET /health: ${failure.message}`, mode: "live", outcome: "error" });
        return;
      }
      setBackend("online");
      await openDemoSession("live", "Opened at startup on the real backend.");
    })();
    return () => {
      cancelled = true;
    };
  }, [openDemoSession, log]);

  async function handleRetryBackend() {
    setBackend("checking");
    const failure = await checkHealth();
    if (failure) {
      setBackend(failure.kind === "http" ? "error" : "unreachable");
      // Il banner si aggiorna con l'errore nuovo se non c'è una sessione attiva o se riguardava già il backend.
      if (!sessionRef.current || sessionError?.mode === "live") {
        setSessionError({ mode: "live", error: healthError(failure) });
      }
      log({ actor: "system", action: describeError(failure).title, detail: `GET /health: ${failure.message}`, mode: "live", outcome: "error" });
      return;
    }
    setBackend("online");
    if (sessionRef.current?.mode !== "live") {
      await openDemoSession("live", "Backend reachable again: session on the real backend.");
    }
  }

  function handleModeChange(mode: Mode) {
    void openDemoSession(
      mode,
      mode === "live" ? "Switch to the real backend chosen by the user." : "Switch to offline simulation chosen by the user.",
    );
  }

  function handleNewSession() {
    void openDemoSession(
      targetMode,
      "New Demo Session: clean flow, the previous history stays below and in the SHA-256 chain.",
    );
  }

  function clearError(panel: Panel) {
    setErrors((previous) => ({ ...previous, [panel]: undefined }));
  }

  async function handlePreview() {
    const active = sessionRef.current;
    if (!active) return;
    const request = buildPreviewRequest(draft);
    if (typeof request === "string") {
      setErrors((previous) => ({ ...previous, mandate: { title: "Check the request", detail: request } }));
      return;
    }
    setBusy("preview");
    clearError("mandate");
    try {
      const result = await previewMandate(active, request);
      setPreview(result);
      setPrompt(request.user_prompt);
      log({
        actor: "owner",
        actorId: result.authorized_by_user.user_id,
        action: "Requested the mandate preview",
        detail: `Request: “${request.user_prompt}” Constraints: ${constraintSummary(result)}.`,
      });
    } catch (caught) {
      fail("mandate", caught);
    } finally {
      setBusy(null);
    }
  }

  function handleEditPreview() {
    if (preview) {
      log({
        actor: "owner",
        actorId: preview.authorized_by_user.user_id,
        action: "Discarded the preview",
        detail: `Preview ${preview.mandate_id} not confirmed: no signature.`,
      });
    }
    setPreview(null);
    clearError("mandate");
  }

  async function handleConfirm() {
    const active = sessionRef.current;
    if (!active || !preview) return;
    setBusy("confirm");
    clearError("mandate");
    const endpoint = "POST /api/mandate/confirm";
    try {
      const signed = await confirmMandate(active, { mandate_id: preview.mandate_id, confirmed_by_user: true });
      if (!signed.service_signature_ed25519 || signed.status !== "CONFIRMED") {
        throw new ApiError(
          `the returned mandate is in status ${signed.status} and ${signed.service_signature_ed25519 ? "signed" : "without an Ed25519 signature"}`,
          "contract",
          endpoint,
        );
      }
      if (signed.mandate_id !== preview.mandate_id || canonicalJson(signed.constraints) !== canonicalJson(preview.constraints)) {
        throw new ApiError(
          "the signed mandate does not match the preview you confirmed: it is not used",
          "contract",
          endpoint,
        );
      }
      setMandate(signed);
      log({
        actor: "owner",
        actorId: signed.authorized_by_user.user_id,
        action: "Confirmed the mandate",
        detail: `Preview ${signed.mandate_id} confirmed${signed.authorized_by_user.confirmed_at ? ` at ${formatTime(signed.authorized_by_user.confirmed_at)}` : ""}: ${constraintSummary(signed)}.`,
      });
      log({
        actor: "service",
        actorId: signed.public_key_id,
        action: "Signed the mandate with Ed25519",
        detail: `Mandate ${signed.mandate_id} delegated to agent ${signed.agent_passport_id}, single-use, expires at ${formatTime(signed.constraints.expires_at)}. Canonical SHA-256 ${middleTruncate(signed.canonical_payload_sha256)}.`,
      });
    } catch (caught) {
      fail("mandate", caught);
    } finally {
      setBusy(null);
    }
  }

  function handleScenarioChange(id: DemoScenarioId) {
    setScenarioId(id);
    if (proposal) {
      setProposal(null);
      setVerdict(null);
    }
    clearError("agent");
    clearError("verify");
  }

  async function handleRunAgent() {
    const active = sessionRef.current;
    if (!active || !mandate || consumed) return;
    const scenario = findScenario(scenarioId);
    setBusy("shop");
    clearError("agent");
    clearError("verify");
    setProposal(null);
    setVerdict(null);
    try {
      const proposed = await proposePurchase(active, { mandate_id: mandate.mandate_id, scenario: scenario.shop });
      setProposal({ data: proposed, scenarioId: scenario.id });
      log({
        actor: "agent",
        actorId: proposed.agent_passport_id,
        action: "Proposed an offer from the catalog",
        detail: `Scenario "${scenario.label}": ${proposed.offer_id}, ${formatAmount(proposed.amount)} ${proposed.currency} to ${proposed.merchant_name} (${proposed.merchant_domain}), IBAN ${formatIban(proposed.target_iban)}, ${proposed.origin} → ${proposed.destination}.`,
      });
    } catch (caught) {
      fail("agent", caught);
    } finally {
      setBusy(null);
    }
  }

  async function handleVerify() {
    const active = sessionRef.current;
    if (!active || !mandate || !proposal) return;
    const scenario = findScenario(proposal.scenarioId);
    setBusy("verify");
    clearError("verify");
    try {
      const decision = await evaluateAndPay(active, {
        mandate_id: mandate.mandate_id,
        proposal_id: proposal.data.proposal_id,
        tamper_mandate_test: scenario.tamper,
      });
      setVerdict(decision);
      setBalance({
        amount: decision.balance_after,
        currency: proposal.data.currency,
        provisional: decision.payment_status === "PENDING_VERIFICATION",
      });
      const approved = decision.firewall_decision === "APPROVED";
      if (approved) setConsumed(true);
      const payment = PAYMENT_LOG[decision.payment_status] ?? decision.payment_status;
      const entry = verdictLog(decision);
      // Chi autorizza: il mandato umano, la proposta dell'agente, la decisione del verificatore.
      log({
        actor: "verifier",
        action: entry.action,
        detail: `Human mandate from ${mandate.authorized_by_user.user_id}, proposal from agent ${proposal.data.agent_passport_id}${scenario.tamper ? " (tampered mandate test)" : ""}. ${decision.reason} Outcome: ${payment}${decision.obp_transaction_id ? `, transaction ${decision.obp_transaction_id}` : ""}, execution ${sessionRef.current?.mode === "offline" ? OFFLINE_EXECUTION : decision.execution_mode}.`,
        outcome: entry.outcome,
        chain: { prev: decision.prev_audit_hash_sha256, entry: decision.audit_entry_hash_sha256 },
      });
    } catch (caught) {
      const unknownOutcome = caught instanceof ApiError && (caught.kind === "timeout" || caught.kind === "network");
      fail("verify", caught, unknownOutcome ? PAYMENT_UNKNOWN_HINT : undefined);
    } finally {
      setBusy(null);
    }
  }

  const signature: SignatureState = verdict ? (verdict.signature_verified ? "verified" : "failed") : "pending";
  const disabled = busy !== null || session === null;
  const mode = session?.mode ?? null;
  /** execution_mode in vigore: l'ultimo verdetto ha l'ultima parola, altrimenti quello di new-session. */
  const execution = verdict?.execution_mode ?? session?.executionMode ?? null;
  const currentScenario = findScenario(proposal?.scenarioId ?? scenarioId);

  // Barra di stato: quale transazione, in che stato, cosa fare adesso. Deriva solo dallo stato reale del flusso.
  const terms = (mandate ?? preview)?.constraints;
  const flow: { step: 0 | 1 | 2 | 3; state: string; next: string | null } = verdict
    ? {
        step: 0,
        state: `${verdict.firewall_decision === "APPROVED" ? "Approved" : "Blocked"}, ${PAYMENT_LOG[verdict.payment_status] ?? verdict.payment_status}`,
        next: null,
      }
    : proposal
      ? { step: 3, state: busy === "verify" ? "Verifying…" : "Proposal awaiting verification", next: "Verify and pay" }
      : mandate
        ? { step: 2, state: busy === "shop" ? "The agent is searching the catalog…" : "Mandate signed", next: "Let the agent propose" }
        : preview
          ? { step: 1, state: busy === "confirm" ? "Signing…" : "Preview, not signed", next: "Confirm and sign" }
          : { step: 1, state: busy === "preview" ? "Preparing preview…" : "Draft", next: "Prepare preview" };
  const flowError = flow.step ? errors[(["mandate", "agent", "verify"] as const)[flow.step - 1]] : undefined;

  return (
    <div className="flex min-h-dvh flex-col" data-pitch={pitch || undefined}>
      <Header
        userId={mandate?.authorized_by_user.user_id ?? session?.userId ?? DEMO_USER_ID}
        backend={backend}
        mode={targetMode}
        session={session}
        execution={execution}
        balance={balance}
        sessionNumber={sessionNumber}
        onModeChange={handleModeChange}
        onNewSession={handleNewSession}
        onRetry={handleRetryBackend}
        busy={busy !== null}
        pitch={pitch}
      />

      {sessionError && (
        <div className="px-6 pb-5 xl:px-8">
          <ErrorPanel
            error={sessionError.error}
            action={
              <div className="flex flex-wrap gap-3">
                <SecondaryButton
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    sessionError.mode === "live" && backend !== "online"
                      ? void handleRetryBackend()
                      : void openDemoSession(sessionError.mode, "New attempt chosen by the user.")
                  }
                >
                  Retry
                </SecondaryButton>
                {OFFLINE_ALLOWED && sessionError.mode === "live" && (
                  <SecondaryButton
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void openDemoSession("offline", "Offline simulation chosen by the user after a backend error.")
                    }
                  >
                    Open a session in offline simulation
                  </SecondaryButton>
                )}
              </div>
            }
          />
        </div>
      )}

      {session && <ExecutionBanner mode={session.mode} execution={execution} />}

      {session && (
        <div className="sticky top-0 z-10 flex flex-wrap items-baseline gap-x-6 gap-y-1 border-y border-rule bg-paper px-6 py-2.5 text-[0.9375rem] xl:px-8">
          <p className="min-w-0 font-semibold">
            {terms ? `${terms.origin} → ${terms.destination}` : `${draft.origin} → ${draft.destination}`}
            <span className="ml-3 font-normal text-ink-soft tabular-nums">
              {proposal
                ? `${formatAmount(proposal.data.amount)} ${proposal.data.currency}`
                : terms
                  ? `up to ${formatAmount(terms.max_amount)} ${terms.currency}`
                  : ""}
            </span>
            {mandate && <Hash value={mandate.mandate_id} head={12} tail={4} className="ml-3 font-normal text-ink-soft max-sm:hidden" />}
          </p>
          <p role="status" className={flowError ? "font-medium text-block" : "text-ink-soft"}>
            {flowError ? flowError.title : flow.state}
          </p>
          {flow.next ? (
            <a href={`#step-${flow.step}`} className="ml-auto rounded-[2px] font-medium text-owner underline underline-offset-4 hover:text-ink">
              Next: {flow.next}
            </a>
          ) : (
            <button
              type="button"
              onClick={handleNewSession}
              disabled={busy !== null}
              className="ml-auto rounded-[2px] font-medium text-owner underline underline-offset-4 hover:text-ink disabled:opacity-40"
            >
              Next: New Demo Session
            </button>
          )}
        </div>
      )}

      <main
        data-step={flow.step}
        className={`flow grid border-b border-rule lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)] ${session ? "" : "border-t"}`}
      >
        <MandatePanel
          className="border-b border-b-rule lg:border-r lg:border-r-rule lg:border-b-0"
          ready={session !== null}
          draft={draft}
          onDraftChange={(field, value) => setDraft((previous) => ({ ...previous, [field]: value }))}
          onPreview={handlePreview}
          onConfirm={handleConfirm}
          onEdit={handleEditPreview}
          prompt={prompt}
          preview={preview}
          mandate={mandate}
          busy={busy === "preview" || busy === "confirm" ? busy : null}
          disabled={disabled}
          error={errors.mandate ?? null}
          signature={signature}
          consumed={consumed}
        />
        <AgentPanel
          scenarioId={scenarioId}
          onScenarioChange={handleScenarioChange}
          onRun={handleRunAgent}
          canRun={mandate !== null}
          consumed={consumed}
          busy={busy === "shop"}
          disabled={disabled || consumed}
          error={errors.agent ?? null}
          proposal={proposal?.data ?? null}
          mandate={mandate}
          mode={mode}
          className="border-b border-b-rule lg:border-r lg:border-r-rule lg:border-b-0"
        />
        <VerifierPanel
          className="bg-vault"
          proposal={proposal?.data ?? null}
          mandate={mandate}
          verdict={verdict}
          tamperTest={currentScenario.tamper}
          onVerify={handleVerify}
          busy={busy === "verify"}
          disabled={disabled}
          error={errors.verify ?? null}
          mode={mode}
        />
      </main>
      {!pitch && <AuditTrail events={events} />}
    </div>
  );
}
