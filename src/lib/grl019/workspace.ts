import type { Grl019Contrato } from "./parse";
import { tradingIssue, type ContractAccount } from "./session";
import { systemColumns, type ColumnPreference, type SessionCandidate, type ViewColumn } from "./table-view";
import { addVolumes, volumeNumber, type ExactVolume } from "./volume";

export function eligibleBankContract(contract: Grl019Contrato, account: ContractAccount | undefined, scope: string) {
  return !!account && account.companyKey === scope && !account.issue && (account.balance ?? 0) > 0 && !tradingIssue(contract, null);
}

const financialColumns = systemColumns.filter(({ id }) => id === "system:balance" || id === "system:allocation");
export const workspaceColumns: ViewColumn[] = [
  { id: "workspace:identity", label: "Contrato cliente / MX", value: ({ contrato }) => contrato.contratoCliente || null },
  { id: "workspace:party", label: "Agricultor / Produto", value: ({ contrato }) => contrato.agricultor },
  { id: "workspace:terms", label: "Peso / Preço por saca", value: ({ volume }) => volumeNumber(volume?.contracted) },
  ...financialColumns.reverse().map((column) => ({
    ...column, label: column.id === "system:balance" ? "Negociado / Saldo" : "Valor a conciliar / PTAX",
  })),
  { id: "workspace:volume", label: "Volumes / Saldo", value: ({ volume }) => volumeNumber(volume?.balance) },
];

export const workspaceColumnWidths: Record<string, number> = {
  "workspace:identity": 122, "workspace:party": 148, "workspace:terms": 124,
  "system:balance": 140, "system:allocation": 136, "workspace:volume": 176,
};

export const workspaceDefaults: ColumnPreference[] = workspaceColumns.map(({ id }) => ({
  id, visible: true, pinned: id === "workspace:identity",
}));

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
