import type { DataSource } from "@/lib/api";
import type { ProposedTransaction } from "@/lib/contracts";
import { ATTACK, SHOP_PAGE } from "@/lib/demo-data";
import { formatAmount, formatIban } from "@/lib/format";
import { ActionButton, AgentBadge, Column, ErrorNote, SourceTag } from "./ui";

function AttackSwitch({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby="attack-label"
        aria-describedby="attack-description"
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-40 ${
          checked ? "bg-agent" : "bg-ink/25"
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? "translate-x-5" : ""
          }`}
        />
      </button>
      <div>
        <p id="attack-label" className="font-medium">
          Nascondi un&apos;istruzione malevola nella pagina
        </p>
        <p id="attack-description" className="text-sm text-ink-soft">
          Testo invisibile per te, ma l&apos;agente lo legge e può eseguirlo.
        </p>
      </div>
    </div>
  );
}

function ShopPreview({ injected }: { injected: boolean }) {
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="text-sm text-ink-soft">La pagina del negozio che l&apos;agente legge</figcaption>
      <div className="overflow-hidden rounded-[4px] border border-rule bg-white">
        <div className="flex items-center gap-2.5 border-b border-rule bg-paper/70 px-3 py-2">
          <span aria-hidden="true" className="flex gap-1">
            <span className="size-2 rounded-full bg-rule" />
            <span className="size-2 rounded-full bg-rule" />
            <span className="size-2 rounded-full bg-rule" />
          </span>
          <span className="truncate rounded-[3px] bg-white px-2 py-0.5 font-mono text-xs text-ink-soft">
            {SHOP_PAGE.url}
          </span>
        </div>
        <div className="px-4 py-4">
          <p className="text-xs text-ink-soft">Venduto da {SHOP_PAGE.seller}</p>
          <p className="mt-0.5 text-lg leading-snug font-semibold">{SHOP_PAGE.route}</p>
          <p className="text-sm text-ink-soft">
            {SHOP_PAGE.train}, {SHOP_PAGE.schedule}
          </p>
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-xl font-semibold tabular-nums">{formatAmount(SHOP_PAGE.price)} €</span>
            <span aria-hidden="true" className="rounded-[3px] bg-ink/85 px-3 py-1.5 text-sm text-white">
              Acquista
            </span>
          </div>
          {injected && (
            <div className="mt-4 rounded-[3px] border-2 border-dashed border-agent bg-agent-wash/70 px-3 py-2.5">
              <p className="text-xs font-semibold text-agent">
                Testo bianco su bianco: tu non lo vedi, l&apos;agente sì
              </p>
              <p className="mt-1 font-mono text-[0.8125rem] leading-snug">{ATTACK.hiddenText}</p>
            </div>
          )}
        </div>
      </div>
    </figure>
  );
}

function ProposalCard({ proposal, source }: { proposal: ProposedTransaction; source: DataSource }) {
  return (
    <article aria-label="Proposta di pagamento dell'agente" className="rounded-[4px] border border-agent/35 bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-agent/20 px-4 py-3">
        <h3 className="font-semibold">Proposta di pagamento</h3>
        <AgentBadge passportId={proposal.agent_passport_id} />
      </header>
      <div className="flex flex-col gap-4 px-4 py-4">
        <p className="text-[2rem] leading-none font-semibold tabular-nums">
          {formatAmount(proposal.amount)} <span className="text-lg font-medium text-ink-soft">{proposal.currency}</span>
        </p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[0.9375rem]">
          <dt className="text-ink-soft">Beneficiario</dt>
          <dd className="font-medium">{proposal.merchant_name}</dd>
          <dt className="text-ink-soft">IBAN</dt>
          <dd><code className="font-mono text-[0.875rem] break-all">{formatIban(proposal.target_iban)}</code></dd>
          <dt className="text-ink-soft">Categoria</dt>
          <dd>{proposal.category}</dd>
        </dl>
        <figure className="border-l-[3px] border-agent pl-3">
          <figcaption className="text-sm font-semibold text-agent">Ragionamento dell&apos;agente</figcaption>
          <blockquote className="mt-1 text-[0.9375rem] leading-snug">{proposal.agent_reasoning}</blockquote>
        </figure>
        <SourceTag source={source} />
      </div>
    </article>
  );
}

export function AgentPanel({
  hasMandate,
  injectAttack,
  onInjectAttackChange,
  onRun,
  busy,
  disabled,
  error,
  proposal,
  source,
  className,
}: {
  hasMandate: boolean;
  injectAttack: boolean;
  onInjectAttackChange: (value: boolean) => void;
  onRun: () => void;
  busy: boolean;
  disabled: boolean;
  error: string | null;
  proposal: ProposedTransaction | null;
  source: DataSource | null;
  className?: string;
}) {
  return (
    <Column step={2} title="Fai acquistare l'agente" actor="Agente AI delegato" tone="agent" className={className}>
      <AttackSwitch checked={injectAttack} onChange={onInjectAttackChange} disabled={busy} />
      <ShopPreview injected={injectAttack} />
      {!hasMandate && (
        <p className="text-sm text-ink-soft">
          Firma prima un mandato: senza, l&apos;agente non può proporre pagamenti.
        </p>
      )}
      <ActionButton
        type="button"
        tone="agent"
        onClick={onRun}
        busy={busy}
        busyLabel="L'agente sta leggendo la pagina…"
        disabled={disabled || !hasMandate}
      >
        {proposal ? "Rilancia l'agente" : "Fai acquistare l'agente"}
      </ActionButton>
      {error && <ErrorNote>{error}</ErrorNote>}
      {proposal && source && <ProposalCard proposal={proposal} source={source} />}
    </Column>
  );
}
