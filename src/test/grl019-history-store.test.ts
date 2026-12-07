import { beforeEach, expect, it, vi } from "vitest";

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, rpc } }));
import { clearCloudCache, loadCloudData, loadHistory, saveImport, sessionIsValid, verifyExportRevision } from "@/lib/grl019/history-store";
import { parseGrl019 } from "@/lib/grl019/parse";
import type { Grl019Report } from "@/lib/grl019/report";

const history = Array.from({ length: 1201 }, (_, index) => ({
  id: String(index).padStart(6, "0"), confirmed_at: "2026-12-05T00:00:00Z",
  received_cents: 1, allocations: [{ contract: { key: "test" }, units: 1, brlCents: 1 }], reversed_at: null,
}));

function mockHistory(mode: "complete" | "truncated" | "error" = "complete", savedReport?: unknown) {
  const seen: { start: number; order: string[]; count: boolean }[] = [];
  from.mockImplementation((table) => {
    if (table !== "grl019_conciliacoes") {
      const absent = { select: () => absent, not: () => absent, order: () => absent, limit: () => absent, eq: () => absent,
        maybeSingle: async () => ({ data: savedReport ?? null, error: null }) };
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

beforeEach(() => { clearCloudCache(); from.mockReset(); rpc.mockReset(); });

const state = (revision: string, importId: string | null = null, sessionId = "test-session") => ({
  data: { revision, importId, sessionId, preferences: null }, error: null,
});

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
  rpc.mockResolvedValueOnce(state("10")).mockResolvedValueOnce(state("11"));
  await expect(loadCloudData()).rejects.toThrow("grl019_history_changed");
});

it("restaura colunas originais compactadas, confere a sessão e reutiliza somente dados vigentes", async () => {
  const report: Grl019Report = {
    arquivo: "synthetic.xlsx",
    ...parseGrl019([
      { CONTRATO: "001", "\0-extra": 42, "TP FATURAMENTO": "RECEBIMENTO" },
      { CONTRATO: "002", "\0-extra": null, "TP FATURAMENTO": "RECEBIMENTO" },
    ]),
    columns: ["CONTRATO", "\0-extra", "TP FATURAMENTO"].map((key) => ({ id: key, key, label: key, date: false, date1904: false })),
  };
  rpc.mockResolvedValueOnce({ data: { importedAt: "now", keys: { stable: 0 }, revision: "10" }, error: null });
  await saveImport(report, null, "9");
  const sent = rpc.mock.calls[0][1];
  expect(JSON.parse(sent.p_report)).toMatchObject({ originalEncoding: "columns",
    contratos: [{ original: ["001", 42, "RECEBIMENTO"] }, { original: ["002", null, "RECEBIMENTO"] }],
  });
  const seen = mockHistory("complete", { id: sent.p_id, imported_at: "now", report: sent.p_report, contract_keys: { stable: 0 } });
  rpc.mockResolvedValue(state("10", sent.p_id));
  const first = await loadCloudData();
  expect(first.latest?.report.contratos).toEqual(report.contratos);
  expect(first.latest?.keys).toEqual(["stable", null]);
  const calls = () => from.mock.calls.filter(([table]) => table === "grl019_imports").length;
  expect(calls()).toBe(1);
  rpc.mockClear();
  expect((await loadCloudData()).latest).toBe(first.latest);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(seen).toHaveLength(5);

  rpc.mockResolvedValue(state("11", sent.p_id));
  expect((await loadCloudData()).revision).toBe("11");
  expect(seen).toHaveLength(10);
  expect(calls()).toBe(1);

  rpc.mockResolvedValue(state("11", sent.p_id, "other-session"));
  await loadCloudData();
  expect(seen).toHaveLength(15);
  expect(calls()).toBe(2);

  rpc.mockResolvedValue({ data: null, error: new Error("grl019_forbidden") });
  await expect(loadCloudData()).rejects.toThrow("grl019_forbidden");
});

it("falha de transporte na verificação mantém a sessão fechada", async () => {
  rpc.mockRejectedValue(new Error("offline"));
  await expect(sessionIsValid()).resolves.toBe(false);
});

it("confere a exportação com a revisão e a sessão da leitura completa, sem baixar histórico ou relatório", async () => {
  await expect(verifyExportRevision("10")).rejects.toThrow("grl019_history_incomplete");
  expect(rpc).not.toHaveBeenCalled();
  mockHistory();
  rpc.mockResolvedValue(state("10"));
  await loadCloudData();
  from.mockClear();
  rpc.mockClear();
  await expect(verifyExportRevision("10")).resolves.toBeUndefined();
  expect(rpc).toHaveBeenCalledExactlyOnceWith("grl019_data_revision");
  expect(from).not.toHaveBeenCalled();

  rpc.mockResolvedValue(state("11"));
  await expect(verifyExportRevision("10")).rejects.toThrow("grl019_history_changed");
  rpc.mockResolvedValue(state("10", null, "outra-sessao"));
  await expect(verifyExportRevision("10")).rejects.toThrow("grl019_forbidden");
  rpc.mockRejectedValue(new Error("offline"));
  await expect(verifyExportRevision("10")).rejects.toThrow("grl019_export_unverified");
  expect(from).not.toHaveBeenCalled();
});

it("restaura o cadastro de vários arquivos, conserva a origem e evita duplicar um conflito vigente", async () => {
  const column = (key: string) => ({ id: `original:${JSON.stringify([key, 0])}`, label: key, key, date: false, date1904: false });
  const latestRow = (empresa: string, code: string) => ({
    CONTRATO: "001", "COD.EMPRESA": code, EMPRESA: empresa, "TP FATURAMENTO": "RECEBIMENTO",
  });
  const latest = {
    arquivo: "B.xlsx",
    columns: Object.keys(latestRow("B", "2")).map(column),
    ...parseGrl019([latestRow("B", "2"), latestRow("A", "1")]),
  };
  const archived = { ...latestRow("A", "1"), "CONTRATO CLIENTE": "0042", "\ue0005": 555 };
  const { original, ...contract } = parseGrl019([archived]).contratos[0];
  const columns = Object.keys(original).map((key) => key === "\ue0005"
    ? { ...column(key), id: "original:blank:5", label: "Coluna F" } : column(key));
  mockHistory("complete", { id: "latest", imported_at: "2026-12-07", report: JSON.stringify(latest), contract_keys: { b: 0 } });
  rpc.mockImplementation(async (name, args) => {
    if (name === "grl019_data_revision") {
      return { ...state("10", "latest"), data: { ...state("10", "latest").data, catalogVersion: 6 } };
    }
    expect(name).toBe("grl019_catalog_page");
    expect(args).toEqual({ p_after: "" });
    return { error: null, data: {
      rows: [
        { key: "a", source_import_id: "older", source_current: false, company_code: "1", updated_at: "2026-12-05",
          source_row: { ...contract, original: Object.values(original) } },
        { key: "b", source_import_id: "latest", source_current: true, company_code: "2", updated_at: "2026-12-07", source_row: null },
      ],
      sources: {
        older: { arquivo: "A.xlsx", imported_at: "2026-12-06", report_columns: columns },
        latest: { arquivo: "B.xlsx", imported_at: "2026-12-07", report_columns: latest.columns },
      },
    } };
  });
  const restored = (await loadCloudData()).latest;
  expect(restored?.keys).toEqual(["b", "a"]);
  expect(restored?.report.contratos).toMatchObject([
    { empresa: "B", origem: { desatualizado: false, arquivo: "B.xlsx" } },
    { empresa: "A", contratoCliente: "0042", original: { ["\0" + "5"]: 555 },
      origem: { desatualizado: true, arquivo: "A.xlsx", importadoEm: "2026-12-06", atualizadoEm: "2026-12-05" } },
  ]);
});

it("recarrega a referência oficial e o motivo da pendência com a chave financeira separada", async () => {
  const column = (key: string) => ({ id: key, label: key, key, date: false, date1904: false });
  const row = (mx: string, code: string) => ({
    CONTRATO: mx, EMPRESA: `Cooperativa ${code}`, "COD.EMPRESA": code, "TP FATURAMENTO": "RECEBIMENTO",
  });
  const current = { arquivo: "B.xlsx", columns: Object.keys(row("100", "2")).map(column),
    ...parseGrl019([row("100", "2"), row("101", "2"), row("101", "2")]) };
  const archived = parseGrl019([row("100", "1")]).contratos[0];
  mockHistory("complete", { id: "latest", imported_at: "2026-12-07", report: JSON.stringify(current), contract_keys: { b: 0 } });
  rpc.mockImplementation(async (name) => {
    if (name === "grl019_data_revision") return { data: { ...state("10", "latest").data, catalogVersion: 7 }, error: null };
    expect(name).toBe("grl019_catalog_page");
    return { error: null, data: {
      rows: [
        { key: "b", source_import_id: "latest", source_current: true, company_code: "2", updated_at: "2026-12-07",
          source_row: null, client_contract: "000448", client_contract_carried: true },
        { key: "pending:A", source_import_id: "older", company_code: "1", source_row: archived, reason: "trading" },
        { key: "pending:B", source_import_id: "latest", company_code: "2", source_position: 1, reason: "duplicate" },
      ],
      sources: {
        older: { arquivo: "A.xlsx", imported_at: "2026-12-06", report_columns: current.columns },
        latest: { arquivo: "B.xlsx", imported_at: "2026-12-07", report_columns: current.columns },
      },
    } };
  });

  const latest = (await loadCloudData()).latest;
  expect(latest?.keys).toEqual(["b", null, null]);
  expect(latest?.report.contratos).toMatchObject([
    { empresa: "Cooperativa 2", contratoCliente: "000448", contratoClienteHerdado: true },
    { contrato: "101", pendencia: { arquivo: "B.xlsx", motivo: expect.stringContaining("duplicado") } },
    { contrato: "100", empresa: "Cooperativa 1", pendencia: { arquivo: "A.xlsx", motivo: expect.stringContaining("Trading") } },
  ]);
});

it("carrega o vínculo bancário e mantém as parcelas antigas sem inventar data de recebimento", async () => {
  const snapshot = {
    company: "Cooperativa Sintética", scope: "code:71", account: "•••• 4201",
    postedOn: "2026-12-02", memo: "Crédito sintético", reference: "000172", fitid: "000018", cents: 100,
  };
  const complete = vi.fn().mockResolvedValue({ data: [{
    ...history[0], reversed_at: "2026-12-08T12:00:00Z", grl019_ofx_vinculos: {
      entry_id: "credito-sintetico", origin: "manual", bank_snapshot: snapshot, linked_at: "2026-12-07T12:00:00Z",
    },
  }, { ...history[1], grl019_ofx_vinculos: null }], error: null, count: 2 });
  const query = { order: () => query, range: complete };
  const select = vi.fn(() => query);
  from.mockReturnValue({ select });
  const [linked, manual] = await loadHistory();
  expect(select).toHaveBeenCalledWith(expect.stringContaining("grl019_ofx_vinculos("), { count: "exact" });
  expect(linked.bankLink).toMatchObject({ entryId: "credito-sintetico", origin: "manual", bank: snapshot });
  expect(linked.reversedAt).toBe("2026-12-08T12:00:00Z");
  expect(linked.allocations[0]).not.toHaveProperty("receivedOn");
  expect(manual.bankLink).toBeUndefined();
});

it("verifica o estado bancário selecionado com a sessão e a revisão da exportação", async () => {
  mockHistory();
  rpc.mockResolvedValue(state("10"));
  await loadCloudData();
  rpc.mockClear();

  const entries = { credit: { status: "review", availableCents: null, blockedCents: 700, reason: "FITID em conflito" } };
  rpc.mockResolvedValueOnce({ data: { sessionId: "test-session", revision: "10", entries }, error: null });
  await expect(verifyExportRevision("10", ["credit", "credit"])).resolves.toEqual(entries);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("grl019_ofx_export_state", { p_revision: "10", p_entry_ids: ["credit"] });

  rpc.mockResolvedValueOnce({ data: { sessionId: "nova-sessao", revision: "10", entries }, error: null });
  await expect(verifyExportRevision("10", ["credit"])).rejects.toThrow("grl019_forbidden");
  rpc.mockResolvedValueOnce({ data: null, error: new Error("grl019_history_changed") });
  await expect(verifyExportRevision("10", ["credit"])).rejects.toThrow("grl019_history_changed");

  rpc.mockRejectedValueOnce(new Error("falha ao consultar extrato")).mockResolvedValueOnce(state("10"));
  await expect(verifyExportRevision("10", ["credit"])).resolves.toBeUndefined();
  expect(rpc).toHaveBeenLastCalledWith("grl019_data_revision");
});
