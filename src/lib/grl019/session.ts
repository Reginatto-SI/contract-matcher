import { getCol } from "@/lib/parseXlsx";
import type { Grl019Contrato, Moeda } from "./parse";
import type { ReportColumn } from "./report";
import {
  amountInput, brlFromUnits, parseAmountCents, unitsFromBrl, USD_UNITS_PER_CENT,
} from "./money";

export interface ContractSnapshot {
  key: string;
  contract: string;
  company: string;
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
}

export interface Reconciliation {
  id: string;
  confirmedAt: string;
  receivedCents: number;
  allocations: Allocation[];
}

export interface ContractAccount {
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
const contractKey = (contract: Grl019Contrato) => JSON.stringify([normalizeId(contract.empresa), normalizeId(contract.contrato)]);

export function makeAccounts(contracts: Grl019Contrato[], history: Reconciliation[], columns: ReportColumn[] = []) {
  const counts = new Map<string, number>();
  for (const contract of contracts) {
    const key = contractKey(contract);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const historical = new Map<string, { snapshot: ContractSnapshot; units: number }>();
  for (const payment of history) {
    for (const item of payment.allocations) {
      const previous = historical.get(item.contract.key);
      historical.set(item.contract.key, { snapshot: item.contract, units: (previous?.units ?? 0) + item.units });
    }
  }

  const criticalHeaders = ["CONTRATO", "EMPRESA", "MOEDA", "VALOR NEGOCIAÇÃO"];
  const ambiguousLayout = criticalHeaders.some((name) => columns.filter(({ label }) => normalizeId(label) === name).length > 1);
  const accounts = new Map<Grl019Contrato, ContractAccount>();
  for (const contract of contracts) {
    const key = contractKey(contract);
    const cents = contract.valorNegociacaoCents;
    const units = cents === null ? null : cents * (contract.moeda === "USD" ? USD_UNITS_PER_CENT : 1);

    let issue: string | null = null;
    if (ambiguousLayout) issue = "O relatório contém cabeçalhos financeiros ou de identificação duplicados.";
    else if (!contract.empresa || !contract.contrato) issue = "Informe um relatório com cooperativa e contrato identificados.";
    else if (counts.get(key) > 1) issue = "O contrato aparece mais de uma vez na mesma cooperativa.";
    else if (!contract.moeda) issue = "Moeda do contrato não reconhecida.";
    else if (units === null || units <= 0 || !Number.isSafeInteger(units)) issue = "Valor de negociação inválido para conciliação.";

    if (issue) {
      accounts.set(contract, { snapshot: null, balance: null, paid: 0, issue });
      continue;
    }

    const companyCode = String(getCol(contract.original, ["COD.EMPRESA"]) ?? "");
    const owner = contract.codClifor || contract.cpfCnpj.replace(/\D/g, "") || normalizeId(contract.agricultor);
    const identity = JSON.stringify([normalizeId(companyCode), owner]);
    const snapshot: ContractSnapshot = {
      key, contract: contract.contrato, company: contract.empresa, identity,
      currency: contract.moeda, negotiatedCents: cents, linkedContract: contract.contratoVinculado, trading: contract.trading,
    };
    const previous = historical.get(key);
    if (previous && (previous.snapshot.currency !== snapshot.currency ||
        previous.snapshot.negotiatedCents !== snapshot.negotiatedCents || previous.snapshot.identity !== identity)) {
      accounts.set(contract, { snapshot: null, balance: null, paid: 0, issue: "O relatório diverge do contrato já conciliado nesta sessão." });
      continue;
    }

    const paid = previous?.units ?? 0;
    const balance = units - paid;
    accounts.set(contract, { snapshot, balance, paid, issue: balance === 0 ? "Saldo no módulo já conciliado integralmente." : null });
  }
  return accounts;
}

type Selection = ReadonlyMap<Grl019Contrato, string | null>;

export function distribute(
  selected: Selection, accounts: ReadonlyMap<Grl019Contrato, ContractAccount>,
  rates: ReadonlyMap<Grl019Contrato, number | null>, received: number | null,
) {
  const drafts = new Map<Grl019Contrato, DraftAllocation>();
  const allocations: Allocation[] = [];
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
    const maximum = snapshot ? brlFromUnits(account.balance, snapshot.currency, rate) : null;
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

    let issue = account?.issue ?? null;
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
