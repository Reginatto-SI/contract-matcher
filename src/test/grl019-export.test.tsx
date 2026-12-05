import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { SessionHistory } from "@/components/grl019/SessionHistory";
import { buildGrl019Excel } from "@/lib/grl019/export-xlsx";
import { formatCents } from "@/lib/grl019/money";
import type { Reconciliation } from "@/lib/grl019/session";
import { demoDate, demoHistory, demoSelection } from "./fixtures/grl019-export";

function openWorkbook(history: readonly Reconciliation[], ids: string[]) {
  const { filename, bytes } = buildGrl019Excel(history, ids, demoDate);
  return { filename, bytes, book: XLSX.read(bytes, { cellNF: true }) };
}

function lastRow(sheet: XLSX.WorkSheet) {
  return XLSX.utils.decode_range(sheet["!ref"]!).e.r + 1;
}

it("grava e lê uma única conciliação confirmada, com valores numéricos e identificadores de texto", () => {
  const { filename, book, bytes } = openWorkbook(demoHistory, ["DEMO-001"]);
  expect(filename).toBe("GRL019-conciliacoes-2026-12-05.xlsx");
  expect(book.SheetNames).toEqual(["Resumo por agricultor", "Detalhamento dos contratos"]);
  const detail = book.Sheets[book.SheetNames[1]];
  expect(detail.B6).toMatchObject({ t: "n", z: "dd/mm/yyyy hh:mm" });
  expect(detail.F6).toMatchObject({ t: "s", v: "0000123" });
  expect(detail.G6.v).toBe("0000981");
  expect(detail.I6).toMatchObject({ t: "n", v: 1500 });
  expect(detail.J6).toBeUndefined();
  expect(detail.J7).toMatchObject({ t: "n", v: 5.123456 });
  expect(detail.K7.v).toBe(demoHistory[0].allocations[1].units / 1_000_000);
  expect(detail.L7).toMatchObject({ t: "n", v: 256.17, z: "[$R$-416] #,##0.00" });
  expect(detail.M7.v).toBe("Confirmada");
  expect(detail[`L${lastRow(detail)}`].v).toBe(1256.17);

  const zip = XLSX.CFB ?? (XLSX as typeof XLSX & { default?: typeof XLSX }).default?.CFB;
  const archive = zip.read(new Uint8Array(bytes), { type: "array" });
  const xml = (name: string) => new TextDecoder().decode(zip.find(archive, name).content);
  expect(new Set(archive.FullPaths).size).toBe(archive.FullPaths.length);
  expect(xml("/xl/worksheets/sheet2.xml")).toContain('<pane ySplit="5" topLeftCell="A6"');
  expect(xml("/xl/worksheets/sheet2.xml")).toContain('<autoFilter ref="A5:M7"/>');
  expect(xml("/xl/styles.xml")).toContain('fgColor rgb="FFDCE8F4"');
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
  expect(detail.J7.v).toBe(5.123456);
  expect(detail.J8.v).toBe(4.987654);
  expect(Math.round(detail.K7.v * 1_000_000) + Math.round(detail.K8.v * 1_000_000)).toBe(200_000_000);
  expect(Math.round(summary.E13.v * 100)).toBe(total);
  expect(Math.round(detail[`L${lastRow(detail)}`].v * 100)).toBe(total);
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
  expect(detail.C6).toMatchObject({ t: "s", v: "=1+1" });
  expect(detail.C6.f).toBeUndefined();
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
