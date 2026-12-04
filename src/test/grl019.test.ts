import { describe, expect, it } from "vitest";
import { parseGrl019 } from "@/lib/grl019/parse";
import { buildCandidatos, parsePtax } from "@/lib/grl019/reconcile";

const row = (o: Record<string, unknown>) => ({
  CONTRATO: "1", "TP FATURAMENTO": "RECEBIMENTO", MOEDA: "R$", "VALOR NEGOCIAÇÃO": 0,
  "CLIFOR CONTR. VINCULADO": "", "NOME/RAZÃO SOCIAL": "X", ...o,
});

const { contratos } = parseGrl019([
  row({ CONTRATO: "10", "VALOR NEGOCIAÇÃO": 2550, "CLIFOR CONTR. VINCULADO": "1 - CARGILL" }),
  row({ CONTRATO: "11", "VALOR NEGOCIAÇÃO": 2548.75, "CLIFOR CONTR. VINCULADO": "1 - CARGILL" }),
  row({ CONTRATO: "12", "VALOR NEGOCIAÇÃO": 2550, "CLIFOR CONTR. VINCULADO": "2 - FS" }),
  row({ CONTRATO: "13", MOEDA: "US$", "VALOR NEGOCIAÇÃO": 500, "CLIFOR CONTR. VINCULADO": "1 - CARGILL" }),
  row({ CONTRATO: "14", "TP FATURAMENTO": "EXPEDIÇÃO", "VALOR NEGOCIAÇÃO": 2550 }),
]);

describe("GRL019 candidatos", () => {
  it("considera só recebimentos", () => {
    expect(contratos.map((c) => c.contrato)).toEqual(["10", "11", "12", "13"]);
  });

  it("trading selecionada exclui outra trading com valor idêntico e ordena por diferença", () => {
    const r = buildCandidatos(contratos, { trading: "1 - CARGILL", referenciaCents: 255000, ptax: null, busca: "" });
    expect(r.map((c) => c.contrato.contrato)).toEqual(["10", "11", "13"]);
    expect(r[0].exato).toBe(true);
    expect(r[1].diferencaCents).toBe(-125);
  });

  it("USD usa AJ × PTAX informada; sem PTAX não há valor comparável (nunca 4,00)", () => {
    const sem = buildCandidatos(contratos, { trading: null, referenciaCents: 255000, ptax: null, busca: "13" });
    expect(sem[0].comparavelCents).toBeNull();
    const com = buildCandidatos(contratos, { trading: null, referenciaCents: 255000, ptax: 5.1, busca: "13" });
    expect(com[0].comparavelCents).toBe(255000);
  });

  it("PTAX deve ser positiva", () => {
    expect(parsePtax("0")).toBeNull();
    expect(parsePtax("5,4321")).toBe(5.4321);
  });
});
