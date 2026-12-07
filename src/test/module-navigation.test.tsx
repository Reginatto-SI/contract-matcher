import { transferableAbortController } from "node:util";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import App from "@/App";
import type { Grl019Report } from "@/lib/grl019/report";
import { GRL019_LAYOUT } from "@/lib/grl019/layout";

// O acesso por senha e o servidor ficam simulados: o teste não chama o backend real.
vi.mock("@/components/grl019/TeamGate", () => ({ TeamGate: ({ children }: { children: unknown }) => children }));
vi.mock("@/lib/grl019/ofx-store", async (original) => ({
  ...await original<typeof import("@/lib/grl019/ofx-store")>(),
  bankContext: async () => ({ accounts: [] }), listBankEntries: async () => ({ rows: [], total: 0 }),
}));
vi.mock("@/lib/grl019/history-store", () => ({
  cloudErrorMessage: () => "Falha simulada.",
  cloudNeedsReload: () => false,
  loadCloudData: async () => ({ rows: [], latest: null, shared: null, revision: "0" }),
  saveSharedPreferences: async () => undefined,
  saveImport: async (report: Grl019Report) => ({
    id: "test-import", report, importedAt: new Date(Date.UTC(2026, 0, 1)).toISOString(),
    revision: "1", keys: report.contratos.map(() => "test-contract"),
  }),
  confirmOnServer: async () => new Date(Date.UTC(2026, 0, 1)).toISOString(),
  reverseOnServer: async () => new Date(Date.UTC(2026, 0, 2)).toISOString(),
}));

afterEach(() => vi.unstubAllGlobals());

function spreadsheet(name: string, rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Relatório");
  const bytes: ArrayBuffer = XLSX.write(book, { bookType: "xlsx", type: "array" });
  return Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes });
}

function returnToCenter() {
  fireEvent.click(screen.getByRole("link", { name: "Central de Módulos" }));
}

async function cancelExit() {
  const confirmation = await screen.findByRole("alertdialog", { name: "Sair do módulo?" });
  expect(confirmation).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Continuar análise" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
}

it("abre os módulos pela Central e protege os dados temporários ao sair", async () => {
  // O Request nativo do Node espera um AbortSignal do mesmo runtime.
  vi.stubGlobal("AbortController", transferableAbortController().constructor);
  render(<App />);
  const contracts = () => screen.getByRole("link", { name: /Acessar módulo.*GRL053/ });
  expect(screen.getByRole("heading", { name: "Central de Módulos" })).toBeVisible();
  expect(contracts()).toHaveAttribute("href", "/grl053");
  fireEvent.click(contracts());

  const base = spreadsheet("base.xlsx", [
    [], [],
    ["PLACA", "CONTRATO", "MOD", "NOTA", "CONTR. CLIENTE", "APOS DESC", "EMPRESA"],
    ["ABC1234", "10", "EXP", "456", "123", 100, "Cooperativa de teste"],
  ]);
  fireEvent.change(screen.getByLabelText("Selecione o GRL053"), { target: { files: [base] } });
  await waitFor(() => expect(screen.getByLabelText("Empresa")).toHaveValue("Cooperativa de teste"));
  returnToCenter();
  await cancelExit();
  expect(screen.getByText("base.xlsx")).toBeVisible();

  const complementary = spreadsheet("complementar.xlsx", [
    [],
    ["Placa", "Número NF", "Nr Contr Original", "Total Líquido"],
    ["ABC1234", "456", "123", 100],
  ]);
  fireEvent.change(screen.getByLabelText("Selecione o Inpasa - Sinop"), {
    target: { files: [complementary] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Conferir" }));
  expect(await screen.findByRole("button", { name: "Exportar" })).toBeVisible();

  act(() => window.history.back());
  await cancelExit();
  await waitFor(() => expect(window.location.pathname).toBe("/grl053"));
  expect(screen.getByRole("button", { name: "Exportar" })).toBeVisible();
  returnToCenter();
  fireEvent.click(screen.getByRole("button", { name: "Descartar e sair" }));

  const bank = screen.getByRole("link", { name: /Acessar módulo.*GRL019/ });
  expect(bank).toHaveAttribute("href", "/grl019");
  fireEvent.click(bank);
  const workspaceTab = await screen.findByRole("tab", { name: "Conciliação" });
  expect(workspaceTab).toHaveAttribute("aria-selected", "true");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Contratos" }), { button: 0, ctrlKey: false });
  await waitFor(() => expect(screen.getByRole("button", { name: "Importar GRL019" })).toBeEnabled());
  const report = spreadsheet("recebimentos.xlsx", [
    [], [], [], [], [], [],
    GRL019_LAYOUT.requiredColumns,
    ["13", "Atendido", "1", "Agricultor teste", "", "JM", "US$", "RECEBIMENTO", 500, "20", "1 - Trading teste", 0],
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Importar GRL019" }));
  fireEvent.change(screen.getByLabelText("Selecionar arquivo GRL019"), {
    target: { files: [report] },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Importar$/ }));
  await screen.findByText("recebimentos.xlsx");
  const ptax = screen.getByLabelText("PTAX negociada (USD)");
  fireEvent.change(ptax, { target: { value: "5,10" } });
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  returnToCenter();
  await cancelExit();
  expect(ptax).toHaveValue("5,10");
  expect(screen.getByText(/recebimentos\.xlsx/)).toBeVisible();

  returnToCenter();
  fireEvent.click(screen.getByRole("button", { name: "Descartar e sair" }));
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  fireEvent.click(contracts());
  expect(screen.getByRole("heading", { name: "Iniciar nova conferência" })).toBeVisible();
  expect(screen.queryByText("base.xlsx")).not.toBeInTheDocument();
}, 15_000);
