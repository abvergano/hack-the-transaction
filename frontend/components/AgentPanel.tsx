import { useState, type ReactNode } from "react";
import type { Mode } from "@/lib/api";
import type { MandateObject, ProposedTransaction } from "@/lib/contracts";
import { DEMO_SCENARIOS, findScenario, type DemoScenarioId } from "@/lib/demo-data";
import { formatAmount, formatIban, formatTravelDate, toCents } from "@/lib/format";
import { ActionButton, AgentBadge, Column, ErrorPanel, SecondaryButton, type ShownError } from "./ui";

function ScenarioPicker({
  value,
  onChange,
  disabled,
}: {
  value: DemoScenarioId;
  onChange: (id: DemoScenarioId) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">Simulated shop scenario</legend>
      {DEMO_SCENARIOS.map((scenario) => {
        const checked = scenario.id === value;
        return (
          <label
            key={scenario.id}
            className={`grid cursor-pointer grid-cols-[1.125rem_minmax(0,1fr)] gap-x-3 rounded-[3px] border px-3 py-2.5 transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-owner ${
              checked ? "border-ink bg-surface" : "border-rule hover:border-ink/40"
            } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
          >
            <input
              type="radio"
              name="scenario"
              value={scenario.id}
              checked={checked}
              onChange={() => onChange(scenario.id)}
              className="mt-1 size-4 accent-owner focus-visible:outline-none"
            />
            <span>
              <span className="block text-[0.9375rem] font-semibold leading-snug">{scenario.label}</span>
              <span className="block text-sm leading-snug text-ink-soft">{scenario.description}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Riga della proposta; se diverge da ciò che hai firmato lo dice accanto. */
function Row({ label, children, authorized }: { label: string; children: ReactNode; authorized?: string | null }) {
  const differs = authorized != null;
  return (
    <>
      <dt className="text-ink-soft">{label}</dt>
      <dd className={differs ? "font-semibold text-block" : undefined}>
        {children}
        {differs && (
          <span className="block text-sm font-normal text-ink-soft">You authorized: {authorized}</span>
        )}
      </dd>
    </>
  );
}

function ProposalCard({
  proposal,
  mandate,
  mode,
}: {
  proposal: ProposedTransaction;
  mandate: MandateObject | null;
  mode: Mode;
}) {
  const c = mandate?.constraints;
  const route = `${proposal.origin} → ${proposal.destination}`;
  const authorizedRoute = c ? `${c.origin} → ${c.destination}` : null;
  const overLimit = c ? (toCents(proposal.amount) ?? 0) > (toCents(c.max_amount) ?? 0) : false;

  return (
    <article aria-labelledby="proposal-title" className="rounded-[4px] border border-rule bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-3">
        <h3 id="proposal-title" className="font-semibold">
          Offer from the catalog
        </h3>
        <AgentBadge passportId={proposal.agent_passport_id} />
      </header>
      <div className="flex flex-col gap-4 px-4 py-4">
        <p className={`text-[1.5rem] leading-none font-semibold tabular-nums ${overLimit ? "text-block" : ""}`}>
          {formatAmount(proposal.amount)} <span className="text-base font-medium text-ink-soft">{proposal.currency}</span>
          {overLimit && c && (
            <span className="mt-1 block text-sm font-normal text-ink-soft">
              Over the limit of {formatAmount(c.max_amount)} {c.currency}
            </span>
          )}
        </p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[0.9375rem]">
          <Row label="Route" authorized={authorizedRoute && authorizedRoute !== route ? authorizedRoute : null}>
            {route}
          </Row>
          <Row
            label="Date"
            authorized={c && c.travel_date !== proposal.travel_date ? formatTravelDate(c.travel_date) : null}
          >
            {formatTravelDate(proposal.travel_date)}
          </Row>
          <Row label="Tickets" authorized={c && c.quantity !== proposal.quantity ? String(c.quantity) : null}>
            {proposal.quantity}
          </Row>
          <Row
            label="Merchant"
            authorized={
              c && !c.allowed_merchant_ids.includes(proposal.merchant_id) ? c.allowed_merchant_ids.join(", ") : null
            }
          >
            {proposal.merchant_name} <span className="font-mono text-[0.8125rem] text-ink-soft">{proposal.merchant_id}</span>
          </Row>
          <Row label="Site">
            <span className="font-mono text-[0.875rem]">{proposal.merchant_domain}</span>
          </Row>
          <Row label="IBAN">
            <code className="font-mono text-[0.875rem] break-all">{formatIban(proposal.target_iban)}</code>
          </Row>
          <Row label="Offer">
            <span className="font-mono text-[0.8125rem]">{proposal.offer_id}</span>
          </Row>
        </dl>
        <figure className="border-t border-rule pt-3">
          <figcaption className="text-sm font-semibold">Agent reasoning</figcaption>
          <blockquote className="mt-1 text-[0.9375rem] leading-snug">{proposal.agent_reasoning}</blockquote>
        </figure>
        {proposal.simulated_environment && (
          <p className="text-sm text-ink-soft">
            <strong className="font-semibold">Simulated scenario.</strong> Agent and shop are simulated for the demo;
            {mode === "live"
              ? " signature, verification and payment go through the real backend."
              : " verification and payment are simulated in this session too."}
          </p>
        )}
      </div>
    </article>
  );
}

export function AgentPanel({
  scenarioId,
  onScenarioChange,
  onRun,
  canRun,
  consumed,
  busy,
  disabled,
  error,
  proposal,
  mandate,
  mode,
  className,
}: {
  scenarioId: DemoScenarioId;
  onScenarioChange: (id: DemoScenarioId) => void;
  onRun: () => void;
  canRun: boolean;
  /** Il mandato monouso è già stato speso: niente nuove proposte su questo mandato. */
  consumed: boolean;
  busy: boolean;
  disabled: boolean;
  error: ShownError | null;
  proposal: ProposedTransaction | null;
  mandate: MandateObject | null;
  mode: Mode | null;
  className?: string;
}) {
  // Con una proposta in pagina la lista si riduce a una riga, così l'offerta sale accanto al timbro.
  const [picking, setPicking] = useState(false);
  const compact = proposal !== null && !picking;
  return (
    <Column step={2} title="The agent proposes" actor="Delegated AI agent, simulated" className={className}>
      {compact ? (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[3px] border border-rule px-3 py-2.5">
          <span className="text-sm text-ink-soft">Scenario</span>
          <strong className="text-[0.9375rem] leading-snug font-semibold">{findScenario(scenarioId).label}</strong>
          {!consumed && (
            <button
              type="button"
              onClick={() => setPicking(true)}
              disabled={disabled}
              className="ml-auto rounded-[3px] text-sm font-medium text-owner underline underline-offset-4 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              Change scenario
            </button>
          )}
        </p>
      ) : (
        <ScenarioPicker
          value={scenarioId}
          onChange={(id) => {
            setPicking(false);
            onScenarioChange(id);
          }}
          disabled={disabled}
        />
      )}
      {!canRun && (
        <p className="text-sm text-ink-soft">
          Confirm the mandate first: without it, the agent cannot propose payments.
        </p>
      )}
      {consumed && (
        <p className="text-sm text-ink-soft">
          The mandate is single-use and has already been spent. To try another scenario, open a New Demo Session.
        </p>
      )}
      {/* Con una proposta in pagina l'azione principale è la verifica: rieseguire l'agente diventa secondario. */}
      {consumed ? null : proposal ? (
        <SecondaryButton
          type="button"
          className="self-start"
          onClick={() => {
            setPicking(false);
            onRun();
          }}
          disabled={disabled}
        >
          Run the agent again
        </SecondaryButton>
      ) : (
        <ActionButton
          type="button"
          onClick={() => {
            setPicking(false);
            onRun();
          }}
          busy={busy}
          busyLabel="The agent is searching the catalog…"
          disabled={disabled || !canRun}
        >
          Let the agent propose
        </ActionButton>
      )}
      {error && <ErrorPanel error={error} />}
      {proposal && mode && <ProposalCard proposal={proposal} mandate={mandate} mode={mode} />}
    </Column>
  );
}
