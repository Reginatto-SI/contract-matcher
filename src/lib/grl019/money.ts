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

/** Aceita digitação e colagem no padrão brasileiro: "R$ 125.000,00", "125000,5", "125.000". */
export function parseAmountCents(text: string) {
  let input = text.replace(/R\$/gi, "").replace(/[\s\u00a0]/g, "");
  if (input.includes(",")) {
    if (!/^\d{1,3}(\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(input)) return null;
    input = input.replace(/\./g, "");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(input)) input = input.replace(/\./g, "");
  return parseFixed(input, 2);
}
export const parsePtaxMicros = (text: string) => {
  const rate = parseFixed(text.replace(/[\s\u00a0]/g, ""), 6);
  return rate !== null && rate > 0 ? rate : null;
};

/** Texto editável no padrão brasileiro: 125.000,00. */
export function amountInput(cents: number) {
  const digits = String(cents).padStart(3, "0");
  const integer = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${integer},${digits.slice(-2)}`;
}

/** PTAX editável: vírgula decimal, 4 casas por padrão e até 6 sem arredondar. */
export function ptaxInput(micros: number) {
  const digits = String(micros).padStart(7, "0");
  const fraction = digits.slice(-6).replace(/0+$/, "").padEnd(4, "0");
  return `${digits.slice(0, -6)},${fraction}`;
}

/** Agrupa os reais durante a digitação, sem deslocar dígitos para os centavos. */
export function formatAmountDraft(text: string, previous: string) {
  const validDraft = /^\d+(?:,\d{0,2})?$|^\d{1,3}(?:\.\d{3})+(?:,\d{0,2})?$/;
  // Somente reorganiza pontos de milhar já exibidos pela máscara, nunca corrige
  // silenciosamente um valor malformado ou um separador decimal novo.
  const dots = (value: string) => (value.match(/\./g) ?? []).length;
  if (text.includes(".") && !validDraft.test(text) &&
    (!validDraft.test(previous) || dots(text) > dots(previous))) return text;
  const raw = text.replace(/\./g, "");
  if (!/^\d+(?:,\d{0,2})?$/.test(raw)) return text;
  const [integer, fraction] = raw.split(",");
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return fraction === undefined ? grouped : `${grouped},${fraction}`;
}

/** Mantém a posição lógica do cursor quando os separadores de milhar mudam. */
export function amountDraftCaret(original: string, formatted: string, caret: number) {
  if (original === formatted) return caret;
  const logical = original.slice(0, caret).replace(/\./g, "").length;
  let position = 0;
  let seen = 0;
  while (position < formatted.length && seen < logical) {
    if (formatted[position] !== ".") seen++;
    position++;
  }
  return position;
}

/** Reformata ao sair do campo; texto inválido é mantido para o operador corrigir. */
export const normalizeAmountText = (text: string) => {
  const cents = parseAmountCents(text);
  return cents === null ? text : amountInput(cents);
};
export const normalizePtaxText = (text: string) => {
  const micros = parsePtaxMicros(text);
  return micros === null ? text : ptaxInput(micros);
};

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

const ptaxFormat = new Intl.NumberFormat("pt-BR", { useGrouping: false, minimumFractionDigits: 4, maximumFractionDigits: 6 });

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
