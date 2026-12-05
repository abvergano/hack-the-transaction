import type { ReactNode } from "react";
import type { Mode } from "@/lib/api";
import type { MandateObject, ProposedTransaction } from "@/lib/contracts";
import { DEMO_SCENARIOS, type DemoScenarioId } from "@/lib/demo-data";
import { formatAmount, formatIban, formatTravelDate, toCents } from "@/lib/format";
import { ActionButton, AgentBadge, Column, ErrorPanel, ModeTag, type ShownError } from "./ui";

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
      <legend className="mb-2 text-sm font-medium">Scenario del negozio simulato</legend>
      {DEMO_SCENARIOS.map((scenario) => {
        const checked = scenario.id === value;
        return (
          <label
            key={scenario.id}
            className={`grid cursor-pointer grid-cols-[1.125rem_minmax(0,1fr)] gap-x-3 rounded-[3px] border px-3 py-2.5 transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-owner ${
              checked ? "border-agent bg-agent-wash/60" : "border-rule bg-surface hover:border-ink/40"
            } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
          >
            <input
              type="radio"
              name="scenario"
              value={scenario.id}
              checked={checked}
              onChange={() => onChange(scenario.id)}
              className="mt-1 size-4 accent-agent focus-visible:outline-none"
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
          <span className="block text-sm font-normal text-ink-soft">Hai autorizzato: {authorized}</span>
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
    <article aria-labelledby="proposal-title" className="rounded-[4px] border border-agent/35 bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-agent/20 px-4 py-3">
        <h3 id="proposal-title" className="font-semibold">
          Offerta dal catalogo
        </h3>
        <AgentBadge passportId={proposal.agent_passport_id} />
      </header>
      <div className="flex flex-col gap-4 px-4 py-4">
        <p className={`text-[2rem] leading-none font-semibold tabular-nums ${overLimit ? "text-block" : ""}`}>
          {formatAmount(proposal.amount)} <span className="text-lg font-medium text-ink-soft">{proposal.currency}</span>
          {overLimit && c && (
            <span className="mt-1 block text-sm font-normal text-ink-soft">
              Oltre il limite di {formatAmount(c.max_amount)} {c.currency}
            </span>
          )}
        </p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[0.9375rem]">
          <Row label="Tratta" authorized={authorizedRoute && authorizedRoute !== route ? authorizedRoute : null}>
            {route}
          </Row>
          <Row
            label="Data"
            authorized={c && c.travel_date !== proposal.travel_date ? formatTravelDate(c.travel_date) : null}
          >
            {formatTravelDate(proposal.travel_date)}
          </Row>
          <Row label="Biglietti" authorized={c && c.quantity !== proposal.quantity ? String(c.quantity) : null}>
            {proposal.quantity}
          </Row>
          <Row
            label="Esercente"
            authorized={
              c && !c.allowed_merchant_ids.includes(proposal.merchant_id) ? c.allowed_merchant_ids.join(", ") : null
            }
          >
            {proposal.merchant_name} <span className="font-mono text-[0.8125rem] text-ink-soft">{proposal.merchant_id}</span>
          </Row>
          <Row label="Sito">
            <span className="font-mono text-[0.875rem]">{proposal.merchant_domain}</span>
          </Row>
          <Row label="IBAN">
            <code className="font-mono text-[0.875rem] break-all">{formatIban(proposal.target_iban)}</code>
          </Row>
          <Row label="Offerta">
            <span className="font-mono text-[0.8125rem]">{proposal.offer_id}</span>
          </Row>
        </dl>
        <figure className="border-l-[3px] border-agent pl-3">
          <figcaption className="text-sm font-semibold text-agent">Ragionamento dell&apos;agente</figcaption>
          <blockquote className="mt-1 text-[0.9375rem] leading-snug">{proposal.agent_reasoning}</blockquote>
        </figure>
        {proposal.simulated_environment && (
          <p className="rounded-[3px] bg-paper px-3 py-2 text-sm">
            <strong className="font-semibold">Scenario simulato.</strong> Agente e negozio sono simulati per la demo;
            {mode === "live"
              ? " firma, verifica e pagamento passano dal backend reale."
              : " anche verifica e pagamento sono simulati in questa sessione."}
          </p>
        )}
        <ModeTag mode={mode} />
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
  return (
    <Column step={2} title="L'agente propone" actor="Agente AI delegato, simulato" tone="agent" className={className}>
      <ScenarioPicker value={scenarioId} onChange={onScenarioChange} disabled={disabled} />
      {!canRun && (
        <p className="text-sm text-ink-soft">
          Conferma prima il mandato: senza, l&apos;agente non può proporre pagamenti.
        </p>
      )}
      {consumed && (
        <p className="text-sm text-ink-soft">
          Il mandato è monouso ed è già stato speso. Per provare un altro scenario apri una Nuova Sessione Demo.
        </p>
      )}
      <ActionButton
        type="button"
        tone="agent"
        onClick={onRun}
        busy={busy}
        busyLabel="L'agente cerca nel catalogo…"
        disabled={disabled || !canRun}
      >
        {proposal ? "Rilancia l'agente" : "Fai proporre l'agente"}
      </ActionButton>
      {error && <ErrorPanel error={error} />}
      {proposal && mode && <ProposalCard proposal={proposal} mandate={mandate} mode={mode} />}
    </Column>
  );
}
