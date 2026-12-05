import { supabase } from "@/integrations/supabase/client";
import type { Grl019Report } from "./report";
import type { Allocation, Reconciliation } from "./session";
import { sanitizePreferences, type ColumnPreference } from "./table-view";

/** Persistência do GRL019 no Lovable Cloud. Gravações financeiras só passam pelas funções do servidor. */

const serverMessages: Record<string, string> = {
  grl019_forbidden: "Sessão da equipe expirada. Entre novamente com a senha.",
  grl019_insufficient_balance: "O saldo de um dos contratos mudou e não comporta este valor. Atualize a página e revise.",
  grl019_total_mismatch: "A distribuição não corresponde ao valor recebido.",
  grl019_conversion_mismatch: "A conversão com a PTAX informada não confere.",
  grl019_invalid_ptax: "Informe uma PTAX válida para os contratos em dólar.",
  grl019_currency_mismatch: "A moeda do contrato diverge do cadastro salvo. Reimporte o GRL019.",
  grl019_company_mismatch: "Os contratos precisam pertencer à mesma cooperativa.",
  grl019_history_changed: "O histórico mudou. Carregue os dados salvos e confira os saldos novamente.",
  grl019_history_incomplete: "O histórico está incompleto. As gravações permanecem bloqueadas.",
  grl019_stale_import: "A importação vigente mudou. Carregue os dados salvos antes de continuar.",
  grl019_contract_unavailable: "O contrato está ausente ou bloqueado na importação vigente.",
  grl019_invalid_import: "O relatório contém dados ou cabeçalhos incompatíveis com o GRL019.",
  grl019_trading_mismatch: "Os contratos precisam ser da mesma trading pagadora.",
  grl019_contract_not_found: "Contrato não encontrado no cadastro salvo. Reimporte o GRL019.",
  grl019_id_conflict: "Conflito de identificação da conciliação. Tente confirmar novamente.",
  grl019_already_reversed: "Esta conciliação já foi estornada.",
  grl019_not_found: "Conciliação não encontrada.",
};

function errorName(error: unknown) {
  return error && typeof error === "object" && "message" in error ? String(error.message) : "";
}

export function cloudErrorMessage(error: unknown) {
  return serverMessages[errorName(error)] ?? "Não foi possível falar com o servidor. Verifique a conexão e tente novamente.";
}

export function cloudNeedsReload(error: unknown) {
  return ["grl019_history_changed", "grl019_history_incomplete", "grl019_stale_import",
    "grl019_contract_unavailable", "grl019_forbidden", "grl019_already_reversed"].includes(errorName(error));
}

const pageSize = 500;

export async function loadHistory(): Promise<Reconciliation[]> {
  const rows: Reconciliation[] = [];
  let expected: number | null = null;
  const ids = new Set<string>();

  do {
    const { data, count, error } = await supabase.from("grl019_conciliacoes")
      .select("id, confirmed_at, received_cents, allocations, reversed_at", expected === null ? { count: "exact" } : {})
      .order("confirmed_at").order("id").range(rows.length, rows.length + pageSize - 1);
    if (error) throw error;
    expected ??= count;
    if (expected === null || !data || (!data.length && rows.length < expected)) throw new Error("grl019_history_incomplete");
    for (const row of data) {
      const allocations = row.allocations as unknown as Allocation[];
      if (ids.has(row.id) || !Number.isSafeInteger(row.received_cents) || row.received_cents <= 0 ||
        !Array.isArray(allocations) || !allocations.length ||
        allocations.some((item) => !item?.contract?.key || !Number.isSafeInteger(item.units) || item.units <= 0 ||
          !Number.isSafeInteger(item.brlCents) || item.brlCents <= 0) ||
        allocations.reduce((sum, item) => sum + BigInt(item.brlCents), 0n) !== BigInt(row.received_cents)) {
        throw new Error("grl019_history_incomplete");
      }
      ids.add(row.id);
      rows.push({ id: row.id, confirmedAt: row.confirmed_at, receivedCents: row.received_cents, allocations, reversedAt: row.reversed_at });
    }
  } while (rows.length < expected);
  if (rows.length !== expected) throw new Error("grl019_history_incomplete");
  return rows;
}

function requireRevision(data: unknown): string {
  if (typeof data !== "string" || !/^\d+$/.test(data)) throw new Error("grl019_history_incomplete");
  return data;
}

async function readRevision() {
  const { data, error } = await supabase.rpc("grl019_data_revision");
  if (error) throw error;
  return requireRevision(data);
}

export async function loadCloudData() {
  const revision = await readRevision();
  const [rows, latest, shared] = await Promise.all([loadHistory(), loadLatestImport(), loadSharedPreferences()]);
  if (await readRevision() !== revision) throw new Error("grl019_history_changed");
  return { rows, latest, shared, revision };
}

type Confirmed = Pick<Reconciliation, "confirmedAt" | "allocations" | "reversedAt"> & { revision: string };

export async function confirmOnServer(payment: Omit<Reconciliation, "confirmedAt">, importId: string, revision: string) {
  const { data, error } = await supabase.rpc("grl019_confirmar", {
    p_id: payment.id, p_received_cents: payment.receivedCents, p_import_id: importId, p_revision: revision,
    p_allocations: payment.allocations.map(({ contract, brlCents, units, ptaxMicros }) => ({ key: contract.key, brlCents, units, ptaxMicros })),
  });
  if (error) throw error;
  const saved = data as unknown as Confirmed;
  if (typeof saved?.confirmedAt !== "string" || !Array.isArray(saved.allocations) || !saved.allocations.length) {
    throw new Error("grl019_history_incomplete");
  }
  return { ...saved, revision: requireRevision(saved.revision) };
}

export async function reverseOnServer(id: string, revision: string) {
  const { data, error } = await supabase.rpc("grl019_estornar", { p_id: id, p_revision: revision });
  if (error) throw error;
  const saved = data as { reversedAt: string; revision: string };
  if (typeof saved?.reversedAt !== "string") throw new Error("grl019_history_incomplete");
  return { reversedAt: saved.reversedAt, revision: requireRevision(saved.revision) };
}

// Postgres não aceita o caractere nulo, usado nas chaves de colunas sem título.
const NUL = "\\u0000";
const NUL_STORED = "\\ue000";
const encodeReport = (report: Grl019Report) => JSON.stringify(report).split(NUL).join(NUL_STORED);
function decodeReport(text: string): Grl019Report | null {
  try {
    const value = JSON.parse(text.split(NUL_STORED).join(NUL)) as Partial<Grl019Report> | null;
    const valid = !!value && Array.isArray(value.columns) && Array.isArray(value.contratos) && typeof value.arquivo === "string";
    return valid ? value as Grl019Report : null;
  } catch {
    return null;
  }
}

export interface StoredImport {
  id: string;
  report: Grl019Report;
  importedAt: string;
  keys: (string | null)[] | null;
}

function parseImportKeys(keys: unknown, report: Grl019Report) {
  if (keys === null) return null;
  if (!Array.isArray(keys) || keys.length !== report.contratos.length ||
    keys.some((key) => key !== null && (typeof key !== "string" || !key))) {
    throw new Error("grl019_history_incomplete");
  }
  return keys as (string | null)[];
}

export async function loadLatestImport(): Promise<StoredImport | null> {
  const { data, error } = await supabase.from("grl019_imports").select("id, imported_at, report, contract_keys")
    .not("report", "is", null).order("imported_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const report = data.report ? decodeReport(data.report) : null;
  if (!report) throw new Error("grl019_history_incomplete");
  return { id: data.id, report, importedAt: data.imported_at, keys: parseImportKeys(data.contract_keys, report) };
}

export async function saveImport(report: Grl019Report, previousId: string | null, revision: string) {
  const id = crypto.randomUUID();
  const { data, error } = await supabase.rpc("grl019_registrar_importacao", {
    p_id: id, p_arquivo: report.arquivo, p_total: report.totalArquivo,
    p_recebimentos: report.contratos.length, p_expedicoes: report.expedicoes,
    p_report: encodeReport(report), p_previous_import_id: previousId, p_revision: revision,
  });
  if (error) throw error;
  const saved = data as { importedAt: string; keys: unknown; revision: string };
  if (typeof saved?.importedAt !== "string" || saved.keys === null) throw new Error("grl019_history_incomplete");
  return { id, report, importedAt: saved.importedAt, keys: parseImportKeys(saved.keys, report),
    revision: requireRevision(saved.revision) };
}

export async function loadSharedPreferences(): Promise<ColumnPreference[] | null> {
  const { data, error } = await supabase.from("grl019_preferencias").select("columns").eq("id", "shared").maybeSingle();
  if (error) throw error;
  return data ? sanitizePreferences(data.columns) : null;
}

export async function saveSharedPreferences(columns: ColumnPreference[]) {
  const { error } = await supabase.from("grl019_preferencias")
    .upsert({ id: "shared", columns: columns as never, updated_at: new Date().toISOString() });
  if (error) throw error;
}

export async function sessionIsValid() {
  try {
    const { data, error } = await supabase.rpc("grl019_session_ok");
    return !error && data === true;
  } catch {
    return false;
  }
}
