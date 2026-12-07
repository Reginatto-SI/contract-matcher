import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { SessionHistory } from "@/components/grl019/SessionHistory";
import { buildGrl019Excel } from "@/lib/grl019/export-xlsx";
import { formatCents } from "@/lib/grl019/money";
import type { Reconciliation } from "@/lib/grl019/session";
import { currentReport, demoCurrentImport, demoDate, demoHistory, demoSelection } from "./fixtures/grl019-export";

function openWorkbook(history: readonly Reconciliation[], ids: string[], current?: Parameters<typeof buildGrl019Excel>[3],
  bankStates?: Parameters<typeof buildGrl019Excel>[4]) {
  const { filename, bytes } = buildGrl019Excel(history, ids, demoDate, current, bankStates);
  return { filename, bytes, book: XLSX.read(bytes, { cellNF: true }) };
}

function lastRow(sheet: XLSX.WorkSheet) {
  return XLSX.utils.decode_range(sheet["!ref"]!).e.r + 1;
}

it("grava e lê uma única conciliação confirmada, com valores numéricos e identificadores de texto", () => {
  const history = structuredClone(demoHistory);
  history[0].allocations[0].contract.clientContract = "000543";
  const { filename, book, bytes } = openWorkbook(history, ["DEMO-001"]);
  expect(filename).toBe("GRL019-conciliacoes-2026-12-05.xlsx");
  expect(book.SheetNames).toEqual(["Resumo por agricultor", "Detalhamento dos contratos"]);
  const detail = book.Sheets[book.SheetNames[1]];
  expect(detail.B2).toMatchObject({ t: "n", z: "dd/mm/yyyy hh:mm" });
  const [headers, first, second] = XLSX.utils.sheet_to_json(detail, { header: 1, range: "A5:L7" });
  expect(headers).toEqual([
    "Cooperativa", "Trading / Cliente", "Agricultor", "Contrato MX", "Contrato vinculado", "Moeda",
    "Valor original negociado (AJ)", "PTAX utilizada", "Conciliado na moeda contratual", "Bruto conciliado (R$)",
    "Situação da conciliação", "Contrato cliente",
  ]);
  expect(first).not.toContain("DEMO-001");
  expect(second).not.toContain("DEMO-001");
  expect(detail.D6).toMatchObject({ t: "s", v: "0000123" });
  expect(detail.E6.v).toBe("0000981");
  expect(detail.G6).toMatchObject({ t: "n", v: 1500 });
  expect(detail.H6).toBeUndefined();
  expect(detail.H7).toMatchObject({ t: "n", v: 5.123456 });
  expect(detail.I7.v).toBe(demoHistory[0].allocations[1].units / 1_000_000);
  expect(detail.J7).toMatchObject({ t: "n", v: 256.17, z: "[$R$-416] #,##0.00" });
  expect(detail.K7.v).toBe("Confirmada");
  expect(detail.L6).toMatchObject({ t: "s", v: "000543" });
  expect(detail.L7).toBeUndefined();
  expect(detail[`J${lastRow(detail)}`].v).toBe(1256.17);

  const zip = XLSX.CFB ?? (XLSX as typeof XLSX & { default?: typeof XLSX }).default?.CFB;
  const archive = zip.read(new Uint8Array(bytes), { type: "array" });
  const xml = (name: string) => new TextDecoder().decode(zip.find(archive, name).content);
  expect(new Set(archive.FullPaths).size).toBe(archive.FullPaths.length);
  expect(xml("/xl/worksheets/sheet2.xml")).toContain('<pane ySplit="5" topLeftCell="A6"');
  expect(xml("/xl/worksheets/sheet2.xml")).toContain('<autoFilter ref="A5:AF7"/>');
  expect(xml("/xl/styles.xml")).toContain('fgColor rgb="FFDCE8F4"');
});

it("exporta o contrato cliente textual gravado na confirmação após recarregar o histórico", () => {
  const withReference = { ...demoHistory[0], allocations: demoHistory[0].allocations.map((allocation) => ({
    ...allocation, contract: { ...allocation.contract, clientContract: "000448", clientContractCarried: true },
  })) };
  const cleared = { ...withReference, id: "DEMO-VAZIO", allocations: withReference.allocations.map((allocation) => ({
    ...allocation, contract: { ...allocation.contract, clientContract: "", clientContractCarried: undefined },
  })) };
  const reloaded: Reconciliation[] = JSON.parse(JSON.stringify([withReference, cleared]));
  const { book } = openWorkbook(reloaded, [withReference.id, cleared.id], demoCurrentImport);
  const detail = book.Sheets[book.SheetNames[1]];
  expect(detail.L6).toMatchObject({ t: "s", v: "000448" });
  expect(detail.L8?.v ?? "").toBe("");
});

it("exporta datas e a fração volumétrica do snapshot com saldo financeiro zero", () => {
  const current = structuredClone(demoHistory[0]);
  const allocation = current.allocations[0];
  allocation.receivedOn = "2026-12-04";
  allocation.terms = { weightKg: "600", sackPrice: "100", product: "Milho", issuedOn: "2026-10-17",
    dueOn: "2026-12-15", erpPaidOn: "2026-12-06" };
  allocation.volume = { version: 1, kg: { numerator: "600", denominator: "1" },
    balanceKg: { numerator: "0", denominator: "1" }, issue: null };
  allocation.financialBalanceUnits = 0;
  const { book } = openWorkbook([current], [current.id]);
  const detail = book.Sheets[book.SheetNames[1]];
  expect(detail.M6.v).toBe("Milho");
  expect(detail.O6.v).toBe("17/10/2026");
  expect(detail.R6.v).toBe("04/12/2026");
  expect(detail.S6.t).toBe("n");
  expect(detail.U6).toMatchObject({ t: "n", v: 0.6, z: "0.000" });
  expect(detail.W6.v).toBe(10);
  expect(detail.Y6.v).toBe(0);
  expect(detail.R7.v).toBe("—");
  expect(detail.U7.v).toBe("Indisponível");
});

it("exporta o ajuste e sinaliza um saldo negativo histórico sem reescrever a parcela", () => {
  const payment = structuredClone(demoHistory[0]);
  const [legacy, adjusted] = payment.allocations;
  legacy.volume = { version: 1, kg: { numerator: "12501", denominator: "125" },
    balanceKg: { numerator: "-1", denominator: "125" }, issue: null };
  adjusted.volume = { version: 2, kg: { numerator: "100", denominator: "1" }, balanceKg: { numerator: "0", denominator: "1" },
    nominalKg: { numerator: "12501", denominator: "125" }, issue: null };
  const { book } = openWorkbook([payment], [payment.id]);
  const detail = book.Sheets[book.SheetNames[1]];
  expect(detail.V6.v).toBe("Indisponível");
  expect(detail.X6.v).toBe("Indisponível");
  expect(detail.Z6.v).toMatch(/revisão/);
  expect(detail.V7.v).toBe(0);
  expect(detail.Z7.v).toMatch(/arredondamento/);
  expect(legacy.volume.balanceKg?.numerator).toBe("-1");
});

it("consolida parcelas BRL e USD, preserva PTAX anteriores e separa cooperativas e tradings", () => {
  const before = structuredClone(demoHistory);
  const { book } = openWorkbook(demoHistory, [...demoSelection, "DEMO-001"]);
  const [summary, detail] = book.SheetNames.map((name) => book.Sheets[name]);
  const total = demoHistory.filter(({ reversedAt }) => !reversedAt).reduce((sum, item) => sum + item.receivedCents, 0);

  expect(summary.C6.v).toBe("Cód. CLIFOR 0007");
  expect(summary.D6.v).toBe(3); // Contratos distintos. As duas parcelas do USD contam no valor.
  expect(summary.C7.v).toBe("CÉLIA MARQUES (FICTÍCIA)");
  expect(summary.B8.v).toBe("Trading Horizonte (fictícia)");
  expect(summary.C8.v).toBe("Cód. CLIFOR 0007");
  expect(summary.C10.v).toBe("Subtotal");
  expect(summary.A13.v).toBe("Total geral");
  expect(detail.H7.v).toBe(5.123456);
  expect(detail.H8.v).toBe(4.987654);
  expect(Math.round(detail.I7.v * 1_000_000) + Math.round(detail.I8.v * 1_000_000)).toBe(200_000_000);
  expect(Math.round(summary.E13.v * 100)).toBe(total);
  expect(Math.round(detail[`J${lastRow(detail)}`].v * 100)).toBe(total);
  expect(XLSX.utils.sheet_to_json(detail, { header: 1 }).flat()).not.toContain("DEMO-ESTORNADA");
  expect(openWorkbook(demoHistory, demoSelection).book.Sheets[book.SheetNames[0]].E13.v).toBe(summary.E13.v);
  expect(demoHistory).toEqual(before);
});

it("separa nomes sem código e exporta textos com prefixos de fórmula sem executá-los", () => {
  const first = structuredClone(demoHistory[0]);
  first.allocations = [
    { ...first.allocations[0], contract: { ...first.allocations[0].contract, company: "=1+1", identity: '["","","ANA FICTÍCIA"]' } },
    { ...first.allocations[0], contract: { ...first.allocations[0].contract, key: "distinct", contract: "0000", company: "=1+1", identity: '["","","ANA FICTÍCIA"]' } },
  ];
  first.receivedCents = 200_000;
  const { book } = openWorkbook([first], [first.id]);
  const [summary, detail] = book.SheetNames.map((name) => book.Sheets[name]);
  expect(summary.C6.v).toBe("ANA FICTÍCIA");
  expect(summary.C7.v).toBe("ANA FICTÍCIA");
  expect(summary.D6.v).toBe(1);
  expect(summary.D7.v).toBe(1);
  expect(detail.A6).toMatchObject({ t: "s", v: "=1+1" });
  expect(detail.A6.f).toBeUndefined();
});

it("recusa estorno, registro ausente, totais divergentes ou precisão insuficiente", () => {
  expect(() => openWorkbook(demoHistory, ["DEMO-ESTORNADA"])).toThrow(/estornada/);
  expect(() => openWorkbook(demoHistory, ["desconhecido"])).toThrow(/histórico vigente/);
  const corrupt = structuredClone(demoHistory[0]);
  corrupt.receivedCents += 1;
  expect(() => openWorkbook([corrupt], [corrupt.id])).toThrow(/divergem/);
  const large = structuredClone(demoHistory[0]);
  large.allocations[0].contract.negotiatedCents = 1_000_000_000_000_000;
  expect(() => openWorkbook([large], [large.id])).toThrow(/precisão do Excel/);
});

it.each([
  { label: "individual", selection: ["DEMO-001"] }, { label: "consolidada", selection: demoSelection },
])("complementa somente o nome na exportação $label e preserva valores e snapshots", ({ selection }) => {
  const frozen = structuredClone(demoHistory);
  const before = openWorkbook(demoHistory, selection).book;
  const after = openWorkbook(demoHistory, selection, demoCurrentImport).book;
  const [summary, detail] = after.SheetNames.map((name) => after.Sheets[name]);
  expect(summary.C6.v).toBe("Marina Lima (fictícia) *");
  expect(detail.C6.v).toBe("Marina Lima (fictícia) *");
  for (const name of after.SheetNames) {
    const sheet = after.Sheets[name];
    const nameCell = /^C\d+$/;
    expect(sheet.A4.v).toBe("* Nome obtido do GRL019 vigente.");
    const withoutNames = (ws: XLSX.WorkSheet) => Object.entries(ws).filter(([cell]) => cell !== "A4" && !nameCell.test(cell));
    expect(withoutNames(sheet)).toEqual(withoutNames(before.Sheets[name]));
  }
  if (selection.length > 1) {
    expect(summary.C7.v).toBe("CÉLIA MARQUES (FICTÍCIA)");
    expect(detail.C11.v).toBe("CÉLIA MARQUES (FICTÍCIA)");
    expect(detail.C12.v).toBe("Cód. CLIFOR 0007");
    expect(detail.H7.v).toBe(5.123456);
    expect(detail.H8.v).toBe(4.987654);
  }
  expect(demoHistory).toEqual(frozen);
});

it.each([
  ["contrato ausente", {}],
  ["contrato MX divergente", { CONTRATO: "0000720" }],
  ["cooperativa distinta com o mesmo nome", { "COD.EMPRESA": "22" }],
  ["código CLIFOR divergente", { "COD.CLIFOR": "0017" }],
  ["CPF/CNPJ incompatível", { "CPF/CNPJ": "000.101.030-01" }],
])("usa a identificação histórica quando há %s", (scenario, fields) => {
  const contract = demoHistory[0].allocations[0].contract;
  const report = scenario === "contrato ausente" ? currentReport([]) : currentReport([{ contract, name: "Nome indevido", fields }]);
  const { book } = openWorkbook(demoHistory, ["DEMO-001"], report);
  const [summary, detail] = book.SheetNames.map((name) => book.Sheets[name]);
  expect(summary.C6.v).toBe("Cód. CLIFOR 0007");
  expect(detail.C6.v).toBe("Cód. CLIFOR 0007");
  expect(detail.A4).toBeUndefined();
});

it("usa CPF/CNPJ para confirmar a correspondência e reserva o documento ao agrupamento", () => {
  const payment = structuredClone(demoHistory[0]);
  const [first] = payment.allocations;
  first.contract.identity = '["","00010103001",""]';
  const report = currentReport([{ contract: first.contract, name: "Nome fictício", fields: { "CPF/CNPJ": "000.101.030-01" } }]);
  const { book } = openWorkbook([payment], [payment.id], report);
  const [summary, detail] = book.SheetNames.map((name) => book.Sheets[name]);
  expect(summary.C6.v).toBe("Nome fictício *");
  expect(detail.C6.v).toBe("Nome fictício *");
  expect(JSON.stringify(book.Sheets)).not.toMatch(/00010103001|CPF\/CNPJ/);
});

it("mantém homônimos separados e recusa linhas duplicadas para a mesma chave", () => {
  const payment = structuredClone(demoHistory[0]);
  const [first, second] = payment.allocations;
  second.contract.identity = '["0017","",""]';
  const name = "Nome homônimo fictício";
  const firstEntry = { contract: first.contract, name };
  const secondEntry = { contract: second.contract, name };
  const result = openWorkbook([payment], [payment.id], currentReport([firstEntry, secondEntry])).book;
  const summary = result.Sheets[result.SheetNames[0]];
  expect([summary.C6.v, summary.C7.v]).toEqual([`${name} *`, `${name} *`]);
  expect([summary.D6.v, summary.D7.v]).toEqual([1, 1]);
  const ambiguous = openWorkbook([payment], [payment.id], currentReport([firstEntry, firstEntry, secondEntry])).book;
  expect(ambiguous.Sheets[ambiguous.SheetNames[0]].C6.v).toBe("Cód. CLIFOR 0007");
  expect(ambiguous.Sheets[ambiguous.SheetNames[1]].C6.v).toBe("Cód. CLIFOR 0007");
});

it("prefere um nome do snapshot no resumo e mantém o código se o relatório divergir dentro do grupo", () => {
  const payment = structuredClone(demoHistory[0]);
  const [first, second] = payment.allocations;
  const report = currentReport([{ contract: first.contract, name: "Nome atual A" }, { contract: second.contract, name: "Nome atual B" }]);
  const summary = (record: Reconciliation) => {
    const { book } = openWorkbook([record], [record.id], report);
    return book.Sheets[book.SheetNames[0]];
  };
  expect(summary(payment).C6.v).toBe("Cód. CLIFOR 0007");
  second.contract.identity = '["0007","","NOME HISTÓRICO FICTÍCIO"]';
  expect(summary(payment).C6.v).toBe("NOME HISTÓRICO FICTÍCIO");
});

it("permite reexportar individualmente e em lote, com seleção e total apenas dos registros vigentes", () => {
  const onExport = vi.fn().mockResolvedValue(undefined);
  const onUndo = vi.fn().mockResolvedValue(undefined);
  const { rerender } = render(<SessionHistory history={demoHistory} onUndo={onUndo} onExport={onExport} />);
  fireEvent.click(screen.getByRole("button", { name: "Histórico (4)" }));
  const dialog = within(screen.getByRole("dialog", { name: "Histórico de conciliações" }));
  const selected = dialog.getAllByRole("checkbox");
  expect(selected).toHaveLength(4);
  expect(dialog.getAllByRole("button", { name: "Exportar Excel" })).toHaveLength(4);
  fireEvent.click(selected[0]);
  fireEvent.click(selected[1]);
  const total = demoHistory[2].receivedCents + demoHistory[3].receivedCents;
  expect(dialog.getByText(`2 conciliações selecionadas · ${formatCents(total).replace(/\s/g, " ")}`)).toBeVisible();
  fireEvent.click(dialog.getByRole("button", { name: "Exportar seleção" }));
  expect(onExport).toHaveBeenLastCalledWith(["DEMO-003", "DEMO-004"]);
  fireEvent.click(dialog.getAllByRole("button", { name: "Exportar Excel" })[0]);
  expect(onExport).toHaveBeenLastCalledWith(["DEMO-004"]);
  rerender(<SessionHistory history={demoHistory} onUndo={onUndo} onExport={onExport} disabled />);
  expect(dialog.getByRole("button", { name: "Exportar seleção" })).toBeDisabled();
  expect(dialog.getAllByRole("button", { name: "Exportar Excel" })[0]).toBeDisabled();
});

it("exporta cada baixa vinculada uma vez no extrato e mantém o vínculo em todas as parcelas após recarga", () => {
  const bank = {
    company: "Cooperativa Sintética", scope: "code:71", account: "•••• 3201", postedOn: "2026-12-02",
    memo: "Recebimento sintético", reference: "000917", fitid: "000002", cents: 500000,
  };
  const bankLink = { entryId: "credito-sintetico", origin: "ofx" as const, bank, linkedAt: "2026-12-05T12:00:00Z" };
  const first = { ...demoHistory[0], bankLink };
  const second = { ...first, id: "manual-vinculada", bankLink: { ...bankLink, origin: "manual" as const } };
  const reversed = { ...first, id: "estornada-vinculada", reversedAt: "2026-12-06T12:00:00Z" };
  const reloaded: Reconciliation[] = JSON.parse(JSON.stringify([first, second, reversed]));
  const ids = [first.id, second.id];
  const { book } = openWorkbook(reloaded, ids, undefined, {
    [bankLink.entryId]: { status: "partial", availableCents: 248766, blockedCents: null, reason: null },
  });
  const detail = book.Sheets["Detalhamento dos contratos"];
  expect([detail.AA6.v, detail.AA7.v, detail.AA8.v, detail.AA9.v]).toEqual(["Extrato OFX", "Extrato OFX", "Manual", "Manual"]);
  expect(detail.AD6).toMatchObject({ t: "s", v: "000002" });
  expect(detail.AE7.v).toBe(first.id);
  const bankSheet = book.Sheets["Extrato bancário conciliado"];
  expect(bankSheet.B6.v).toBe("•••• 3201");
  expect(bankSheet.E6).toMatchObject({ t: "s", v: "000917" });
  expect(bankSheet.G6.v).toBe(5000);
  expect(bankSheet.G7).toBeUndefined();
  expect(bankSheet.I6.v).toBe(2487.66);
  expect(bankSheet.H9.v).toBe(2512.34);
  expect(bankSheet.O6.v).toBe("Parcialmente conciliado");

  const flagged = openWorkbook(reloaded, ids, undefined, {
    [bankLink.entryId]: { status: "review", availableCents: null, blockedCents: 248766, reason: "FITID em conflito" },
  }).book;
  const flaggedSheet = flagged.Sheets["Extrato bancário conciliado"];
  expect(flaggedSheet.I6).toBeUndefined();
  expect(flaggedSheet.O6.v).toBe("Em revisão");
  expect(flaggedSheet.O7.v).toBe("Em revisão");
  expect(flaggedSheet.P6.v).toBe(2487.66);
  expect(flaggedSheet.Q6.v).toBe("FITID em conflito");
  expect(flaggedSheet.H9.v).toBe(2512.34);
  expect(flagged.Sheets["Resumo por agricultor"]).toEqual(book.Sheets["Resumo por agricultor"]);
  expect(flagged.Sheets["Detalhamento dos contratos"]).toEqual(detail);

  const unavailable = openWorkbook(reloaded, ids).book.Sheets["Extrato bancário conciliado"];
  expect(unavailable.I6).toBeUndefined();
  expect(unavailable.P6).toBeUndefined();
  expect(unavailable.O6.v).toBe("Situação indisponível");
});
