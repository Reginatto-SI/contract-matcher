import { describe, expect, it } from "vitest";
import { parseGrl019, toCents, type Grl019Contrato } from "@/lib/grl019/parse";
import { distribute, makeAccounts, type Reconciliation } from "@/lib/grl019/session";
import { amountInput, parseAmountCents, parsePtaxMicros, formatCents } from "@/lib/grl019/money";

function contract(id: string, aj: number, currency = "R$", company = "Cooperativa A",
  options: { code?: string | number; trading?: string; linked?: string; owner?: string } = {}) {
  return parseGrl019([{
    CONTRATO: id, EMPRESA: company, MOEDA: currency, "TP FATURAMENTO": "RECEBIMENTO", "VALOR NEGOCIAÇÃO": aj,
    "COD.EMPRESA": options.code, "CLIFOR CONTR. VINCULADO": options.trading ?? "Trading A",
    "CONTRATO VINCULADO": options.linked ?? "", "COD.CLIFOR": options.owner,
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

it("usa a chave aprovada para manter o saldo de um snapshot legado após a troca de nome", () => {
  const original = contract("1", 100);
  const draft = distribute(new Map([[original, null]]), makeAccounts([original], []), new Map(), 2000);
  const renamed = contract("1", 100, "R$", "Cooperativa Renomeada", { code: "004" });
  const key = draft.allocations[0].contract.key;
  expect(makeAccounts([renamed], [payment(draft.allocations)], [], [key]).get(renamed))
    .toMatchObject({ issue: null, paid: 2000, balance: 8000, companyKey: "code:4", snapshot: { key } });
});

it("converte centavos, valores de origem e taxas sem aceitar dígitos inválidos", () => {
  expect(parseAmountCents("1.234,56")).toBe(123456);
  expect(parseAmountCents("1.234")).toBe(123400);
  expect(parseAmountCents("R$ 125.000,00")).toBe(12500000);
  expect(parseAmountCents("1.23,45")).toBeNull();
  expect(parseAmountCents("1,234")).toBeNull();
  expect(parseAmountCents("0x20")).toBeNull();
  expect(parsePtaxMicros("5,1234567")).toBeNull();
  expect(parsePtaxMicros("5.123456")).toBe(5123456);
  expect(parsePtaxMicros("1e3")).toBeNull();
  expect(toCents(1.005)).toBe(101);
  expect(toCents("1.234,555")).toBe(123456);
  expect(toCents(true)).toBeNull();
  expect(amountInput(9007199254740991)).toBe("90.071.992.547.409,91");
  expect(formatCents(-1)).toMatch(/-R\$\s0,01/);
});

it("bloqueia no motor uma distribuição exata que mistura tradings distintas", () => {
  const first = contract("1", 100);
  const other = contract("2", 50, "R$", "Cooperativa A", { trading: "Trading B" });
  const same = contract("3", 50, "R$", "Cooperativa A", { trading: "trading  A" });
  const missing = contract("4", 10, "R$", "Cooperativa A", { trading: "" });
  const accounts = makeAccounts([first, other, same, missing], []);
  expect(distribute(new Map([[first, null], [other, null]]), accounts, new Map(), 15000))
    .toMatchObject({ canConfirm: false, differenceCents: 0, issue: expect.stringMatching(/outra trading/) });
  expect(distribute(new Map([[first, null], [same, null]]), accounts, new Map(), 15000).canConfirm).toBe(true);
  expect(distribute(new Map([[missing, "10,00"]]), accounts, new Map(), 1000).issue).toMatch(/Trading ausente/);

  const repeatedAt = Array.from({ length: 2 }, (_, id) => ({
    id: String(id), key: String(id), label: "CLIFOR CONTR. VINCULADO", date: false, date1904: false,
  }));
  expect(makeAccounts([first], [], repeatedAt).get(first).issue).toMatch(/Trading ambígua/);
});

it("mantém o mesmo contrato pelo código da cooperativa e trata o mesmo número em outras cooperativas", () => {
  const original = contract("100", 100, "R$", "Cooperativa A", { code: "004" });
  const first = distribute(new Map([[original, null]]), makeAccounts([original], []), new Map(), 6000);
  const history = [payment(first.allocations)];
  const renamed = contract("100", 100, "R$", "Nova denominação", { code: 4 });
  const other = contract("100", 100, "R$", "Cooperativa B", { code: 5 });
  const accounts = makeAccounts([renamed, other], history);
  expect(accounts.get(renamed)).toMatchObject({ balance: 4000, paid: 6000, issue: null });
  expect(accounts.get(other)).toMatchObject({ balance: 10000, paid: 0, issue: null });
  expect(accounts.get(renamed).snapshot.key).toBe(first.allocations[0].contract.key);

  const changedCode = contract("100", 100, "R$", "Cooperativa A", { code: 5 });
  expect(makeAccounts([changedCode], history).get(changedCode).issue).toMatch(/ambígua/);
});

it("mantém o fallback inequívoco e bloqueia a troca de nome sem código ou possível duplicata", () => {
  const original = contract("100", 100);
  const first = distribute(new Map([[original, null]]), makeAccounts([original], []), new Map(), 6000);
  const history = [payment(first.allocations)];
  const unknown = contract("100", 100, "R$", "Cooperativa Renomeada");
  expect(makeAccounts([unknown], history).get(unknown).issue).toMatch(/ambígua/);
  expect(makeAccounts([original, unknown], history).get(unknown).balance).toBe(10000);
  const conflictingPeer = contract("100", 110);
  expect(makeAccounts([conflictingPeer, unknown], history).get(unknown).issue).toMatch(/ambígua/);

  const withCode = contract("100", 100, "R$", "Cooperativa A", { code: 4 });
  const accounts = makeAccounts([withCode], history);
  expect(accounts.get(withCode).balance).toBe(4000);
  const second = distribute(new Map([[withCode, null]]), accounts, new Map(), 1000);
  const renamed = contract("100", 100, "R$", "Cooperativa Renomeada", { code: 4 });
  expect(makeAccounts([renamed], [...history, payment(second.allocations)]).get(renamed).balance).toBe(3000);

  const codesMissingAndPresent = makeAccounts([original, withCode], history);
  expect(codesMissingAndPresent.get(original).issue).toMatch(/mais de uma vez/);
  expect(codesMissingAndPresent.get(withCode).issue).toMatch(/mais de uma vez/);
});

it("sinaliza mudança de agricultor, moeda, AJ, AS e AT na reimportação", () => {
  const original = contract("100", 100, "R$", "Cooperativa A", { code: 4, linked: "002", owner: "10" });
  const first = distribute(new Map([[original, null]]), makeAccounts([original], []), new Map(), 6000);
  const changed = contract("100", 200, "USD", "Cooperativa A", { code: 4, linked: "003", owner: "11", trading: "Trading B" });
  expect(makeAccounts([changed], [payment(first.allocations)]).get(changed)).toMatchObject({
    snapshot: null, balance: null, issue: expect.stringMatching(/identificação, moeda, valor AJ, vínculo comercial/),
  });
});

it("exige a mesma cooperativa na distribuição, mesmo quando a trading é a mesma", () => {
  const first = contract("1", 100, "R$", "Cooperativa A", { code: "004" });
  const renamed = contract("2", 50, "R$", "Cooperativa Renomeada", { code: 4 });
  const other = contract("3", 50, "R$", "Cooperativa A", { code: 5 });
  const byName = contract("4", 50, "R$", " cooperativa   renomeada ");
  const ambiguous = contract("5", 50, "R$", "Cooperativa A");
  const accounts = makeAccounts([first, renamed, other, byName, ambiguous], []);
  const reconcileWith = (second: Grl019Contrato) =>
    distribute(new Map([[first, null], [second, null]]), accounts, new Map(), 15000);

  expect(reconcileWith(other)).toMatchObject({
    canConfirm: false, differenceCents: 0, issue: expect.stringMatching(/outra cooperativa/),
  });
  expect(reconcileWith(renamed).canConfirm).toBe(true);
  expect(reconcileWith(byName).canConfirm).toBe(true);
  expect(reconcileWith(ambiguous).issue).toMatch(/Cooperativa ambígua/);

  const fallbackA = contract("6", 100, "R$", "Cooperativa sem código");
  const fallbackB = contract("7", 50, "R$", " Outra cooperativa ");
  const fallbackAlias = contract("8", 50, "R$", "  cooperativa  sem  código ");
  const uncoded = makeAccounts([fallbackA, fallbackB, fallbackAlias], []);
  const fallbackWith = (second: Grl019Contrato) =>
    distribute(new Map([[fallbackA, null], [second, null]]), uncoded, new Map(), 15000);
  expect(fallbackWith(fallbackB).issue).toMatch(/outra cooperativa/);
  expect(fallbackWith(fallbackAlias).canConfirm).toBe(true);
});

test("PTAX e valores editáveis no padrão brasileiro, sem arredondar a taxa", async () => {
  const { ptaxInput, normalizeAmountText, normalizePtaxText } = await import("@/lib/grl019/money");
  expect(ptaxInput(5432100)).toBe("5,4321");
  expect(ptaxInput(5123456)).toBe("5,123456");
  expect(normalizePtaxText("5.43215")).toBe("5,43215");
  expect(normalizeAmountText("125000")).toBe("125.000,00");
  expect(normalizeAmountText("abc")).toBe("abc");
});
