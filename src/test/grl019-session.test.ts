import { describe, expect, it } from "vitest";
import { parseGrl019, toCents, type Grl019Contrato } from "@/lib/grl019/parse";
import { distribute, makeAccounts, type Reconciliation } from "@/lib/grl019/session";
import { amountInput, parseAmountCents, parsePtaxMicros, formatCents } from "@/lib/grl019/money";

function contract(id: string, aj: number, currency = "R$", company = "Cooperativa A") {
  return parseGrl019([{
    CONTRATO: id, EMPRESA: company, MOEDA: currency, "TP FATURAMENTO": "RECEBIMENTO", "VALOR NEGOCIAÇÃO": aj,
    "CLIFOR CONTR. VINCULADO": "Trading A",
  }]).contratos[0];
}

const payment = (allocations: Reconciliation["allocations"]): Reconciliation => ({
  id: "payment", confirmedAt: "2026-12-04T12:00:00Z",
  receivedCents: allocations.reduce((sum, item) => sum + item.brlCents, 0), allocations,
});

describe("distribuição temporária GRL019", () => {
  it("sugere distribuição integral e parcial em BRL e desconta parcelas anteriores", () => {
    const one = contract("1", 100_000);
    const two = contract("2", 80_000);
    const first = distribute(new Map([[one, null]]), makeAccounts([one, two], []), new Map(), 6_000_000);
    expect(first.canConfirm).toBe(true);
    expect(first.allocations[0]).toMatchObject({ brlCents: 6_000_000, units: 6_000_000, ptaxMicros: null });
    const history = [payment(first.allocations)];

    const accounts = makeAccounts([one, two], history);
    expect(accounts.get(one)).toMatchObject({ balance: 4_000_000, paid: 6_000_000 });
    const second = distribute(new Map([[one, null], [two, null]]), accounts, new Map(), 5_000_000);
    expect(second.canConfirm).toBe(true);
    expect(second.allocations.map(({ brlCents }) => brlCents)).toEqual([4_000_000, 1_000_000]);
    expect(makeAccounts([one, two], [...history, payment(second.allocations)]).get(one)?.balance).toBe(0);
    expect(makeAccounts([one, two], [payment(second.allocations)]).get(one)?.balance).toBe(6_000_000);
  });

  it("mantém o abatimento em USD por parcela e fecha um recebimento em moedas mistas", () => {
    const usd = contract("USD", 100, "US$");
    const brl = contract("BRL", 75);
    const rate = (text: string) => new Map([[usd, parsePtaxMicros(text)]]);
    const first = distribute(new Map([[usd, null], [brl, "75,00"]]), makeAccounts([usd, brl], []), rate("5,00"), 17_500);
    expect(first.canConfirm).toBe(true);
    expect(first.allocations.map(({ brlCents, units }) => [brlCents, units])).toEqual([[10_000, 20_000_000], [7_500, 7_500]]);
    const history = [payment(first.allocations)];
    const second = distribute(new Map([[usd, null]]), makeAccounts([usd], history), rate("4,80"), 38_400);
    expect(second.canConfirm).toBe(true);
    expect(second.allocations[0]).toMatchObject({ ptaxMicros: 4_800_000, units: 80_000_000 });
    expect(history[0].allocations[0].ptaxMicros).toBe(5_000_000);
    expect(makeAccounts([usd], [...history, payment(second.allocations)]).get(usd)?.balance).toBe(0);
  });

  it("converte com precisão e preserva o BRL informado no fechamento do saldo em USD", () => {
    const usd = contract("1", 1, "USD");
    const rates = new Map([[usd, parsePtaxMicros("5,123456")]]);
    const accounts = makeAccounts([usd], []);
    const partial = distribute(new Map([[usd, null]]), accounts, rates, 100);
    expect(partial.allocations[0]).toMatchObject({ brlCents: 100, units: 195181 });
    const full = distribute(new Map([[usd, null]]), accounts, rates, 512);
    expect(full.allocations[0]).toMatchObject({ brlCents: 512, units: 1_000_000 });
    expect(distribute(new Map([[usd, "5,13"]]), accounts, rates, 513).issue).toMatch(/excede/);
  });

  it("rejeita excesso, diferenças de centavo, fração de centavo digitada e PTAX ausente", () => {
    const brl = contract("1", 20);
    const usd = contract("2", 20, "USD");
    const accounts = makeAccounts([brl, usd], []);
    const draft = (row: Grl019Contrato, text: string, received: number | null) =>
      distribute(new Map([[row, text]]), accounts, new Map(), received);

    expect(draft(brl, "20,01", 2001).issue).toMatch(/excede/);
    expect(draft(brl, "20,00", 1999)).toMatchObject({ differenceCents: -1, canConfirm: false });
    expect(draft(brl, "19,99", 2000)).toMatchObject({ differenceCents: 1, canConfirm: false });
    expect(draft(brl, "19,999", 2000).issue).toMatch(/duas casas/);
    expect(draft(brl, "0,00", 2000).issue).toMatch(/positivo/);
    expect(draft(brl, "20,00", null).canConfirm).toBe(false);
    expect(draft(usd, "20,00", 2000).issue).toMatch(/PTAX/);
  });

  it("bloqueia moedas e identidades ambíguas e protege o saldo ao reimportar", () => {
    const source = contract("1", 100);
    const duplicate = contract("1", 50);
    const otherCompany = contract("1", 100, "R$", "Cooperativa B");
    const unknown = contract("3", 100, "EUR");
    const anonymous = contract("4", 100, "R$", "");
    const all = makeAccounts([source, duplicate, otherCompany, unknown, anonymous], []);
    expect(all.get(source).issue).toMatch(/mais de uma vez/);
    expect(all.get(otherCompany).issue).toBeNull();
    expect(all.get(unknown).issue).toMatch(/não reconhecida/);
    expect(all.get(anonymous).issue).toMatch(/identificados/);

    const first = distribute(new Map([[source, null]]), makeAccounts([source], []), new Map(), 2000);
    const same = contract("1", 100);
    const changed = contract("1", 110);
    expect(makeAccounts([same], [payment(first.allocations)]).get(same).balance).toBe(8000);
    expect(makeAccounts([changed], [payment(first.allocations)]).get(changed).issue).toMatch(/diverge/);
    expect(makeAccounts([source], []).get(source).balance).toBe(10000);
  });
});

it("converte centavos, valores de origem e taxas sem aceitar dígitos inválidos", () => {
  expect(parseAmountCents("1.234,56")).toBe(123456);
  expect(parseAmountCents("1.234")).toBeNull();
  expect(parseAmountCents("0x20")).toBeNull();
  expect(parsePtaxMicros("5,1234567")).toBeNull();
  expect(parsePtaxMicros("5.123456")).toBe(5123456);
  expect(parsePtaxMicros("1e3")).toBeNull();
  expect(toCents(1.005)).toBe(101);
  expect(toCents("1.234,555")).toBe(123456);
  expect(toCents(true)).toBeNull();
  expect(amountInput(9007199254740991)).toBe("90071992547409,91");
  expect(formatCents(-1)).toMatch(/-R\$\s0,01/);
});
