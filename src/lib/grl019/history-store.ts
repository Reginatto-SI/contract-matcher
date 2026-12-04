import { supabase } from "@/integrations/supabase/client";
import { USD_UNITS_PER_CENT } from "./money";
import type { Grl019Report } from "./report";
import type { Allocation, ContractAccount, Reconciliation } from "./session";
import { sanitizePreferences, type ColumnPreference } from "./table-view";
import type { Grl019Contrato } from "./parse";

/** Persistência do GRL019 no Lovable Cloud. Gravações financeiras só passam pelas funções do servidor. */

const serverMessages: Record<string, string> = {
  grl019_forbidden: "Sessão da equipe expirada. Entre novamente com a senha.",
  grl019_insufficient_balance: "O saldo de um dos contratos mudou e não comporta este valor. Atualize a página e revise.",
  grl019_total_mismatch: "A distribuição não corresponde ao valor recebido.",
  grl019_conversion_mismatch: "A conversão com a PTAX informada não confere.",
  grl019_invalid_ptax: "Informe uma PTAX válida para os contratos em dólar.",
  grl019_currency_mismatch: "A moeda do contrato diverge do cadastro salvo. Reimporte o GRL019.",
  grl019_trading_mismatch: "Os contratos precisam ser da mesma trading pagadora.",
  grl019_contract_not_found: "Contrato não encontrado no cadastro salvo. Reimporte o GRL019.",
  grl019_id_conflict: "Conflito de identificação da conciliação. Tente confirmar novamente.",
  grl019_already_reversed: "Esta conciliação já foi estornada.",
  grl019_not_found: "Conciliação não encontrada.",
};

export function cloudErrorMessage(error: unknown) {
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : "";
  return serverMessages[message] ?? "Não foi possível falar com o servidor. Verifique a conexão e tente novamente.";
}

export async function loadHistory(): Promise<Reconciliation[]> {
  const { data, error } = await supabase.from("grl019_conciliacoes")
    .select("id, confirmed_at, received_cents, allocations, reversed_at").order("confirmed_at");
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id, confirmedAt: row.confirmed_at, receivedCents: Number(row.received_cents),
    allocations: row.allocations as unknown as Allocation[], reversedAt: row.reversed_at,
  }));
}

/** Aguarda a gravação real; a mesma id em nova tentativa não duplica a conciliação. */
export async function confirmOnServer(payment: Omit<Reconciliation, "confirmedAt">) {
  const { data, error } = await supabase.rpc("grl019_confirmar", {
    p_id: payment.id, p_received_cents: payment.receivedCents, p_allocations: payment.allocations as never,
  });
  if (error) throw error;
  return data as string;
}

export async function reverseOnServer(id: string) {
  const { data, error } = await supabase.rpc("grl019_estornar", { p_id: id });
  if (error) throw error;
  return data as string;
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

export interface StoredImport { report: Grl019Report; importedAt: string }

export async function loadLatestImport(): Promise<StoredImport | null> {
  const { data, error } = await supabase.from("grl019_imports").select("imported_at, report")
    .not("report", "is", null).order("imported_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  const report = data?.report ? decodeReport(data.report) : null;
  return report ? { report, importedAt: data!.imported_at } : null;
}

export async function saveImport(report: Grl019Report, accounts: ReadonlyMap<Grl019Contrato, ContractAccount>) {
  const contratos = [...accounts.values()].flatMap(({ snapshot }) => snapshot ? [{
    key: snapshot.key, contract: snapshot.contract, company: snapshot.company, currency: snapshot.currency,
    negotiatedUnits: snapshot.negotiatedCents * (snapshot.currency === "USD" ? USD_UNITS_PER_CENT : 1),
    trading: snapshot.trading ?? "",
  }] : []);
  const { data, error } = await supabase.rpc("grl019_registrar_importacao", {
    p_id: crypto.randomUUID(), p_arquivo: report.arquivo, p_total: report.totalArquivo,
    p_recebimentos: report.contratos.length, p_expedicoes: report.expedicoes,
    p_report: encodeReport(report), p_contratos: contratos as never,
  });
  if (error) throw error;
  return data as string;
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
  const { data, error } = await supabase.rpc("grl019_session_ok");
  return !error && data === true;
}
