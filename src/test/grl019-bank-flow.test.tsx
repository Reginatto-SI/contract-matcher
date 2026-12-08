import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import Grl019 from "@/pages/Grl019";
import type { BankEntry, FiscalTarget } from "@/lib/grl019/ofx-store";
import { makeContractTerms, volumeSummary } from "@/lib/grl019/volume";
import { makeAccounts, type Reconciliation } from "@/lib/grl019/session";
import { workspaceCredit, workspaceReport } from "./fixtures/grl019-workspace";
import { demoCurrentImport, demoHistory } from "./fixtures/grl019-export";

const api = vi.hoisted(() => ({
  load: vi.fn(), confirm: vi.fn(), list: vi.fn(), reverse: vi.fn(), link: vi.fn(), payer: vi.fn(), validate: vi.fn(),
}));
vi.mock("@/lib/grl019/history-store", async (original) => ({
  ...await original<typeof import("@/lib/grl019/history-store")>(),
  loadCloudData: api.load, confirmOnServer: api.confirm, reverseOnServer: api.reverse, linkManualOnServer: api.link,
}));
vi.mock("@/lib/grl019/ofx-store", async (original) => ({
  ...await original<typeof import("@/lib/grl019/ofx-store")>(),
  bankContext: async () => ({ accounts: [] }), listBankEntries: api.list, identifyFiscalPayer: api.payer,
  validateFiscalPayer: api.validate,
}));

const target = (name: string, clifor: string, cnpj: string, keys: string[]): FiscalTarget => ({
  name, clifor, cnpj, tradingRef: name.toUpperCase(), contractKeys: keys, linkableShipments: Object.fromEntries(keys.map((key) => [key, "981"])),
});
const campo = target("Trading Campo Claro", "0049", "00064562000280", workspaceReport.keys.slice(0, 3));
const serra = target("Trading da Serra", "0031", "00064562000360", [workspaceReport.keys[3]]);
const fiscal = (target: FiscalTarget, association?: string) => ({
  ...target, status: "identified", payerCnpj: association ?? target.cnpj, basis: association ? "association" : "exact",
});
const headOffice = "00064562000107";

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  api.payer.mockResolvedValue(fiscal(campo));
});

function openModule() {
  return render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <Grl019 /> }])} />);
}

function tab(name: string) { fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false }); }

async function chooseTrading(name: string) {
  fireEvent.click(screen.getByRole("button", { name: /^Trading / }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Pesquisar trading" }), { target: { value: name } });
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
    revision: "16", shared: [], ofxCommercialGuard: true,
  });
  api.payer.mockResolvedValue(fiscal(target("Trading Serra Azul (fictícia)", "0049", campo.cnpj, demoCurrentImport.keys.slice(0, 3))));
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
  expect(await screen.findByRole("checkbox", { name: /Selecionar contrato 123/ })).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Vincular conciliação manual existente")).not.toBeInTheDocument();
  expect(screen.getByText(/Há uma baixa manual compatível/)).toBeVisible();
  expect(api.confirm).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Valor a conciliar (R$)")).toHaveValue("900,00");
  expect(screen.getAllByText("02/12/2026").some((element) => element.tagName === "TIME")).toBe(true);
  expect(screen.queryByText(/Outro nome fictício/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Pesquisar contratos"), { target: { value: "123" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 123/ }));
  fireEvent.change(screen.getByLabelText("Valor a conciliar (R$)"), { target: { value: "950,00" } });
  expect(screen.getByText("O valor excede o saldo do crédito bancário.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Confirmar conciliação" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Valor a conciliar (R$)"), { target: { value: "300,00" } });
  expect(confirmButton()).toBeDisabled();
  expect(api.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Conferir baixa anterior" }));
  const review = screen.getByRole("region", { name: "Conciliações manuais compatíveis" });
  expect(within(review).getByLabelText("Vincular conciliação manual existente")).toHaveValue("");
  fireEvent.click(within(review).getByRole("button", { name: "É outro recebimento" }));
  expect(confirmButton()).toBeEnabled();
  fireEvent.click(confirmButton());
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
  let reviewed = false;
  const revision = () => String(20 + Number(reviewed) + payments.length);
  api.load.mockImplementation(async () => ({ rows: [...payments], latest, revision: revision(), shared: [], ofxCommercialGuard: true }));
  api.payer.mockImplementation(async (id) => id === advance.id && !reviewed
    ? { status: "review", payerCnpj: headOffice, options: [campo, serra] } : fiscal(campo, id === advance.id ? headOffice : undefined));
  api.validate.mockImplementation(async () => { reviewed = true; return revision(); });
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
    return { ...saved, revision: revision() };
  });
  const initial = openModule();
  async function selectCredit(name: string) {
    const action = await screen.findByRole("button", { name: new RegExp(`^${name}`) });
    await waitFor(() => expect(action).toBeEnabled());
    fireEvent.click(action);
    await screen.findByText(name === "Recebimento principal" && reviewed ? /Associação fiscal validada/
      : name === "Recebimento principal" ? /Conferência comercial pendente/ : /CNPJ conferido no GRL019/);
  }
  await selectCredit("Recebimento principal");
  expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ situation: "candidate", nature: "credit", page: 0 }));
  expect(screen.queryByText("Débito administrativo")).not.toBeInTheDocument();
  const serraRow = () => within(screen.getByRole("row", { name: /00041004/ })).getByText("Trading da Serra");
  expect(serraRow()).toBeVisible();
  expect(screen.queryByText("00041005")).not.toBeInTheDocument();
  await chooseTrading("Trading da Serra");
  expect(screen.queryByText("00041001")).not.toBeInTheDocument();
  expect(screen.getByText("00041004")).toBeVisible();
  await chooseTrading("Trading da Serra");
  expect(serraRow()).toBeVisible();
  expect(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ })).toBeDisabled();
  const review = screen.getByRole("region", { name: "Identificação comercial" });
  expect(within(review).getByRole("button", { name: "Validar vínculo comercial" })).toBeDisabled();
  fireEvent.change(within(review).getByLabelText("Estabelecimento contratante"), { target: { value: "0" } });
  fireEvent.click(within(review).getByRole("checkbox", { name: /Conferi o comprovante/ }));
  fireEvent.click(within(review).getByRole("button", { name: "Validar vínculo comercial" }));
  await screen.findByText(/Associação fiscal validada/);
  expect(api.validate).toHaveBeenCalledExactlyOnceWith(advance.id, "20", null, campo);
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ }));
  expect(screen.queryByText("00041004")).not.toBeInTheDocument();
  expect(screen.getByText(/Seleção restrita a/)).toHaveTextContent("Trading Campo Claro");
  expect(screen.getByRole("button", { name: /^Trading / })).toBeDisabled();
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
  expect(within(drawer).getByRole("region", { name: "Resumo comercial" })).toBeVisible();
  const position = within(drawer).getByRole("region", { name: "Posição financeira e volumétrica" });
  expect(within(position).getByText("67.800 kg")).toBeVisible();
  expect(within(position).getAllByText("2.260,000 sc · 135,600 t")).toHaveLength(2);
  expect(within(drawer).getByText("Parcelas e estornos")).toBeVisible();
  expect(within(drawer).getByText("Parcelas e estornos").closest("details")).not.toHaveAttribute("open");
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
  expect(screen.getByLabelText("Valor a conciliar (R$)")).toHaveValue("26.000,00");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: /Valor a conciliar do contrato 81002/ })).not.toBeInTheDocument();
  await selectCredit("Recebimento principal");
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
  api.load.mockResolvedValue({ rows: [], latest, revision: "20", shared: [], ofxCommercialGuard: true });
  api.list.mockResolvedValue({ rows: [credit], total: 1 });
  api.confirm.mockRejectedValueOnce(new Error("grl019_history_changed"));
  openModule();
  const action = await screen.findByRole("button", { name: /^Crédito para USD/ });
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  fireEvent.click(await screen.findByRole("checkbox", { name: /Selecionar contrato 81003/ }));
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
  api.load.mockResolvedValue({ rows: [], latest, revision: "21", shared: [], ofxCommercialGuard: true });
  fireEvent.click(screen.getByRole("button", { name: "Atualizar dados salvos" }));
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  await screen.findByText(/CNPJ conferido no GRL019/);
  const review = screen.getByRole("button", { name: "Conferir valores e saldos" });
  expect(review).toBeEnabled();
  expect(screen.getByRole("textbox", { name: /PTAX do contrato 81003/ })).toHaveValue("5,20");
  expect(confirm).toBeDisabled();
  fireEvent.click(review);
  const dialog = await screen.findByRole("alertdialog", { name: "Conferir rascunho" });
  expect(within(dialog).getByText(/PTAX 5,2000/)).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Valores e saldos conferidos" }));
  expect(confirm).toBeEnabled();
  expect(api.confirm).toHaveBeenCalledTimes(1);
}, 10_000);

function startDraftLedger(credit: BankEntry, initial: Reconciliation[] = []) {
  let revision = 40;
  const latest = { ...workspaceReport, id: "piloto", importedAt: "2026-12-05T12:00:00Z" };
  const rows = [...initial];
  api.load.mockImplementation(async () => ({ rows: [...rows], latest, revision: String(revision), shared: [], ofxCommercialGuard: true }));
  api.list.mockImplementation(async () => {
    const usedCents = rows.reduce((sum, payment) => sum + (payment.bankLink && !payment.reversedAt ? payment.receivedCents : 0), 0);
    return { rows: [{ ...credit, usedCents, availableCents: credit.cents - usedCents, status: usedCents ? "partial" : "pending" }], total: 1 };
  });
  api.confirm.mockImplementation(async (payment: Reconciliation, _id, _revision, receivedOn, entryId) => {
    const confirmedAt = "2026-12-05T15:00:00Z";
    const saved: Reconciliation = {
      ...payment, confirmedAt, allocations: payment.allocations.map((item) => ({ ...item, receivedOn })),
      ...(entryId && { bankLink: { entryId, bank: credit, origin: "ofx", linkedAt: confirmedAt } }),
    };
    rows.push(saved);
    return { ...saved, revision: String(++revision) };
  });
  api.reverse.mockImplementation(async (id: string) => {
    const reversedAt = "2026-12-06T15:01:00Z";
    const index = rows.findIndex((payment) => payment.id === id);
    rows[index] = { ...rows[index], reversedAt };
    return { reversedAt, revision: String(++revision) };
  });
  return { latest };
}

const confirmButton = () => screen.getByRole("button", { name: "Confirmar conciliação" });
const contractAmount = () => screen.getByRole("textbox", { name: /Valor a conciliar do contrato 81001/ });
const creditRow = () => screen.findByRole("button", { name: /^Crédito em revisão de rascunho/ });

function enterManualDraft(day: string) {
  tab("Contratos");
  fireEvent.change(screen.getByLabelText("Recebimento bancário"), { target: { value: day } });
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "300,00" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ }));
  fireEvent.change(contractAmount(), { target: { value: "290,00" } });
  fireEvent.change(contractAmount(), { target: { value: "300,00" } });
}

async function chooseDraftCredit() {
  tab("Conciliação");
  const credit = await creditRow();
  await waitFor(() => expect(credit).toBeEnabled());
  fireEvent.click(credit);
}

async function enterBankDraft() {
  await chooseDraftCredit();
  await screen.findByText(/CNPJ conferido no GRL019/);
  fireEvent.change(screen.getByLabelText("Valor a conciliar (R$)"), { target: { value: "300,00" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ }));
  fireEvent.change(contractAmount(), { target: { value: "290,00" } });
  fireEvent.change(contractAmount(), { target: { value: "300,00" } });
}

async function reviewDraft() {
  fireEvent.click(screen.getByRole("button", { name: "Conferir valores e saldos" }));
  return screen.findByRole("alertdialog", { name: "Conferir rascunho" });
}

it("preserva o manual entre abas e exige conferência após baixa OFX de possível mesmo recebimento", async () => {
  const credit = workspaceCredit("duplo", "Crédito em revisão de rascunho", 90_000);
  startDraftLedger(credit);
  openModule();
  await waitFor(() => expect(screen.getByRole("button", { name: "Importar GRL019" })).toBeEnabled());
  enterManualDraft(credit.postedOn);
  expect(confirmButton()).toBeEnabled();
  tab("Extrato completo");
  tab("Contratos");
  expect(confirmButton()).toBeEnabled();
  expect(contractAmount()).toHaveValue("300,00");

  await enterBankDraft();
  fireEvent.click(confirmButton());
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0].slice(2, 5)).toEqual(["40", credit.postedOn, credit.id]);
  tab("Contratos");
  expect(contractAmount()).toHaveValue("300,00");
  expect(confirmButton()).toBeDisabled();
  fireEvent.click(confirmButton());
  expect(api.confirm).toHaveBeenCalledTimes(1);

  const firstReview = await reviewDraft();
  expect(within(firstReview).getByText(/Pode ser um recebimento já registrado/)).toBeVisible();
  expect(within(firstReview).getByText(/Saldo atual.*499\.700,00.*Após.*499\.400,00/)).toBeVisible();
  fireEvent.click(within(firstReview).getByRole("button", { name: "Voltar ao rascunho" }));
  expect(confirmButton()).toBeDisabled();

  const secondReview = await reviewDraft();
  fireEvent.click(within(secondReview).getByRole("button", { name: "Valores e saldos conferidos" }));
  expect(confirmButton()).toBeEnabled();
  expect(api.confirm).toHaveBeenCalledTimes(1);
  fireEvent.click(confirmButton());
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
  expect(api.confirm.mock.calls[1].slice(2, 6)).toEqual(["41", credit.postedOn, undefined, false]);
}, 12_000);

it("preserva o rascunho OFX após baixa manual e exige as conferências de recebimento distinto e de saldos", async () => {
  const credit = workspaceCredit("inverso", "Crédito em revisão de rascunho", 90_000);
  startDraftLedger(credit);
  openModule();
  await enterBankDraft();
  tab("Extrato completo");
  tab("Conciliação");
  expect(confirmButton()).toBeEnabled();
  expect(contractAmount()).toHaveValue("300,00");

  enterManualDraft(credit.postedOn);
  fireEvent.click(confirmButton());
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  tab("Conciliação");
  expect(contractAmount()).toHaveValue("300,00");
  expect(confirmButton()).toBeDisabled();
  expect(screen.getByRole("button", { name: "Conferir valores e saldos" })).toBeDisabled();

  await chooseDraftCredit();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Conferir baixa anterior" }));
  fireEvent.click(screen.getByRole("button", { name: "É outro recebimento" }));
  expect(contractAmount()).toHaveValue("300,00");
  expect(confirmButton()).toBeDisabled();
  const review = await reviewDraft();
  fireEvent.click(within(review).getByRole("button", { name: "Valores e saldos conferidos" }));
  expect(confirmButton()).toBeEnabled();
  fireEvent.click(confirmButton());
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
  expect(api.confirm.mock.calls[1].slice(2, 6)).toEqual(["41", credit.postedOn, credit.id, true]);
}, 12_000);

it("mantém o valor manual digitado ao estornar e exige conferir o saldo restituído", async () => {
  const credit = workspaceCredit("estorno", "Crédito em revisão de rascunho", 90_000);
  const base = demoHistory[0].allocations[0];
  const payment: Reconciliation = {
    ...demoHistory[0], receivedCents: 30000,
    allocations: [{ ...base, brlCents: 30000, units: 30000, receivedOn: credit.postedOn,
      contract: { ...base.contract, key: workspaceReport.keys[0], contract: "81001", companyCode: "71",
        company: credit.company, negotiatedCents: 50_000_000, linkedContract: "000981", trading: "Trading Campo Claro" } }],
  };
  startDraftLedger(credit, [payment]);
  openModule();
  await waitFor(() => expect(screen.getByRole("button", { name: "Importar GRL019" })).toBeEnabled());
  enterManualDraft(credit.postedOn);
  expect(confirmButton()).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: /Histórico/ }));
  const history = await screen.findByRole("dialog", { name: "Histórico de conciliações" });
  fireEvent.click(within(history).getByRole("button", { name: "Estornar" }));
  const reverse = await screen.findByRole("alertdialog", { name: "Estornar conciliação?" });
  fireEvent.click(within(reverse).getByRole("button", { name: "Estornar conciliação" }));
  await within(history).findByText(/Estornada em/);
  fireEvent.click(within(history).getByRole("button", { name: "Close" }));
  expect(contractAmount()).toHaveValue("300,00");
  expect(confirmButton()).toBeDisabled();
  const review = await reviewDraft();
  expect(within(review).getByText(/Saldo atual.*500\.000,00.*Após.*499\.700,00/)).toBeVisible();
  expect(within(review).queryByText(/Pode ser um recebimento já registrado/)).not.toBeInTheDocument();
  fireEvent.click(within(review).getByRole("button", { name: "Valores e saldos conferidos" }));
  expect(confirmButton()).toBeEnabled();
  expect(api.confirm).not.toHaveBeenCalled();
}, 10_000);

it("ao recarregar o cadastro, conserva parcelas pela chave aprovada e mostra valores de contratos ausentes", async () => {
  const credit = workspaceCredit("recarga", "Crédito em revisão de rascunho", 90_000);
  const { latest } = startDraftLedger(credit);
  openModule();
  await waitFor(() => expect(screen.getByRole("button", { name: "Importar GRL019" })).toBeEnabled());
  enterManualDraft(credit.postedOn);

  api.load.mockResolvedValue({ rows: [], latest: structuredClone({ ...latest, id: "reimportado" }), revision: "41", shared: [] });
  tab("Conciliação");
  const refresh = await screen.findByRole("button", { name: "Atualizar recebimentos" });
  await waitFor(() => expect(refresh).toBeEnabled());
  fireEvent.click(refresh);
  await waitFor(() => expect(api.load).toHaveBeenCalledTimes(2));
  tab("Contratos");
  expect(contractAmount()).toHaveValue("300,00");
  expect(confirmButton()).toBeDisabled();
  expect(screen.getByRole("button", { name: "Conferir valores e saldos" })).toBeEnabled();

  api.load.mockResolvedValue({
    rows: [], latest: { ...latest, keys: [null, ...latest.keys.slice(1)] }, revision: "42", shared: [],
  });
  tab("Conciliação");
  await waitFor(() => expect(refresh).toBeEnabled());
  fireEvent.click(refresh);
  await waitFor(() => expect(api.load).toHaveBeenCalledTimes(3));
  tab("Contratos");
  expect(await screen.findByText(/MX 81001.*Valor informado 300,00/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Conferir valores e saldos" })).toBeDisabled();
  expect(api.confirm).not.toHaveBeenCalled();
}, 10_000);

it("vincula uma baixa anterior de contrato quitado sem repetir a baixa nem bloquear a consulta aos candidatos", async () => {
  const credit = workspaceCredit("vinculo", "TED com baixa anterior", 70_000_000);
  const contract = workspaceReport.report.contratos[0];
  const payment: Reconciliation = {
    id: "baixa-integral-manual", receivedCents: 50_000_000, confirmedAt: "2026-12-05T15:00:00Z",
    allocations: [{
      contract: { key: workspaceReport.keys[0], contract: contract.contrato, company: credit.company,
        companyCode: "71", clientContract: contract.contratoCliente, identity: '["0007","",""]',
        currency: "BRL", negotiatedCents: 50_000_000, linkedContract: "000981", trading: "Trading Campo Claro" },
      brlCents: 50_000_000, units: 50_000_000, ptaxMicros: null, receivedOn: credit.postedOn,
    }],
  };
  let saved = payment;
  let revision = "40";
  const latest = { ...workspaceReport, id: "piloto", importedAt: "2026-12-05T12:00:00Z" };
  api.load.mockImplementation(async () => ({ rows: [saved], latest, revision, shared: [], ofxCommercialGuard: true }));
  api.list.mockImplementation(async () => ({ rows: [saved.bankLink ? {
    ...credit, usedCents: 50_000_000, availableCents: 20_000_000, status: "partial",
  } : credit], total: 1 }));
  api.link.mockImplementation(async () => {
    saved = { ...payment, bankLink: { entryId: credit.id, bank: credit, origin: "manual", linkedAt: payment.confirmedAt } };
    revision = "41";
    return { revision };
  });

  openModule();
  const ted = await screen.findByRole("button", { name: /^TED com baixa anterior/ });
  await waitFor(() => expect(ted).toBeEnabled());
  fireEvent.click(ted);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(await screen.findByText("00041002")).toBeVisible();
  expect(screen.queryByText("00041001")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Conferir baixa anterior" }));
  const region = screen.getByRole("region", { name: "Conciliações manuais compatíveis" });
  fireEvent.change(within(region).getByLabelText("Vincular conciliação manual existente"), { target: { value: payment.id } });
  expect(within(region).getByText(/MX 81001 · Cliente 00041001/)).toBeVisible();
  fireEvent.click(within(region).getByRole("button", { name: "Vincular ao crédito" }));

  await screen.findByText("Parcialmente conciliado");
  await waitFor(() => expect(ted).toBeEnabled());
  expect(api.link).toHaveBeenCalledExactlyOnceWith(credit.id, payment.id, "40");
  expect(api.confirm).not.toHaveBeenCalled();
  expect(saved.allocations).toEqual(payment.allocations);
  fireEvent.click(ted);
  expect(screen.getByLabelText("Valor a conciliar (R$)")).toHaveValue("200.000,00");
  expect(await screen.findByText("00041002")).toBeVisible();
  expect(screen.queryByText("00041001")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Conciliações manuais compatíveis" })).not.toBeInTheDocument();
}, 10_000);

it("restringe os contratos por chaves fiscais e bloqueia crédito ambíguo sem apagar outro rascunho", async () => {
  const ted = workspaceCredit("fiscal-ted", "TED sintético", 90_000);
  const pix = workspaceCredit("fiscal-pix", "PIX sintético", 91_000);
  const latest = { ...workspaceReport, id: "fiscal", importedAt: "2026-12-05T12:00:00Z" };
  api.load.mockResolvedValue({ rows: [], latest, revision: "80", shared: [], ofxCommercialGuard: true });
  api.list.mockResolvedValue({ rows: [ted, pix], total: 2 });
  api.payer.mockImplementation(async (id) => id === ted.id
    ? fiscal({ ...campo, contractKeys: [latest.keys[0], latest.keys[1]] }) : { status: "ambiguous" });

  openModule();
  const tedRow = await screen.findByRole("button", { name: /^TED sintético/ });
  await waitFor(() => expect(tedRow).toBeEnabled());
  fireEvent.click(tedRow);
  expect(await screen.findByText(/CNPJ conferido no GRL019/)).toBeVisible();
  expect(api.payer).toHaveBeenCalledWith(ted.id, "80", expect.any(AbortSignal), undefined);
  expect(screen.getByRole("button", { name: /^Trading Trading Campo Claro/ })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ })).toBeEnabled();
  expect(screen.getByRole("checkbox", { name: /Selecionar contrato 81002/ })).toBeEnabled();
  for (const mx of ["81003", "81004", "81005"]) {
    expect(screen.queryByRole("checkbox", { name: new RegExp(`Selecionar contrato ${mx}`) })).not.toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ }));
  fireEvent.change(contractAmount(), { target: { value: "900,00" } });
  tab("Contratos");
  tab("Conciliação");
  expect(contractAmount()).toHaveValue("900,00");
  expect(api.payer).toHaveBeenCalledTimes(1);

  const pixRow = screen.getByRole("button", { name: /^PIX sintético/ });
  await waitFor(() => expect(pixRow).toBeEnabled());
  fireEvent.click(pixRow);
  expect(await screen.findByText(/Identificação comercial conflitante/)).toBeVisible();
  expect(confirmButton()).toBeDisabled();
  expect(screen.queryByRole("checkbox", { name: /Selecionar contrato 81004/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: /Selecionar contrato 81001/ })).not.toBeInTheDocument();

  fireEvent.click(tedRow);
  await screen.findByText(/CNPJ conferido no GRL019/);
  expect(contractAmount()).toHaveValue("900,00");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(api.confirm).not.toHaveBeenCalled();
});

it("preserva o rascunho após reimportação e exige resolver a divergência fiscal antes de confirmar", async () => {
  const credit = workspaceCredit("fiscal-draft", "Crédito em revisão de rascunho", 90_000);
  const latest = { ...workspaceReport, id: "fiscal", importedAt: "2026-12-05T12:00:00Z" };
  api.load.mockResolvedValue({ rows: [], latest, revision: "80", shared: [], ofxCommercialGuard: true });
  api.list.mockResolvedValue({ rows: [credit], total: 1 });
  api.payer.mockImplementation(async (_id, rev) => rev === "80" ? fiscal(campo) : fiscal(serra));
  openModule();
  await chooseDraftCredit();
  await screen.findByText(/CNPJ conferido no GRL019/);
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ }));
  fireEvent.change(contractAmount(), { target: { value: "900,00" } });
  expect(confirmButton()).toBeEnabled();

  api.load.mockResolvedValue({ rows: [], latest: { ...latest, id: "fiscal-reimportado" }, revision: "81", shared: [], ofxCommercialGuard: true });
  fireEvent.click(screen.getByRole("button", { name: "Atualizar recebimentos" }));
  await waitFor(() => expect(api.load).toHaveBeenCalledTimes(2));
  await chooseDraftCredit();
  expect(await screen.findByText(/O rascunho contém contratos fora do vínculo fiscal/)).toBeVisible();
  expect(contractAmount()).toHaveValue("900,00");
  expect(confirmButton()).toBeDisabled();
  expect(api.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ }));
  expect(screen.queryByText(/O rascunho contém contratos fora do vínculo fiscal/)).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: /Selecionar contrato 81004/ })).toBeEnabled();
});

it("exige identificação explícita do pagador desconhecido e recupera o vínculo após recarga", async () => {
  const credit = workspaceCredit("payer-proof", "Crédito bancário sintético", 90_000);
  const latest = { ...workspaceReport, id: "comercial-sintetico", importedAt: "2026-12-05T12:00:00Z" };
  let validated = false;
  api.load.mockImplementation(async () => ({ rows: [], latest, revision: validated ? "51" : "50", shared: [], ofxCommercialGuard: true }));
  api.list.mockResolvedValue({ rows: [credit], total: 1 });
  api.payer.mockImplementation(async (_id, _revision, _signal, document) => validated ? fiscal(campo, headOffice)
    : document ? { status: "review", payerCnpj: headOffice, options: [campo] } : { status: "unidentified" });
  api.validate.mockImplementation(async () => { validated = true; return "51"; });
  const first = openModule();
  async function openCredit() {
    const button = await screen.findByRole("button", { name: /^Crédito bancário sintético/ });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
  }
  await openCredit();
  expect(await screen.findByText(/Pagador não identificado/)).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: /Selecionar contrato/ })).not.toBeInTheDocument();
  expect(confirmButton()).toBeDisabled();
  fireEvent.change(screen.getByLabelText("CNPJ do comprovante"), { target: { value: headOffice } });
  fireEvent.click(screen.getByRole("button", { name: "Buscar vínculo" }));
  expect(await screen.findByText(/Conferência comercial pendente/)).toBeVisible();
  expect(api.payer).toHaveBeenLastCalledWith(credit.id, "50", expect.any(AbortSignal), headOffice);
  expect(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ })).toBeDisabled();
  expect(screen.queryByRole("checkbox", { name: /Selecionar contrato 81004/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: /Conferi o comprovante/ }));
  fireEvent.click(screen.getByRole("button", { name: "Validar vínculo comercial" }));
  await screen.findByText(/Associação fiscal validada/);
  expect(api.validate).toHaveBeenCalledExactlyOnceWith(credit.id, "50", headOffice, campo);
  expect(api.confirm).not.toHaveBeenCalled();
  first.unmount();
  openModule();
  await openCredit();
  expect(await screen.findByText(/Associação fiscal validada/)).toBeVisible();
  expect(screen.getByRole("checkbox", { name: /Selecionar contrato 81001/ })).toBeEnabled();
});

it("bloqueia a conciliação pelo extrato em ambiente sem a proteção comercial no servidor", async () => {
  const credit = workspaceCredit("sem-migration", "Crédito em revisão de rascunho", 90_000);
  api.load.mockResolvedValue({
    rows: [], latest: { ...workspaceReport, id: "piloto", importedAt: "2026-12-05T12:00:00Z" }, revision: "40", shared: [],
  });
  api.list.mockResolvedValue({ rows: [credit], total: 1 });
  openModule();
  await chooseDraftCredit();
  expect(screen.getByText(/requer a migration 0013/)).toBeVisible();
  expect(confirmButton()).toBeDisabled();
  expect(api.payer).not.toHaveBeenCalled();
  enterManualDraft(credit.postedOn);
  expect(confirmButton()).toBeEnabled();
});

it("ordena datas no conjunto completo e incorpora as novas colunas às preferências salvas", async () => {
  const credit = workspaceCredit("datas", "Recebimento com datas", 90_000);
  const latest = { ...structuredClone(workspaceReport), id: "datas", importedAt: "2026-12-05T12:00:00Z" };
  const { report, keys } = latest;
  const base = report.contratos[0];
  for (let index = 0; index < 27; index++) {
    const contrato = String(90001 + index);
    const contratoCliente = `00${contrato}`;
    const issuedOn = index === 26 ? "24/10/2026" : index === 25 ? "29/11/2026" : "15/11/2026";
    report.contratos.push({ ...base, contrato, contratoCliente,
      original: { ...base.original, CONTRATO: contrato, "CONTRATO CLIENTE": contratoCliente, "DATA EMISSÃO": issuedOn } });
    keys.push(JSON.stringify(["code", "71", contrato]));
  }
  const snapshot = makeAccounts(report.contratos, [], report.columns, keys).get(base)!.snapshot!;
  const payment: Reconciliation = {
    ...demoHistory[0], receivedCents: 100, allocations: [{ contract: snapshot, brlCents: 100, units: 100,
      ptaxMicros: null, receivedOn: "2026-11-22" }],
  };
  const reversed: Reconciliation = { ...payment, id: "estorno-data", reversedAt: "2026-12-05T17:00:00Z",
    allocations: payment.allocations.map((item) => ({ ...item, receivedOn: "2026-11-29" })) };
  api.load.mockResolvedValue({ rows: [payment, reversed], latest, revision: "40", shared: [], ofxCommercialGuard: true });
  api.payer.mockResolvedValue(fiscal({ ...campo, contractKeys: [...keys.slice(0, 3), ...keys.slice(5)] }));
  api.list.mockResolvedValue({ rows: [credit], total: 1 });
  const preferenceKey = "grl019.workspace-columns.v1";
  localStorage.setItem(preferenceKey, JSON.stringify([
    { id: "workspace:identity", visible: true, pinned: true },
    { id: "workspace:volume", visible: false, pinned: false },
    { id: "system:allocation", visible: true, pinned: false },
  ]));

  const view = openModule();
  const select = async () => {
    const creditRow = await screen.findByRole("button", { name: /^Recebimento com datas/ });
    await waitFor(() => expect(creditRow).toBeEnabled());
    fireEvent.click(creditRow);
    await screen.findByText(/CNPJ conferido no GRL019/);
  };
  const table = () => within(screen.getByRole("table"));
  await select();
  const headers = table().getAllByRole("columnheader");
  expect(headers[1]).toHaveTextContent("Contrato cliente / MX");
  expect(headers[2]).toHaveTextContent("Data do contrato");
  expect(table().queryByRole("button", { name: "Volumes / Saldo" })).not.toBeInTheDocument();
  expect(table().queryByRole("button", { name: "Último recebimento conciliado" })).not.toBeInTheDocument();
  expect(table().queryByText("0090027")).not.toBeInTheDocument();
  const issue = table().getByRole("button", { name: "Data do contrato" });
  fireEvent.click(issue);
  expect(table().getAllByRole("row")[1]).toHaveTextContent("0090027");
  expect(issue.closest("th")).toHaveAttribute("aria-sort", "ascending");
  fireEvent.click(issue);
  expect(table().getAllByRole("row")[1]).toHaveTextContent("0090026");
  expect(issue.closest("th")).toHaveAttribute("aria-sort", "descending");

  fireEvent.click(screen.getByRole("button", { name: "Colunas" }));
  const manager = within(await screen.findByRole("dialog", { name: "Colunas da tabela" }));
  fireEvent.click(manager.getByRole("checkbox", { name: "Data do contrato" }));
  for (const label of ["Vencimento", "Data de pagamento no ERP", "Último recebimento conciliado"]) {
    const checkbox = manager.getByRole("checkbox", { name: label });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
  }
  fireEvent.click(manager.getByRole("button", { name: "Salvar preferências" }));
  view.unmount();
  openModule();
  await select();
  expect(table().queryByRole("button", { name: "Data do contrato" })).not.toBeInTheDocument();
  for (const label of ["Vencimento", "Data de pagamento no ERP", "Último recebimento conciliado"]) {
    expect(table().getByRole("button", { name: label })).toBeVisible();
  }
  const firstContract = table().getByRole("checkbox", { name: /Selecionar contrato 81001/ }).closest("tr");
  expect(firstContract).toHaveTextContent("30/12/2026");
  expect(firstContract).toHaveTextContent("18/12/2026");
  expect(firstContract).toHaveTextContent("22/11/2026");
  expect(firstContract).not.toHaveTextContent("29/11/2026");
}, 10_000);

it("mantém as exceções de data visíveis e exige conferência explícita antes de confirmar", async () => {
  const credit = workspaceCredit("cronologia", "Recebimento para conferir datas", 90_000);
  const latest = { ...structuredClone(workspaceReport), id: "cronologia", importedAt: "2026-12-05T12:00:00Z" };
  const issueDays = ["03/12/2026", "01/12/2026", "02/12/2026", "31/02/2026"];
  issueDays.forEach((day, index) => { latest.report.contratos[index].original["DATA EMISSÃO"] = day; });
  latest.report.contratos[3].trading = campo.name;
  latest.report.contratos[3].original["CLIFOR CONTR. VINCULADO"] = campo.name;
  api.load.mockResolvedValue({ rows: [], latest, revision: "40", shared: [], ofxCommercialGuard: true });
  api.payer.mockResolvedValue(fiscal({ ...campo, contractKeys: latest.keys.slice(0, 4) }));
  api.list.mockResolvedValue({ rows: [credit], total: 1 });
  api.confirm.mockImplementation(async (payment: Reconciliation) => ({ ...payment,
    confirmedAt: "2026-12-05T15:00:00Z", revision: "41", reversedAt: null,
  }));
  openModule();
  const bankRow = await screen.findByRole("button", { name: /^Recebimento para conferir datas/ });
  await waitFor(() => expect(bankRow).toBeEnabled());
  fireEvent.click(bankRow);
  await screen.findByText(/CNPJ conferido no GRL019/);
  const contractCheckbox = (mx: number) => screen.getByRole("checkbox", { name: new RegExp(`Selecionar contrato ${mx}`) });
  const contract = (mx: number) => within(contractCheckbox(mx).closest("tr")!);
  expect(contract(81001).getByText("Emissão após o recebimento")).toBeVisible();
  expect(contract(81002).queryByText(/Emissão (após|sem data)/)).not.toBeInTheDocument();
  expect(contract(81003).queryByText(/Emissão (após|sem data)/)).not.toBeInTheDocument();
  expect(contract(81004).getByText("Emissão sem data válida")).toBeVisible();
  expect(contractCheckbox(81004)).toBeEnabled();

  fireEvent.click(contractCheckbox(81001));
  expect(confirmButton()).toBeDisabled();
  const acknowledgement = () => screen.getByRole("checkbox", { name: "Conferi as datas e quero prosseguir." });
  expect(acknowledgement()).not.toBeChecked();
  fireEvent.click(acknowledgement());
  expect(confirmButton()).toBeEnabled();

  const trigger = contract(81001).getByRole("button", { name: /Detalhes do contrato/ });
  fireEvent.click(trigger);
  const drawer = await screen.findByRole("dialog", { name: "Contrato cliente 00041001" });
  const summary = within(drawer).getByRole("region", { name: "Resumo comercial" });
  expect(within(summary).getByText("03/12/2026")).toBeVisible();
  fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
  expect(contractAmount()).toHaveValue("900,00");
  expect(acknowledgement()).toBeChecked();
  expect(confirmButton()).toBeEnabled();
  await waitFor(() => expect(trigger).toHaveFocus());

  fireEvent.click(contractCheckbox(81001));
  fireEvent.click(contractCheckbox(81001));
  expect(acknowledgement()).not.toBeChecked();
  expect(confirmButton()).toBeDisabled();
  expect(api.confirm).not.toHaveBeenCalled();
  fireEvent.click(acknowledgement());
  fireEvent.click(confirmButton());
  await waitFor(() => expect(api.confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ receivedCents: 90_000 }),
    "cronologia", "40", credit.postedOn, credit.id, false));

  tab("Contratos");
  fireEvent.change(screen.getByLabelText("Recebimento bancário"), { target: { value: "2026-12-02" } });
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "300,00" } });
  fireEvent.click(contractCheckbox(81001));
  expect(confirmButton()).toBeDisabled();
  fireEvent.click(acknowledgement());
  expect(confirmButton()).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Recebimento bancário"), { target: { value: "2026-12-01" } });
  expect(confirmButton()).toBeDisabled();
  expect(acknowledgement()).not.toBeChecked();
  fireEvent.change(screen.getByLabelText("Recebimento bancário"), { target: { value: "2026-12-03" } });
  expect(screen.queryByRole("checkbox", { name: "Conferi as datas e quero prosseguir." })).not.toBeInTheDocument();
  expect(confirmButton()).toBeEnabled();
}, 10_000);
