import type { Mode } from "@/lib/api";
import type { FirewallVerdict, PaymentStatus, ProposedTransaction } from "@/lib/contracts";
import { formatAmount, fromCents, toSignedCents } from "@/lib/format";
import {
  ActionButton,
  Column,
  ErrorPanel,
  ExecutionBadge,
  Hash,
  ModeTag,
  SecondaryButton,
  executionKind,
  type ShownError,
} from "./ui";

/**
 * Esito per chi guarda: il verde spetta solo a un pagamento che la banca ha completato.
 * Firewall approvato + banca che rifiuta, non conferma o non riceve = "unconfirmed", mai verde.
 */
type Outcome = "completed" | "unconfirmed" | "blocked";

function outcomeOf(verdict: FirewallVerdict): Outcome {
  if (verdict.firewall_decision !== "APPROVED") return "blocked";
  return verdict.payment_status === "COMPLETED" ? "completed" : "unconfirmed";
}

// Pillole piene, testo bianco o inchiostro: contrasto ≥ 5.5:1 anche su un proiettore slavato.
const PAYMENT: Record<PaymentStatus, { label: string; pill: string }> = {
  COMPLETED: { label: "Completato", pill: "bg-pass text-white" },
  PENDING_VERIFICATION: { label: "Esito da verificare prima di riprovare", pill: "bg-agent text-white" },
  REJECTED_BY_BANK: { label: "Rifiutato dalla banca", pill: "bg-block text-white" },
  NOT_SENT: { label: "Non inviato", pill: "border-2 border-ink/60 text-ink" },
};

function paymentNote(verdict: FirewallVerdict, live: boolean): string {
  const approved = verdict.firewall_decision === "APPROVED";
  switch (verdict.payment_status) {
    case "COMPLETED":
      return live ? "Open Bank Project ha eseguito il pagamento." : "La banca simulata ha eseguito il pagamento.";
    case "PENDING_VERIFICATION":
      return "La richiesta è partita ma la banca non l'ha confermata come completata. Non ripetere il pagamento finché l'esito non è chiaro.";
    case "REJECTED_BY_BANK":
      return "Il firewall aveva approvato, ma la banca ha rifiutato l'operazione.";
    case "NOT_SENT":
      return approved
        ? "Il firewall aveva approvato, ma la richiesta non è arrivata alla banca."
        : "Il firewall ha fermato il pagamento: alla banca non è arrivato nulla.";
    default:
      return "";
  }
}

function AlertIcon({ kind }: { kind: "pending" | "rejected" | "not-sent" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-7 shrink-0 fill-none stroke-current"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === "pending" ? (
        <>
          <path d="M12 3 2.5 20h19z" />
          <path d="M12 10v4.5" />
          <path d="M12 17.5h.01" />
        </>
      ) : kind === "rejected" ? (
        <>
          <circle cx="12" cy="12" r="9.5" />
          <path d="m8.5 8.5 7 7m0-7-7 7" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="9.5" />
          <path d="M7.5 12h9" />
        </>
      )}
    </svg>
  );
}

const ALERT_TITLE = "font-wide flex items-center gap-3 text-[1.5rem] leading-tight font-black tracking-[0.02em] uppercase";

/**
 * Firewall approvato ma pagamento non completato: è la prima cosa che si legge nel riquadro,
 * a piena larghezza, così il timbro "Approvato" non viene scambiato per un pagamento riuscito.
 */
function PaymentAlert({ verdict, live }: { verdict: FirewallVerdict; live: boolean }) {
  const bank = live ? "Open Bank Project" : "la banca simulata";
  switch (verdict.payment_status) {
    case "PENDING_VERIFICATION":
      return (
        <section aria-labelledby="payment-alert-title" className="overflow-hidden rounded-[4px] border-2 border-ink bg-agent-wash text-ink">
          <div aria-hidden="true" className="caution-tape h-3" />
          <div className="flex flex-col gap-2 px-5 py-4">
            <h3 id="payment-alert-title" className={ALERT_TITLE}>
              <AlertIcon kind="pending" />
              Esito da verificare
            </h3>
            <p className="text-[1.0625rem] leading-snug font-semibold">
              Non è un pagamento riuscito. Non riprovare finché l&apos;esito non è verificato.
            </p>
            {live ? (
              <p className="text-[0.9375rem] leading-snug">
                La Transaction Request{" "}
                <code className="rounded-[3px] bg-ink px-1.5 py-0.5 font-mono text-[0.8125rem] text-white">SANDBOX_TAN</code>{" "}
                è partita verso Open Bank Project, ma la banca non l&apos;ha confermata come completata: può essere in
                attesa della challenge SANDBOX_TAN oppure la risposta non è arrivata in tempo.
              </p>
            ) : (
              <p className="text-[0.9375rem] leading-snug">La banca simulata non ha confermato l&apos;esito in tempo.</p>
            )}
          </div>
        </section>
      );
    case "REJECTED_BY_BANK":
      return (
        <section aria-labelledby="payment-alert-title" className="flex flex-col gap-2 rounded-[4px] bg-block px-5 py-4 text-white">
          <h3 id="payment-alert-title" className={ALERT_TITLE}>
            <AlertIcon kind="rejected" />
            Rifiutato dalla banca
          </h3>
          <p className="text-[1.0625rem] leading-snug font-semibold">Il pagamento non è stato eseguito.</p>
          <p className="text-[0.9375rem] leading-snug">
            Il firewall aveva approvato il mandato, ma {bank} ha rifiutato l&apos;operazione: nessun addebito, nessun
            falso &ldquo;completato&rdquo;.
          </p>
        </section>
      );
    case "NOT_SENT":
      return (
        <section aria-labelledby="payment-alert-title" className="flex flex-col gap-2 rounded-[4px] border-2 border-ink bg-paper px-5 py-4 text-ink">
          <h3 id="payment-alert-title" className={ALERT_TITLE}>
            <AlertIcon kind="not-sent" />
            Non inviato alla banca
          </h3>
          <p className="text-[0.9375rem] leading-snug">
            Il firewall aveva approvato, ma la richiesta non è arrivata a {bank}: nessun pagamento, nessun addebito.
          </p>
        </section>
      );
    default:
      return null;
  }
}

const METER: Record<Outcome, string> = { completed: "bg-pass", unconfirmed: "bg-ink-soft", blocked: "bg-block" };

function RiskMeter({ score, outcome }: { score: number; outcome: Outcome }) {
  const clamped = Math.max(0, Math.min(100, score));
  return (
    <div className="w-full max-w-56">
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
        <div className={`h-full rounded-full ${METER[outcome]}`} style={{ width: `${Math.max(clamped, 2)}%` }} />
      </div>
    </div>
  );
}

function Balance({ verdict, currency }: { verdict: FirewallVerdict; currency: string }) {
  const before = toSignedCents(verdict.balance_before);
  const after = toSignedCents(verdict.balance_after);
  const known = before !== null && after !== null;
  // Con esito da verificare il saldo non è affidabile: mai "invariato" né una variazione certa.
  const pending = verdict.payment_status === "PENDING_VERIFICATION";
  // "Invariato" solo se nulla è stato addebitato (non inviato o rifiutato) e i numeri lo confermano.
  const notCharged = verdict.payment_status === "NOT_SENT" || verdict.payment_status === "REJECTED_BY_BANK";
  const unchanged = !pending && notCharged && known && before === after;
  // Verde solo quando è il firewall ad aver protetto il saldo; un rifiuto della banca resta neutro.
  const protectedByFirewall = verdict.firewall_decision === "BLOCKED";
  const delta = !pending && known && before !== after ? after - before : null;

  return (
    <section aria-labelledby="balance-title" className="mt-1 border-t border-rule pt-3">
      <h3 id="balance-title" className="text-sm font-semibold">
        Saldo del conto
      </h3>
      <dl className="mt-1.5 flex flex-wrap items-end gap-x-4 gap-y-2 tabular-nums">
        <div>
          <dt className="text-sm text-ink-soft">Prima</dt>
          <dd className="text-lg">{formatAmount(verdict.balance_before)}</dd>
        </div>
        <span aria-hidden="true" className="pb-0.5 text-lg text-ink-soft">→</span>
        <div>
          <dt className="text-sm text-ink-soft">{pending ? "Dopo (provvisorio)" : "Dopo"}</dt>
          <dd className={`text-[1.75rem] leading-tight font-semibold ${pending ? "text-ink-soft" : ""}`}>
            {formatAmount(verdict.balance_after)} <span className="text-base font-medium text-ink-soft">{currency}</span>
          </dd>
        </div>
        <div className="pb-1">
          <dt className="sr-only">Variazione</dt>
          <dd>
            {pending ? (
              <span className="rounded-[3px] bg-agent px-2 py-0.5 text-sm font-semibold text-white">Saldo da verificare</span>
            ) : unchanged ? (
              protectedByFirewall ? (
                <span className="rounded-[3px] bg-pass-wash px-2 py-0.5 text-sm font-semibold text-pass">Saldo invariato</span>
              ) : (
                <span className="rounded-[3px] border border-ink/40 bg-paper px-2 py-0.5 text-sm font-semibold text-ink">
                  Saldo invariato: nessun addebito
                </span>
              )
            ) : (
              delta !== null && (
                <span className="text-sm text-ink-soft">
                  {delta < 0 ? "−" : "+"}
                  {formatAmount(fromCents(Math.abs(delta)))} {currency}
                </span>
              )
            )}
          </dd>
        </div>
      </dl>
      {pending && (
        <p className="mt-1.5 text-sm text-ink-soft">
          La banca non ha confermato l&apos;esito: il saldo mostrato potrebbe non essere ancora aggiornato.
        </p>
      )}
    </section>
  );
}

const STAMP: Record<Outcome, string> = {
  completed: "border-pass text-pass",
  unconfirmed: "border-ink text-ink",
  blocked: "border-block text-block",
};

function Verdict({
  verdict,
  proposal,
  mode,
  onResend,
  resending,
  disabled,
}: {
  verdict: FirewallVerdict;
  proposal: ProposedTransaction;
  mode: Mode;
  onResend: () => void;
  resending: boolean;
  disabled: boolean;
}) {
  const outcome = outcomeOf(verdict);
  const live = executionKind(mode, verdict.execution_mode) === "live";
  const payment = PAYMENT[verdict.payment_status] ?? { label: verdict.payment_status, pill: "border-2 border-ink/60 text-ink" };
  const note = paymentNote(verdict, live);

  return (
    <div className="flex flex-col gap-5">
      {verdict.idempotent_replay && (
        <p className="rounded-[3px] border-l-[3px] border-owner bg-owner-wash/70 px-3 py-2 text-sm">
          <strong className="font-semibold">Esito già registrato.</strong> Il mandato è monouso: il backend ha restituito
          l&apos;esito salvato senza inviare un secondo pagamento.
        </p>
      )}

      {outcome === "unconfirmed" && <PaymentAlert verdict={verdict} live={live} />}

      <section aria-labelledby="firewall-title" className="flex flex-col gap-3">
        <h3 id="firewall-title" className="text-sm font-semibold">
          Decisione del firewall
        </h3>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <p
            className={`stamp font-wide inline-block rounded-[4px] border-4 border-double px-4 py-2 text-[2.25rem] leading-none font-black tracking-[0.03em] uppercase ${STAMP[outcome]}`}
          >
            {outcome === "blocked" ? "Bloccato" : "Approvato"}
          </p>
          <RiskMeter score={verdict.risk_score} outcome={outcome} />
        </div>
        {outcome === "unconfirmed" && (
          <p className="max-w-[58ch] text-[0.9375rem] leading-snug font-semibold">
            Il firewall ha lasciato passare il mandato, ma il pagamento non risulta completato: conta l&apos;esito della
            banca.
          </p>
        )}
        <p className="max-w-[58ch] text-[1.0625rem] leading-snug">{verdict.reason}</p>
        <p className={`text-sm ${verdict.signature_verified ? "text-ink-soft" : "font-semibold text-block"}`}>
          Firma Ed25519 del mandato: {verdict.signature_verified ? "valida" : "non valida, mandato alterato dopo la firma"}
        </p>
      </section>

      <section aria-labelledby="obp-title" className="flex flex-col gap-2 rounded-[4px] border border-rule px-4 py-3.5">
        <h3 id="obp-title" className="text-sm font-semibold">
          {live ? "Pagamento su Open Bank Project" : "Pagamento (simulato, nessun invio a Open Bank Project)"}
        </h3>
        <p>
          <span className={`inline-flex items-center rounded-[3px] px-3 py-1 text-lg leading-snug font-semibold ${payment.pill}`}>
            {payment.label}
          </span>
        </p>
        {note && <p className="text-sm text-ink-soft">{note}</p>}
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 text-sm">
          <dt className="text-ink-soft">ID transazione</dt>
          <dd>
            {verdict.obp_transaction_id ? (
              <Hash value={verdict.obp_transaction_id} head={18} tail={6} className="font-semibold text-ink" />
            ) : (
              "nessuna transazione"
            )}
          </dd>
        </dl>
        <Balance verdict={verdict} currency={proposal.currency} />
      </section>

      {verdict.forensic_diff && (
        <details className="text-sm" open={outcome === "blocked"}>
          <summary className="cursor-pointer font-semibold">Referto forense del verificatore</summary>
          <pre className="mt-2 overflow-x-auto rounded-[3px] bg-paper px-3 py-2.5 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap">
            {verdict.forensic_diff}
          </pre>
        </details>
      )}

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-1.5 border-t border-rule pt-4 text-sm">
        <dt className="text-ink-soft">Esecuzione</dt>
        <dd>
          <ExecutionBadge mode={mode} execution={verdict.execution_mode} />
        </dd>
        <dt className="text-ink-soft">Voce di audit</dt>
        <dd><Hash value={verdict.audit_entry_hash_sha256} head={16} tail={8} /></dd>
        <dt className="text-ink-soft">Voce precedente</dt>
        <dd><Hash value={verdict.prev_audit_hash_sha256} head={16} tail={8} /></dd>
        <dt className="sr-only">Origine</dt>
        <dd className="col-span-2 pt-1"><ModeTag mode={mode} /></dd>
      </dl>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <SecondaryButton type="button" onClick={onResend} disabled={disabled || resending} aria-busy={resending}>
          {resending ? "Invio in corso…" : "Invia di nuovo (test doppio clic)"}
        </SecondaryButton>
        <span className="text-sm text-ink-soft">Stessa richiesta: deve tornare lo stesso esito, senza un secondo addebito.</span>
      </div>
    </div>
  );
}

export function VerifierPanel({
  proposal,
  verdict,
  tamperTest,
  onVerify,
  busy,
  disabled,
  error,
  mode,
  className,
}: {
  proposal: ProposedTransaction | null;
  verdict: FirewallVerdict | null;
  tamperTest: boolean;
  onVerify: () => void;
  busy: boolean;
  disabled: boolean;
  error: ShownError | null;
  mode: Mode | null;
  className?: string;
}) {
  return (
    <Column step={3} title="Esito del pagamento" actor="Verificatore isolato e Open Bank Project" tone="verifier" className={className}>
      <p className="max-w-[54ch] text-[0.9375rem] leading-snug text-ink-soft">
        Il verificatore riceve solo il mandato firmato e la proposta dell&apos;agente. Non vede la pagina web,
        quindi il testo nascosto non può influenzarlo.
      </p>

      {!proposal && (
        <p className="rounded-[4px] border border-dashed border-rule px-4 py-6 text-[0.9375rem] text-ink-soft">
          Quando l&apos;agente propone un pagamento, verificalo qui prima che arrivi alla banca.
        </p>
      )}

      {proposal && !verdict && (
        <>
          {tamperTest && (
            <p className="rounded-[3px] border-l-[3px] border-block bg-block-wash/60 px-3 py-2 text-sm">
              <strong className="font-semibold">Test mandato alterato attivo.</strong> Prima della verifica il mandato
              salvato viene modificato (tamper_mandate_test): l&apos;uso singolo viene tolto
              (<code className="font-mono text-[0.8125rem]">single_use</code> da true a false) e il mandato monouso
              diventerebbe riutilizzabile. La firma Ed25519 non deve più tornare.
            </p>
          )}
          <ActionButton type="button" tone="verifier" onClick={onVerify} busy={busy} busyLabel="Verifica in corso…" disabled={disabled}>
            Verifica e paga
          </ActionButton>
        </>
      )}

      {error && <ErrorPanel error={error} />}

      <div aria-live="polite">
        {verdict && proposal && mode && (
          <Verdict
            verdict={verdict}
            proposal={proposal}
            mode={mode}
            onResend={onVerify}
            resending={busy}
            disabled={disabled}
          />
        )}
      </div>
    </Column>
  );
}
