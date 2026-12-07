import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";
import Grl019 from "@/pages/Grl019";
import type { BankEntry } from "@/lib/grl019/ofx-store";
import type { Reconciliation } from "@/lib/grl019/session";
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

it("abre a conciliação pelo extrato, restringe a cooperativa, confirma uma parcela e restitui pelo histórico", async () => {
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
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <Grl019 /> }])} />);
  await screen.findByText("GRL019-sintetico.xlsx");
  function tab(name: string) { fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false }); }

  tab("Extrato bancário");
  const bankSearch = screen.getByLabelText("Pesquisar extrato");
  fireEvent.change(bankSearch, { target: { value: "grãos" } });
  const action = await screen.findByRole("button", { name: "Conciliar" });
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  const review = await screen.findByRole("dialog", { name: "Confira a conciliação manual" });
  expect(api.confirm).not.toHaveBeenCalled();
  expect(within(review).getByLabelText("Vincular conciliação manual existente")).toHaveValue("");
  fireEvent.click(within(review).getByRole("button", { name: "É outro recebimento" }));
  expect(screen.getByRole("tab", { name: "Contratos" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByLabelText("Valor recebido (R$)")).toHaveValue("900,00");
  expect(screen.getByLabelText("Recebimento bancário")).toHaveValue(credit.postedOn);
  expect(screen.getByLabelText("Recebimento bancário")).toHaveAttribute("readonly");
  expect(screen.getByText(/FITID 000741/)).toBeVisible();
  expect(screen.queryByText(/Outro nome fictício/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Pesquisa global"), { target: { value: "123" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Selecionar contrato 123/ }));
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "950,00" } });
  expect(screen.getByText("O valor excede o saldo do crédito bancário.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Confirmar conciliação" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Valor recebido (R$)"), { target: { value: "300,00" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar conciliação" }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({
    receivedCents: 30000, allocations: [expect.objectContaining({ brlCents: 30000 })],
  }), "importacao-teste", "16", credit.postedOn, credit.id, true));
  await screen.findByText("Parcialmente conciliado", { selector: "div.inline-flex" });
  expect(screen.getByLabelText("Pesquisar extrato")).toHaveValue("grãos");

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
  tab("Extrato bancário");
  await screen.findByText("Pendente", { selector: "div.inline-flex" });
}, 10_000);
