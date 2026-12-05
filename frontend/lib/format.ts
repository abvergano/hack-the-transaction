import type { DecimalString } from "./contracts";

const AMOUNT_PATTERN = /^(\d{1,9})(?:[.,](\d{1,2}))?$/;

/** "100" | "99,5" | "65.00" -> "100.00" | "99.50" | "65.00"; null se non valido. */
export function normalizeAmount(input: string): DecimalString | null {
  const match = AMOUNT_PATTERN.exec(input.trim());
  if (!match) return null;
  const units = String(Number(match[1]));
  const cents = (match[2] ?? "").padEnd(2, "0");
  return `${units}.${cents}`;
}

/** Converte un importo decimale in centesimi interi, senza passare dai float. */
export function toCents(amount: DecimalString): number | null {
  const normalized = normalizeAmount(amount);
  if (normalized === null) return null;
  const [units, cents] = normalized.split(".");
  return Number(units) * 100 + Number(cents);
}

/** Centesimi interi -> stringa decimale esatta, es. 6500 -> "65.00". */
export function fromCents(cents: number): DecimalString {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const euroFormatter = new Intl.NumberFormat("it-IT", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  // In italiano CLDR non separa le migliaia sotto 10.000: "1.250,00" si legge meglio di "1250,00".
  useGrouping: "always",
});

/** Come toCents ma accetta il segno meno (saldi di conto). */
export function toSignedCents(amount: DecimalString): number | null {
  const negative = amount.trim().startsWith("-");
  const cents = toCents(negative ? amount.trim().slice(1) : amount);
  return cents === null ? null : negative ? -cents : cents;
}

/** "1250.00" -> "1.250,00", "-10.00" -> "−10,00" (solo per la visualizzazione). */
export function formatAmount(amount: DecimalString): string {
  const cents = toSignedCents(amount);
  if (cents === null) return amount;
  return `${cents < 0 ? "−" : ""}${euroFormatter.format(Math.abs(cents) / 100)}`;
}

/** "IT60X0542811101000000123456" -> "IT60 X054 2811 1010 0000 0123 456". */
export function formatIban(iban: string): string {
  return iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

export function compactIban(iban: string): string {
  return iban.replace(/\s+/g, "").toUpperCase();
}

/** Abbrevia hash e firme lunghe mantenendo inizio e fine riconoscibili. */
export function middleTruncate(value: string, head = 10, tail = 8): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

const timeFormatter = new Intl.DateTimeFormat("it-IT", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : timeFormatter.format(date);
}

const travelDateFormatter = new Intl.DateTimeFormat("it-IT", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "2026-12-10" -> "10 dicembre 2026". */
export function formatTravelDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? isoDate : travelDateFormatter.format(date);
}

/** Vero solo per date di calendario esistenti in formato AAAA-MM-GG. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * JSON canonico in stile RFC 8785 (JCS) per i payload di questa app:
 * chiavi ordinate ricorsivamente, separatori compatti, nessuno spazio.
 * Gli importi sono già stringhe, quindi non serve la serializzazione JCS dei numeri.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
    .join(",")}}`;
}
