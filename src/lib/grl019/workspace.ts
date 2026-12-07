import type { Grl019Contrato } from "./parse";
import { tradingIssue, type ContractAccount } from "./session";
import { systemColumns, type ColumnPreference, type SessionCandidate, type ViewColumn } from "./table-view";
import { addVolumes, displayCivil, volumeNumber, type ExactVolume } from "./volume";

export function eligibleBankContract(contract: Grl019Contrato, account: ContractAccount | undefined, scope: string) {
  return !!account && account.companyKey === scope && !account.issue && (account.balance ?? 0) > 0 && !tradingIssue(contract, null);
}

const financialColumns = systemColumns.filter(({ id }) => id === "system:balance" || id === "system:allocation");
const issuedOnColumn = systemColumns.find(({ id }) => id === "system:issued-on")!;
const lastReceiptColumn = systemColumns.find(({ id }) => id === "system:last-receipt")!;
export const workspaceColumns: ViewColumn[] = [
  { id: "workspace:identity", label: "Contrato cliente / MX", value: ({ contrato }) => contrato.contratoCliente || null },
  { ...issuedOnColumn, label: "Data do contrato" },
  { id: "workspace:party", label: "Agricultor / Produto", value: ({ contrato }) => contrato.agricultor },
  { id: "workspace:terms", label: "Peso / Preço por saca", value: ({ volume }) => volumeNumber(volume?.contracted) },
  ...financialColumns.reverse().map((column) => ({
    ...column, label: column.id === "system:balance" ? "Negociado / Saldo" : "Valor a conciliar / PTAX",
  })),
  { id: "workspace:volume", label: "Volumes / Saldo", value: ({ volume }) => volumeNumber(volume?.balance) },
  { id: "workspace:due-on", label: "Vencimento", value: ({ terms }) => terms?.dueOn ?? null,
    display: (value) => displayCivil(value as string | null) },
  { id: "workspace:erp-paid-on", label: "Data de pagamento no ERP", value: ({ terms }) => terms?.erpPaidOn ?? null,
    display: (value) => displayCivil(value as string | null) },
  { ...lastReceiptColumn, label: "Último recebimento conciliado" },
];

export const workspaceColumnWidths: Record<string, number> = {
  "workspace:identity": 122, "system:issued-on": 108, "workspace:party": 135, "workspace:terms": 112,
  "system:balance": 132, "system:allocation": 128, "workspace:volume": 152,
  "workspace:due-on": 106, "workspace:erp-paid-on": 124, "system:last-receipt": 130,
};

const optionalDateColumns = new Set(["workspace:due-on", "workspace:erp-paid-on", "system:last-receipt"]);
export const workspaceDefaults: ColumnPreference[] = workspaceColumns.map(({ id }) => ({
  id, visible: !optionalDateColumns.has(id), pinned: id === "workspace:identity",
}));

export function mergeWorkspacePreferences(saved: ColumnPreference[]) {
  const missing = new Map(workspaceDefaults.map((column) => [column.id, column]));
  const preferences = saved.filter(({ id }) => missing.delete(id));
  const issueDate = missing.get(issuedOnColumn.id);
  const identityIndex = preferences.findIndex(({ id }) => id === "workspace:identity");
  if (issueDate && identityIndex >= 0) {
    preferences.splice(identityIndex + 1, 0, issueDate);
    missing.delete(issueDate.id);
  }
  return [...preferences, ...missing.values()];
}

export function workspaceVolumes(rows: SessionCandidate[]) {
  const groups = new Map<string, { product: string; volume: ExactVolume | null }>();
  for (const row of rows) {
    if (!row.draft?.cents || row.draft.issue) continue;
    const product = row.terms?.product?.trim() || "";
    const key = product.normalize("NFC").replace(/\s+/g, " ").toLocaleUpperCase("pt-BR");
    const parcel = product && !row.volume?.issue ? row.volume?.draft ?? null : null;
    const previous = groups.get(key);
    groups.set(key, { product: product || "Produto não informado", volume: previous
      ? previous.volume && parcel && addVolumes(previous.volume, parcel) : parcel });
  }
  return [...groups.values()];
}
