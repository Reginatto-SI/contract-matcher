import { formatBalance, formatCents, formatPtax, PTAX_SCALE, USD_UNITS_PER_CENT } from "./money";
import { toCents } from "./parse";
import type { Candidato } from "./reconcile";
import type { ContractAccount, DraftAllocation, selectionIssue } from "./session";
import { displayCivil, volumeNumber, type contractChronology, type ContractTerms, type volumeSummary } from "./volume";
import type { ReportColumn } from "./report";

export interface SessionCandidate extends Candidato {
  rowId: number;
  account: ContractAccount;
  draft?: DraftAllocation;
  ptaxMicros: number | null;
  selectionIssue: ReturnType<typeof selectionIssue>;
  volume?: ReturnType<typeof volumeSummary>;
  terms?: ContractTerms;
  lastReceipt?: string | null;
  lastConfirmation?: string | null;
  chronology?: ReturnType<typeof contractChronology>;
}

type SystemColumn = {
  id: string;
  label: string;
  monetary?: boolean;
  display?: (value: string | number | null, row: SessionCandidate) => string;
  value: (row: SessionCandidate) => string | number | null;
};

export type ViewColumn = ReportColumn | SystemColumn;
export type ColumnPreference = { id: string; visible: boolean; pinned: boolean };
export type ColumnSort = { id: string; direction: "asc" | "desc" };

export const allocationColumnIds = ["system:allocation", "system:ptax", "system:balance"] as const;

const volumeColumn = (id: string, label: string, field: "contracted" | "settled" | "balance", unit: "t" | "sc"): SystemColumn => ({
  id, label, value: (row) => volumeNumber(row.volume?.[field], unit),
  display: (value) => typeof value === "number"
    ? value.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) : "—",
});

export const systemColumns: SystemColumn[] = [
  { id: "system:status", label: "SITUAÇÃO DA ANÁLISE", value: (row) => {
    if (row.draft?.balanceAfter != null) return row.draft.balanceAfter === 0 ? "Integral prevista" : "Parcial prevista";
    if (row.contrato.pendencia) return "Bloqueado";
    if (row.contrato.origem?.desatualizado) return "Desatualizado";
    if (row.account.paid > 0 && row.account.balance === 0) return "Integral no módulo";
    if (row.account.issue?.startsWith("Trading ambígua")) return "Trading ambígua";
    if (row.account.issue?.startsWith("Trading ausente")) return "Trading ausente";
    if (row.account.issue?.startsWith("Cooperativa ambígua")) return "Cooperativa ambígua";
    if (row.account.issue) return "Bloqueado";
    if (row.selectionIssue) return row.selectionIssue.label;
    if (row.account.paid > 0 && !row.exato) return "Parcial no módulo";
    return row.exato ? "Valor exato" : row.alertas.length ? "Revisar" : "Candidato";
  } },
  { id: "system:issued-on", label: "DATA DO CONTRATO", value: (row) => row.terms?.issuedOn ?? null,
    display: (value) => displayCivil(value as string | null) },
  { id: "system:last-receipt", label: "ÚLTIMO RECEBIMENTO CONCILIADO", value: (row) => row.lastReceipt ?? null,
    display: (value) => displayCivil(value as string | null) },
  { id: "system:last-confirmation", label: "ÚLTIMA CONCILIAÇÃO", value: (row) => row.lastConfirmation ?? null,
    display: (value) => value ? new Date(value).toLocaleString("pt-BR", { timeZone: "America/Cuiaba" }) : "—" },
  volumeColumn("system:contracted-t", "VOLUME CONTRATADO (t)", "contracted", "t"),
  volumeColumn("system:settled-t", "VOLUME CONCILIADO (t)", "settled", "t"),
  volumeColumn("system:volume-balance", "SALDO VOLUMÉTRICO (t)", "balance", "t"),
  volumeColumn("system:settled-sacks", "VOLUME CONCILIADO (sc)", "settled", "sc"),
  volumeColumn("system:balance-sacks", "SALDO VOLUMÉTRICO (sc)", "balance", "sc"),
  { id: "system:converted", label: "SALDO DISPONÍVEL EM BRL", monetary: true, value: (row) => row.comparavelCents },
  { id: "system:difference", label: "DIFERENÇA", monetary: true, value: (row) => row.diferencaCents },
  { id: "system:allocation", label: "VALOR A CONCILIAR", monetary: true, value: (row) => row.draft?.cents ?? null },
  { id: "system:ptax", label: "PTAX NEGOCIADA", value: (row) => row.ptaxMicros === null ? null : row.ptaxMicros / PTAX_SCALE },
  { id: "system:balance", label: "SALDO DO CONTRATO NO MÓDULO", monetary: true, value: (row) =>
    row.account.balance === null ? null : row.account.balance / (row.contrato.moeda === "USD" ? USD_UNITS_PER_CENT : 1) },
];

const originalId = (label: string) => `original:${JSON.stringify([label, 0])}`;
const defaultIds = [
  "system:status", originalId("CONTRATO"), originalId("CONTRATO CLIENTE"), originalId("EMPRESA"), originalId("NOME/RAZÃO SOCIAL"),
  "system:issued-on", "system:last-receipt", "system:volume-balance", ...allocationColumnIds,
  ...["CLIFOR CONTR. VINCULADO", "CONTRATO VINCULADO", "MOEDA", "VALOR NEGOCIAÇÃO"].map(originalId),
  "system:converted", "system:difference",
];

const isContractId = (label: string) => /^(CONTRATO|CONTRATO CLIENTE|CONTRATO VINCULADO|COD\.EMPRESA)$/.test(label.trim().replace(/\s+/g, " ").toUpperCase());

const isClientContract = (column: ReportColumn) => /^CONTRATO\s+CLIENTE$/i.test(column.label.trim());

export const isOriginal = (column: ViewColumn): column is ReportColumn => "key" in column;
export const normalizeSearch = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export const isMonetary = (column: ViewColumn) => isOriginal(column)
  ? /^(VALOR|PREÇO)\b/i.test(column.label.trim())
  : !!column.monetary;

export function defaultPreferences(columns: ViewColumn[]): ColumnPreference[] {
  const available = new Map(columns.map((column) => [column.id, column]));
  const defaults = defaultIds.flatMap((id) => {
    const column = available.get(id) ?? columns.find((item) => isOriginal(item) &&
      `original:${JSON.stringify([item.label.trim().replace(/\s+/g, " ").toUpperCase(), 0])}` === id);
    return column ? [column.id] : [];
  });
  const visible = new Set(defaults);
  return [...visible, ...columns.map(({ id }) => id).filter((id) => !visible.has(id))]
    .map((id) => ({ id, visible: visible.has(id), pinned: false }));
}

export function mergePreferences(columns: ViewColumn[], saved: ColumnPreference[]) {
  const defaults = defaultPreferences(columns);
  const byId = new Map(defaults.map((preference) => [preference.id, preference]));
  const matching = saved.filter(({ id }) => byId.delete(id));
  const result = [...matching, ...byId.values()];
  return result.some(({ visible }) => visible) ? result : defaults;
}

export const preferenceKey = "grl019.column-preferences.v1";

export function sanitizePreferences(stored: unknown): ColumnPreference[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null || !("id" in item) || typeof item.id !== "string" ||
        !("visible" in item) || typeof item.visible !== "boolean" || !("pinned" in item) || typeof item.pinned !== "boolean") return [];
    return [{ id: item.id, visible: item.visible, pinned: item.pinned }];
  });
}

export function readPreferences(): ColumnPreference[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((item: unknown) => {
      if (typeof item !== "object" || item === null || !("id" in item) || typeof item.id !== "string" ||
          !("visible" in item) || typeof item.visible !== "boolean" || !("pinned" in item) || typeof item.pinned !== "boolean") return [];
      return [{ id: item.id, visible: item.visible, pinned: item.pinned }];
    });
  } catch {
    return [];
  }
}

const dayMs = 86400000;
const dateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" });
const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const numberFormat = new Intl.NumberFormat("pt-BR", { maximumSignificantDigits: 21 });
const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

function dateValue(value: unknown, date1904: boolean) {
  if (typeof value === "number") {
    const epoch = date1904 ? 24107 : (value < 60 ? 25568 : 25569);
    const timestamp = Math.round((value - epoch) * dayMs);
    return Number.isFinite(new Date(timestamp).getTime()) ? timestamp : null;
  }
  if (typeof value !== "string") return null;
  const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s|$)/.exec(value.trim());
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s]|$)/.exec(value.trim());
  if (!local && !iso) return null;
  const [, year, month, day] = iso ?? [null, local[3], local[2], local[1]];
  const timestamp = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const date = new Date(timestamp);
  return date.getUTCDate() === Number(day) && date.getUTCMonth() + 1 === Number(month) ? timestamp : null;
}

export function originalText(value: unknown, column: ReportColumn): string {
  if (value == null || value === "") return "";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value !== "number" || isContractId(column.label)) return String(value);
  const date = column.date ? dateValue(value, column.date1904) : null;
  if (date === null) return numberFormat.format(value);
  if (Number.isInteger(value)) return dateFormat.format(date);
  const milliseconds = new Date(date).getUTCMilliseconds();
  return dateTimeFormat.format(date) + (milliseconds ? `,${String(milliseconds).padStart(3, "0")}` : "");
}

export function cellText(row: SessionCandidate, column: ViewColumn): string {
  if (isOriginal(column)) {
    if (isClientContract(column)) return row.contrato.contratoCliente ?? "";
    const raw = row.contrato.original[column.key];
    const identifier = row.contrato.formattedIds?.[column.key];
    if (identifier !== undefined) return identifier;
    if (isMonetary(column) && row.contrato.moeda) {
      const cents = toCents(raw);
      if (cents !== null) return formatCents(cents, row.contrato.moeda);
    }
    return originalText(raw, column);
  }
  if (column.id === "system:ptax") return formatPtax(row.ptaxMicros);
  if (column.id === "system:balance" && row.account.balance !== null && row.contrato.moeda) {
    return formatBalance(row.account.balance, row.contrato.moeda);
  }
  const value = column.value(row);
  if (column.display) return column.display(value, row);
  return column.monetary ? formatCents(value as number | null) : String(value ?? "");
}

export function sortCandidates(rows: SessionCandidate[], column: ViewColumn | undefined, direction: ColumnSort["direction"]) {
  if (!column) return rows;
  const valueOf = (row: SessionCandidate) => {
    if (!isOriginal(column)) return column.value(row);
    if (isClientContract(column)) return row.contrato.contratoCliente;
    const value = row.contrato.original[column.key];
    if (isContractId(column.label) && value != null) return String(row.contrato.formattedIds?.[column.key] ?? value);
    if (column.date) return dateValue(value, column.date1904);
    if (isMonetary(column)) return toCents(value) ?? value;
    return value;
  };
  return rows.map((row) => ({ row, value: valueOf(row) })).sort((a, b) => {
    if (a.value == null || a.value === "") return b.value == null || b.value === "" ? 0 : 1;
    if (b.value == null || b.value === "") return -1;
    const aNumber = typeof a.value === "number";
    const bNumber = typeof b.value === "number";
    const comparison = aNumber && bNumber
      ? Number(a.value) - Number(b.value)
      : aNumber !== bNumber ? (aNumber ? -1 : 1) : collator.compare(String(a.value), String(b.value));
    return direction === "asc" ? comparison : -comparison;
  }).map(({ row }) => row);
}

export function originalSearchText(row: Candidato["contrato"], columns: ReportColumn[]) {
  return normalizeSearch(columns.map((column) => {
    const raw = row.original[column.key];
    if (row.formattedIds?.[column.key]) return `${raw} ${row.formattedIds[column.key]}`;
    return typeof raw === "number" ? `${raw} ${originalText(raw, column)}` : originalText(raw, column);
  }).join(" "));
}

export function filterDate(value: unknown, column: ReportColumn, from: string, to: string) {
  const date = dateValue(value, column.date1904);
  return date !== null && (!from || date >= Date.parse(from)) && (!to || date < Date.parse(to) + dayMs);
}
