import type { ReactNode } from "react";
import type { DataSource } from "@/lib/api";
import type { MandateObject } from "@/lib/contracts";
import { formatAmount, formatTime } from "@/lib/format";
import { ActionButton, AgentBadge, Column, ErrorNote, Hash, SourceTag } from "./ui";

export type SignatureState = "pending" | "verified" | "failed";

const SIGNATURE_LAYER: Record<SignatureState, { bar: string; title: string; status: string }> = {
  pending: {
    bar: "border-ink",
    title: "text-ink",
    status: "Firmato. Il verificatore controllerà la firma prima di ogni pagamento.",
  },
  verified: {
    bar: "border-pass",
    title: "text-pass",
    status: "Firma verificata dal verificatore con la chiave pubblica fidata.",
  },
  failed: {
    bar: "border-block",
    title: "text-block",
    status: "Firma non valida: il verificatore ha rifiutato questo mandato.",
  },
};

function Layer({
  bar,
  title,
  titleClass,
  children,
}: {
  bar: string;
  title: string;
  titleClass: string;
  children: ReactNode;
}) {
  return (
    <section className={`border-l-[3px] pl-3.5 ${bar}`}>
      <h4 className={`text-sm font-semibold ${titleClass}`}>{title}</h4>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

function MandateEnvelope({
  mandate,
  source,
  signature,
}: {
  mandate: MandateObject;
  source: DataSource;
  signature: SignatureState;
}) {
  const user = mandate.authorized_by_user;
  const sig = SIGNATURE_LAYER[signature];
  return (
    <article aria-label="Mandato firmato" className="security-tint rounded-[6px] border border-tint p-2.5">
      <div className="flex flex-col gap-5 rounded-[3px] bg-surface px-5 py-5">
        <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="text-lg font-semibold">Mandato firmato</h3>
          <Hash value={mandate.mandate_id} className="text-ink-soft" />
        </header>

        <Layer bar="border-owner" title="Utente autenticato" titleClass="text-owner">
          <p className="text-sm">
            <strong className="font-semibold">{user.user_id}</strong>
            <span className="text-ink-soft">, sessione </span>
            <Hash value={user.session_id} head={9} tail={4} />
          </p>
          <blockquote className="mt-2 text-[1.0625rem] leading-snug">
            “{user.confirmed_prompt_text}”
          </blockquote>
        </Layer>

        <Layer bar="border-ink/40" title="Limiti autorizzati" titleClass="text-ink">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.9375rem]">
            <dt className="text-ink-soft">Categoria</dt>
            <dd>{mandate.allowed_category}</dd>
            <dt className="text-ink-soft">Beneficiari</dt>
            <dd>{mandate.allowed_merchants.join(", ") || "nessuno riconosciuto"}</dd>
            <dt className="text-ink-soft">Importo massimo</dt>
            <dd className="font-semibold tabular-nums">
              {formatAmount(mandate.max_amount)} {mandate.currency}
            </dd>
          </dl>
        </Layer>

        <Layer bar={sig.bar} title="Firma del servizio IntentLock (Ed25519)" titleClass={sig.title}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-soft">Chiave</dt>
            <dd><Hash value={mandate.public_key_id} head={24} tail={8} /></dd>
            <dt className="text-ink-soft">SHA-256</dt>
            <dd><Hash value={mandate.canonical_payload_sha256} /></dd>
            <dt className="text-ink-soft">Firma</dt>
            <dd><Hash value={mandate.service_signature_ed25519} /></dd>
          </dl>
          <p className={`mt-2 text-sm ${signature === "pending" ? "text-ink-soft" : sig.title}`}>
            {sig.status}
          </p>
        </Layer>

        <Layer bar="border-agent" title="Agente delegato" titleClass="text-agent">
          <AgentBadge passportId={mandate.agent_passport_id} />
          <p className="mt-1.5 text-sm text-ink-soft">
            Può proporre pagamenti solo per questo mandato.
          </p>
        </Layer>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3 text-xs text-ink-soft">
          <span>Firmato alle {formatTime(mandate.created_at)}</span>
          <SourceTag source={source} />
        </footer>
      </div>
    </article>
  );
}

export function MandatePanel({
  prompt,
  onPromptChange,
  maxAmount,
  onMaxAmountChange,
  onSign,
  busy,
  disabled,
  error,
  mandate,
  source,
  signature,
  className,
}: {
  prompt: string;
  onPromptChange: (value: string) => void;
  maxAmount: string;
  onMaxAmountChange: (value: string) => void;
  onSign: () => void;
  busy: boolean;
  disabled: boolean;
  error: string | null;
  mandate: MandateObject | null;
  source: DataSource | null;
  signature: SignatureState;
  className?: string;
}) {
  return (
    <Column step={1} title="Firma il mandato" actor="Tu, utente autenticato" tone="owner" className={className}>
      {mandate && source ? (
        <MandateEnvelope mandate={mandate} source={source} signature={signature} />
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSign();
          }}
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Cosa deve comprare l&apos;agente?</span>
            <textarea
              rows={3}
              value={prompt}
              onChange={(event) => onPromptChange(event.target.value)}
              className="resize-none rounded-[3px] border border-rule bg-surface px-3.5 py-3 text-[1.0625rem] leading-snug"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Limite di spesa</span>
            <span className="flex items-center rounded-[3px] border border-rule bg-surface focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-owner">
              <input
                inputMode="decimal"
                autoComplete="off"
                value={maxAmount}
                onChange={(event) => onMaxAmountChange(event.target.value)}
                className="w-full bg-transparent px-3.5 py-2.5 text-[1.0625rem] tabular-nums focus-visible:outline-none"
              />
              <span className="pr-3.5 text-ink-soft">EUR</span>
            </span>
          </label>
          <p className="max-w-[52ch] text-sm text-ink-soft">
            Firmando autorizzi solo questo acquisto: l&apos;agente non potrà pagare altri
            beneficiari né superare il limite.
          </p>
          {error && <ErrorNote>{error}</ErrorNote>}
          <ActionButton
            type="submit"
            tone="owner"
            busy={busy}
            busyLabel="Firma in corso…"
            disabled={disabled}
          >
            Conferma e firma il mandato
          </ActionButton>
        </form>
      )}
    </Column>
  );
}
