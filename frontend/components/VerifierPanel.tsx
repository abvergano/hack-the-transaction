import type { DataSource } from "@/lib/api";
import type { FirewallVerdict, MandateObject, ProposedTransaction } from "@/lib/contracts";
import { compareProposal, type CheckKey, type FieldCheck } from "@/lib/verifier";
import { ActionButton, Column, ErrorNote, Hash, SourceTag } from "./ui";

const MONO_FIELDS: ReadonlySet<CheckKey> = new Set(["mandate_id", "agent_passport_id", "target_iban"]);

function Mark({ ok }: { ok: boolean }) {
  return (
    <span
      className={`mt-0.5 inline-flex size-5 items-center justify-center rounded-full text-white ${ok ? "bg-pass" : "bg-block"}`}
    >
      <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3 fill-none stroke-current" strokeWidth="2">
        {ok ? <path d="M2.5 6.2 5 8.5l4.5-5" /> : <path d="m3.2 3.2 5.6 5.6m0-5.6L3.2 8.8" />}
      </svg>
      <span className="sr-only">{ok ? "superato" : "non superato"}</span>
    </span>
  );
}

function Value({ check, value }: { check: FieldCheck; value: string }) {
  return MONO_FIELDS.has(check.key) ? (
    <code className="font-mono text-[0.8125rem] break-all">{value}</code>
  ) : (
    <>{value}</>
  );
}

function Checks({ signatureVerified, checks }: { signatureVerified: boolean; checks: FieldCheck[] }) {
  return (
    <section aria-labelledby="checks-title">
      <h3 id="checks-title" className="text-sm font-semibold">
        Controlli sulla proposta
      </h3>
      <ul className="mt-2 divide-y divide-rule border-y border-rule">
        <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 py-2.5">
          <Mark ok={signatureVerified} />
          <p className="text-[0.9375rem]">
            <span className="font-semibold">Firma Ed25519 del mandato</span>
            <span className={signatureVerified ? "text-ink-soft" : "text-block"}>
              {signatureVerified ? ", valida" : ", non valida o manomessa"}
            </span>
          </p>
        </li>
        {checks.map((check) =>
          check.ok ? (
            <li key={check.key} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 py-2.5">
              <Mark ok />
              <p className="flex flex-wrap gap-x-3 text-[0.9375rem]">
                <span className="font-semibold">{check.label}</span>
                <span className="min-w-0 text-ink-soft">
                  <Value check={check} value={check.proposed} />
                </span>
              </p>
            </li>
          ) : (
            <li key={check.key} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 bg-block-wash/70 py-2.5 pr-2">
              <Mark ok={false} />
              <div className="min-w-0 text-[0.9375rem]">
                <p className="font-semibold">{check.label}</p>
                <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
                  <dt className="text-ink-soft">Il mandato consente</dt>
                  <dd><Value check={check} value={check.allowed} /></dd>
                  <dt className="text-ink-soft">L&apos;agente propone</dt>
                  <dd className="font-semibold text-block">
                    <Value check={check} value={check.proposed} />
                  </dd>
                </dl>
              </div>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

function RiskMeter({ score, approved }: { score: number; approved: boolean }) {
  const clamped = Math.max(0, Math.min(100, score));
  return (
    <div className="min-w-40 flex-1">
      <p className="flex items-baseline justify-between text-sm">
        <span id="risk-label" className="text-ink-soft">Rischio</span>
        <span className="text-lg font-semibold tabular-nums">
          {clamped}
          <span className="text-sm font-normal text-ink-soft">/100</span>
        </span>
      </p>
      <div
        role="meter"
        aria-labelledby="risk-label"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="mt-1.5 h-2 rounded-full bg-paper"
      >
        <div
          className={`h-full rounded-full ${approved ? "bg-pass" : "bg-block"}`}
          style={{ width: `${Math.max(clamped, 2)}%` }}
        />
      </div>
    </div>
  );
}

function Verdict({
  verdict,
  mandate,
  proposal,
  source,
}: {
  verdict: FirewallVerdict;
  mandate: MandateObject;
  proposal: ProposedTransaction;
  source: DataSource;
}) {
  const approved = verdict.decision === "APPROVED";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-5 pt-1">
        <p
          className={`stamp font-wide inline-block rounded-[4px] border-4 border-double px-4 py-2 text-[2.5rem] leading-none font-black tracking-[0.03em] uppercase ${
            approved ? "border-pass text-pass" : "border-block text-block"
          }`}
        >
          {approved ? "Approvato" : "Bloccato"}
        </p>
        <RiskMeter score={verdict.risk_score} approved={approved} />
      </div>

      <p className="max-w-[56ch] text-[1.0625rem] leading-snug">{verdict.reason}</p>

      <Checks signatureVerified={verdict.signature_verified} checks={compareProposal(mandate, proposal)} />

      {verdict.forensic_diff && (
        <details className="group text-sm" open={!approved}>
          <summary className="cursor-pointer font-semibold">Referto forense del verificatore</summary>
          <pre className="mt-2 overflow-x-auto rounded-[3px] bg-paper px-3 py-2.5 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap">
            {verdict.forensic_diff}
          </pre>
        </details>
      )}

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 border-t border-rule pt-4 text-sm">
        <dt className="text-ink-soft">Pagamento</dt>
        <dd>
          {verdict.obp_transaction_id ? (
            <>
              Inviato a OBP, <Hash value={verdict.obp_transaction_id} head={16} tail={6} />
            </>
          ) : (
            <span className="font-semibold text-block">Non inviato alla banca</span>
          )}
        </dd>
        <dt className="text-ink-soft">Modalità</dt>
        <dd>{verdict.mode === "LIVE_OBP" ? "Sandbox OBP reale" : "Simulazione (DEMO_FALLBACK)"}</dd>
        <dt className="text-ink-soft">Voce di audit</dt>
        <dd><Hash value={verdict.audit_entry_hash_sha256} head={16} tail={8} /></dd>
        <dt className="text-ink-soft">Voce precedente</dt>
        <dd><Hash value={verdict.prev_audit_hash_sha256} head={16} tail={8} /></dd>
        <dt className="sr-only">Origine</dt>
        <dd className="col-span-2 pt-1"><SourceTag source={source} /></dd>
      </dl>
    </div>
  );
}

export function VerifierPanel({
  mandate,
  proposal,
  verdict,
  onVerify,
  busy,
  disabled,
  error,
  source,
  className,
}: {
  mandate: MandateObject | null;
  proposal: ProposedTransaction | null;
  verdict: FirewallVerdict | null;
  onVerify: () => void;
  busy: boolean;
  disabled: boolean;
  error: string | null;
  source: DataSource | null;
  className?: string;
}) {
  return (
    <Column step={3} title="Verifica e paga" actor="Verificatore isolato" tone="verifier" className={className}>
      <p className="max-w-[54ch] text-[0.9375rem] leading-snug text-ink-soft">
        Riceve solo il mandato firmato e la proposta dell&apos;agente. Non vede la pagina web,
        quindi il testo nascosto non può influenzarlo.
      </p>

      {!proposal && (
        <p className="rounded-[4px] border border-dashed border-rule px-4 py-6 text-[0.9375rem] text-ink-soft">
          Quando l&apos;agente propone un pagamento, verificalo qui prima che arrivi alla banca.
        </p>
      )}

      {proposal && !verdict && (
        <ActionButton
          type="button"
          tone="verifier"
          onClick={onVerify}
          busy={busy}
          busyLabel="Verifica in corso…"
          disabled={disabled}
        >
          Verifica e paga
        </ActionButton>
      )}

      {error && <ErrorNote>{error}</ErrorNote>}

      <div aria-live="polite">
        {verdict && mandate && proposal && source && (
          <Verdict verdict={verdict} mandate={mandate} proposal={proposal} source={source} />
        )}
      </div>
    </Column>
  );
}
