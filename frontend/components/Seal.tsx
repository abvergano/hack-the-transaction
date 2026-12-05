import { useId, useMemo, type ReactNode } from "react";

/**
 * Sigillo guilloché ricavato da un hash SHA-256, come la rosetta di sicurezza di una banconota.
 * Stessi byte, stesso sigillo; un solo byte diverso cambia petali, ampiezze e fasi di tutte le
 * fasce. È una rappresentazione visiva dell'hash: la verifica vera resta la firma Ed25519.
 */

export type SealTone = "seal" | "block";

const TAU = Math.PI * 2;
const POINTS = 360;
const TEXT_RADIUS = 92.5;

const INKS: Record<SealTone, { main: string; soft: string }> = {
  seal: { main: "var(--color-seal)", soft: "var(--color-seal-soft)" },
  block: { main: "var(--color-block)", soft: "var(--color-block-soft)" },
};

// Tre fasce concentriche: raggio, ampiezza dei petali, numero di petali e di copie intrecciate.
// Fasce separate da un respiro, così a distanza (proiettore) il sigillo resta una rosetta e non un disco.
const BANDS = [
  { radius: 70, amp: [7, 11], petals: [8, 17], copies: [5, 8], width: 1.15, ink: "main" },
  { radius: 46, amp: [5, 8], petals: [5, 11], copies: [4, 7], width: 1.05, ink: "soft" },
  { radius: 25, amp: [3, 5], petals: [4, 8], copies: [3, 5], width: 1, ink: "main" },
] as const;

function hashBytes(hash: string): number[] {
  const hex = hash.toLowerCase().replace(/[^0-9a-f]/g, "").padEnd(64, "0");
  return Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

const pick = (byte: number, [min, max]: readonly [number, number]) => min + (byte % (max - min + 1));
const spread = (byte: number, [min, max]: readonly [number, number]) => min + (byte / 255) * (max - min);

function curve(radius: number, a1: number, n1: number, p1: number, a2: number, n2: number, p2: number, turn: number) {
  let d = "";
  for (let k = 0; k < POINTS; k++) {
    const t = (k / POINTS) * TAU;
    const r = radius + a1 * Math.sin(n1 * t + p1) + a2 * Math.sin(n2 * t + p2);
    d += `${k ? "L" : "M"}${(r * Math.cos(t + turn)).toFixed(2)} ${(r * Math.sin(t + turn)).toFixed(2)}`;
  }
  return `${d}Z`;
}

function guilloche(hash: string, bold: boolean) {
  const b = hashBytes(hash);
  return BANDS.map((band, i) => {
    const o = i * 10;
    const n1 = pick(b[o], band.petals);
    const n2 = n1 * (2 + (b[o + 1] % 3));
    const a1 = spread(b[o + 2], band.amp);
    const a2 = a1 * spread(b[o + 3], [0.1, 0.3]);
    const p1 = (b[o + 4] / 255) * TAU;
    const p2 = (b[o + 5] / 255) * TAU;
    // Piccolo (marchio, confronto): meno copie e tratto più spesso, altrimenti la trama si impasta.
    const copies = bold ? Math.max(2, Math.ceil(pick(b[o + 6], band.copies) * 0.6)) : pick(b[o + 6], band.copies);
    // Le copie ruotano di una frazione di petalo: insieme formano la trama intrecciata.
    const step = TAU / (n1 * copies);
    const paths = Array.from({ length: copies }, (_, j) => curve(band.radius, a1, n1, p1, a2, n2, p2, j * step));
    return { paths, width: band.width * (bold ? 1.9 : 1), ink: band.ink };
  });
}

export function Seal({
  hash,
  tone = "seal",
  animate = false,
  microtext = true,
  bold = false,
  label,
  className = "",
}: {
  hash: string;
  tone?: SealTone;
  /** Disegna il sigillo tratto per tratto: solo in risposta a un'azione (firma, verifica). */
  animate?: boolean;
  /** Anello esterno con l'hash in microtesto. */
  microtext?: boolean;
  /** Per le misure piccole: meno copie, tratto più spesso. */
  bold?: boolean;
  /** Testo per le tecnologie assistive; senza, il sigillo è decorativo. */
  label?: string;
  className?: string;
}) {
  const bands = useMemo(() => guilloche(hash, bold), [hash, bold]);
  const ringId = `seal-ring-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const ink = INKS[tone];
  const hex = hash.slice(0, 64);

  return (
    <svg
      viewBox="-100 -100 200 200"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`${animate ? "seal-draw" : ""} ${className}`}
    >
      <g fill="none" strokeLinejoin="round">
        {bands.map((band, i) =>
          band.paths.map((d, j) => (
            <path
              key={`${i}-${j}`}
              d={d}
              pathLength={1}
              className="seal-line"
              stroke={ink[band.ink]}
              strokeWidth={band.width}
              style={animate ? { animationDelay: `${i * 160 + j * 18}ms` } : undefined}
            />
          )),
        )}
      </g>
      <g className="seal-ring" fill="none" stroke={ink.main}>
        <circle r="97" strokeWidth="1.6" />
        <circle r="88" strokeWidth="0.7" />
        <circle r="15" strokeWidth="0.9" fill="var(--color-surface)" />
        {microtext && (
          <>
            <defs>
              <path
                id={ringId}
                d={`M0 ${-TEXT_RADIUS}a${TEXT_RADIUS} ${TEXT_RADIUS} 0 1 1 0 ${TEXT_RADIUS * 2}a${TEXT_RADIUS} ${TEXT_RADIUS} 0 1 1 0 ${-TEXT_RADIUS * 2}`}
              />
            </defs>
            <text fill={ink.main} stroke="none" className="font-mono" fontSize="5.4" dominantBaseline="central">
              <textPath href={`#${ringId}`} textLength={TAU * TEXT_RADIUS - 6} lengthAdjust="spacing">
                {`${hex}  SHA-256  ${hex}  ED25519`}
              </textPath>
            </text>
          </>
        )}
        <text
          fill={ink.main}
          stroke="none"
          fontSize="6.4"
          fontWeight="700"
          textAnchor="middle"
          dominantBaseline="central"
          className="font-wide"
        >
          {hex.slice(0, 4)}
        </text>
      </g>
    </svg>
  );
}

/** Posto del sigillo quando non c'è (anteprima non firmata, firma rifiutata). */
export function SealPlaceholder({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`grid aspect-square place-items-center rounded-full border-2 border-dashed border-tint p-3 text-center text-xs leading-tight text-ink-soft ${className}`}
    >
      {children}
    </div>
  );
}
