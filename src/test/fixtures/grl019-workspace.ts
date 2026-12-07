import type { BankEntry } from "@/lib/grl019/ofx-store";
import type { ContractSnapshot } from "@/lib/grl019/session";
import { currentReport } from "./grl019-export";

const weight = "PESO CONTRATADO";
const price = "PREÇO UNIT. S/ICMS";
const columns = ["CONTRATO CLIENTE", "DESC.ITEM", weight, price, "PESO ENTREGUE", "DATA EMISSÃO", "DATA VENCTO", "DATA PAGAMENTO"];

const data = [
  ["81001", "00041001", "Ana Prado", "Milho", 500000, 240000, 125, "BRL", "71", "Trading Campo Claro"],
  ["81002", "00041002", "Bruno Ribeiro", "Milho", 226000, 135600, 100, "BRL", "71", "Trading Campo Claro"],
  ["81003", "00041003", "Carla Nunes", "Soja", 100000, 300000, 20, "USD", "71", "Trading Campo Claro"],
  ["81004", "00041004", "Daniel Rocha", "Soja", 50000, 150000, 20, "USD", "71", "Trading da Serra"],
  ["81005", "00041005", "Eva Luz", "Milho", 500000, 240000, 125, "BRL", "72", "Trading Campo Claro"],
] as const;

export const workspaceReport = currentReport(data.map(([contract, clientContract, name, product, negotiated, kg, sackPrice, currency, companyCode, trading]) => {
  const snapshot: ContractSnapshot = {
    key: JSON.stringify(["code", companyCode, contract]), contract, clientContract, companyCode,
    company: companyCode === "71" ? "Cooperativa Cerrado" : "Cooperativa Horizonte",
    identity: '["0007","",""]', currency, negotiatedCents: negotiated * 100, linkedContract: "000981", trading,
  };
  return { contract: snapshot, name, fields: {
    "CONTRATO CLIENTE": clientContract, "DESC.ITEM": product, [weight]: kg, [price]: sackPrice, "PESO ENTREGUE": kg / 2,
    "DATA EMISSÃO": "18/11/2026", "DATA VENCTO": "30/12/2026", "DATA PAGAMENTO": "18/12/2026",
  } };
}));
workspaceReport.report.columns.push(...columns.map((label) => ({ label, key: label, id: label, date: false, date1904: false })));

export function workspaceCredit(id: string, memo: string, cents: number, overrides: Partial<BankEntry> = {}): BankEntry {
  return {
    id, memo, cents, company: "Cooperativa Cerrado", scope: "code:71", account: "•••• 3420", postedOn: "2026-12-02",
    reference: "000561", fitid: "000741", usedCents: 0, availableCents: cents, status: "pending", review: null,
    nonGrain: false, associationReview: null, startOn: "2026-12-01", endOn: "2026-12-04", importedAt: "2026-12-05T12:00:00Z",
    ...overrides,
  };
}
