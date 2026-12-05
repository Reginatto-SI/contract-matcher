import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";

const { getSession, onAuthStateChange, setSession, invoke, verifySession } = vi.hoisted(() => ({
  getSession: vi.fn(), onAuthStateChange: vi.fn(), setSession: vi.fn(), invoke: vi.fn(), verifySession: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession, onAuthStateChange, setSession }, functions: { invoke } },
}));
vi.mock("@/lib/grl019/history-store", () => ({ sessionIsValid: verifySession, clearCloudCache: vi.fn() }));
import { TeamGate } from "@/components/grl019/TeamGate";

function renderGate() {
  render(<MemoryRouter><TeamGate><p>Dados protegidos</p></TeamGate></MemoryRouter>);
}
beforeEach(() => {
  vi.resetAllMocks();
  getSession.mockResolvedValue({ data: { session: null }, error: null });
  onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
});

it("mantém o conteúdo fechado se a verificação da sessão salva falhar", async () => {
  getSession.mockResolvedValue({ data: { session: {} }, error: null });
  verifySession.mockRejectedValue(new Error("offline"));
  renderGate();
  await screen.findByRole("button", { name: "Entrar" });
  expect(screen.queryByText("Dados protegidos")).not.toBeInTheDocument();
});

it("exige sessão validada no servidor após a troca de tokens", async () => {
  invoke.mockResolvedValue({ data: { ok: true, access_token: "test-access", refresh_token: "test-refresh" }, error: null });
  setSession.mockResolvedValue({ data: { session: {} }, error: null });
  verifySession.mockResolvedValue(false);
  renderGate();
  fireEvent.change(await screen.findByLabelText("Senha da equipe"), { target: { value: "entrada-sintetica" } });
  fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível verificar a sessão");
  expect(screen.queryByText("Dados protegidos")).not.toBeInTheDocument();
});
