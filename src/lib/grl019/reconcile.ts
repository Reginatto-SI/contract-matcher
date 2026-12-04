import { Grl019Contrato } from "./parse";

/** Converte texto pt-BR ("2.550,00", "5,4321") em número; null se inválido. */
export function parseDecimalBR(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
}

/** PTAX negociada válida: > 0, até 6 casas. Nunca usa a taxa interna do Maxicon. */
export function parsePtax(s: string): number | null {
  const n = parseDecimalBR(s);
  if (n === null || n <= 0) return null;
  const dec = s.trim().split(/[.,]/)[1];
  if (dec && dec.length > 6) return null;
  return n;
}

/** Valor esperado em centavos de BRL: BRL = AJ; USD = AJ × PTAX informada. */
export function valorComparavelCents(c: Grl019Contrato, ptax: number | null): number | null {
  if (c.valorNegociacaoCents === null) return null;
  if (c.moeda === "BRL") return c.valorNegociacaoCents;
  if (ptax === null) return null;
  return Math.round(c.valorNegociacaoCents * ptax);
}

export interface Candidato {
  contrato: Grl019Contrato;
  comparavelCents: number | null;
  diferencaCents: number | null;
  exato: boolean;
  alertas: string[];
}

export interface CandidatoFiltros {
  trading: string | null; // null = todas
  referenciaCents: number | null;
  ptax: number | null;
  busca: string;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function candidateSearch(query: string) {
  const q = norm(query.trim());
  const qDigits = query.replace(/\D/g, "");
  return (c: Grl019Contrato) => {
    if (!q) return true;
    const hay = norm([c.agricultor, c.contrato, c.contratoVinculado, c.trading ?? "", c.codClifor, c.cpfCnpj].join(" "));
    return hay.includes(q) || (qDigits.length >= 3 && c.cpfCnpj.replace(/\D/g, "").includes(qDigits));
  };
}

export function buildCandidatos(contratos: Grl019Contrato[], f: CandidatoFiltros): Candidato[] {
  const matchesSearch = candidateSearch(f.busca);
  const list = contratos
    // Com trading selecionada, contratos de outra trading (ou sem vínculo) nunca são candidatos.
    .filter((c) => f.trading === null || c.trading === f.trading)
    .filter(matchesSearch)
    .map<Candidato>((c) => {
      const comparavelCents = valorComparavelCents(c, f.ptax);
      const diferencaCents =
        comparavelCents !== null && f.referenciaCents !== null ? comparavelCents - f.referenciaCents : null;
      const alertas: string[] = [];
      if (!c.trading) alertas.push("Vínculo com trading ausente");
      if (c.moeda === "USD" && f.ptax === null) alertas.push("Contrato em USD: informe a PTAX negociada");
      if (c.valorNegociacaoCents === null || c.valorNegociacaoCents === 0) alertas.push("Sem valor negociado comparável");
      return { contrato: c, comparavelCents, diferencaCents, exato: diferencaCents === 0, alertas };
    });
  if (f.referenciaCents !== null) {
    list.sort((a, b) => {
      if (a.diferencaCents === null) return b.diferencaCents === null ? 0 : 1;
      if (b.diferencaCents === null) return -1;
      return Math.abs(a.diferencaCents) - Math.abs(b.diferencaCents);
    });
  }
  return list;
}

export function listTradings(contratos: Grl019Contrato[]): string[] {
  return [...new Set(contratos.map((c) => c.trading).filter((t): t is string => !!t))].sort((a, b) =>
    a.localeCompare(b, "pt-BR"),
  );
}

export const fmtCents = (c: number | null, moeda: "BRL" | "USD" = "BRL") =>
  c === null
    ? "—"
    : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: moeda, minimumFractionDigits: 2 });
