import * as XLSX from "xlsx";
import { PTAX_SCALE } from "./money";
import type { Allocation, ContractSnapshot, Reconciliation } from "./session";
import { writeStyledWorkbook } from "./workbook-style";

const brl = "[$R$-416] #,##0.00";
const usd = "[$US$-416] #,##0.00";
const usdExact = "[$US$-416] #,##0.000000";
const rateFormat = "0.000000";
const dateFormat = "dd/mm/yyyy hh:mm";
const header = 5;
const maxExcelUnits = 999_999_999_999_999n;
const timezone = "America/Cuiaba";
const clock = new Intl.DateTimeFormat("pt-BR", {
  timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

type Cell = string | number | XLSX.CellObject | null;
type Totals = { cents: bigint; contracts: Set<string> };
type Farmer = Totals & { label: string };
type Scope = Totals & { company: string; trading: string; farmers: Map<string, Farmer> };

function localClock(date: Date) {
  if (!Number.isFinite(date.getTime())) throw new Error("O histórico contém uma data de confirmação inválida.");
  const parts = Object.fromEntries(clock.formatToParts(date).map(({ type, value }) => [type, value]));
  const { year, month, day, hour, minute, second } = parts;
  return {
    day: `${year}-${month}-${day}`,
    serial: Date.UTC(+year, +month - 1, +day, +hour, +minute, +second) / 86_400_000 + 25_569,
  };
}

function integer(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("O histórico contém um valor financeiro inválido.");
  return BigInt(value);
}

function fixed(value: bigint, scale: number, format: string): XLSX.CellObject {
  // O Excel conserva 15 dígitos significativos. Recusar excedentes evita arredondar centavos ou a PTAX.
  if (value > maxExcelUnits) throw new Error("O valor excede a precisão do Excel. Exporte um conjunto menor de conciliações.");
  return { t: "n", v: Number(value) / scale, z: format };
}

function normalized(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
}

function farmerIdentity(contract: ContractSnapshot) {
  let identity: unknown;
  try { identity = JSON.parse(contract.identity); } catch { /* snapshot legado */ }
  if (Array.isArray(identity) && identity.length === 3 && identity.every((part) => typeof part === "string")) {
    const [code, document, name] = identity;
    if (code || document) {
      return { key: JSON.stringify([code, document]), label: name || (code ? `Cód. CLIFOR ${code}` : "Nome indisponível") };
    }
    if (name) return { key: contract.key, label: name };
  }
  return { key: contract.key, label: "Identidade indisponível" };
}

function add(totals: Totals, key: string, cents: bigint) {
  totals.cents += cents;
  totals.contracts.add(key);
}

function addToSummary(scopes: Map<string, Scope>, contract: ContractSnapshot, cents: bigint) {
  const company = contract.company || (contract.companyCode ? `Cód. empresa ${contract.companyCode}` : "Indisponível");
  const trading = contract.trading || "Indisponível";
  const coopKey = contract.companyCode ? ["code", contract.companyCode]
    : contract.company ? ["name", normalized(contract.company)] : ["contract", contract.key];
  const key = JSON.stringify([coopKey, contract.trading ? normalized(contract.trading) : contract.key]);
  const scope = scopes.get(key) ?? { company, trading, farmers: new Map(), cents: 0n, contracts: new Set<string>() };
  scopes.set(key, scope);
  const { key: farmerKey, label } = farmerIdentity(contract);
  const farmer = scope.farmers.get(farmerKey) ?? { label, cents: 0n, contracts: new Set<string>() };
  scope.farmers.set(farmerKey, farmer);
  add(scope, contract.key, cents);
  add(farmer, contract.key, cents);
}

function allocationRow(payment: Reconciliation, item: Allocation, confirmedAt: number): Cell[] {
  const contract = item.contract;
  if (!contract.key || !contract.contract || (contract.currency !== "BRL" && contract.currency !== "USD")) {
    throw new Error("O histórico contém um contrato inválido.");
  }
  const isUsd = contract.currency === "USD";
  const units = integer(item.units);
  const cents = integer(item.brlCents);
  if (!isUsd && (item.ptaxMicros !== null || units !== cents)) throw new Error("O histórico contém uma parcela em BRL inválida.");
  return [
    payment.id, { t: "n", v: confirmedAt, z: dateFormat }, contract.company, contract.trading, farmerIdentity(contract).label,
    contract.contract, contract.linkedContract, contract.currency,
    fixed(integer(contract.negotiatedCents), 100, isUsd ? usd : brl),
    isUsd ? fixed(integer(item.ptaxMicros), PTAX_SCALE, rateFormat) : null,
    fixed(units, isUsd ? PTAX_SCALE : 100, isUsd ? usdExact : brl), fixed(cents, 100, brl), "Confirmada",
  ];
}

function sheet(title: string, generated: number, headings: string[], rows: Cell[][], footer: Cell[][], widths: number[]) {
  const cells = [
    [title], ["Gerado em (Cuiabá)", { t: "n", v: generated, z: dateFormat }],
    ["Valores brutos conciliados. Confirmação da análise para conferência do financeiro."], [],
    headings, ...rows, [], ...footer,
  ];
  if (cells.length > 1_048_576) throw new Error("A seleção excede a quantidade de linhas do Excel. Exporte um conjunto menor.");
  const ws = XLSX.utils.aoa_to_sheet(cells);
  const last = XLSX.utils.encode_col(headings.length - 1);
  ws["!autofilter"] = { ref: `A${header}:${last}${header + rows.length}` };
  ws["!cols"] = widths.map((wch) => ({ wch }));
  ws["!merges"] = [`A1:${last}1`, `A3:${last}3`].map(XLSX.utils.decode_range);
  const totals = new Set(footer.map((_, index) => header + rows.length + 2 + index));
  return { ws, layout: { header, totals } };
}

export function buildGrl019Excel(history: readonly Reconciliation[], selection: readonly string[], date = new Date()) {
  const ids = new Set(selection);
  if (!ids.size) throw new Error("Selecione pelo menos uma conciliação confirmada.");
  const scopes = new Map<string, Scope>();
  const detail: Cell[][] = [];
  const total: Totals = { cents: 0n, contracts: new Set<string>() };

  for (const payment of history) {
    if (!ids.has(payment.id)) continue;
    if (payment.reversedAt) throw new Error("A seleção inclui uma conciliação estornada. Revise a seleção.");
    ids.delete(payment.id);
    const confirmedAt = localClock(new Date(payment.confirmedAt)).serial;
    const contracts = new Set<string>();
    let received = 0n;
    for (const item of payment.allocations) {
      if (contracts.has(item.contract.key)) throw new Error("O histórico contém uma parcela duplicada.");
      contracts.add(item.contract.key);
      detail.push(allocationRow(payment, item, confirmedAt));
      const cents = integer(item.brlCents);
      received += cents;
      add(total, item.contract.key, cents);
      addToSummary(scopes, item.contract, cents);
    }
    if (received !== integer(payment.receivedCents)) throw new Error("Os valores das parcelas divergem do total confirmado.");
  }
  if (ids.size) throw new Error("Uma conciliação selecionada não está no histórico vigente.");

  const summary: Cell[][] = [];
  const subtotals: Cell[][] = [];
  for (const scope of scopes.values()) {
    for (const farmer of scope.farmers.values()) {
      summary.push([scope.company, scope.trading, farmer.label, farmer.contracts.size, fixed(farmer.cents, 100, brl)]);
    }
    subtotals.push([scope.company, scope.trading, "Subtotal", scope.contracts.size, fixed(scope.cents, 100, brl)]);
  }

  const generated = localClock(date);
  const grandTotal = fixed(total.cents, 100, brl);
  const farmers = sheet("GRL019 — Resumo por agricultor", generated.serial,
    ["Cooperativa", "Trading / Cliente", "Agricultor", "Qtd. de contratos", "Total bruto conciliado (R$)"],
    summary, [...subtotals, ["Total geral", null, null, total.contracts.size, grandTotal]], [31, 31, 31, 21, 31]);
  const contracts = sheet("GRL019 — Detalhamento dos contratos", generated.serial,
    ["ID da conciliação", "Confirmação (Cuiabá)", "Cooperativa", "Trading / Cliente", "Agricultor", "Contrato MX",
      "Contrato vinculado", "Moeda", "Valor original negociado (AJ)", "PTAX utilizada", "Conciliado na moeda contratual",
      "Bruto conciliado (R$)", "Situação da conciliação"],
    detail, [["Total geral", null, null, null, null, null, null, null, null, null, null, grandTotal]],
    [42, 24, 31, 31, 28, 19, 21, 12, 33, 19, 36, 26, 26]);

  const book = XLSX.utils.book_new();
  book.Props = { Title: "GRL019 — Conciliações", CreatedDate: date };
  XLSX.utils.book_append_sheet(book, farmers.ws, "Resumo por agricultor");
  XLSX.utils.book_append_sheet(book, contracts.ws, "Detalhamento dos contratos");
  return {
    filename: `GRL019-conciliacoes-${generated.day}.xlsx`,
    bytes: writeStyledWorkbook(book, [farmers.layout, contracts.layout]),
  };
}

export function downloadGrl019Excel(history: readonly Reconciliation[], selection: readonly string[]) {
  const { filename, bytes } = buildGrl019Excel(history, selection);
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // O navegador precisa do URL até iniciar a transferência.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
