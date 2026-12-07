import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import Grl019 from "@/pages/Grl019";
import type { BankEntry } from "@/lib/grl019/ofx-store";
import { makeContractTerms, volumeSummary } from "@/lib/grl019/volume";
import type { Reconciliation } from "@/lib/grl019/session";
import { workspaceCredit, workspaceReport } from "./fixtures/grl019-workspace";
import { demoCurrentImport, demoHistory } from "./fixtures/grl019-export";

const api = vi.hoisted(() => ({ load: vi.fn(), confirm: vi.fn(), list: vi.fn(), reverse: vi.fn() }));
vi.mock("@/lib/grl019/history-store", async (original) => ({
  ...await original<typeof import("@/lib/grl019/history-store")>(),
  loadCloudData: api.load, confirmOnServer: api.confirm, reverseOnServer: api.reverse,
}));
vi.mock("@/lib/grl019/ofx-store", async (original) => ({
  ...await original<typeof import("@/lib/grl019/ofx-store")>(),
  bankContext: async () => ({ accounts: [] }), listBankEntries: api.list,
}));

beforeEach(() => vi.clearAllMocks());

function openModule() {
  return render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <Grl019 /> }])} />);
}

function tab(name: string) { fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false }); }

async function chooseTrading(name: string) {
  fireEvent.click(screen.getByRole("button", { name: /Trading pagadora/ }));
  fireEvent.click(await screen.findByRole("checkbox", { name }));
}

it("revisa baixa manual compatível, usa parte do crédito e estorna pelo histórico", async () => {
  const credit: BankEntry = {
    id: "credito-011", company: "Cooperativa Rio Claro (fictícia)", scope: "code:11", account: "•••• 3420",
    postedOn: "2026-12-02", memo: "Recebimento sintético de grãos", reference: "000561",
    fitid: "000741", cents: 90000, usedCents: 0, availableCents: 90000, status: "pending", review: null,
    nonGrain: false, associationReview: null, startOn: "2026-12-01", endOn: "2026-12-04", importedAt: "2026-12-05T12:00:00Z",
  };
  let used = 0;
  const manual: Reconciliation = {
    ...demoHistory[0], receivedCents: 30000, allocations: [{
      ...demoHistory[0].allocations[0], brlCents: 30000, units: 30000, receivedOn: credit.postedOn,
      contract: { ...demoHistory[0].allocations[0].contract, contract: demoCurrentImport.report.contratos[0].contrato },
    }],
  };
  api.load.mockResolvedValue({
    rows: [manual], latest: { ...demoCurrentImport, id: "importacao-teste", importedAt: "2026-12-05T12:00:00Z" },
    revision: "16", shared: [],
  });
  api.list.mockImplementation(async () => ({
    rows: [{ ...credit, usedCents: used, availableCents: credit.cents - used, status: used ? "partial" : "pending" }], total: 1,
  }));
  api.confirm.mockImplementation(async (payment: Reconciliation) => {
    used = payment.receivedCents;
    return { revision: "17", confirmedAt: "2026-12-05T15:00:00Z", reversedAt: null,
      allocations: payment.allocations.map((item) => ({ ...item, receivedOn: credit.postedOn })),
      bankLink: { entryId: credit.id, origin: "ofx", linkedAt: "2026-12-05T15:00:00Z", bank: credit } };
  });
  api.reverse.mockImplementation(async () => {
    used = 0;
    return { revision: "18", reversedAt: "2026-12-05T15:01:00Z" };
  });
  openModule();
  expect(screen.getByRole("tab", { name: "Conciliação" })).toHaveAttribute("aria-selected", "true");
  const bankSearch = screen.getByLabelText("Pesquisar recebimentos");
  fireEvent.change(bankSearch, { target: { value: "grãos" } });
  const action = await screen.findByRole("button", { name: /^Recebimento sintético de grãos/ });
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  const review = await screen.findByRole("dialog", { name: "Confira a conciliação manual" });
  expect(api.confirm).not.toHaveBeenCalled();
  expect(within(review).getByLabelText("Vincular conciliação manual existente")).toHaveValue("");
  fireEvent.click(within(review).getByRole("button", { name: "É outro recebimento" }));
  expect(screen.getByLabelText("Valor a conciliar (R$)")).toHaveValue("900,00");
  expect(screen.getAllByText("02/12/2026").some((element) => element.tagName === "TIME")).toBe(true);
  await chooseTrading("Trading Serra Azul (fictícia)");
  expect(screen.queryByText(/Outro nome fictício/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Pesquisar contratos"), { target: { value: "123" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 123/ }));
  fireEvent.change(screen.getByLabelText("Valor a conciliar (R$)"), { target: { value: "950,00" } });
  expect(screen.getByText("O valor excede o saldo do crédito bancário.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Confirmar conciliação" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Valor a conciliar (R$)"), { target: { value: "300,00" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({
    receivedCents: 30000, allocations: [expect.objectContaining({ brlCents: 30000 })],
  }), "importacao-teste", "16", credit.postedOn, credit.id, true));
  await screen.findByText("Parcialmente conciliado");
  expect(screen.getByLabelText("Pesquisar recebimentos")).toHaveValue("grãos");

  tab("Contratos");
  fireEvent.click(screen.getByRole("button", { name: /Histórico/ }));
  const history = await screen.findByRole("dialog");
  expect(within(history).getByText(/Extrato OFX.*FITID 000741/)).toBeVisible();
  const ofx = within(history).getByText(/Extrato OFX.*FITID 000741/).closest("li")!;
  fireEvent.click(within(ofx).getByRole("button", { name: "Estornar" }));
  const confirmation = await screen.findByRole("alertdialog");
  fireEvent.click(within(confirmation).getByRole("button", { name: "Estornar conciliação" }));
  await within(history).findByText(/Estornada em/);
  fireEvent.keyDown(history, { key: "Escape" });
  tab("Extrato completo");
  await screen.findByText("Pendente", { selector: "div.inline-flex" });
}, 10_000);

it("preserva a distribuição durante a consulta e conclui R$ 700 mil e o saldo de R$ 26 mil em dois créditos", async () => {
  const advance = workspaceCredit("principal", "Recebimento principal", 70_000_000);
  const remaining = workspaceCredit("complemento", "Crédito complementar", 2_600_000, { postedOn: "2026-12-04" });
  const elsewhere = workspaceCredit("debit", "Débito administrativo", -701, { status: "debit", availableCents: 0 });
  const payments: Reconciliation[] = [];
  const latest = { ...workspaceReport, id: "piloto", importedAt: "2026-12-05T12:00:00Z" };
  api.load.mockImplementation(async () => ({ rows: [...payments], latest, revision: String(20 + payments.length), shared: [] }));
  api.list.mockImplementation(async ({ situation }) => {
    const credits = [advance, remaining, ...(situation === "candidate" ? [] : [elsewhere])];
    const rows = credits.filter(({ id }) => !payments.some((payment) => payment.bankLink?.entryId === id));
    return { rows, total: rows.length };
  });
  api.confirm.mockImplementation(async (payment: Reconciliation, _id, _rev, receivedOn, entryId: string) => {
    const credit = entryId === advance.id ? advance : remaining;
    const termsFor = makeContractTerms(workspaceReport.report.columns);
    const allocations = payment.allocations.map((item) => {
      const reportRow = workspaceReport.report.contratos.find(({ contrato }) => contrato === item.contract.contract)!;
      const terms = termsFor(reportRow);
      const prior = payments.flatMap(({ allocations }) => allocations.filter(({ contract }) => contract.key === item.contract.key));
      const preview = volumeSummary(terms, item.contract.negotiatedCents, item.contract.currency, prior, item.units);
      return { ...item, terms, receivedOn, volume: { version: 2 as const, kg: preview.draft, issue: preview.issue, balanceKg: null } };
    });
    const saved: Reconciliation = { ...payment, allocations, reversedAt: null, confirmedAt: "2026-12-05T15:00:00Z",
      bankLink: { entryId, origin: "ofx", bank: credit, linkedAt: "2026-12-05T15:00:00Z" } };
    payments.push(saved);
    return { ...saved, revision: String(20 + payments.length) };
  });
  const initial = openModule();
  async function selectCredit(name: string) {
    const action = await screen.findByRole("button", { name: new RegExp(`^${name}`) });
    await waitFor(() => expect(action).toBeEnabled());
    fireEvent.click(action);
    await chooseTrading("Trading Campo Claro");
  }
  await selectCredit("Recebimento principal");
  expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ situation: "candidate", nature: "credit", page: 0 }));
  expect(screen.queryByText("Débito administrativo")).not.toBeInTheDocument();
  expect(screen.queryByText("00041004")).not.toBeInTheDocument();
  expect(screen.queryByText("00041005")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81002/ }));
  const amountB = () => screen.getByRole("textbox", { name: /Valor a conciliar do contrato 81002/ });
  expect(amountB()).toHaveValue("200.000,00");
  fireEvent.change(amountB(), { target: { value: "199.000,00" } });
  expect(screen.getByRole("button", { name: "Confirmar conciliação" })).toBeDisabled();
  fireEvent.change(amountB(), { target: { value: "200.000,00" } });
  expect(screen.getByText(/Após 260,000 sc · 15,600 t/)).toBeVisible();
  expect(screen.getByText(/Parcela 4.000,000 sc · 240,000 t/)).toBeVisible();
  expect(screen.getByText(/6.000,000 sc · 360,000 t/)).toBeVisible();

  const detail = screen.getByRole("button", { name: /Detalhes do contrato 81002.*00041002/ });
  fireEvent.click(detail);
  const drawer = await screen.findByRole("dialog", { name: "Contrato cliente 00041002" });
  expect(within(drawer).getByText("Parcelas e estornos")).toBeVisible();
  expect(within(drawer).getByText("Dados do GRL019")).toBeVisible();
  fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
  fireEvent.change(screen.getByLabelText("Pesquisar contratos"), { target: { value: "00041001" } });
  expect(screen.queryByRole("textbox", { name: /Valor a conciliar do contrato 81002/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Ver selecionados" }));
  expect(amountB()).toHaveValue("200.000,00");

  tab("Contratos");
  expect(screen.getByLabelText("Valor recebido (R$)")).toHaveValue("");
  tab("Extrato completo");
  await screen.findByText("Débito administrativo");
  tab("Conciliação");
  expect(amountB()).toHaveValue("200.000,00");
  const otherCredit = screen.getByRole("button", { name: /^Crédito complementar/ });
  await waitFor(() => expect(otherCredit).toBeEnabled());
  fireEvent.click(otherCredit);
  const discard = await screen.findByRole("alertdialog", { name: "Descartar distribuição?" });
  fireEvent.click(within(discard).getByRole("button", { name: "Manter rascunho" }));
  expect(amountB()).toHaveValue("200.000,00");
  fireEvent.click(screen.getByRole("button", { name: /Trading pagadora/ }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Trading da Serra" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Manter rascunho" }));
  expect(amountB()).toHaveValue("200.000,00");
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  await waitFor(() => expect(payments).toHaveLength(1));
  expect(payments[0].allocations.map(({ brlCents }) => brlCents)).toEqual([50_000_000, 20_000_000]);

  initial.unmount();
  openModule();
  await selectCredit("Crédito complementar");
  expect(screen.queryByText("00041001")).not.toBeInTheDocument();
  expect(screen.getByText(/Saldo 15,600 t/)).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81002/ }));
  expect(amountB()).toHaveValue("26.000,00");
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  await waitFor(() => expect(payments).toHaveLength(2));
  expect(payments[1].allocations[0].brlCents).toBe(2_600_000);
}, 15_000);

it("calcula USD por parcela e bloqueia nova confirmação após uma revisão concorrente", async () => {
  const credit = workspaceCredit("usd", "Crédito para USD", 26_000_000);
  const latest = { ...workspaceReport, id: "piloto", importedAt: "2026-12-05T12:00:00Z" };
  api.load.mockResolvedValue({ rows: [], latest, revision: "20", shared: [] });
  api.list.mockResolvedValue({ rows: [credit], total: 1 });
  api.confirm.mockRejectedValueOnce(new Error("grl019_history_changed"));
  openModule();
  const action = await screen.findByRole("button", { name: /^Crédito para USD/ });
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  await chooseTrading("Trading Campo Claro");
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81003/ }));
  const confirm = screen.getByRole("button", { name: "Confirmar conciliação" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: /PTAX do contrato 81003/ }), { target: { value: "5,20" } });
  expect(screen.getByText(/Parcela 2.500,000 sc · 150,000 t/)).toBeVisible();
  expect(screen.getByText(/Após 2.500,000 sc · 150,000 t/)).toBeVisible();
  fireEvent.click(confirm);
  await waitFor(() => expect(api.confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    receivedCents: 26_000_000, allocations: [expect.objectContaining({ units: 50_000_000_000, ptaxMicros: 5_200_000 })],
  }), "piloto", "20", credit.postedOn, credit.id, false));
  await waitFor(() => expect(confirm).toBeDisabled());
  api.load.mockResolvedValue({ rows: [], latest, revision: "21", shared: [] });
  fireEvent.click(screen.getByRole("button", { name: "Atualizar dados salvos" }));
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  const discard = await screen.findByRole("alertdialog");
  fireEvent.click(within(discard).getByRole("button", { name: "Manter rascunho" }));
  expect(screen.getByRole("textbox", { name: /PTAX do contrato 81003/ })).toHaveValue("5,20");
  expect(confirm).toBeDisabled();
}, 10_000);
