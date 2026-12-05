"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import { ErrorPanel, ExecutionBanner, SecondaryButton, type ShownError } from "./ui";
import { VerifierPanel } from "./VerifierPanel";

type Panel = "mandate" | "agent" | "verify";
type Busy = "session" | "preview" | "confirm" | "shop" | "verify" | null;

const NO_MOCK_HINT = "Nessun dato simulato è stato usato al suo posto.";
const PAYMENT_UNKNOWN_HINT =
  "Il pagamento potrebbe essere già partito: verifica l'esito prima di riprovare. Con lo stesso mandato il backend deve restituire l'esito salvato, senza un secondo addebito.";

/** Errore reale di GET /health (HTTP, timeout o rete) per il banner della sessione. */
function healthError(failure: ApiError): ShownError {
  const shown = describeError(failure);
  return {
    ...shown,
    detail: `${shown.detail}. Nessuna sessione aperta sul backend reale.`,
    hint: OFFLINE_ALLOWED
      ? `${NO_MOCK_HINT} Puoi riprovare o aprire esplicitamente una sessione in simulazione offline.`
      : NO_MOCK_HINT,
  };
}

/** MandatePreviewRequest: la sessione utente non va nel body, il backend la ricava da X-Session-Token. */
function buildPreviewRequest(draft: MandateDraft): MandatePreviewRequest | string {
  const prompt = draft.prompt.trim();
  if (!prompt) return "Scrivi cosa deve comprare l'agente.";
  if (!draft.origin.trim() || !draft.destination.trim()) return "Indica la stazione di partenza e quella di arrivo.";
  if (!isIsoDate(draft.travelDate)) return "Scegli una data di viaggio valida.";
  const quantity = Number(draft.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9) return "Il numero di biglietti va da 1 a 9.";
  const maxAmount = normalizeAmount(draft.maxAmount);
  if (maxAmount === null || toCents(maxAmount) === 0) return "Inserisci un limite valido, ad esempio 100 o 99,50.";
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
  const tickets = c.quantity === 1 ? "1 biglietto" : `${c.quantity} biglietti`;
  return `${c.origin} → ${c.destination}, ${formatTravelDate(c.travel_date)}, ${tickets}, fino a ${formatAmount(c.max_amount)} ${c.currency}`;
}

const PAYMENT_LOG: Record<string, string> = {
  COMPLETED: "pagamento completato",
  PENDING_VERIFICATION: "esito del pagamento da verificare",
  REJECTED_BY_BANK: "pagamento rifiutato dalla banca",
  NOT_SENT: "pagamento non inviato",
};

/**
 * Voce del registro per un verdetto. Il verde ("pass") spetta solo a COMPLETED:
 * un'approvazione del firewall seguita da rifiuto, mancato invio o esito incerto non lo è.
 */
function verdictLog(decision: FirewallVerdict): { action: string; outcome: NonNullable<AuditEvent["outcome"]> } {
  if (decision.firewall_decision !== "APPROVED") {
    return { action: decision.idempotent_replay ? "Ha restituito l'esito già salvato" : "Ha bloccato il pagamento", outcome: "block" };
  }
  const byPayment: Record<FirewallVerdict["payment_status"], { action: string; outcome: NonNullable<AuditEvent["outcome"]> }> = {
    COMPLETED: { action: "Ha approvato il pagamento", outcome: "pass" },
    PENDING_VERIFICATION: { action: "Ha approvato, esito della banca da verificare", outcome: "pending" },
    REJECTED_BY_BANK: { action: "Ha approvato, la banca ha rifiutato", outcome: "block" },
    NOT_SENT: { action: "Ha approvato, non inviato alla banca", outcome: "error" },
  };
  const entry = byPayment[decision.payment_status] ?? { action: "Ha approvato il pagamento", outcome: "pending" };
  return decision.idempotent_replay ? { ...entry, action: "Ha restituito l'esito già salvato" } : entry;
}

export function Dashboard() {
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
  const [scenarioId, setScenarioId] = useState<DemoScenarioId>("WRONG_ROUTE_NAPOLI");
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
          action: "Sessione demo aperta",
          detail: `${reason} Utente ${next.userId}, saldo di apertura ${formatAmount(next.openingBalance)} ${next.currency}, esecuzione ${next.executionMode}.`,
          mode,
          sessionStart: { number, demoSessionId: next.demoSessionId },
        });
      } catch (caught) {
        const shown = describeError(caught);
        const previous = sessionRef.current;
        const fallbackNote = previous
          ? `La sessione demo ${sessionCount.current} (${previous.mode === "live" ? "backend reale" : "simulazione offline"}) resta attiva.`
          : "";
        setSessionError({
          mode,
          error: {
            ...shown,
            title: mode === "live" ? "Impossibile aprire una sessione sul backend reale" : shown.title,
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
          await openDemoSession("offline", "Nessun backend configurato: sessione in simulazione offline.");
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
      await openDemoSession("live", "Aperta all'avvio sul backend reale.");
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
      await openDemoSession("live", "Backend di nuovo raggiungibile: sessione sul backend reale.");
    }
  }

  function handleModeChange(mode: Mode) {
    void openDemoSession(
      mode,
      mode === "live" ? "Passaggio al backend reale scelto dall'utente." : "Passaggio alla simulazione offline scelto dall'utente.",
    );
  }

  function handleNewSession() {
    void openDemoSession(
      targetMode,
      "Nuova Sessione Demo: flusso pulito, lo storico precedente resta qui sotto e nella catena SHA-256.",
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
      setErrors((previous) => ({ ...previous, mandate: { title: "Controlla la richiesta", detail: request } }));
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
        action: "Ha chiesto l'anteprima del mandato",
        detail: `Richiesta: “${request.user_prompt}” Vincoli: ${constraintSummary(result)}.`,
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
        action: "Ha scartato l'anteprima",
        detail: `Anteprima ${preview.mandate_id} non confermata: nessuna firma.`,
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
          `il mandato restituito è in stato ${signed.status} e ${signed.service_signature_ed25519 ? "firmato" : "senza firma Ed25519"}`,
          "contract",
          endpoint,
        );
      }
      if (signed.mandate_id !== preview.mandate_id || canonicalJson(signed.constraints) !== canonicalJson(preview.constraints)) {
        throw new ApiError(
          "il mandato firmato non corrisponde all'anteprima che hai confermato: non viene usato",
          "contract",
          endpoint,
        );
      }
      setMandate(signed);
      log({
        actor: "owner",
        actorId: signed.authorized_by_user.user_id,
        action: "Ha confermato il mandato",
        detail: `Anteprima ${signed.mandate_id} confermata${signed.authorized_by_user.confirmed_at ? ` alle ${formatTime(signed.authorized_by_user.confirmed_at)}` : ""}: ${constraintSummary(signed)}.`,
      });
      log({
        actor: "service",
        actorId: signed.public_key_id,
        action: "Ha firmato il mandato con Ed25519",
        detail: `Mandato ${signed.mandate_id} delegato all'agente ${signed.agent_passport_id}, monouso, scade alle ${formatTime(signed.constraints.expires_at)}. SHA-256 canonico ${middleTruncate(signed.canonical_payload_sha256)}.`,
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
        action: "Ha proposto un'offerta dal catalogo",
        detail: `Scenario "${scenario.label}": ${proposed.offer_id}, ${formatAmount(proposed.amount)} ${proposed.currency} a ${proposed.merchant_name} (${proposed.merchant_domain}), IBAN ${formatIban(proposed.target_iban)}, ${proposed.origin} → ${proposed.destination}.`,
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
        detail: `Mandato umano di ${mandate.authorized_by_user.user_id}, proposta dell'agente ${proposal.data.agent_passport_id}${scenario.tamper ? " (test mandato alterato)" : ""}. ${decision.reason} Esito: ${payment}${decision.obp_transaction_id ? `, transazione ${decision.obp_transaction_id}` : ""}, esecuzione ${decision.execution_mode}.`,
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

  return (
    <div className="flex min-h-dvh flex-col">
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
                      : void openDemoSession(sessionError.mode, "Nuovo tentativo scelto dall'utente.")
                  }
                >
                  Riprova
                </SecondaryButton>
                {OFFLINE_ALLOWED && sessionError.mode === "live" && (
                  <SecondaryButton
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void openDemoSession("offline", "Simulazione offline scelta dall'utente dopo un errore del backend.")
                    }
                  >
                    Apri una sessione in simulazione offline
                  </SecondaryButton>
                )}
              </div>
            }
          />
        </div>
      )}

      {session && <ExecutionBanner mode={session.mode} execution={execution} />}

      <main className="grid border-y border-rule lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_0.875rem_minmax(0,1.15fr)]">
        <MandatePanel
          className="border-b border-rule lg:border-r lg:border-b-0"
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
          mode={mode}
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
        />
        <div aria-hidden="true" className="air-gap h-3.5 border-y border-rule lg:h-auto lg:border-x lg:border-y-0" />
        <VerifierPanel
          className="bg-vault"
          proposal={proposal?.data ?? null}
          verdict={verdict}
          tamperTest={currentScenario.tamper}
          onVerify={handleVerify}
          busy={busy === "verify"}
          disabled={disabled}
          error={errors.verify ?? null}
          mode={mode}
        />
      </main>
      <AuditTrail events={events} />
    </div>
  );
}
