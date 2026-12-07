import { contractedKg, displayCivil, recordedBalance, volumeNote, volumeNumber } from "./volume";
import * as XLSX from "xlsx";
import type { StoredImport } from "./history-store";
import { bankSituations, type BankExportStates } from "./ofx-store";
import { PTAX_SCALE } from "./money";
import type { Grl019Contrato } from "./parse";
import { reconciliationOrigin, type Allocation, type ContractSnapshot, type Reconciliation } from "./session";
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
type FarmerIdentity = { key: string; code?: string; document?: string; name?: string; fallback: string };
type Farmer = Totals & { fallback: string; historicalName?: string; reportName?: string | null };
type Scope = Totals & { company: string; trading: string; farmers: Map<string, Farmer> };
type ExportImport = Pick<StoredImport, "keys" | "report">;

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

function farmerIdentity(contract: ContractSnapshot): FarmerIdentity {
  let identity: unknown;
  try { identity = JSON.parse(contract.identity); } catch { /* snapshot legado */ }
  if (Array.isArray(identity) && identity.length === 3 && identity.every((part) => typeof part === "string")) {
    const [code, document, name] = identity;
    if (code || document) {
      return { key: JSON.stringify([code, document]), code, document, name, fallback: code ? `Cód. CLIFOR ${code}` : "Nome indisponível" };
    }
    if (name) return { key: contract.key, name, fallback: name };
  }
  return { key: contract.key, fallback: "Identidade indisponível" };
}

function reportNameLookup(current: ExportImport | null) {
  const { keys, report } = current ?? {};
  if (!keys || keys.length !== report?.contratos.length) return () => undefined;

  const identityHeaders = ["CONTRATO", "COD.EMPRESA", "EMPRESA", "COD.CLIFOR", "CPF/CNPJ", "NOME/RAZÃO SOCIAL"];
  const columns = new Map<string, string>();
  for (const { label, key } of report.columns) {
    const header = normalized(label);
    if (!identityHeaders.includes(header)) continue;
    if (columns.has(header)) return () => undefined;
    columns.set(header, key);
  }

  // A posição da chave aprovada liga o snapshot a uma única linha do relatório vigente.
  const byKey = new Map<string, Grl019Contrato | null>();
  for (const [index, key] of keys.entries()) {
    if (key) byKey.set(key, byKey.has(key) ? null : report.contratos[index]);
  }

  const numberKey = (value: string) => normalized(value).replace(/^0+(?=\d+$)/, "");
  return (contract: ContractSnapshot, identity: FarmerIdentity) => {
    if (identity.name || (!identity.code && !identity.document)) return undefined;
    const row = byKey.get(contract.key)?.original;
    if (!row) return undefined;

    const field = (header: string) => {
      const key = columns.get(header);
      const value = key === undefined ? undefined : row[key];
      return typeof value === "number" || typeof value === "string" ? value : "";
    };
    const mx = field("CONTRATO");
    if (mx === "" || (typeof mx === "number" ? numberKey(String(mx)) !== numberKey(contract.contract)
      : normalized(mx) !== normalized(contract.contract))) return undefined;

    const companyCode = numberKey(String(field("COD.EMPRESA")));
    const historicalCode = numberKey(contract.companyCode ?? "");
    const historicalCompany = normalized(contract.company ?? "");
    const sameCompany = historicalCode && companyCode ? historicalCode === companyCode
      : !!historicalCompany && historicalCompany === normalized(String(field("EMPRESA")));
    if (!sameCompany || normalized(String(field("COD.CLIFOR"))) !== (identity.code ?? "") ||
      String(field("CPF/CNPJ")).replace(/\D/g, "") !== (identity.document ?? "")) return undefined;

    const name = field("NOME/RAZÃO SOCIAL");
    return typeof name === "string" ? name.trim() || undefined : undefined;
  };
}

function add(totals: Totals, key: string, cents: bigint) {
  totals.cents += cents;
  totals.contracts.add(key);
}

function addToSummary(scopes: Map<string, Scope>, contract: ContractSnapshot, cents: bigint,
  identity: FarmerIdentity, reportName?: string) {
  const company = contract.company || (contract.companyCode ? `Cód. empresa ${contract.companyCode}` : "Indisponível");
  const trading = contract.trading || "Indisponível";
  const coopKey = contract.companyCode ? ["code", contract.companyCode]
    : contract.company ? ["name", normalized(contract.company)] : ["contract", contract.key];
  const key = JSON.stringify([coopKey, contract.trading ? normalized(contract.trading) : contract.key]);
  const scope = scopes.get(key) ?? { company, trading, farmers: new Map(), cents: 0n, contracts: new Set<string>() };
  scopes.set(key, scope);
  const farmer = scope.farmers.get(identity.key) ?? { fallback: identity.fallback, cents: 0n, contracts: new Set<string>() };
  farmer.historicalName ||= identity.name;
  if (reportName && farmer.reportName !== null) {
    farmer.reportName = farmer.reportName && normalized(farmer.reportName) !== normalized(reportName) ? null : farmer.reportName ?? reportName;
  }
  scope.farmers.set(identity.key, farmer);
  add(scope, contract.key, cents);
  add(farmer, contract.key, cents);
}

function excelVolume(volume: Parameters<typeof volumeNumber>[0], unit: "t" | "sc" = "t"): Cell {
  const value = volumeNumber(volume, unit);
  return value === null ? "Indisponível" : { t: "n", v: value, z: "0.000" };
}

function allocationRow(item: Allocation, farmer: string, payment: Reconciliation): Cell[] {
  const { confirmedAt, bankLink } = payment;
  const contract = item.contract;
  if (!contract.key || !contract.contract || (contract.currency !== "BRL" && contract.currency !== "USD")) {
    throw new Error("O histórico contém um contrato inválido.");
  }
  const isUsd = contract.currency === "USD";
  const units = integer(item.units);
  const cents = integer(item.brlCents);
  if (!isUsd && (item.ptaxMicros !== null || units !== cents)) throw new Error("O histórico contém uma parcela em BRL inválida.");
  return [
    contract.company, contract.trading, farmer,
    contract.contract, contract.linkedContract, contract.currency,
    fixed(integer(contract.negotiatedCents), 100, isUsd ? usd : brl),
    isUsd ? fixed(integer(item.ptaxMicros), PTAX_SCALE, rateFormat) : null,
    fixed(units, isUsd ? PTAX_SCALE : 100, isUsd ? usdExact : brl), fixed(cents, 100, brl), "Confirmada", contract.clientContract ?? null,
    item.terms?.product ?? "Indisponível", item.terms?.sackPrice ?? "Indisponível",
    displayCivil(item.terms?.issuedOn), displayCivil(item.terms?.dueOn), displayCivil(item.terms?.erpPaidOn), displayCivil(item.receivedOn),
    { t: "n", v: localClock(new Date(confirmedAt)).serial, z: dateFormat },
    excelVolume(contractedKg(item.terms)), excelVolume(item.volume?.kg), excelVolume(recordedBalance(item.volume)),
    excelVolume(item.volume?.kg, "sc"), excelVolume(recordedBalance(item.volume), "sc"),
    item.financialBalanceUnits === undefined ? "Indisponível"
      : fixed(item.financialBalanceUnits === 0 ? 0n : integer(item.financialBalanceUnits), isUsd ? PTAX_SCALE : 100, isUsd ? usdExact : brl),
    volumeNote(item.volume), reconciliationOrigin(payment), bankLink?.bank.account ?? null,
    bankLink?.bank.reference ?? null, bankLink?.bank.fitid ?? null, payment.id, contract.companyCode || null,
  ];
}

function sheet(title: string, generated: number, headings: string[], rows: Cell[][], footer: Cell[][], widths: number[],
  hasReportNames: boolean) {
  const cells = [
    [title], ["Gerado em (Cuiabá)", { t: "n", v: generated, z: dateFormat }],
    ["Valores brutos conciliados. Confirmação da análise para conferência do financeiro."],
    hasReportNames ? ["* Nome obtido do GRL019 vigente."] : [],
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

export function buildGrl019Excel(history: readonly Reconciliation[], selection: readonly string[], date = new Date(),
  currentImport: ExportImport | null = null, bankStates: BankExportStates = {}) {
  const ids = new Set(selection);
  if (!ids.size) throw new Error("Selecione pelo menos uma conciliação confirmada.");
  const scopes = new Map<string, Scope>();
  const detail: Cell[][] = [];
  const bankRows: Cell[][] = [];
  let linkedTotal = 0n;
  const shownCredits = new Set<string>();
  const total: Totals = { cents: 0n, contracts: new Set<string>() };
  const lookUpName = reportNameLookup(currentImport);
  let detailHasReportNames = false;

  for (const payment of history) {
    if (!ids.has(payment.id)) continue;
    if (payment.reversedAt) throw new Error("A seleção inclui uma conciliação estornada. Revise a seleção.");
    ids.delete(payment.id);
    if (!Number.isFinite(Date.parse(payment.confirmedAt))) throw new Error("O histórico contém uma data de confirmação inválida.");
    const contracts = new Set<string>();
    let received = 0n;
    for (const item of payment.allocations) {
      if (contracts.has(item.contract.key)) throw new Error("O histórico contém uma parcela duplicada.");
      contracts.add(item.contract.key);
      const identity = farmerIdentity(item.contract);
      const reportName = lookUpName(item.contract, identity);
      detailHasReportNames ||= !!reportName;
      detail.push(allocationRow(item, identity.name || (reportName ? `${reportName} *` : identity.fallback), payment));
      const cents = integer(item.brlCents);
      received += cents;
      add(total, item.contract.key, cents);
      addToSummary(scopes, item.contract, cents, identity, reportName);
    }
    if (received !== integer(payment.receivedCents)) throw new Error("Os valores das parcelas divergem do total confirmado.");
    if (payment.bankLink) {
      const { bank, entryId, linkedAt } = payment.bankLink;
      const first = !shownCredits.has(entryId);
      const original = integer(bank.cents);
      const state = bankStates[entryId];
      const status = state && Object.prototype.hasOwnProperty.call(bankSituations, state.status) ? state.status : null;
      const available = status === "pending" || status === "partial" || status === "reconciled" ? state?.availableCents : null;
      const blocked = status === "review" || status === "nonGrain" ? state?.blockedCents : null;
      bankRows.push([bank.company, bank.account, displayCivil(bank.postedOn), bank.memo, bank.reference, bank.fitid,
        first ? fixed(original, 100, brl) : null, fixed(received, 100, brl), first && available != null ? fixed(BigInt(available), 100, brl) : null,
        reconciliationOrigin(payment), { t: "n", v: localClock(new Date(payment.confirmedAt)).serial, z: dateFormat },
        { t: "n", v: localClock(new Date(linkedAt)).serial, z: dateFormat }, payment.id,
        bank.scope.startsWith("code:") ? bank.scope.slice(5) : null,
        status ? bankSituations[status] : "Situação indisponível",
        first && blocked != null ? fixed(BigInt(blocked), 100, brl) : null, status ? state?.reason ?? null : null]);
      shownCredits.add(entryId);
      linkedTotal += received;
    }
  }
  if (ids.size) throw new Error("Uma conciliação selecionada não está no histórico vigente.");

  const summary: Cell[][] = [];
  const subtotals: Cell[][] = [];
  let summaryHasReportNames = false;
  for (const scope of scopes.values()) {
    for (const farmer of scope.farmers.values()) {
      const reportName = !farmer.historicalName && farmer.reportName;
      summaryHasReportNames ||= !!reportName;
      const label = farmer.historicalName || (reportName ? `${reportName} *` : farmer.fallback);
      summary.push([scope.company, scope.trading, label, farmer.contracts.size, fixed(farmer.cents, 100, brl)]);
    }
    subtotals.push([scope.company, scope.trading, "Subtotal", scope.contracts.size, fixed(scope.cents, 100, brl)]);
  }

  const generated = localClock(date);
  const grandTotal = fixed(total.cents, 100, brl);
  const farmers = sheet("GRL019 — Resumo por agricultor", generated.serial,
    ["Cooperativa", "Trading / Cliente", "Agricultor", "Qtd. de contratos", "Total bruto conciliado (R$)"],
    summary, [...subtotals, ["Total geral", null, null, total.contracts.size, grandTotal]], [31, 31, 31, 21, 31], summaryHasReportNames);
  const contracts = sheet("GRL019 — Detalhamento dos contratos", generated.serial,
    ["Cooperativa", "Trading / Cliente", "Agricultor", "Contrato MX",
      "Contrato vinculado", "Moeda", "Valor original negociado (AJ)", "PTAX utilizada", "Conciliado na moeda contratual",
      "Bruto conciliado (R$)", "Situação da conciliação", "Contrato cliente", "Produto", "Preço por saca (moeda contratual)",
      "Data do contrato", "Vencimento", "Pagamento no ERP", "Recebimento bancário", "Conciliação (Cuiabá)",
      "Volume contratado (t)", "Volume da parcela (t)", "Saldo volumétrico na confirmação (t)",
      "Volume da parcela (sc)", "Saldo volumétrico na confirmação (sc)", "Saldo financeiro na confirmação (moeda contratual)", "Condição volumétrica",
      "Origem", "Conta Sicredi", "Referência bancária", "FITID", "ID da conciliação", "Código da cooperativa"],
    detail, [["Total geral", null, null, null, null, null, null, null, null, grandTotal]],
    [31, 31, 28, 19, 21, 12, 33, 19, 36, 26, 26, 22, 23, 33, 18, 17, 21, 23, 24, 23, 23, 38, 23, 38, 51, 55, 18, 19, 25, 24, 39, 24], detailHasReportNames);

  const book = XLSX.utils.book_new();
  book.Props = { Title: "GRL019 — Conciliações", CreatedDate: date };
  XLSX.utils.book_append_sheet(book, farmers.ws, "Resumo por agricultor");
  XLSX.utils.book_append_sheet(book, contracts.ws, "Detalhamento dos contratos");
  const layouts = [farmers.layout, contracts.layout];
  if (bankRows.length) {
    const statement = sheet("GRL019 — Extrato bancário conciliado", generated.serial,
      ["Cooperativa", "Conta Sicredi", "Data do crédito", "Descrição bancária", "Referência bancária", "FITID",
        "Valor original (R$)", "Valor vinculado (R$)", "Saldo bancário disponível (R$)", "Origem",
        "Conciliação (Cuiabá)", "Vínculo (Cuiabá)", "ID da conciliação", "Código da cooperativa",
        "Situação bancária verificada", "Saldo bloqueado (R$)", "Motivo da revisão"],
      bankRows, [["Total vinculado na seleção", null, null, null, null, null, null, fixed(linkedTotal, 100, brl)]],
      [31, 19, 20, 43, 25, 25, 24, 23, 33, 18, 24, 24, 39, 24, 30, 24, 43], false);
    XLSX.utils.book_append_sheet(book, statement.ws, "Extrato bancário conciliado");
    layouts.push(statement.layout);
  }
  return {
    filename: `GRL019-conciliacoes-${generated.day}.xlsx`,
    bytes: writeStyledWorkbook(book, layouts),
  };
}

export function downloadGrl019Excel(history: readonly Reconciliation[], selection: readonly string[], currentImport: ExportImport | null,
  bankStates?: BankExportStates) {
  const { filename, bytes } = buildGrl019Excel(history, selection, undefined, currentImport, bankStates);
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // O navegador precisa do URL até iniciar a transferência.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
