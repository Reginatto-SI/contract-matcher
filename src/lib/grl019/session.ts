import type { AllocationVolume, ContractTerms } from "./volume";
import { getCol } from "@/lib/parseXlsx";
import type { Grl019Contrato, Moeda } from "./parse";
import type { ReportColumn } from "./report";
import {
  amountInput, brlFromUnits, parseAmountCents, unitsFromBrl, USD_UNITS_PER_CENT,
} from "./money";

export interface ContractSnapshot {
  key: string;
  contract: string;
  clientContract?: string;
  clientContractCarried?: boolean;
  company: string;
  companyCode: string;
  identity: string;
  currency: Moeda;
  negotiatedCents: number;
  linkedContract: string;
  trading: string | null;
}

export interface Allocation {
  contract: ContractSnapshot;
  brlCents: number;
  /** Centavos para BRL, milionésimos de dólar para USD. */
  units: number;
  ptaxMicros: number | null;
  receivedOn?: string;
  terms?: ContractTerms;
  volume?: AllocationVolume;
  financialBalanceUnits?: number;
}

export interface BankReference {
  company: string;
  scope: string;
  account: string;
  postedOn: string;
  memo: string;
  reference: string | null;
  fitid: string;
  cents: number;
}

export interface BankLink {
  entryId: string;
  origin: "manual" | "ofx";
  bank: BankReference;
  linkedAt: string;
}

export interface Reconciliation {
  id: string;
  confirmedAt: string;
  receivedCents: number;
  allocations: Allocation[];
  bankLink?: BankLink;
  /** Estorno permanente: o registro é preservado, mas deixa de abater saldo. */
  reversedAt?: string | null;
}

export interface ContractAccount {
  companyKey: string | null;
  snapshot: ContractSnapshot | null;
  balance: number | null;
  paid: number;
  issue: string | null;
}

export interface DraftAllocation {
  text: string;
  cents: number | null;
  balanceAfter: number | null;
  issue: string | null;
}

const normalizeId = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
const normalizeCode = (value: string) => normalizeId(value).replace(/^0+(?=\d+$)/, "");

export function snapshotCompanyScope(snapshot: Pick<ContractSnapshot, "company" | "companyCode">) {
  const code = normalizeCode(snapshot.companyCode ?? "");
  return code ? `code:${code}` : `name:${normalizeId(snapshot.company ?? "")}`;
}

export function reconciliationOrigin(payment: Reconciliation) {
  return payment.bankLink?.origin === "ofx" ? "Extrato OFX" : "Manual";
}

export function tradingIssue(contract: Pick<Grl019Contrato, "trading">, payer: string | null) {
  const linked = normalizeId(contract.trading ?? "");
  if (!linked || /^(?:[-—–]+|0+)$/.test(linked)) return "Trading ausente no vínculo comercial (AT).";
  if (payer && linked !== normalizeId(payer)) return "O contrato pertence a outra trading pagadora.";
  return null;
}

interface IdentityScope {
  contract: Grl019Contrato;
  owner: string;
  code: string;
  name: string;
  number: string;
}

interface LedgerEntry {
  snapshot: ContractSnapshot;
  code: string;
  names: Set<string>;
  units: number;
}

function byContractNumber<T>(items: Iterable<T>, numberOf: (item: T) => string) {
  const byNumber = new Map<string, T[]>();
  for (const item of items) {
    const number = numberOf(item);
    const related = byNumber.get(number);
    if (related) related.push(item);
    else byNumber.set(number, [item]);
  }
  return byNumber;
}

function matchesLedger(scope: IdentityScope, entry: LedgerEntry) {
  return scope.code && entry.code ? scope.code === entry.code : entry.names.has(scope.name);
}

function contractDivergences(scope: IdentityScope, confirmed: ContractSnapshot) {
  const { contract, owner } = scope;
  const fields: string[] = [];
  if (confirmed.identity !== owner || normalizeId(confirmed.contract) !== normalizeId(contract.contrato)) {
    fields.push("identificação");
  }
  if (confirmed.currency !== contract.moeda) fields.push("moeda");
  if (confirmed.negotiatedCents !== contract.valorNegociacaoCents) fields.push("valor AJ");
  if (tradingIssue(contract, confirmed.trading) ||
      normalizeId(confirmed.linkedContract) !== normalizeId(contract.contratoVinculado)) {
    fields.push("vínculo comercial");
  }
  return fields;
}

export function makeAccounts(contracts: Grl019Contrato[], history: Reconciliation[], columns: ReportColumn[] = [],
  approvedKeys?: (string | null)[]) {
  const companyColumn = columns.find(({ key }) => typeof key === "string" && normalizeId(key) === "COD.EMPRESA")?.key;
  const scopes = contracts.map((contract) => {
    const rawCode = companyColumn && Object.prototype.hasOwnProperty.call(contract.original, companyColumn)
      ? contract.original[companyColumn] : getCol(contract.original, ["COD.EMPRESA"]);
    return {
      contract,
      owner: JSON.stringify([normalizeId(contract.codClifor), contract.cpfCnpj.replace(/\D/g, ""),
        contract.codClifor || contract.cpfCnpj ? "" : normalizeId(contract.agricultor)]),
      code: normalizeCode(String(contract.codigoCooperativa || rawCode || "")),
      name: normalizeId(contract.empresa),
      number: normalizeCode(contract.contrato),
    };
  });
  const imported = byContractNumber(scopes, ({ number }) => number);

  const ledger = new Map<string, LedgerEntry>();
  for (const payment of history) {
    if (payment.reversedAt) continue;
    for (const item of payment.allocations) {
      const snapshot = item.contract;
      const previous = ledger.get(snapshot.key);
      const names = previous?.names ?? new Set<string>();
      if (snapshot.company) names.add(normalizeId(snapshot.company));
      ledger.set(snapshot.key, {
        snapshot, names, code: snapshot.companyCode || previous?.code || "", units: (previous?.units ?? 0) + item.units,
      });
    }
  }
  const companyCodesByName = new Map<string, Set<string>>();
  function rememberCompany(name: string, code: string) {
    if (!name || !code) return;
    const codes = companyCodesByName.get(name) ?? new Set<string>();
    codes.add(code);
    companyCodesByName.set(name, codes);
  }
  for (const { name, code } of scopes) rememberCompany(name, code);
  for (const entry of ledger.values()) {
    for (const name of entry.names) rememberCompany(name, entry.code);
  }

  const historical = byContractNumber(ledger.values(), ({ snapshot }) => normalizeCode(snapshot.contract));
  const criticalHeaders = ["CONTRATO", "COD.EMPRESA", "EMPRESA", "MOEDA", "VALOR NEGOCIAÇÃO", "CONTRATO VINCULADO"];
  const duplicates = (header: string) => columns.filter(({ label }) => normalizeId(label) === header).length > 1;
  const ambiguousLayout = criticalHeaders.some(duplicates);
  const ambiguousTrading = duplicates("CLIFOR CONTR. VINCULADO");
  const accounts = new Map<Grl019Contrato, ContractAccount>();

  for (const [index, scope] of scopes.entries()) {
    const { contract, code, name, number } = scope;
    const approvedKey = approvedKeys?.[index];
    const peers = imported.get(number)!;
    const currentMatches = peers.filter((peer) => code && peer.code ? code === peer.code : !!name && name === peer.name);
    // A chave aprovada mantém a associação mesmo quando o snapshot legado guardava apenas o nome antigo.
    const candidates = approvedKey ? [] : historical.get(number) ?? [];
    const previousMatches = candidates.filter((entry) => matchesLedger(scope, entry));
    const previous = approvedKey ? ledger.get(approvedKey) : previousMatches[0];
    // Com código ausente em algum lado, um nome novo só é seguro se o registro anterior
    // tiver uma associação inequívoca a outro contrato neste mesmo relatório.
    const unresolved = candidates.some((entry) => {
      if (matchesLedger(scope, entry) || (code && entry.code && (previous || !entry.names.has(name)))) return false;
      const matches = peers.filter((peer) => matchesLedger(peer, entry));
      return matches.length !== 1 || contractDivergences(matches[0], entry.snapshot).length > 0;
    });
    const cents = contract.valorNegociacaoCents;
    const units = cents === null ? null : cents * (contract.moeda === "USD" ? USD_UNITS_PER_CENT : 1);

    let issue: string | null = null;
    if (ambiguousTrading) issue = "Trading ambígua: o cabeçalho de vínculo aparece mais de uma vez.";
    else if (ambiguousLayout) issue = "O relatório contém cabeçalhos financeiros ou de identificação duplicados.";
    else if ((!code && !name) || !number) issue = "Informe um relatório com cooperativa e contrato identificados.";
    else if (!approvedKey && currentMatches.length > 1) issue = "O contrato aparece mais de uma vez na mesma cooperativa.";
    else if (!approvedKey && (previousMatches.length > 1 || unresolved ||
      (previous && peers.filter((peer) => matchesLedger(peer, previous)).length > 1))) {
      issue = "Identificação ambígua ante o histórico. Confira o código da cooperativa e o número do contrato.";
    } else if (!contract.moeda) issue = "Moeda do contrato não reconhecida.";
    else if (units === null || units <= 0 || !Number.isSafeInteger(units)) issue = "Valor de negociação inválido para conciliação.";

    if (issue) {
      accounts.set(contract, { companyKey: null, snapshot: null, balance: null, paid: 0, issue });
      continue;
    }

    const id = normalizeId(contract.contrato);
    const snapshot: ContractSnapshot = {
      key: approvedKey ?? previous?.snapshot.key ?? JSON.stringify(code ? ["code", code, id] : ["name", name, id]),
      contract: contract.contrato, company: contract.empresa, companyCode: code || previous?.code || "", identity: scope.owner,
      clientContract: contract.contratoCliente,
      currency: contract.moeda, negotiatedCents: cents, linkedContract: contract.contratoVinculado, trading: contract.trading,
    };
    const divergences = previous ? contractDivergences(scope, previous.snapshot) : [];
    if (divergences.length) {
      accounts.set(contract, {
        companyKey: null, snapshot: null, balance: null, paid: 0,
        issue: `O relatório diverge do contrato já conciliado nesta sessão: ${divergences.join(", ")}.`,
      });
      continue;
    }

    const paid = previous?.units ?? 0;
    const balance = units - paid;
    const namedCodes = companyCodesByName.get(name);
    const resolvedCode = snapshot.companyCode || (namedCodes?.size === 1 ? namedCodes.values().next().value : "");
    const companyKey = resolvedCode ? `code:${resolvedCode}` : namedCodes?.size > 1 ? null : `name:${name}`;
    issue = tradingIssue(contract, null) ?? (balance === 0 ? "Saldo no módulo já conciliado integralmente."
      : companyKey === null ? "Cooperativa ambígua: o nome corresponde a mais de um código." : null);
    accounts.set(contract, { companyKey, snapshot, balance, paid, issue });
  }
  return accounts;
}

export function availableBalanceCents(account: ContractAccount | undefined, rate: number | null) {
  if (account?.issue || !account?.snapshot || !account.balance) return null;
  return brlFromUnits(account.balance, account.snapshot.currency, rate);
}

type Selection = ReadonlyMap<Grl019Contrato, string | null>;
type Accounts = ReadonlyMap<Grl019Contrato, ContractAccount>;

export function selectionContext(first: Grl019Contrato | undefined, accounts: Accounts) {
  return first ? { payer: first.trading, companyKey: accounts.get(first)?.companyKey ?? null } : null;
}

export function selectionIssue(contract: Grl019Contrato, account: ContractAccount | undefined,
  context: ReturnType<typeof selectionContext>) {
  const trading = tradingIssue(contract, context?.payer ?? null);
  if (trading) return { label: "Outra trading", message: trading };
  if (context && (!context.companyKey || account?.companyKey !== context.companyKey)) {
    return { label: "Outra cooperativa", message: "O contrato pertence a outra cooperativa." };
  }
  return null;
}

export function distribute(
  selected: Selection, accounts: Accounts,
  rates: ReadonlyMap<Grl019Contrato, number | null>, received: number | null,
) {
  const drafts = new Map<Grl019Contrato, DraftAllocation>();
  const allocations: Allocation[] = [];
  const context = selectionContext(selected.keys().next().value, accounts);
  const manual = new Map<Grl019Contrato, number | null>();
  let available = BigInt(received ?? 0);
  for (const [contract, text] of selected) {
    if (text === null) continue;
    const cents = parseAmountCents(text);
    manual.set(contract, cents);
    available -= BigInt(cents ?? 0);
  }

  let total = 0n;
  let firstIssue: string | null = null;
  for (const [contract, input] of selected) {
    const account = accounts.get(contract);
    const snapshot = account?.snapshot;
    const rate = snapshot?.currency === "USD" ? (rates.get(contract) ?? null) : null;
    const maximum = availableBalanceCents(account, rate);
    const unassigned = Number(available > 0n ? available : 0n);
    const cents = input !== null
      ? manual.get(contract) ?? null
      : maximum === null ? null : received ? Math.min(maximum, unassigned) : maximum;
    if (input === null) available -= BigInt(cents ?? 0);
    total += BigInt(cents ?? 0);

    // Ao atingir a representação em BRL do saldo inteiro, abate o saldo em moeda original.
    // O valor em BRL informado permanece intacto; uma parcela menor usa a conversão inversa.
    const units = snapshot && cents !== null && cents > 0 && maximum !== null
      ? cents === maximum ? account.balance : unitsFromBrl(cents, snapshot.currency, rate)
      : null;

    let issue = account?.issue ?? selectionIssue(contract, account, context)?.message ?? null;
    if (!issue && !snapshot) issue = "Contrato indisponível para conciliação.";
    if (!issue && snapshot.currency === "USD" && rate === null) issue = "Informe uma PTAX válida e positiva.";
    if (!issue && (cents === null || cents <= 0)) issue = "Informe um valor positivo com até duas casas decimais.";
    if (!issue && (maximum === null || cents > maximum)) issue = "O valor excede o saldo disponível no módulo.";
    if (!issue && (units === null || units <= 0 || units > account.balance || (cents < maximum && units === account.balance))) {
      issue = "A parcela não pode ser representada na moeda contratual com a taxa informada.";
    }

    drafts.set(contract, {
      text: input ?? (cents === null ? "" : amountInput(cents)), cents, issue,
      balanceAfter: issue ? null : account.balance - units,
    });
    if (issue) firstIssue ??= `Contrato ${contract.contrato} · ${contract.empresa}: ${issue}`;
    else allocations.push({ contract: snapshot, brlCents: cents, units, ptaxMicros: rate });
  }

  const assigned = Number(total);
  const assignedCents = Number.isSafeInteger(assigned) ? assigned : null;
  const differenceCents = received && assignedCents !== null ? received - assignedCents : null;
  const issue = !received ? "Informe um valor recebido positivo com até duas casas decimais."
    : firstIssue ?? (differenceCents === null ? "Total selecionado fora do limite."
      : differenceCents !== 0 ? "A distribuição deve corresponder exatamente ao valor recebido." : null);
  return { drafts, allocations, assignedCents, differenceCents, issue, canConfirm: selected.size > 0 && issue === null };
}
