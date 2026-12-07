import { getCol, RawRow } from "@/lib/parseXlsx";

export type Moeda = "BRL" | "USD";

export interface Grl019Contrato {
  original: RawRow;
  formattedIds?: Record<string, string>;
  contrato: string;
  contratoCliente?: string;
  contratoClienteHerdado?: boolean;
  pendencia?: { motivo: string; arquivo: string; importadoEm: string };
  codigoCooperativa?: string;
  origem?: { arquivo: string; importadoEm: string; atualizadoEm: string; desatualizado: boolean };
  status: string;
  codClifor: string;
  agricultor: string;
  cpfCnpj: string;
  empresa: string;
  produto: string;
  safra: string;
  dataPagamento: string;
  moeda: Moeda | null;
  moedaOriginal: string;
  /** VALOR NEGOCIAÇÃO em centavos da moeda contratual. */
  valorNegociacaoCents: number | null;
  /** VALOR CONTR. VINCULADO, informativo em centavos. */
  valorVinculadoCents: number | null;
  contratoVinculado: string;
  /** CLIFOR CONTR. VINCULADO, null quando ausente. */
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

export function toCents(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const text = str(value);
  const grouped = /^-?\d{1,3}(\.\d{3})+,\d+$/.test(text);
  const normalized = (grouped ? text.replace(/\./g, "") : text).replace(",", ".");
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(normalized);
  if (!match || (typeof value === "string" && match[4])) return null;
  const [, sign, integer, fraction = "", exponent = "0"] = match;
  const decimalIndex = integer.length + Number(exponent) + 2;
  if (decimalIndex < 0) return 0;
  const digits = integer + fraction;
  const cents = Number(digits.slice(0, decimalIndex).padEnd(decimalIndex, "0")) + Number(digits[decimalIndex] >= "5");
  return Number.isSafeInteger(cents) ? (sign === "-" ? -cents : cents) : null;
}

function fmtDate(v: unknown): string {
  if (typeof v === "number" && v > 20000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toLocaleDateString("pt-BR", { timeZone: "UTC" });
  }
  if (v instanceof Date) return v.toLocaleDateString("pt-BR");
  return str(v);
}

export function parseMoeda(v: unknown): Moeda | null {
  const label = str(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  const aliases = label.split(/\s*-\s*/).map((part) => part.trim());
  const usd = aliases.some((part) => /^(US\$|US|USD|DOLAR(?: AMERICANO)?)$/.test(part));
  const brl = aliases.some((part) => /^(R\$|BRL|REAL(?: BRASILEIRO)?|REAIS)$/.test(part));
  return usd === brl ? null : usd ? "USD" : "BRL";
}

// Apenas recebimentos compõem o cadastro financeiro. O leitor da planilha extrai a projeção comercial das expedições.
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
    const contratoCliente = getCol(r, ["CONTRATO CLIENTE"]);
    contratos.push({
      original: r,
      contrato,
      contratoCliente: contratoCliente === undefined ? undefined : str(contratoCliente),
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
