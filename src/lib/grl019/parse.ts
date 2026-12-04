import { getCol, RawRow } from "@/lib/parseXlsx";

export type Moeda = "BRL" | "USD";

export interface Grl019Contrato {
  original: RawRow;
  contrato: string;
  status: string;
  codClifor: string;
  agricultor: string;
  cpfCnpj: string;
  empresa: string;
  produto: string;
  safra: string;
  dataPagamento: string;
  moeda: Moeda;
  moedaOriginal: string;
  /** AJ — VALOR NEGOCIAÇÃO em centavos da moeda contratual. */
  valorNegociacaoCents: number | null;
  /** AU — informativo, em centavos. */
  valorVinculadoCents: number | null;
  contratoVinculado: string;
  /** AT — trading vinculada; null quando ausente. */
  trading: string | null;
  observacao: string;
  tpFrete: string;
}

export interface Grl019Import {
  contratos: Grl019Contrato[];
  totalArquivo: number;
  expedicoes: number;
}

const str = (v: unknown) => String(v ?? "").replace(/\u00a0/g, " ").trim();

export function toCents(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : null;
  const s = str(v);
  if (!s) return null;
  const n = s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function fmtDate(v: unknown): string {
  if (typeof v === "number" && v > 20000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toLocaleDateString("pt-BR", { timeZone: "UTC" });
  }
  if (v instanceof Date) return v.toLocaleDateString("pt-BR");
  return str(v);
}

export function parseMoeda(v: unknown): Moeda {
  return /US/i.test(str(v)) ? "USD" : "BRL";
}

// Unidade de trabalho = contratos de RECEBIMENTO (agricultor); expedições só contam no resumo.
export function parseGrl019(rows: RawRow[]): Grl019Import {
  const contratos: Grl019Contrato[] = [];
  let expedicoes = 0;
  let total = 0;
  for (const r of rows) {
    const contrato = str(getCol(r, ["CONTRATO"]));
    if (!contrato) continue;
    total++;
    const tp = str(getCol(r, ["TP FATURAMENTO"])).toUpperCase();
    if (!tp.startsWith("RECEB")) {
      expedicoes++;
      continue;
    }
    const trading = str(getCol(r, ["CLIFOR CONTR. VINCULADO"]));
    contratos.push({
      original: r,
      contrato,
      status: str(getCol(r, ["STATUS CONTRATO"])),
      codClifor: str(getCol(r, ["COD.CLIFOR"])),
      agricultor: str(getCol(r, ["NOME/RAZÃO SOCIAL"])),
      cpfCnpj: str(getCol(r, ["CPF/CNPJ"])),
      empresa: str(getCol(r, ["EMPRESA"])),
      produto: str(getCol(r, ["DESC.ITEM"])),
      safra: str(getCol(r, ["ANO SAFRA"])),
      dataPagamento: fmtDate(getCol(r, ["DATA PAGAMENTO"])),
      moeda: parseMoeda(getCol(r, ["MOEDA"])),
      moedaOriginal: str(getCol(r, ["MOEDA"])),
      valorNegociacaoCents: toCents(getCol(r, ["VALOR NEGOCIAÇÃO"])),
      valorVinculadoCents: toCents(getCol(r, ["VALOR CONTR. VINCULADO"])),
      contratoVinculado: str(getCol(r, ["CONTRATO VINCULADO"])),
      trading: trading || null,
      observacao: str(getCol(r, ["OBSERVAÇÃO ADICIONAL"])),
      tpFrete: str(getCol(r, ["TP FRETE"])),
    });
  }
  return { contratos, totalArquivo: total, expedicoes };
}
