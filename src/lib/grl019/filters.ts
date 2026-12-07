import { parseAmountCents } from "./money";
import type { Grl019Contrato, Moeda } from "./parse";
import { parseDecimalBR } from "./reconcile";
import type { Grl019Report } from "./report";
import { filterDate, normalizeSearch } from "./table-view";

export const advancedFields = [
  ["cooperative", "Cooperativa"],
  ["product", "Produto"],
  ["season", "Safra"],
  ["status", "Situação contratual"],
] as const;
type AdvancedField = typeof advancedFields[number][0];
export type FilterField = AdvancedField | "trading" | "farmer";

export interface AdvancedFilters {
  choices: Partial<Record<AdvancedField, string[]>>;
  contract: string;
  clientContract: string;
  currency: Moeda | "";
  dateColumn: string;
  from: string;
  to: string;
  min: string;
  max: string;
}

export const emptyFilters: AdvancedFilters = {
  choices: {}, contract: "", clientContract: "", currency: "", dateColumn: "", from: "", to: "", min: "", max: "",
};

export interface FilterOption {
  id: string;
  label: string;
  detail?: string;
  search: string;
}

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
const exact = (text: string) => text.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();

const ledgerDateFields = [
  { id: "system:last-receipt", key: "lastReceipt", label: "Último recebimento conciliado" },
  { id: "system:last-confirmation", key: "lastConfirmation", label: "Última conciliação" },
].map((column) => ({ ...column, date: true, date1904: false }));

export function makeFilterCatalog(report: Grl019Report | null) {
  const byLabel = new Map(report?.columns.map((column) => [exact(column.label), column]));
  const companyCode = byLabel.get("COD.EMPRESA");
  const valueColumn = byLabel.get("VALOR NEGOCIAÇÃO");
  const currencies = new Set<Moeda>();
  const dates = report ? [...report.columns.filter(({ date }) => date), ...ledgerDateFields] : [];
  const fields: FilterField[] = ["trading", "farmer", ...advancedFields.map(([field]) => field)];
  const unique = new Map(fields.map((field) => [field, new Map<string, FilterOption>()]));
  const farmers = new Map<Grl019Contrato, string>();
  const cooperatives = new Map<Grl019Contrato, string>();
  const firstFarmerContracts = new Map<string, string>();

  function add(field: FilterField, id: string, label: string, detail?: string) {
    if (!id) return;
    const options = unique.get(field)!;
    const found = options.get(id);
    const term = normalizeSearch([label, detail].filter(Boolean).join(" "));
    if (!found) options.set(id, { id, label, detail, search: term });
    else if (!found.search.includes(term)) found.search += ` ${term}`;
  }

  report?.contratos.forEach((row, index) => {
    const code = exact(String(row.codigoCooperativa || (companyCode && row.original[companyCode.key]) || "")).replace(/^0+(?=\d+$)/, "");
    const company = exact(row.empresa);
    const cooperative = code ? JSON.stringify(["code", code]) : company ? JSON.stringify(["name", company]) : "";
    cooperatives.set(row, cooperative);
    add("cooperative", cooperative, row.empresa || `Cód. ${code}`, code && row.empresa ? `Cód. ${code}` : undefined);

    if (row.agricultor) {
      const owner = exact(row.codClifor);
      const document = row.cpfCnpj.replace(/\D/g, "");
      // Sem empresa ou identificador do agricultor, um nome isolado não resolve homônimos.
      const farmer = cooperative && (owner || document) ? JSON.stringify([cooperative, owner, document]) : `row:${index}`;
      farmers.set(row, farmer);
      if (!firstFarmerContracts.has(farmer)) firstFarmerContracts.set(farmer, row.contrato);
      const detail = [owner ? `CLIFOR ${row.codClifor}` : "", row.empresa, code ? `Cód. empresa ${code}` : ""].filter(Boolean).join(" · ");
      add("farmer", farmer, row.agricultor, detail || undefined);
    }
    add("trading", row.trading ?? "", row.trading ?? "");
    add("product", row.produto, row.produto);
    add("season", row.safra, row.safra);
    add("status", row.status, row.status);
    if (row.moeda) currencies.add(row.moeda);
  });

  const farmerOptions = unique.get("farmer")!;
  const displayCounts = new Map<string, number>();
  for (const { label, detail } of farmerOptions.values()) {
    const display = exact(`${label} ${detail ?? ""}`);
    displayCounts.set(display, (displayCounts.get(display) ?? 0) + 1);
  }
  for (const option of farmerOptions.values()) {
    if ((displayCounts.get(exact(`${option.label} ${option.detail ?? ""}`)) ?? 0) > 1) {
      const context = `MX ${firstFarmerContracts.get(option.id)}`;
      option.detail = option.detail ? `${option.detail} · ${context}` : context;
      option.search += ` ${normalizeSearch(context)}`;
    }
  }

  const options = Object.fromEntries(fields.map((field) => [field, [...unique.get(field)!.values()].sort((a, b) =>
    (field === "season" ? -1 : 1) * collator.compare(a.label, b.label) || collator.compare(a.detail ?? "", b.detail ?? "")),
  ])) as Record<FilterField, FilterOption[]>;

  return { options, farmers, cooperatives, valueColumn, dates, currencies };
}

export function filterAmount(value: string) {
  const text = value.trim();
  const negative = text.startsWith("-");
  const amount = parseAmountCents(text.slice(negative ? 1 : 0, text.endsWith(",") ? -1 : undefined));
  return amount === null ? null : negative ? -amount : amount;
}

export function makeAdvancedPredicate(filters: AdvancedFilters, catalog: ReturnType<typeof makeFilterCatalog>,
  ledgerDate?: (row: Grl019Contrato, field: string) => string | null | undefined) {
  const choices = advancedFields.flatMap(([field]) => filters.choices[field]?.length
    ? [{ field, selected: new Set(filters.choices[field]) }] : []);
  const contractText = normalizeSearch(filters.contract);
  const clientContract = normalizeSearch(filters.clientContract);
  const date = catalog.dates.find(({ id }) => id === filters.dateColumn);
  const { from, to, currency } = filters;
  const min = filterAmount(filters.min);
  const max = filterAmount(filters.max);
  const selectedValue = (row: Grl019Contrato, field: AdvancedField) => {
    switch (field) {
      case "cooperative": return catalog.cooperatives.get(row);
      case "product": return row.produto;
      case "season": return row.safra;
      case "status": return row.status;
    }
  };

  return (row: Grl019Contrato) => {
    if (currency && row.moeda !== currency) return false;
    if (contractText && !normalizeSearch(row.contrato).includes(contractText)) return false;
    if (clientContract && !normalizeSearch(row.contratoCliente ?? "").includes(clientContract)) return false;
    if (choices.some(({ field, selected }) => !selected.has(selectedValue(row, field)))) return false;
    if (date && (from || to)) {
      const value = date.id.startsWith("system:") ? ledgerDate?.(row, date.key) : row.original[date.key];
      if (!filterDate(value, date, from, to)) return false;
    }
    if (!catalog.valueColumn || (min === null && max === null)) return true;
    // AJ continua na moeda original e preserva a precisão do campo de origem.
    const raw = row.original[catalog.valueColumn.key];
    const amount = typeof raw === "number" ? raw : parseDecimalBR(String(raw ?? ""));
    return amount !== null && (min === null || amount >= min / 100) && (max === null || amount <= max / 100);
  };
}

export function countAdvancedFilters(filters: AdvancedFilters) {
  return Object.values(filters.choices).filter((items) => items.length).length +
    Number(!!filters.contract.trim()) + Number(!!filters.clientContract.trim()) + Number(!!filters.currency) +
    Number(!!filters.dateColumn && !!(filters.from || filters.to)) + Number(!!(filters.min || filters.max));
}

export function filterSelectionLabel(options: readonly FilterOption[], value: readonly string[], empty: string) {
  if (!value.length) return empty;
  if (value.length > 1) return `${value.length.toLocaleString("pt-BR")} selecionados`;
  const option = options.find(({ id }) => id === value[0]);
  return option ? [option.label, option.detail].filter(Boolean).join(" · ") : empty;
}

export function grl019ColumnTitle(label: string) {
  switch (exact(label)) {
    case "CLIFOR CONTR. VINCULADO": return "Trading / Armazém vinculado";
    case "EMPRESA": return "Cooperativa";
    case "CONTRATO": return "Contrato MX";
    case "CONTRATO CLIENTE": return "Contrato cliente";
    default: return label;
  }
}
