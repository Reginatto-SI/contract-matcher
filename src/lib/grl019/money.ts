import type { Moeda } from "./parse";

export const PTAX_SCALE = 1_000_000;
export const USD_UNITS_PER_CENT = 10_000;
const conversionScale = BigInt(PTAX_SCALE) * BigInt(USD_UNITS_PER_CENT);

function parseFixed(text: string, decimals: number, grouping = false): number | null {
  const input = text.trim();
  const grouped = grouping && /^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(input);
  const entry = grouped ? input.replace(/\./g, "") : input;
  if (!new RegExp(`^\\d+(?:[.,]\\d{1,${decimals}})?$`).test(entry)) return null;
  const [integer, fraction = ""] = entry.split(/[.,]/);
  const units = Number(integer + fraction.padEnd(decimals, "0"));
  return Number.isSafeInteger(units) ? units : null;
}

export const parseAmountCents = (text: string) => parseFixed(text, 2, true);
export const parsePtaxMicros = (text: string) => {
  const rate = parseFixed(text, 6);
  return rate !== null && rate > 0 ? rate : null;
};

export function amountInput(cents: number) {
  const digits = String(cents).padStart(3, "0");
  return `${digits.slice(0, -2)},${digits.slice(-2)}`;
}

function roundedDivision(numerator: bigint, denominator: bigint) {
  const result = Number((numerator + denominator / 2n) / denominator);
  return Number.isSafeInteger(result) ? result : null;
}

// O BRL é sempre registrado em centavos. O saldo em USD guarda seis casas.
export function brlFromUnits(units: number, currency: Moeda, ptaxMicros: number | null): number | null {
  if (currency === "BRL") return units;
  if (!ptaxMicros) return null;
  return roundedDivision(BigInt(units) * BigInt(ptaxMicros), conversionScale);
}

export function unitsFromBrl(cents: number, currency: Moeda, ptaxMicros: number | null): number | null {
  if (currency === "BRL") return cents;
  if (!ptaxMicros) return null;
  return roundedDivision(BigInt(cents) * conversionScale, BigInt(ptaxMicros));
}

const currencyFormats = {
  BRL: new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }),
  USD: new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" }),
};

const ptaxFormat = new Intl.NumberFormat("pt-BR", { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 6 });

export const formatPtax = (micros: number | null) => micros === null ? "—" : ptaxFormat.format(micros / PTAX_SCALE);

export function formatCents(value: number | null, currency: Moeda = "BRL") {
  if (value === null) return "—";
  const absolute = BigInt(Math.abs(value));
  const integer = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, "0");
  // -0 preserva o sinal para diferenças negativas menores que um real.
  const signed = value < 0 ? (integer === 0n ? -0 : -integer) : integer;
  return currencyFormats[currency].formatToParts(signed)
    .map((part) => part.type === "fraction" ? fraction : part.value).join("");
}

export function formatBalance(units: number, currency: Moeda) {
  return formatCents(currency === "USD" ? roundedDivision(BigInt(units), BigInt(USD_UNITS_PER_CENT)) : units, currency);
}

export function exactUsd(units: number) {
  const digits = String(units).padStart(7, "0");
  return `US$ ${digits.slice(0, -6)},${digits.slice(-6)}`;
}
