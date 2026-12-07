import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import Grl019 from "@/pages/Grl019";
import type { StoredImport } from "@/lib/grl019/history-store";
import { GRL019_LAYOUT } from "@/lib/grl019/layout";
import { readGrl019Report, type Grl019Report } from "@/lib/grl019/report";
import { makeAccounts, type Reconciliation } from "@/lib/grl019/session";
import { preferenceKey } from "@/lib/grl019/table-view";

// Servidor simulado em memória: o teste de frontend nunca chama o backend real.
const cloud = vi.hoisted(() => ({ history: [] as { id: string; reversedAt?: string | null }[], clock: 0, failNext: false, latest: null as StoredImport | null }));
const { verifyExport, downloadExcel } = vi.hoisted(() => ({
  verifyExport: vi.fn<(revision: string) => Promise<void>>(), downloadExcel: vi.fn(),
}));
vi.mock("@/lib/grl019/export-xlsx", () => ({ downloadGrl019Excel: downloadExcel }));
vi.mock("@/lib/grl019/ofx-store", async (original) => ({
  ...await original<typeof import("@/lib/grl019/ofx-store")>(),
  bankContext: async () => ({ accounts: [] }), listBankEntries: async () => ({ rows: [], total: 0 }),
}));
vi.mock("@/lib/grl019/history-store", () => ({
  cloudErrorMessage: () => "Falha simulada.",
  cloudNeedsReload: () => false,
  loadCloudData: async () => ({ rows: cloud.history.map((item) => ({ ...item })), latest: cloud.latest, shared: null, revision: "0" }),
  saveSharedPreferences: async () => undefined,
  saveImport: async (report: Grl019Report) => {
    const accounts = makeAccounts(report.contratos, cloud.history as Reconciliation[], report.columns);
    return { id: "test-import", report, importedAt: new Date(Date.UTC(2026, 0, 1)).toISOString(), revision: "1",
      keys: report.contratos.map((contract) => accounts.get(contract)?.snapshot?.key ?? null) };
  },
  sessionIsValid: async () => true,
  verifyExportRevision: verifyExport,
  confirmOnServer: async (payment: Omit<Reconciliation, "confirmedAt">, _id: string, _revision: string, receivedOn: string) => {
    if (cloud.failNext) { cloud.failNext = false; throw new Error("offline"); }
    const at = new Date(Date.UTC(2026, 0, 1, 0, 0, ++cloud.clock)).toISOString();
    const allocations = payment.allocations.map((item) => ({ ...item, receivedOn }));
    if (!cloud.history.some(({ id }) => id === payment.id)) cloud.history.push({ ...payment, allocations, confirmedAt: at } as never);
    return { confirmedAt: at, allocations, reversedAt: null, revision: String(cloud.clock + 1) };
  },
  reverseOnServer: async (id: string) => {
    const item = cloud.history.find((payment) => payment.id === id)!;
    item.reversedAt = new Date(Date.UTC(2026, 0, 2)).toISOString();
    return { reversedAt: item.reversedAt, revision: String(++cloud.clock + 1) };
  },
}));

const extraFields = ["DATA EMISSÃO", "DESC.ITEM", "CAMPO COMPLEMENTAR", "OBSERVAÇÃO ADICIONAL"];
const headers = [...GRL019_LAYOUT.requiredColumns, ...extraFields, ...Array.from({ length: 42 }, (_, index) => `CAMPO ${index + 17}`)];

function spreadsheet(name: string, sheetHeaders: string[], rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[], [], [], [], [], [], sheetHeaders, ...rows]), "Plan1");
  const bytes: ArrayBuffer = XLSX.write(book, { bookType: name.endsWith(".xls") ? "biff8" : "xlsx", type: "array" });
  return Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes });
}

function contract(number: string | number, value: number, extra = "", currency = "R$", date: number | string = 46000, product = "Milho", type = "RECEBIMENTO") {
  return [number, "Atendido", "001", "Agricultor de teste", "01234567890", "Cooperativa A", currency, type,
    value, "20", "Trading A", 0, date, product, extra, "Observação de teste"];
}

function openImport() {
  fireEvent.click(screen.getByRole("button", { name: "Importar GRL019" }));
  return screen.getByRole("dialog", { name: "Importar relatório GRL019" });
}

function submitImport(dialog: HTMLElement, file: File, drop = false) {
  const input = within(dialog).getByLabelText("Selecionar arquivo GRL019");
  if (drop) fireEvent.drop(input.closest("label")!, { dataTransfer: { files: [file] } });
  else fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(within(dialog).getByRole("button", { name: /^Importar$/ }));
}

async function renderModule() {
  const view = render(<RouterProvider router={createMemoryRouter([{ path: "/grl019", element: <Grl019 /> }], {
    initialEntries: ["/grl019"],
  })} />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Contratos" }), { button: 0, ctrlKey: false });
  await waitFor(() => expect(screen.getByRole("button", { name: "Importar GRL019" })).toBeEnabled());
  return view;
}

afterEach(() => { localStorage.clear(); cloud.history = []; cloud.latest = null; cloud.failNext = false; verifyExport.mockReset(); downloadExcel.mockClear(); });

it("importa 59 colunas, encontra o contrato cliente textual e abre seu detalhe", async () => {
  const updated = [headers[0], "CONTRATO CLIENTE", ...headers.slice(1)];
  const first = contract("100", 100, "", "R$", 46000);
  const second = contract("101", 100, "", "R$", 46000);
  const file = spreadsheet("sintetico.xlsx", updated, [
    [first[0], { t: "n", v: 729, z: "000000" }, ...first.slice(1)],
    [second[0], "", ...second.slice(1)],
  ]);
  const report = await readGrl019Report(file);
  expect(report.columns).toHaveLength(59);
  expect(report.contratos.map(({ contratoCliente }) => contratoCliente)).toEqual(["000729", ""]);
  expect(report.contratos[0].original["CONTRATO CLIENTE"]).toBe("000729");

  await renderModule();
  submitImport(await openImport(), file);
  const table = await screen.findByRole("table");
  expect(await within(table).findByText("000729")).toBeVisible();
  expect(within(table).getByRole("button", { name: "Cooperativa" })).toBeVisible();
  fireEvent.click(within(table).getByRole("button", { name: /Detalhes do contrato 100/ }));
  const detail = await screen.findByRole("dialog", { name: "Contrato MX 100" });
  expect(within(detail).getAllByText("000729")[0]).toBeVisible();
  fireEvent.click(within(detail).getByRole("button", { name: "Close" }));
  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "000729" } });
  expect(within(table).queryByRole("button", { name: /Detalhes do contrato 101/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: /Mais filtros/ }));
  fireEvent.change(screen.getByLabelText("Contrato cliente"), { target: { value: "000729" } });
  fireEvent.click(screen.getByRole("button", { name: /Aplicar filtros/ }));
  expect(within(table).queryByRole("button", { name: /Detalhes do contrato 101/ })).not.toBeInTheDocument();
});

it("consulta referências herdadas e pendências do cadastro recarregado", async () => {
  const report = await readGrl019Report(spreadsheet("legado.xlsx", headers, [
    contract("101", 100), contract("102", 100), contract("103", 100),
  ]));
  expect(report.contratos[0].contratoCliente).toBeUndefined();
  report.contratos[0].contratoCliente = "000448";
  report.contratos[0].contratoClienteHerdado = true;
  report.contratos[1].pendencia = {
    arquivo: "cooperativa-A.xlsx", importadoEm: "2026-12-07T12:00:00Z", motivo: "Trading vinculada ausente ou inválida.",
  };
  cloud.latest = { id: "legado", importedAt: "2026-12-07T12:00:00Z", report, keys: ["valid", null, "other"] };

  await renderModule();
  const table = await screen.findByRole("table");
  expect(within(table).getByText("000448")).toBeVisible();
  expect(within(table).getByRole("checkbox", { name: /^Selecionar contrato 102/ })).toBeDisabled();
  fireEvent.click(within(table).getByRole("button", { name: /^Detalhes do contrato 102/ }));
  const pending = await screen.findByRole("dialog", { name: "Contrato MX 102" });
  expect(within(pending).getByText(/Trading vinculada ausente/)).toBeVisible();
  fireEvent.click(within(pending).getByText("Identificação fiscal e origem"));
  expect(within(pending).getByText("cooperativa-A.xlsx")).toBeVisible();
  fireEvent.click(within(pending).getByRole("button", { name: "Close" }));

  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "000448" } });
  expect(within(table).queryByRole("button", { name: /^Detalhes do contrato 103/ })).not.toBeInTheDocument();
  fireEvent.click(within(table).getByRole("button", { name: /^Detalhes do contrato 101/ }));
  const detail = await screen.findByRole("dialog", { name: "Contrato MX 101" });
  expect(within(detail).getByText(/Referência anterior/)).toBeVisible();
  fireEvent.click(within(detail).getByRole("button", { name: "Close" }));

  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: /Mais filtros/ }));
  fireEvent.change(screen.getByLabelText("Contrato cliente"), { target: { value: "000448" } });
  fireEvent.click(screen.getByRole("button", { name: /Aplicar filtros/ }));
  expect(within(table).queryByRole("button", { name: /^Detalhes do contrato 103/ })).not.toBeInTheDocument();
});

it("prevê a tonelagem distribuída e envia a data bancária editada", async () => {
  const file = spreadsheet("volume.xlsx", [...headers, "PESO CONTRATADO", "PREÇO UNIT. S/ICMS"],
    [[...contract("600", 1000), ...Array(headers.length - contract("600", 1000).length).fill(null), 600, 100]]);
  await renderModule();
  submitImport(openImport(), file);
  const checkbox = await screen.findByRole("checkbox", { name: /^Selecionar contrato 600/ });
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "900,00" } });
  fireEvent.click(checkbox);
  expect(screen.getByText("0,540 t previstas")).toBeVisible();
  const field = screen.getByLabelText("Recebimento bancário");
  fireEvent.change(field, { target: { value: "" } });
  const confirm = screen.getByRole("button", { name: "Confirmar conciliação" });
  expect(confirm).toBeDisabled();
  fireEvent.change(field, { target: { value: "2026-12-04" } });
  fireEvent.click(confirm);
  await waitFor(() => expect(cloud.history[0]).toMatchObject({ allocations: [{ receivedOn: "2026-12-04" }] }));
  expect(screen.getByText("04/12/2026")).toBeVisible();
});

it("omite saldos não verificados e volta a calculá-los após regularizar e recarregar", async () => {
  const sheetHeaders = [...headers, "PESO CONTRATADO", "PREÇO UNIT. S/ICMS"];
  const row = (mx: string, company: string) => {
    const values = contract(mx, 1000);
    values[5] = company;
    return [...values, ...Array(headers.length - values.length).fill(null), 600, 100];
  };
  const report = await readGrl019Report(spreadsheet("cooperativas.xlsx", sheetHeaders, [
    row("777", "Cooperativa A"), row("777", "Cooperativa B"), row("778", "Cooperativa A"), row("779", "Cooperativa A"),
  ]));
  for (const [index, motivo] of [[0, "Contrato duplicado."], [2, "Conflito no cadastro financeiro."]] as const) {
    report.contratos[index].pendencia = { motivo, arquivo: "cooperativas.xlsx", importadoEm: "2026-12-07T12:00:00Z" };
  }
  cloud.latest = { id: "pendências", importedAt: "2026-12-07T12:00:00Z", report, keys: [null, "b777", "a778", null] };
  const view = await renderModule();
  const table = screen.getByRole("table");
  const balanceIndex = within(table).getAllByRole("columnheader").findIndex((cell) => /SALDO VOLUMÉTRICO/.test(cell.textContent ?? ""));
  const detailButton = (mx: string, company: string) => within(table).getByRole("button", { name: `Detalhes do contrato ${mx} · ${company}` });
  const balanceCell = (mx: string, company: string) =>
    within(detailButton(mx, company).closest("tr")!).getAllByRole("cell")[balanceIndex];
  expect(balanceCell("777", "Cooperativa A")).toHaveTextContent("—");
  expect(balanceCell("778", "Cooperativa A")).toHaveAttribute("title", expect.stringContaining("Identidade financeira pendente"));
  expect(balanceCell("779", "Cooperativa A")).toHaveTextContent("—");
  expect(balanceCell("777", "Cooperativa B")).toHaveTextContent("0,600");
  fireEvent.click(detailButton("777", "Cooperativa A"));
  const detail = await screen.findByRole("dialog", { name: "Contrato MX 777" });
  expect(within(detail).getByText("0,600 t", { exact: true })).toBeVisible();
  expect(within(detail).getByText(/Identidade financeira pendente/)).toBeVisible();
  fireEvent.click(within(detail).getByRole("button", { name: "Close" }));

  const file = spreadsheet("regularizado.xlsx", sheetHeaders, [row("777", "Cooperativa A"), row("777", "Cooperativa B")]);
  submitImport(openImport(), file);
  await waitFor(() => expect(balanceCell("777", "Cooperativa A")).toHaveTextContent("0,600"));
  view.unmount();
  cloud.latest = { ...cloud.latest, report: await readGrl019Report(file), keys: ["a777", "b777"] };
  await renderModule();
  const restored = await screen.findByRole("button", { name: "Detalhes do contrato 777 · Cooperativa A" });
  expect(within(restored.closest("tr")!).getByText("0,600", { exact: true })).toBeVisible();
});

it("mostra o ajuste de arredondamento no rascunho USD sem mudar os centavos", async () => {
  const values = contract("USD-100", 16.67, "", "US$");
  const file = spreadsheet("usd.xlsx", [...headers, "PESO CONTRATADO", "PREÇO UNIT. S/ICMS"],
    [[...values, ...Array(headers.length - values.length).fill(null), 100, 10]]);
  await renderModule();
  submitImport(openImport(), file);
  const checkbox = await screen.findByRole("checkbox", { name: /^Selecionar contrato USD-100/ });
  fireEvent.change(screen.getByLabelText("PTAX negociada (USD)"), { target: { value: "5,0000" } });
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "83,34" } });
  fireEvent.click(checkbox);
  expect(screen.getByText("0,100 t previstas (ajuste de arredondamento)")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  await waitFor(() => expect(cloud.history[0]).toMatchObject({ receivedCents: 8334,
    allocations: [{ brlCents: 8334, units: 16668000, ptaxMicros: 5000000 }] }));
});

it("preserva 58 cabeçalhos e os valores originais em XLS e XLSX", async () => {
  const original = [...headers.slice(0, -1), "CAMPO COMPLEMENTAR"];
  const row: unknown[] = contract("00027", 9876.123456789, "0012", "US$", 46001.5);
  row[57] = true;
  for (const ext of ["xls", "xlsx"]) {
    const report = await readGrl019Report(spreadsheet(`origem.${ext}`, original, [
      row,
      contract("00028", 14, "", "R$", 46000, "Milho", "EXPEDIÇÃO"),
    ]));
    expect(report.columns).toHaveLength(58);
    expect(report.columns.map(({ label }) => label)).toEqual(original);
    expect(report.expedicoes).toBe(1);
    expect(report.contratos).toHaveLength(1);
    const [candidate] = report.contratos;
    expect(candidate.original[report.columns[57].key]).toBe(true);
    expect(candidate.original["CAMPO COMPLEMENTAR"]).toBe("0012");
    expect(candidate.original["CONTRATO"]).toBe("00027");
    expect(candidate.original["DATA EMISSÃO"]).toBe(46001.5);
    expect(candidate.original["VALOR NEGOCIAÇÃO"]).toBeCloseTo(9876.123456789, 9);
    expect(candidate.valorNegociacaoCents).toBe(987612);
  }
});

it("filtra campos ocultos, ordena antes da paginação e preserva a análise se a reimportação falhar", async () => {
  await renderModule();
  expect(screen.getByText("Nenhum relatório importado")).toBeVisible();
  const dialog = openImport();
  const rows = Array.from({ length: 27 }, (_, index) =>
    contract(String(index + 1), 28 - index, index === 26 ? "registro-oculto" : "", index === 26 ? "US$" : "R$",
      index === 26 ? "03/01/2026" : 46000, index === 26 ? "Soja" : "Milho")
  );
  submitImport(dialog, spreadsheet("original.xlsx", headers, rows), true);
  await screen.findByRole("heading", { name: "original.xlsx" });
  const table = screen.getByRole("table");
  const firstContract = () => within(within(table).getAllByRole("row")[1]).getAllByRole("cell")[2];

  fireEvent.change(screen.getByLabelText("PTAX negociada (USD)"), { target: { value: "5,10" } });
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "10,20" } });
  expect(firstContract()).toHaveTextContent("27");
  expect(within(table).getByText("Valor exato")).toBeVisible();

  fireEvent.click(within(table).getByRole("button", { name: "VALOR NEGOCIAÇÃO" }));
  expect(firstContract()).toHaveTextContent("27");
  fireEvent.click(screen.getByRole("checkbox", { name: /^Selecionar contrato 27 / }));
  fireEvent.click(screen.getByRole("button", { name: "Próxima página" }));
  expect(firstContract()).toHaveTextContent("2");
  fireEvent.click(screen.getByRole("checkbox", { name: /^Selecionar contrato 2 / }));
  fireEvent.click(within(table).getByRole("button", { name: "VALOR NEGOCIAÇÃO" }));
  expect(firstContract()).toHaveTextContent(/^1$/);

  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "registro-oculto" } });
  expect(firstContract()).toHaveTextContent("27");
  expect(screen.getByText("1–1 de 1 contrato")).toBeVisible();
  const summary = screen.getByRole("region", { name: "Resumo da conciliação" });
  expect(within(summary).getByText("2", { exact: true })).toBeVisible();
  fireEvent.click(within(summary).getByRole("button", { name: "Ver selecionados" }));
  expect(screen.getByText("1–2 de 2 contratos")).toBeVisible();
  fireEvent.click(within(summary).getByRole("button", { name: "Voltar à pesquisa" }));
  expect(screen.getByText("1–1 de 1 contrato")).toBeVisible();
  fireEvent.click(within(summary).getByRole("button", { name: "Limpar seleção" }));
  expect(summary).not.toBeInTheDocument();
  expect(within(table).queryByRole("columnheader", { name: "Detalhes" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "" } });

  fireEvent.click(screen.getByRole("button", { name: "Mais filtros" }));
  const advanced = screen.getByRole("dialog", { name: "Filtros avançados" });
  fireEvent.click(within(advanced).getByRole("button", { name: /^Produto/ }));
  fireEvent.change(screen.getByLabelText("Pesquisar produto"), { target: { value: "soja" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Soja" }));
  fireEvent.keyDown(screen.getByLabelText("Pesquisar produto"), { key: "Escape" });
  fireEvent.keyDown(within(advanced).getByRole("tab", { name: "Financeiro" }), { key: "Enter" });
  fireEvent.change(within(advanced).getByLabelText("Moeda"), { target: { value: "USD" } });
  fireEvent.keyDown(within(advanced).getByRole("tab", { name: "Período" }), { key: "Enter" });
  const dateField = within(advanced).getByLabelText("Campo de data");
  const dateOption = within(dateField).getByRole<HTMLOptionElement>("option", { name: "DATA EMISSÃO" });
  fireEvent.change(dateField, { target: { value: dateOption.value } });
  fireEvent.change(within(advanced).getByLabelText("Data inicial"), { target: { value: "2026-01-03" } });
  fireEvent.change(within(advanced).getByLabelText("Data final"), { target: { value: "2026-01-03" } });
  fireEvent.click(within(advanced).getByRole("button", { name: "Aplicar filtros" }));
  expect(firstContract()).toHaveTextContent("27");
  expect(screen.getByText("1–1 de 1 contrato")).toBeVisible();

  const replacement = openImport();
  submitImport(replacement, spreadsheet("invalido.xlsx", ["OUTRO"], [["sem GRL019"]]));
  expect(await within(replacement).findByRole("alert")).toHaveTextContent(/colunas obrigatórias/);
  fireEvent.click(within(replacement).getByRole("button", { name: "Cancelar" }));
  expect(screen.getByRole("heading", { name: "original.xlsx" })).toBeVisible();
  expect(firstContract()).toHaveTextContent("27");
}, 15_000);

it("salva visibilidade, ordem e fixação sem armazenar dados do relatório e recupera preferências", async () => {
  const file = spreadsheet("origem.xlsx", headers, [contract("101", 123456.987, "conteudo-privado")]);
  const view = await renderModule();
  submitImport(openImport(), file);
  await screen.findByRole("heading", { name: "origem.xlsx" });
  fireEvent.click(screen.getByRole("button", { name: "Colunas" }));
  const columns = screen.getByRole("dialog", { name: "Colunas da tabela" });
  fireEvent.change(within(columns).getByLabelText("Pesquisar colunas"), { target: { value: "complementar" } });
  fireEvent.click(within(columns).getByRole("checkbox", { name: "CAMPO COMPLEMENTAR" }));
  fireEvent.click(within(columns).getByRole("button", { name: "Mover CAMPO COMPLEMENTAR para antes" }));
  fireEvent.click(within(columns).getByRole("button", { name: "Fixar CAMPO COMPLEMENTAR à esquerda" }));
  fireEvent.click(within(columns).getByRole("button", { name: "Salvar preferências" }));

  const raw = localStorage.getItem(preferenceKey)!;
  expect(raw).not.toMatch(/conteudo-privado|123456|origem\.xlsx|01234567890/);
  const stored = JSON.parse(raw) as { id: string; visible: boolean; pinned: boolean }[];
  expect(stored.find(({ id }) => id.includes("CAMPO COMPLEMENTAR"))).toMatchObject({ visible: true, pinned: true });
  expect(stored.findIndex(({ id }) => id.includes("CAMPO COMPLEMENTAR")))
    .toBeLessThan(stored.findIndex(({ id }) => id.includes("DESC.ITEM")));
  view.unmount();

  await renderModule();
  submitImport(openImport(), spreadsheet("outro.xls", [...headers.slice(0, 16), "COLUNA NOVA"], [contract("102", 1, "novo-valor")]));
  await screen.findByRole("heading", { name: "outro.xls" });
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("columnheader")[1]).toHaveTextContent("CAMPO COMPLEMENTAR");
  expect(within(table).getByText("novo-valor")).toBeVisible();
  expect(within(table).queryByText("conteudo-privado")).not.toBeInTheDocument();
}, 15_000);

it("registra distribuição mista, preserva PTAX histórica e desfaz com confirmação", async () => {
  await renderModule();
  const brl = [...contract(21985, 100), "004"];
  const usd = [...contract("00027", 50, "", "US$"), "004"];
  const codedHeaders = [...headers.slice(0, 16), "COD.EMPRESA"];
  brl[9] = 10320;
  submitImport(openImport(), spreadsheet("conciliacao.xlsx", codedHeaders, [brl, usd]));
  await screen.findByRole("heading", { name: "conciliacao.xlsx" });
  const table = screen.getByRole("table");
  const row = (id: string) => within(screen.getByRole("checkbox", { name: new RegExp(`^Selecionar contrato ${id} `) }).closest("tr")!);
  const selected = (id: string) => fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^Selecionar contrato ${id} `) }));
  const reference = screen.getByLabelText("Valor recebido (R$)");
  const confirm = () => screen.getByRole("button", { name: "Confirmar conciliação" });

  expect(within(table).getByText("21985", { exact: true })).toBeVisible();
  expect(within(table).getByText("10320", { exact: true })).toBeVisible();
  expect(within(table).getByText("00027", { exact: true })).toBeVisible();
  expect(within(table).queryByText("21.985", { exact: true })).not.toBeInTheDocument();
  expect(row("21985").queryByRole("textbox", { name: /PTAX do contrato/ })).not.toBeInTheDocument();
  expect(row("00027").getAllByText(/^US\$\s50,00$/)).toHaveLength(2);

  fireEvent.change(reference, { target: { value: "125,00" } });
  fireEvent.change(screen.getByLabelText("PTAX negociada (USD)"), { target: { value: "5,00" } });
  selected("21985");
  selected("00027");
  const amountBrl = row("21985").getByRole("textbox", { name: /Valor a conciliar/ });
  expect(amountBrl).toHaveValue("100,00");
  expect(row("00027").getByRole("textbox", { name: /Valor a conciliar/ })).toHaveValue("25,00");
  fireEvent.change(amountBrl, { target: { value: "60,00" } });
  expect(row("00027").getByRole("textbox", { name: /Valor a conciliar/ })).toHaveValue("65,00");
  fireEvent.change(row("00027").getByRole("textbox", { name: /Valor a conciliar/ }), { target: { value: "64,99" } });
  expect(confirm()).toBeDisabled();
  fireEvent.change(row("00027").getByRole("textbox", { name: /Valor a conciliar/ }), { target: { value: "65,00" } });
  expect(row("21985").getByText("Parcial prevista")).toBeVisible();
  expect(confirm()).toBeEnabled();
  const button = confirm();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(screen.getByRole("button", { name: "Salvando…" })).toBeDisabled();
  await waitFor(() => expect(reference).toHaveValue(""));
  expect(cloud.history).toHaveLength(1);
  expect(row("21985").getByText("Parcial no módulo")).toBeVisible();
  expect(row("00027").getByText("Parcial no módulo")).toBeVisible();
  expect(screen.getByRole("button", { name: "Histórico (1)" })).toBeVisible();

  verifyExport.mockRejectedValueOnce(new Error("grl019_export_unverified"));
  fireEvent.click(screen.getByRole("button", { name: "Exportar Excel" }));
  await waitFor(() => expect(verifyExport).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole("button", { name: "Exportar Excel" })).toBeEnabled());
  expect(downloadExcel).not.toHaveBeenCalled();
  verifyExport.mockResolvedValueOnce(undefined);
  fireEvent.click(screen.getByRole("button", { name: "Exportar Excel" }));
  await waitFor(() => expect(downloadExcel).toHaveBeenCalledWith(expect.any(Array), [cloud.history[0].id],
    expect.objectContaining({ id: "test-import", report: expect.objectContaining({ contratos: expect.any(Array) }) }), undefined));
  expect(verifyExport).toHaveBeenLastCalledWith(String(cloud.clock + 1), []);

  const renamed = [brl, usd].map((source) => source.map((value, index) => index === 5 ? "Cooperativa Renomeada" : value));
  submitImport(openImport(), spreadsheet("reimportado.xlsx", codedHeaders, renamed));
  await screen.findByRole("heading", { name: "reimportado.xlsx" });
  expect(screen.getByRole("button", { name: "Histórico (1)" })).toBeVisible();

  fireEvent.change(reference, { target: { value: "40,00" } });
  expect(within(table).getAllByRole("row")[1]).toHaveTextContent("21985");
  expect(row("21985").getByText("Valor exato")).toBeVisible();
  expect(row("21985").getByText(/^R\$\s100,00$/)).toBeVisible();
  expect(row("21985").getAllByText(/^R\$\s40,00$/)).toHaveLength(2);
  expect(screen.getByText("Valor exato", { selector: "dt" }).nextElementSibling).toHaveTextContent("1");

  fireEvent.change(reference, { target: { value: "166,50" } });
  selected("00027");
  expect(confirm()).toBeDisabled();
  fireEvent.change(row("00027").getByRole("textbox", { name: /PTAX do contrato/ }), { target: { value: "4,50" } });
  expect(row("00027").getByRole("textbox", { name: /Valor a conciliar/ })).toHaveValue("166,50");
  expect(row("00027").getByText(/^R\$\s166,50$/)).toBeVisible();
  expect(screen.getByText("Valor exato", { selector: "dt" }).nextElementSibling).toHaveTextContent("1");
  expect(confirm()).toBeEnabled();
  fireEvent.click(confirm());
  expect(await row("00027").findByText("Integral no módulo")).toBeVisible();
  expect(screen.getByText("Contratos candidatos", { selector: "dt" }).nextElementSibling).toHaveTextContent("1");
  expect(within(table).getAllByRole("row")).toHaveLength(3);

  fireEvent.click(screen.getByRole("button", { name: "Histórico (2)" }));
  const history = screen.getByRole("dialog", { name: "Histórico de conciliações" });
  expect(within(history).getByText(/PTAX 5,0000/)).toBeVisible();
  expect(within(history).getByText(/PTAX 4,5000/)).toBeVisible();
  const undoLatest = within(history).getAllByRole("button", { name: "Estornar" })[0];
  fireEvent.click(undoLatest);
  let undo = screen.getByRole("alertdialog", { name: "Estornar conciliação?" });
  fireEvent.click(within(undo).getByRole("button", { name: "Cancelar" }));
  expect(within(history).getByText(/PTAX 4,5000/)).toBeVisible();
  fireEvent.click(undoLatest);
  undo = screen.getByRole("alertdialog", { name: "Estornar conciliação?" });
  fireEvent.click(within(undo).getByRole("button", { name: "Estornar conciliação" }));
  expect(await within(history).findByText(/^Estornada em/)).toBeVisible();
  expect(within(history).getByText(/PTAX 4,5000/)).toBeVisible();
  expect(within(history).getAllByRole("button", { name: "Estornar" })).toHaveLength(1);
  fireEvent.keyDown(history, { key: "Escape" });
  expect(row("00027").getByText("Parcial no módulo")).toBeVisible();
  expect(row("00027").getByText(/^US\$\s37,00$/)).toBeVisible();
  expect(localStorage.length).toBe(0);
}, 15_000);

it("mantém zeros à esquerda do formato original do Excel sem alterar o valor da célula", async () => {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([[], [], [], [], [], [], headers, contract(27, 10)]);
  sheet.A8.z = "00000";
  XLSX.utils.book_append_sheet(book, sheet, "Plan1");
  const bytes: ArrayBuffer = XLSX.write(book, { bookType: "xlsx", type: "array" });
  const file = Object.assign(new File([bytes], "ids.xlsx"), { arrayBuffer: async () => bytes });
  const report = await readGrl019Report(file);
  expect(report.contratos[0]).toMatchObject({ contrato: "00027", original: { CONTRATO: 27 } });
});

it("mantém o contexto da primeira trading durante a pesquisa e libera ao limpar ou confirmar", async () => {
  await renderModule();
  const first = contract("101", 30);
  const second = contract("102", 20);
  const missing = contract("103", 10);
  second[10] = "Trading B";
  missing[10] = "";
  submitImport(openImport(), spreadsheet("tradings.xlsx", headers, [first, second, missing]));
  await screen.findByRole("heading", { name: "tradings.xlsx" });
  const checkbox = (id: string) => screen.getByRole("checkbox", { name: new RegExp(`^Selecionar contrato ${id} `) });
  expect(checkbox("103")).toBeDisabled();
  expect(screen.getByText("Trading ausente")).toBeVisible();

  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "50,00" } });
  fireEvent.click(checkbox("101"));
  expect(screen.getByText("Trading A", { selector: "strong" })).toBeVisible();
  const search = screen.getByLabelText("Pesquisa global");
  fireEvent.change(search, { target: { value: "Trading B" } });
  expect(screen.getByText("Outra trading")).toBeVisible();
  expect(checkbox("102")).toBeDisabled();
  fireEvent.click(checkbox("102"));
  expect(screen.getByRole("button", { name: "Confirmar conciliação" })).toBeDisabled();

  fireEvent.change(search, { target: { value: "" } });
  expect(checkbox("101")).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Limpar seleção" }));
  expect(checkbox("102")).toBeEnabled();

  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "20,00" } });
  fireEvent.click(checkbox("102"));
  expect(checkbox("101")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  await waitFor(() => expect(checkbox("101")).toBeEnabled());
}, 15_000);

it("restringe a seleção à primeira cooperativa dentro da mesma trading e libera nas próximas operações", async () => {
  await renderModule();
  const first = [...contract(101, 30), "004"];
  const alias = [...contract(102, 10), 4];
  alias[5] = "Cooperativa Renomeada";
  const other = [...contract(103, 20), 5];
  other[5] = "Cooperativa B";
  const codedHeaders = [...headers.slice(0, 16), "COD.EMPRESA"];
  submitImport(openImport(), spreadsheet("cooperativas.xlsx", codedHeaders, [first, alias, other]));
  await screen.findByRole("heading", { name: "cooperativas.xlsx" });

  const checkbox = (id: number) => screen.getByRole("checkbox", { name: new RegExp(`^Selecionar contrato ${id} `) });
  const search = screen.getByLabelText("Pesquisa global");
  fireEvent.click(checkbox(101));
  expect(checkbox(102)).toBeEnabled();
  expect(checkbox(103)).toBeDisabled();

  fireEvent.change(search, { target: { value: "Cooperativa B" } });
  expect(checkbox(103)).toBeDisabled();
  expect(screen.getByText("Outra cooperativa")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Limpar seleção" }));
  expect(checkbox(103)).toBeEnabled();

  fireEvent.change(search, { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "40,00" } });
  fireEvent.click(checkbox(101));
  fireEvent.click(checkbox(102));
  expect(checkbox(103)).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  expect(await screen.findByRole("button", { name: "Histórico (1)" })).toBeVisible();
  expect(checkbox(103)).toBeEnabled();
}, 15_000);

it("preserva valor e seleção quando a gravação da conciliação falha", async () => {
  await renderModule();
  submitImport(openImport(), spreadsheet("falha.xlsx", headers, [contract("201", 50)]));
  await screen.findByRole("heading", { name: "falha.xlsx" });
  const reference = screen.getByLabelText("Valor recebido (R$)");
  fireEvent.change(reference, { target: { value: "50" } });
  fireEvent.blur(reference);
  expect(reference).toHaveValue("50,00");
  const box = screen.getByRole("checkbox", { name: /^Selecionar contrato 201 / });
  fireEvent.click(box);
  cloud.failNext = true;
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  expect(await screen.findByRole("button", { name: "Confirmar conciliação" })).toBeEnabled();
  expect(reference).toHaveValue("50,00");
  expect(box).toBeChecked();
  expect(cloud.history).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  await waitFor(() => expect(reference).toHaveValue(""));
  expect(cloud.history).toHaveLength(1);
}, 15_000);

it("filtra vários cadastros de trading sem alterar o contexto financeiro da seleção", async () => {
  await renderModule();
  const rows = [contract("301", 30), contract("302", 20), contract("303", 10), contract("304", 15)];
  rows[0][10] = "2003 - CARGILL AGRICOLA SA";
  rows[1][10] = "43397 - CARGILL AGRICOLA SA";
  rows[2][10] = "6000 - OUTRA TRADING";
  rows[3][10] = "2003 - CARGILL AGRICOLA SA";
  submitImport(openImport(), spreadsheet("multi-tradings.xlsx", headers, rows));
  await screen.findByRole("heading", { name: "multi-tradings.xlsx" });
  const filters = within(screen.getByRole("region", { name: "Filtros de contratos" }));
  const trigger = filters.getByRole("button", { name: /Trading \/ Armazém vinculado/ });
  const checkbox = (id: string) => screen.getByRole("checkbox", { name: new RegExp(`^Selecionar contrato ${id} `) });
  const candidates = () => screen.getByText("Contratos candidatos", { selector: "dt" }).nextElementSibling;
  expect(candidates()).toHaveTextContent("4");
  fireEvent.click(trigger);
  const search = screen.getByLabelText("Pesquisar trading / armazém vinculado");
  fireEvent.change(search, { target: { value: "cargill" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "2003 - CARGILL AGRICOLA SA" }));
  expect(checkbox("301")).toBeVisible();
  expect(checkbox("304")).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: /^Selecionar contrato 302 / })).not.toBeInTheDocument();
  expect(candidates()).toHaveTextContent("2");
  fireEvent.click(screen.getByRole("button", { name: "Selecionar todos os resultados" }));
  expect(trigger).toHaveTextContent("2 selecionados");
  expect(checkbox("302")).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: /^Selecionar contrato 303 / })).not.toBeInTheDocument();
  expect(candidates()).toHaveTextContent("3");
  fireEvent.change(search, { target: { value: "outra" } });
  fireEvent.click(screen.getByRole("button", { name: "Selecionar todos os resultados" }));
  expect(candidates()).toHaveTextContent("4");
  fireEvent.click(screen.getByRole("button", { name: "Desmarcar todos os resultados" }));
  expect(candidates()).toHaveTextContent("3");
  fireEvent.keyDown(search, { key: "Escape" });
  await waitFor(() => expect(screen.queryByLabelText("Pesquisar trading / armazém vinculado")).not.toBeInTheDocument());

  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "45,00" } });
  fireEvent.click(checkbox("301"));
  expect(checkbox("302")).toBeDisabled();
  expect(checkbox("304")).toBeEnabled();
  fireEvent.click(checkbox("304"));
  expect(screen.getByRole("button", { name: "Confirmar conciliação" })).toBeEnabled();

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: "Limpar filtro" }));
  expect(trigger).toHaveTextContent("Todas");
  expect(checkbox("301")).toBeChecked();
  expect(checkbox("304")).toBeChecked();
  expect(checkbox("303")).toBeDisabled();
  fireEvent.keyDown(screen.getByLabelText("Pesquisar trading / armazém vinculado"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByLabelText("Pesquisar trading / armazém vinculado")).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "Limpar seleção" }));
  expect(checkbox("303")).toBeEnabled();
  expect(candidates()).toHaveTextContent("4");
  expect(cloud.history).toHaveLength(0);
}, 15_000);

it("aplica a máscara do valor recebido durante a digitação sem mudar reais para centavos", async () => {
  await renderModule();
  submitImport(openImport(), spreadsheet("mascara.xlsx", headers, [contract("401", 1980000.5)]));
  await screen.findByRole("heading", { name: "mascara.xlsx" });
  const input = screen.getByLabelText("Valor recebido (R$)") as HTMLInputElement;
  const step = (raw: string, formatted: string) => {
    fireEvent.change(input, { target: { value: raw } });
    expect(input).toHaveValue(formatted);
  };
  step("1980", "1.980");
  step("1.9800", "19.800");
  step("19.8000", "198.000");
  step("198.0000", "1.980.000");
  step("1.980.000,", "1.980.000,");
  step("1.980.000,5", "1.980.000,5");
  expect(screen.getByText("Valor exato", { selector: "dt" }).nextElementSibling).toHaveTextContent("1");
  fireEvent.blur(input);
  expect(input).toHaveValue("1.980.000,50");
  step("1.980.000,501", "1.980.000,501");
  expect(input).toHaveAttribute("aria-invalid", "true");
  input.select();
  fireEvent.paste(input, { clipboardData: { getData: () => "R$ 1.980.000,50" } });
  expect(input).toHaveValue("1.980.000,50");
  expect(input).toHaveAttribute("aria-invalid", "false");
  input.select();
  fireEvent.paste(input, { clipboardData: { getData: () => "1.23,45" } });
  expect(input).toHaveAttribute("aria-invalid", "true");
  step("", "");
  step("1000", "1.000");
  fireEvent.blur(input);
  expect(input).toHaveValue("1.000,00");
  step("", "");
  step("12", "12");
  step("12.", "12,");
  step("12,3", "12,3");
  fireEvent.blur(input);
  expect(input).toHaveValue("12,30");
  step("", "");
  step("1.23,45", "1.23,45");
  expect(input).toHaveAttribute("aria-invalid", "true");
  step("1.23,4", "1.23,4");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(cloud.history).toHaveLength(0);
}, 15_000);

it("combina filtros exatos, diferencia homônimos e limpa a pesquisa mantendo o recebimento e a seleção", async () => {
  await renderModule();
  const filterHeaders = [...headers, "COD.EMPRESA", "ANO SAFRA"];
  const makeRow = (id: string, code: string, trading: string, product: string, season: string, amount = 1500) => {
    const row = contract(id, amount, "", "R$", 46000, product);
    row[2] = code;
    row[3] = "Ana Costa fictícia";
    row[10] = trading;
    row[headers.length] = "021";
    row[headers.length + 1] = season;
    return row;
  };
  const rows = [
    makeRow("00021", "0001", "100 - Armazém Modelo", "Milho", "2026", 2000),
    makeRow("00022", "0002", "101 - Armazém Modelo", "Milho", "2026"),
    makeRow("00023", "0001", "100 - Armazém Modelo", "Soja", "2025"),
    makeRow("00024", "0002", "300 - Armazém Externo", "Milho", "2026"),
  ];
  submitImport(openImport(), spreadsheet("filtros-exatos.xlsx", filterHeaders, rows));
  await screen.findByRole("heading", { name: "filtros-exatos.xlsx" });

  const table = screen.getByRole("table");
  const candidates = () => screen.getByText("Contratos candidatos", { selector: "dt" }).nextElementSibling;
  const row = (id: string) => within(table).getByRole("row", { name: new RegExp(id) });
  expect(within(table).getByRole("button", { name: "Trading / Armazém vinculado" }))
    .toHaveAttribute("title", "Cabeçalho no GRL019: CLIFOR CONTR. VINCULADO");

  const filters = within(screen.getByRole("region", { name: "Filtros de contratos" }));
  fireEvent.click(filters.getByRole("button", { name: /^Trading \/ Armazém vinculado/ }));
  const tradingSearch = screen.getByLabelText("Pesquisar trading / armazém vinculado");
  fireEvent.change(tradingSearch, { target: { value: "modelo" } });
  fireEvent.click(screen.getByRole("button", { name: "Selecionar todos os resultados" }));
  expect(candidates()).toHaveTextContent("3");
  fireEvent.keyDown(tradingSearch, { key: "Escape" });

  const farmerButton = screen.getByRole("button", { name: /^Agricultor \/ Razão social/ });
  fireEvent.click(farmerButton);
  const farmerSearch = screen.getByLabelText("Pesquisar agricultor / razão social");
  fireEvent.change(farmerSearch, { target: { value: "0002" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Ana Costa fictícia.*CLIFOR 0002/ }));
  expect(candidates()).toHaveTextContent("1");
  expect(farmerButton).toHaveTextContent("CLIFOR 0002");
  expect(row("00022")).toBeVisible();
  fireEvent.change(farmerSearch, { target: { value: "Ana Costa" } });
  expect(screen.getAllByRole("checkbox", { name: /Ana Costa fictícia/ })).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Selecionar todos os resultados" }));
  expect(candidates()).toHaveTextContent("3");
  expect(farmerButton).toHaveTextContent("2 selecionados");
  fireEvent.keyDown(farmerSearch, { key: "Escape" });

  fireEvent.click(screen.getByRole("button", { name: "Mais filtros" }));
  const modal = () => within(screen.getByRole("dialog", { name: "Filtros avançados" }));
  const tab = (name: string) => fireEvent.keyDown(modal().getByRole("tab", { name }), { key: "Enter" });
  fireEvent.change(modal().getByLabelText("Contrato MX"), { target: { value: "0002" } });
  fireEvent.click(modal().getByRole("button", { name: /^Produto/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Milho" }));
  fireEvent.keyDown(screen.getByLabelText("Pesquisar produto"), { key: "Escape" });
  tab("Financeiro");
  fireEvent.change(modal().getByLabelText("Valor negociado mínimo"), { target: { value: "-2000,20" } });
  expect(modal().getByLabelText("Valor negociado mínimo")).toHaveValue("-2.000,20");
  fireEvent.change(modal().getByLabelText("Valor negociado mínimo"), { target: { value: "1200,00" } });
  expect(modal().getByLabelText("Valor negociado mínimo")).toHaveValue("1.200,00");
  tab("Contratos");
  expect(modal().getByLabelText("Contrato MX")).toHaveValue("0002");
  expect(modal().getByRole("button", { name: /^Produto/ })).toHaveTextContent("Milho");
  fireEvent.click(modal().getByRole("button", { name: "Aplicar filtros" }));
  expect(candidates()).toHaveTextContent("2");

  fireEvent.click(screen.getByRole("button", { name: "Mais filtros (3)" }));
  fireEvent.click(modal().getByRole("button", { name: "Limpar filtros" }));
  fireEvent.click(modal().getByRole("button", { name: "Cancelar" }));
  expect(screen.getByRole("button", { name: "Mais filtros (3)" })).toBeVisible();
  expect(candidates()).toHaveTextContent("2");

  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "1500,00" } });
  fireEvent.change(screen.getByLabelText("PTAX negociada (USD)"), { target: { value: "5,20" } });
  fireEvent.click(within(row("00022")).getByRole("checkbox"));
  fireEvent.change(within(row("00022")).getByRole("textbox", { name: /Valor a conciliar/ }), { target: { value: "800,00" } });
  fireEvent.click(screen.getByRole("button", { name: "Remover filtro de Produto" }));
  expect(screen.getByRole("button", { name: "Mais filtros (2)" })).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
  expect(screen.queryByRole("list", { name: "Filtros ativos" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Valor recebido (R$)")).toHaveValue("1.500,00");
  expect(screen.getByLabelText("PTAX negociada (USD)")).toHaveValue("5,20");
  expect(within(row("00022")).getByRole("checkbox")).toBeChecked();
  expect(within(row("00022")).getByRole("textbox", { name: /Valor a conciliar/ })).toHaveValue("800,00");

  fireEvent.click(farmerButton);
  fireEvent.click(screen.getByRole("checkbox", { name: /Ana Costa fictícia.*CLIFOR 0001/ }));
  fireEvent.keyDown(screen.getByLabelText("Pesquisar agricultor / razão social"), { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Ver selecionados" }));
  expect(row("00022")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Voltar à pesquisa" }));

  const replacement = makeRow("00025", "0003", "400 - Nova trading", "Trigo", "2027");
  replacement[3] = "Bruno fictício";
  submitImport(openImport(), spreadsheet("substituto-filtros.xlsx", filterHeaders, [replacement]));
  await screen.findByRole("heading", { name: "substituto-filtros.xlsx" });
  expect(screen.queryByRole("list", { name: "Filtros ativos" })).not.toBeInTheDocument();
  expect(row("00025")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Resumo da conciliação" })).not.toBeInTheDocument();
}, 20_000);

it("atualiza os quatro KPIs sobre a busca filtrada, inclusive quando a coluna da pesquisa está oculta", async () => {
  await renderModule();
  const linked = contract("771", 100, "Padrão local");
  const usd = contract("772", 10, "Filtro interno fictício", "USD");
  const unlinked = contract("773", 600, "Sem vínculo");
  unlinked[10] = "";
  submitImport(openImport(), spreadsheet("indicadores.xlsx", headers, [linked, usd, unlinked]));
  await screen.findByRole("heading", { name: "indicadores.xlsx" });
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "100,00" } });
  const metrics = () => ["Contratos candidatos", "Valor exato", "Sem vínculo", "USD sem PTAX"]
    .map((label) => screen.getByText(label, { selector: "dt", exact: true }).nextElementSibling?.textContent);
  expect(metrics()).toEqual(["2", "1", "1", "1"]);
  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "Filtro interno fictício" } });
  expect(metrics()).toEqual(["1", "0", "0", "1"]);
  fireEvent.click(screen.getByRole("button", { name: "Remover filtro de Pesquisa global" }));
  expect(metrics()).toEqual(["2", "1", "1", "1"]);
});

it.each([58, 59])("extrai só a projeção comercial das expedições do layout de %i colunas", async (count) => {
  const withCode = [...headers.slice(0, -1), "COD.EMPRESA"];
  const layout = count === 59 ? [withCode[0], "CONTRATO CLIENTE", ...withCode.slice(1)] : withCode;
  const row = (changes: Record<string, unknown>) => layout.map((column) => changes[column] ?? null);
  const file = spreadsheet("projecao-sintetica.xlsx", layout, [
    row({ CONTRATO: "00001", "TP FATURAMENTO": "RECEBIMENTO", "CONTRATO CLIENTE": "00190",
      "CPF/CNPJ": "000.000.001-91", "CONTRATO VINCULADO": "00010", "VALOR NEGOCIAÇÃO": 100 }),
    row({ CONTRATO: "00010", "TP FATURAMENTO": "EXPEDIÇÃO", "CONTRATO CLIENTE": "00001",
      "COD.EMPRESA": "071", "COD.CLIFOR": { t: "n", v: 35, z: "000" },
      "CPF/CNPJ": { t: "n", v: 456000177, z: "00000000000000" },
      EMPRESA: "Cooperativa Sintética", "NOME/RAZÃO SOCIAL": "Trading Sintética",
      "CONTRATO VINCULADO": "00001", "CLIFOR CONTR. VINCULADO": "001 - Agricultor Sintético",
      "VALOR NEGOCIAÇÃO": 100 }),
  ]);

  const report = await readGrl019Report(file);
  expect(report.contratos.map(({ contrato }) => contrato)).toEqual(["00001"]);
  expect(report.contratos[0].cpfCnpj).toBe("000.000.001-91");
  expect(report.expedicoes).toBe(1);
  expect(report.commercialShipments).toEqual([{
    CONTRATO: "00010", "TP FATURAMENTO": "EXPEDIÇÃO", "COD.EMPRESA": "071", "COD.CLIFOR": "035",
    "CPF/CNPJ": "00000456000177", EMPRESA: "Cooperativa Sintética", "NOME/RAZÃO SOCIAL": "Trading Sintética",
    "CONTRATO VINCULADO": "00001", "CLIFOR CONTR. VINCULADO": "001 - Agricultor Sintético",
  }]);
});
