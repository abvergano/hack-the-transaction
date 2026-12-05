"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BACKEND_CONFIGURED,
  createMandate,
  evaluateAndPay,
  probeBackend,
  simulateShop,
  type DataSource,
} from "@/lib/api";
import type { FirewallVerdict, MandateObject, ProposedTransaction } from "@/lib/contracts";
import { randomId } from "@/lib/crypto";
import { DEFAULT_MAX_AMOUNT, DEFAULT_PROMPT, DEMO_USER_ID } from "@/lib/demo-data";
import { formatAmount, formatIban, middleTruncate, normalizeAmount, toCents } from "@/lib/format";
import { AgentPanel } from "./AgentPanel";
import { AuditTrail, type AuditEvent } from "./AuditTrail";
import { Header, type BackendStatus } from "./Header";
import { MandatePanel, type SignatureState } from "./MandatePanel";
import { VerifierPanel } from "./VerifierPanel";

type Step = "mandate" | "shop" | "verify";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Errore inatteso.";
}

export function Dashboard() {
  const [backend, setBackend] = useState<BackendStatus>(BACKEND_CONFIGURED ? "checking" : "offline");
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [maxAmount, setMaxAmount] = useState(formatAmount(DEFAULT_MAX_AMOUNT));
  const [injectAttack, setInjectAttack] = useState(false);

  const [flow, setFlow] = useState<DataSource | null>(null);
  const [mandate, setMandate] = useState<MandateObject | null>(null);
  const [proposal, setProposal] = useState<ProposedTransaction | null>(null);
  const [verdict, setVerdict] = useState<FirewallVerdict | null>(null);

  const [busy, setBusy] = useState<Step | null>(null);
  const [error, setError] = useState<{ step: Step; message: string } | null>(null);
  const [events, setEvents] = useState<AuditEvent[]>([]);

  const sessionId = useRef<string | null>(null);
  const eventSeq = useRef(0);

  const checkBackend = useCallback(() => {
    if (!BACKEND_CONFIGURED) return () => {};
    let cancelled = false;
    probeBackend().then((ok) => {
      if (!cancelled) setBackend(ok ? "online" : "offline");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => checkBackend(), [checkBackend]);

  const log = useCallback((event: Omit<AuditEvent, "id" | "at">) => {
    eventSeq.current += 1;
    const entry: AuditEvent = { ...event, id: eventSeq.current, at: new Date().toISOString() };
    console.info("[IntentLock audit]", entry);
    setEvents((previous) => [entry, ...previous]);
  }, []);

  const logFallback = useCallback(
    (notice: string | undefined) => {
      if (notice) log({ actor: "system", action: "Passaggio ai dati simulati", detail: notice, source: "mock" });
    },
    [log],
  );

  async function handleSignMandate() {
    const text = prompt.trim();
    const amount = normalizeAmount(maxAmount);
    if (!text) {
      setError({ step: "mandate", message: "Scrivi cosa deve comprare l'agente." });
      return;
    }
    if (amount === null || toCents(amount) === 0) {
      setError({ step: "mandate", message: "Inserisci un limite valido, ad esempio 100 o 99,50." });
      return;
    }

    sessionId.current ??= randomId("sess", 8);
    setBusy("mandate");
    setError(null);
    try {
      const result = await createMandate(
        { user_prompt: text, max_amount: amount, currency: "EUR", session_id: sessionId.current },
        backend === "online",
      );
      const signed = result.data;
      setMandate(signed);
      setFlow(result.source);
      setProposal(null);
      setVerdict(null);
      logFallback(result.notice);
      log({
        actor: "owner",
        actorId: signed.authorized_by_user.user_id,
        action: "Ha confermato il mandato",
        detail: `"${signed.authorized_by_user.confirmed_prompt_text}", limite ${formatAmount(signed.max_amount)} ${signed.currency}.`,
        source: result.source,
      });
      log({
        actor: "service",
        actorId: signed.public_key_id,
        action: "Ha firmato il mandato con Ed25519",
        detail: `Mandato ${signed.mandate_id} delegato all'agente ${signed.agent_passport_id}. SHA-256 canonico ${middleTruncate(signed.canonical_payload_sha256)}.`,
        source: result.source,
      });
    } catch (caught) {
      setError({ step: "mandate", message: errorMessage(caught) });
    } finally {
      setBusy(null);
    }
  }

  async function handleRunAgent() {
    if (!mandate || !flow) return;
    setBusy("shop");
    setError(null);
    setProposal(null);
    setVerdict(null);
    try {
      const result = await simulateShop(
        { mandate_id: mandate.mandate_id, inject_attack: injectAttack },
        mandate,
        flow,
      );
      if (result.mandate) {
        setMandate(result.mandate);
        setFlow("mock");
      }
      const proposed = result.data;
      setProposal(proposed);
      logFallback(result.notice);
      log({
        actor: "agent",
        actorId: proposed.agent_passport_id,
        action: "Ha proposto un pagamento",
        detail: `${formatAmount(proposed.amount)} ${proposed.currency} a ${proposed.merchant_name}, IBAN ${formatIban(proposed.target_iban)}.`,
        source: result.source,
      });
    } catch (caught) {
      setError({ step: "shop", message: errorMessage(caught) });
    } finally {
      setBusy(null);
    }
  }

  async function handleVerify() {
    if (!mandate || !proposal || !flow) return;
    setBusy("verify");
    setError(null);
    try {
      const result = await evaluateAndPay({ mandate, proposal }, flow);
      const usedMandate = result.mandate ?? mandate;
      if (result.mandate) {
        setMandate(result.mandate);
        setFlow("mock");
      }
      const decision = result.data;
      setVerdict(decision);
      logFallback(result.notice);
      const approved = decision.decision === "APPROVED";
      // Chi autorizza: il mandato umano, la proposta dell'agente, la decisione del verificatore.
      log({
        actor: "verifier",
        action: approved ? "Ha approvato e inviato il pagamento" : "Ha bloccato il pagamento",
        detail: `Mandato umano di ${usedMandate.authorized_by_user.user_id}, proposta dell'agente ${proposal.agent_passport_id}. ${decision.reason}`,
        source: result.source,
        outcome: approved ? "pass" : "block",
        chain: { prev: decision.prev_audit_hash_sha256, entry: decision.audit_entry_hash_sha256 },
      });
    } catch (caught) {
      setError({ step: "verify", message: errorMessage(caught) });
    } finally {
      setBusy(null);
    }
  }

  function handleReset() {
    setMandate(null);
    setProposal(null);
    setVerdict(null);
    setFlow(null);
    setError(null);
    setInjectAttack(false);
    if (BACKEND_CONFIGURED) {
      setBackend("checking");
      checkBackend();
    }
  }

  function handleRetryBackend() {
    setBackend("checking");
    checkBackend();
  }

  const signature: SignatureState = verdict
    ? verdict.signature_verified
      ? "verified"
      : "failed"
    : "pending";
  const stepError = (step: Step) => (error?.step === step ? error.message : null);
  const isBusy = busy !== null;

  return (
    <div className="flex min-h-dvh flex-col">
      <Header
        userId={mandate?.authorized_by_user.user_id ?? DEMO_USER_ID}
        backend={backend}
        onRetry={handleRetryBackend}
        onReset={handleReset}
        canReset={!isBusy && mandate !== null}
      />
      <main className="grid border-y border-rule lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_0.875rem_minmax(0,1.15fr)]">
        <MandatePanel
          className="border-b border-rule lg:border-r lg:border-b-0"
          prompt={prompt}
          onPromptChange={setPrompt}
          maxAmount={maxAmount}
          onMaxAmountChange={setMaxAmount}
          onSign={handleSignMandate}
          busy={busy === "mandate"}
          disabled={isBusy}
          error={stepError("mandate")}
          mandate={mandate}
          source={flow}
          signature={signature}
        />
        <AgentPanel
          hasMandate={mandate !== null}
          injectAttack={injectAttack}
          onInjectAttackChange={setInjectAttack}
          onRun={handleRunAgent}
          busy={busy === "shop"}
          disabled={isBusy}
          error={stepError("shop")}
          proposal={proposal}
          source={flow}
        />
        <div aria-hidden="true" className="air-gap h-3.5 border-y border-rule lg:h-auto lg:border-x lg:border-y-0" />
        <VerifierPanel
          className="bg-vault"
          mandate={mandate}
          proposal={proposal}
          verdict={verdict}
          onVerify={handleVerify}
          busy={busy === "verify"}
          disabled={isBusy}
          error={stepError("verify")}
          source={flow}
        />
      </main>
      <AuditTrail events={events} />
    </div>
  );
}
