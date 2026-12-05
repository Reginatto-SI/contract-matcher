import { beforeEach, expect, it, vi } from "vitest";

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, rpc } }));
import { loadCloudData, loadHistory, sessionIsValid } from "@/lib/grl019/history-store";

const history = Array.from({ length: 1201 }, (_, index) => ({
  id: String(index).padStart(6, "0"), confirmed_at: "2026-12-05T00:00:00Z",
  received_cents: 1, allocations: [{ contract: { key: "test" }, units: 1, brlCents: 1 }], reversed_at: null,
}));

function mockHistory(mode: "complete" | "truncated" | "error" = "complete") {
  const seen: { start: number; order: string[]; count: boolean }[] = [];
  from.mockImplementation((table) => {
    if (table !== "grl019_conciliacoes") {
      const absent = { select: () => absent, not: () => absent, order: () => absent, limit: () => absent, eq: () => absent,
        maybeSingle: async () => ({ data: null, error: null }) };
      return absent;
    }
    const order: string[] = [];
    return {
      select(_fields: string, options: { count?: string }) {
        const page = {
          order(field: string) { order.push(field); return page; },
          async range(start: number, end: number) {
            seen.push({ start, order, count: options.count === "exact" });
            if (start > 0 && mode !== "complete") {
              return { data: [], count: null, error: mode === "error" ? new Error("offline") : null };
            }
            // Simula limite do servidor menor que o tamanho solicitado.
            return { data: history.slice(start, Math.min(start + 300, end + 1)),
              count: options.count === "exact" ? history.length : null, error: null };
          },
        };
        return page;
      },
    };
  });
  return seen;
}

beforeEach(() => { from.mockReset(); rpc.mockReset(); });

it("recupera todas as páginas com ordem estável e conta os registros uma única vez", async () => {
  const seen = mockHistory();
  const result = await loadHistory();
  expect(result.map(({ id }) => id)).toEqual(history.map(({ id }) => id));
  expect(seen.map(({ start }) => start)).toEqual([0, 300, 600, 900, 1200]);
  expect(seen.every(({ order }) => order.join(",") === "confirmed_at,id")).toBe(true);
  expect(seen.filter(({ count }) => count)).toHaveLength(1);
});

it.each(["truncated", "error"] as const)("recusa histórico parcial (%s)", async (mode) => {
  mockHistory(mode);
  await expect(loadHistory()).rejects.toThrow(mode === "error" ? "offline" : "grl019_history_incomplete");
});

it("não libera um carregamento durante mudança de revisão", async () => {
  mockHistory();
  rpc.mockResolvedValueOnce({ data: "10", error: null }).mockResolvedValueOnce({ data: "11", error: null });
  await expect(loadCloudData()).rejects.toThrow("grl019_history_changed");
});

it("falha de transporte na verificação mantém a sessão fechada", async () => {
  rpc.mockRejectedValue(new Error("offline"));
  await expect(sessionIsValid()).resolves.toBe(false);
});
