import type { Grl019Contrato } from "./parse";
import type { ReportColumn } from "./report";
import type { Allocation, Reconciliation } from "./session";

const scale = 10n ** 18n;
const header = (label: string) => label.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();

export interface ContractTerms {
  weightKg: string | null;
  sackPrice: string | null;
  product: string | null;
  issuedOn: string | null;
  dueOn: string | null;
  erpPaidOn: string | null;
}

export interface ExactVolume {
  numerator: string;
  denominator: string;
}

export type VolumeIssue = "basis" | "divergence" | "history" | "changed" | "identity" | "residual";

export interface AllocationVolume {
  version: 1 | 2;
  kg: ExactVolume | null;
  nominalKg?: ExactVolume;
  balanceKg: ExactVolume | null;
  issue: VolumeIssue | null;
}

export const volumeMessages: Record<VolumeIssue, string> = {
  basis: "Peso contratado ou preço por saca ausente ou inválido.",
  divergence: "Peso e preço divergem do valor negociado.",
  history: "Há parcelas ativas sem volume conhecido.",
  changed: "Peso ou preço diverge de parcelas ativas. Revise a base volumétrica.",
  identity: "Identidade financeira pendente. Regularize o contrato para apurar o volume.",
  residual: "O histórico volumétrico requer revisão para fechar o resíduo com segurança.",
};

function decimal(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  let text = String(value).trim();
  const scientific = typeof value === "number" && /^(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (scientific) {
    const digits = scientific[1] + (scientific[2] ?? "");
    const point = 1 + Number(scientific[3]);
    if (point < -18 || point > 18) return null;
    text = point <= 0 ? `0.${"0".repeat(-point)}${digits}`
      : `${digits.slice(0, point).padEnd(point, "0")}.${digits.slice(point) || "0"}`;
  }
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(text)) text = text.replace(/\./g, "");
  text = text.replace(",", ".");
  const match = /^(\d{1,18})(?:\.(\d{1,18}))?$/.exec(text);
  if (!match) return null;
  const whole = BigInt(match[1]);
  const fraction = match[2]?.replace(/0+$/, "") ?? "";
  return whole || fraction ? whole.toString() + (fraction ? "." + fraction : "") : null;
}

function scaled(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * scale + BigInt(fraction.padEnd(18, "0"));
}

export function civilDate(value: unknown, date1904 = false): string | null {
  if (typeof value === "number" && value >= (date1904 ? 0 : 1) && value < 3_000_000 && (date1904 || Math.floor(value) !== 60)) {
    const epoch = date1904 ? 24107 : value < 60 ? 25568 : 25569;
    value = new Date((Math.floor(value) - epoch) * 86400000).toISOString().split("T")[0];
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = br ? `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}` : text;
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

export const displayCivil = (value?: string | null) => value ? value.split("-").reverse().join("/") : "—";

/** Compara datas civis normalizadas. Dados ausentes ou inválidos chegam como null. */
export function contractChronology(issuedOn: string | null | undefined, receivedOn: string | null) {
  if (!issuedOn || !receivedOn) return "unknown";
  return issuedOn > receivedOn ? "later" : "compatible";
}

export function civilInCuiaba(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Cuiaba", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  return ["year", "month", "day"].map((field) => parts.find(({ type }) => type === field)?.value).join("-");
}

export const todayCuiaba = () => civilInCuiaba(new Date());

export function makeContractTerms(columns: ReportColumn[]) {
  const byLabel = new Map<string, ReportColumn[]>();
  for (const column of columns) {
    const label = header(column.label);
    const matching = byLabel.get(label) ?? [];
    matching.push(column);
    byLabel.set(label, matching);
  }
  return (row: Grl019Contrato): ContractTerms => {
    const source = (name: string) => {
      const matching = byLabel.get(name)?.filter(({ key }) => Object.prototype.hasOwnProperty.call(row.original, key));
      return matching?.length === 1 ? matching[0] : undefined;
    };
    const value = (name: string) => {
      const column = source(name);
      return column ? row.original[column.key] : undefined;
    };
    const date = (name: string) => {
      const column = source(name);
      return column ? civilDate(row.original[column.key], column.date1904) : null;
    };
    return {
      weightKg: decimal(value("PESO CONTRATADO")), sackPrice: decimal(value("PREÇO UNIT. S/ICMS")),
      product: row.produto || null, issuedOn: date("DATA EMISSÃO"), dueOn: date("DATA VENCTO"), erpPaidOn: date("DATA PAGAMENTO"),
    };
  };
}

export function indexActiveParcels(history: Reconciliation[]) {
  const byContract = new Map<string, { allocations: Allocation[]; lastReceipt: string | null; lastConfirmation: string | null }>();
  for (const payment of history) {
    if (payment.reversedAt) continue;
    for (const item of payment.allocations) {
      const entry = byContract.get(item.contract.key) ?? { allocations: [], lastReceipt: null, lastConfirmation: null };
      entry.allocations.push(item);
      if (item.receivedOn && item.receivedOn > (entry.lastReceipt ?? "")) entry.lastReceipt = item.receivedOn;
      if (!entry.lastConfirmation || Date.parse(payment.confirmedAt) > Date.parse(entry.lastConfirmation)) entry.lastConfirmation = payment.confirmedAt;
      byContract.set(item.contract.key, entry);
    }
  }
  return byContract;
}

export function volumeSummary(terms: ContractTerms, cents: number | null, currency: Grl019Contrato["moeda"],
  active: Allocation[] | null, draftUnits?: number | null) {
  const contracted = contractedKg(terms);
  const unavailable = (issue: VolumeIssue) => ({ contracted, settled: null, balance: null, draft: null, adjusted: false, issue });
  if (active === null) return unavailable("identity");
  if (!terms.weightKg || !terms.sackPrice || !currency || cents === null) return unavailable("basis");
  const weight = scaled(terms.weightKg);
  const price = scaled(terms.sackPrice);
  const denominatorExpectedCents = 60n * scale * scale;
  if ((weight * price * 100n + denominatorExpectedCents / 2n) / denominatorExpectedCents !== BigInt(cents)) {
    return unavailable("divergence");
  }
  const unitScale = currency === "BRL" ? 100n : 1_000_000n;
  const denominator = unitScale * price * scale;
  const cap = BigInt(cents) * (unitScale / 100n);
  const unitVolume = 60n * scale * scale;
  const full = weight * (denominator / scale);
  const ratio = (numerator: bigint) => ({ numerator: numerator.toString(), denominator: denominator.toString() });
  let issue: VolumeIssue | null = null;
  let settled = 0n;
  let paid = 0n;
  for (const item of active) {
    paid += BigInt(item.units);
    if (item.terms && (item.terms.weightKg !== terms.weightKg || item.terms.sackPrice !== terms.sackPrice)) issue = "changed";
    else if (!item.volume?.kg || item.volume.kg.denominator !== denominator.toString()) issue ??= "history";
    else settled += BigInt(item.volume.kg.numerator);
  }
  // A diferença exata entre o peso e o volume do AJ limita o ajuste permitido.
  const residual = full - cap * unitVolume;
  const minimum = residual < 0n ? residual : 0n;
  const maximum = residual > 0n ? residual : 0n;
  const difference = settled - paid * unitVolume;
  if (!issue && (settled > full || difference < minimum || difference > maximum ||
    paid > cap || (paid === cap && settled !== full))) issue = "residual";

  const units = BigInt(draftUnits ?? 0);
  const nominal = units > 0n ? units * unitVolume : null;
  let draft = nominal;
  if (!issue && nominal !== null) {
    const remaining = full - settled;
    const closing = paid + units === cap;
    const candidate = closing || nominal > remaining ? remaining : nominal;
    const nextDifference = settled + candidate - (paid + units) * unitVolume;
    if (paid + units > cap || candidate < 0n || nextDifference < minimum || nextDifference > maximum) issue = "residual";
    else draft = candidate;
  }
  return { contracted, settled: issue ? null : ratio(settled), balance: issue ? null : ratio(full - settled),
    draft: draft === null ? null : ratio(draft), adjusted: draft !== nominal, issue };
}

export function recordedBalance(volume?: AllocationVolume) {
  const balance = volume?.balanceKg;
  return balance && BigInt(balance.numerator) >= 0n ? balance : null;
}

export function volumeNote(volume?: AllocationVolume) {
  if (volume?.issue) return volumeMessages[volume.issue];
  if (volume?.balanceKg && !recordedBalance(volume)) return volumeMessages.residual;
  return volume?.nominalKg ? "Ajuste volumétrico de arredondamento." : null;
}

export function volumeNumber(value: ExactVolume | null | undefined, unit: "t" | "sc" = "t") {
  if (!value) return null;
  // Conversão e arredondamento são exclusivos da apresentação.
  const numerator = BigInt(value.numerator);
  const denominator = BigInt(value.denominator) * (unit === "t" ? 1000n : 60n);
  const magnitude = numerator < 0n ? -numerator : numerator;
  const rounded = (magnitude * 1000n + denominator / 2n) / denominator;
  return Number(rounded) / 1000 * (numerator < 0n ? -1 : 1);
}

export function contractedKg(terms: ContractTerms | undefined): ExactVolume | null {
  return terms?.weightKg ? { numerator: scaled(terms.weightKg).toString(), denominator: scale.toString() } : null;
}

export function displayVolume(value: ExactVolume | null | undefined, unit: "t" | "sc" = "t") {
  const number = volumeNumber(value, unit);
  return number === null ? "—" : `${number.toLocaleString("pt-BR", { maximumFractionDigits: 3, minimumFractionDigits: 3 })} ${unit}`;
}

/** Soma frações em kg antes do arredondamento para exibição. */
export function addVolumes(a: ExactVolume, b: ExactVolume): ExactVolume {
  const left = BigInt(a.denominator);
  const right = BigInt(b.denominator);
  let divisor = left;
  let remainder = right;
  while (remainder !== 0n) [divisor, remainder] = [remainder, divisor % remainder];
  return {
    numerator: (BigInt(a.numerator) * (right / divisor) + BigInt(b.numerator) * (left / divisor)).toString(),
    denominator: (left * (right / divisor)).toString(),
  };
}

export function projectedVolume(summary: ReturnType<typeof volumeSummary> | undefined) {
  if (!summary || summary.issue || !summary.balance || !summary.draft) return null;
  return {
    numerator: (BigInt(summary.balance.numerator) - BigInt(summary.draft.numerator)).toString(),
    denominator: summary.balance.denominator,
  };
}
