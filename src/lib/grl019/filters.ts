import type { Grl019Contrato } from "./parse";
import { parseDecimalBR } from "./reconcile";
import type { ReportColumn } from "./report";
import { filterDate, normalizeSearch, originalText } from "./table-view";

export const advancedFields = [
  ["EMPRESA", "Cooperativa"],
  ["NOME/RAZÃO SOCIAL", "Agricultor"],
  ["CONTRATO", "Contrato"],
  ["DESC.ITEM", "Produto"],
  ["ANO SAFRA", "Safra"],
  ["STATUS CONTRATO", "Situação contratual"],
] as const;

export interface AdvancedFilters {
  terms: Record<string, string>;
  dateColumn: string;
  from: string;
  to: string;
  min: string;
  max: string;
}

export const emptyFilters: AdvancedFilters = { terms: {}, dateColumn: "", from: "", to: "", min: "", max: "" };

export function makeAdvancedPredicate(filters: AdvancedFilters, columns: ReportColumn[]) {
  const byLabel = new Map(columns.map((column) => [normalizeSearch(column.label).replace(/\s+/g, " "), column]));
  const terms = Object.entries(filters.terms).flatMap(([label, value]) => {
    const column = label === "MOEDA" ? undefined : byLabel.get(normalizeSearch(label));
    const term = normalizeSearch(value);
    return column && term ? [{ column, term }] : [];
  });
  const date = columns.find(({ id }) => id === filters.dateColumn);
  const { from, to } = filters;
  const min = parseDecimalBR(filters.min);
  const max = parseDecimalBR(filters.max);
  const valueColumn = byLabel.get("valor negociacao");

  return (contract: Grl019Contrato) => {
    if (filters.terms.MOEDA && contract.moeda !== filters.terms.MOEDA) return false;
    if (terms.some(({ column, term }) => !normalizeSearch(originalText(contract.original[column.key], column)).includes(term))) return false;
    if (date && (from || to) && !filterDate(contract.original[date.key], date, from, to)) return false;
    if (!valueColumn || (min === null && max === null)) return true;
    const raw = contract.original[valueColumn.key];
    const value = typeof raw === "number" ? raw : parseDecimalBR(String(raw ?? ""));
    return value !== null && (min === null || value >= min) && (max === null || value <= max);
  };
}

export function countAdvancedFilters(filters: AdvancedFilters) {
  return Object.values(filters.terms).filter((value) => value.trim()).length +
    Number(!!filters.dateColumn && !!(filters.from || filters.to)) + Number(!!(filters.min || filters.max));
}
