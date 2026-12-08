import { supabase } from "@/integrations/supabase/client";
import type { BankExportStates } from "./ofx-store";
import { GRL019_LAYOUT } from "./layout";
import type { Grl019Contrato } from "./parse";
import type { Grl019Report, ReportColumn } from "./report";
import type { Allocation, BankLink, Reconciliation } from "./session";
import { sanitizePreferences, type ColumnPreference } from "./table-view";

/** Persistência do GRL019 no Lovable Cloud. Gravações financeiras só passam pelas funções do servidor. */

const serverMessages: Record<string, string> = {
  grl019_catalog_upgrade: "O GRL019 precisa da migration 0004 para preservar referências comerciais e pendências.",
  grl019_ofx_unavailable: "Este crédito está indisponível ou requer revisão no extrato.",
  grl019_ofx_balance: "O saldo bancário disponível não comporta este valor. Confira o extrato.",
  grl019_ofx_scope: "A conciliação deve pertencer à cooperativa vinculada à conta bancária.",
  grl019_ofx_date: "A data de recebimento diverge da data do crédito no extrato.",
  grl019_ofx_manual_review: "Há conciliações manuais compatíveis. Confira o comprovante e revise o crédito no extrato.",
  grl019_ofx_manual: "A conciliação manual está estornada, vinculada ou indisponível.",
  grl019_ofx_document: "Informe um CNPJ completo com dígitos verificadores válidos.",
  grl019_ofx_commercial: "O pagador ou os contratos precisam de uma conferência comercial no cadastro vigente.",
  grl019_invalid_received_date: "Informe uma data válida de recebimento bancário.",
  grl019_forbidden: "Sessão da equipe expirada. Entre novamente com a senha.",
  grl019_insufficient_balance: "O saldo de um dos contratos mudou e não comporta este valor. Atualize a página e revise.",
  grl019_total_mismatch: "A distribuição não corresponde ao valor recebido.",
  grl019_conversion_mismatch: "A conversão com a PTAX informada não confere.",
  grl019_invalid_ptax: "Informe uma PTAX válida para os contratos em dólar.",
  grl019_currency_mismatch: "A moeda do contrato diverge do cadastro salvo. Reimporte o GRL019.",
  grl019_company_mismatch: "Os contratos precisam pertencer à mesma cooperativa.",
  grl019_history_changed: "O histórico mudou. Carregue os dados salvos e confira os saldos novamente.",
  grl019_history_incomplete: "O histórico está incompleto. As gravações permanecem bloqueadas.",
  grl019_export_unverified: "Não foi possível verificar a sessão e a revisão do histórico. Tente novamente.",
  grl019_stale_import: "A importação vigente mudou. Carregue os dados salvos antes de continuar.",
  grl019_contract_unavailable: "O contrato está desatualizado ou bloqueado no cadastro.",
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
      .select("id, confirmed_at, received_cents, allocations, reversed_at, grl019_ofx_vinculos(entry_id, origin, bank_snapshot, linked_at)", expected === null ? { count: "exact" } : {})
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
      const link = row.grl019_ofx_vinculos;
      if (link && (!(link.origin === "manual" || link.origin === "ofx") || !link.bank_snapshot)) {
        throw new Error("grl019_history_incomplete");
      }
      const bankLink: BankLink | undefined = link ? { entryId: link.entry_id, origin: link.origin as BankLink["origin"],
        bank: link.bank_snapshot as unknown as BankLink["bank"], linkedAt: link.linked_at } : undefined;
      rows.push({ id: row.id, confirmedAt: row.confirmed_at, receivedCents: row.received_cents, allocations,
        reversedAt: row.reversed_at, ...(bankLink && { bankLink }) });
    }
  } while (rows.length < expected);
  if (rows.length !== expected) throw new Error("grl019_history_incomplete");
  return rows;
}

function requireRevision(data: unknown): string {
  if (typeof data !== "string" || !/^\d+$/.test(data)) throw new Error("grl019_history_incomplete");
  return data;
}

interface CloudState {
  revision: string;
  sessionId: string;
  importId: string | null;
  catalogVersion?: number;
  ofxCommercialGuard?: boolean;
}

let cached: (CloudState & { rows: Reconciliation[]; latest: StoredImport | null }) | null = null;
let cacheEpoch = 0;

export function clearCloudCache() {
  cached = null;
  cacheEpoch++;
}

async function readCloudState() {
  const { data, error } = await supabase.rpc("grl019_data_revision");
  if (error) throw error;
  const state = data as unknown as CloudState & { preferences: unknown };
  if (!state?.sessionId || typeof state.sessionId !== "string" ||
    (state.importId !== null && typeof state.importId !== "string")) throw new Error("grl019_history_incomplete");
  return {
    revision: requireRevision(state.revision), sessionId: state.sessionId, importId: state.importId,
    catalogVersion: state.catalogVersion,
    ofxCommercialGuard: state.ofxCommercialGuard === true,
    shared: state.preferences == null ? null : sanitizePreferences(state.preferences),
  };
}

export async function loadCloudData() {
  const epoch = cacheEpoch;
  const { revision, importId, sessionId, catalogVersion, shared, ofxCommercialGuard } = await readCloudState();
  if (epoch !== cacheEpoch) throw new Error("grl019_history_changed");
  const previous = cached?.sessionId === sessionId ? cached : null;
  const fiscalPayerAvailable = catalogVersion === 8;
  if (previous?.revision === revision && previous.importId === importId &&
    previous.catalogVersion === catalogVersion && previous.ofxCommercialGuard === ofxCommercialGuard) {
    return { rows: previous.rows, latest: previous.latest, revision, shared, fiscalPayerAvailable, ofxCommercialGuard };
  }
  const [rows, latest] = await Promise.all([
    loadHistory(), previous?.importId === importId && previous.catalogVersion === catalogVersion ? previous.latest : loadLatestImport(importId, catalogVersion),
  ]);
  const after = await readCloudState();
  if (after.revision !== revision || after.importId !== importId || after.sessionId !== sessionId ||
    after.catalogVersion !== catalogVersion || after.ofxCommercialGuard !== ofxCommercialGuard || epoch !== cacheEpoch) {
    throw new Error("grl019_history_changed");
  }
  cached = { rows, latest, revision, importId, sessionId, catalogVersion, ofxCommercialGuard };
  return { rows, latest, revision, shared: after.shared, fiscalPayerAvailable, ofxCommercialGuard };
}

export async function verifyExportRevision(revision: string, entryIds: string[] = []): Promise<BankExportStates | undefined> {
  const previous = cached;
  if (!previous || previous.revision !== revision) throw new Error("grl019_history_incomplete");
  if (entryIds.length) {
    const { data, error } = await supabase.rpc("grl019_ofx_export_state", {
      p_revision: revision, p_entry_ids: [...new Set(entryIds)],
    }).then((response) => response, (error: unknown) => ({ data: null, error }));
    if (cloudNeedsReload(error)) throw error;
    const bank = data as unknown as { sessionId: string; revision: string; entries: BankExportStates } | null;
    if (!error && bank?.sessionId && bank.revision) {
      if (bank.sessionId !== previous.sessionId) throw new Error("grl019_forbidden");
      if (cached !== previous || bank.revision !== revision) throw new Error("grl019_history_changed");
      return bank.entries;
    }
    // A exportação financeira ainda exige a conferência da sessão e da revisão.
    // Sem leitura bancária verificável, o Excel sinaliza situação indisponível.
  }
  const current = await readCloudState().catch((error: unknown) => {
    if (cloudNeedsReload(error)) throw error;
    throw new Error("grl019_export_unverified");
  });
  if (current.sessionId !== previous.sessionId) throw new Error("grl019_forbidden");
  if (cached !== previous || current.revision !== revision || current.importId !== previous.importId) {
    throw new Error("grl019_history_changed");
  }
}

type Confirmed = Pick<Reconciliation, "confirmedAt" | "allocations" | "reversedAt" | "bankLink"> & { revision: string };

export async function confirmOnServer(payment: Omit<Reconciliation, "confirmedAt">, importId: string, revision: string, receivedOn: string, bankEntryId?: string, distinctReceipt = false) {
  const previous = cached;
  const { data, error } = await supabase.rpc("grl019_confirmar", {
    p_id: payment.id, p_received_cents: payment.receivedCents, p_import_id: importId, p_revision: revision, p_received_on: receivedOn,
    ...(bankEntryId && { p_bank_entry: bankEntryId, p_distinct_receipt: distinctReceipt }),
    p_allocations: payment.allocations.map(({ contract, brlCents, units, ptaxMicros }) => ({ key: contract.key, brlCents, units, ptaxMicros })),
  });
  if (error) throw error;
  const saved = data as unknown as Confirmed;
  if ((bankEntryId && saved?.bankLink?.entryId !== bankEntryId) || typeof saved?.confirmedAt !== "string" || !Array.isArray(saved.allocations) || !saved.allocations.length) {
    throw new Error("grl019_history_incomplete");
  }
  const nextRevision = requireRevision(saved.revision);
  if (previous && cached === previous && previous.revision === revision && previous.importId === importId) {
    const confirmed = { ...saved, id: payment.id, receivedCents: payment.receivedCents };
    cached = { ...previous, revision: nextRevision, rows: [...previous.rows.filter(({ id }) => id !== payment.id), confirmed] };
  }
  return { ...saved, revision: nextRevision };
}

export async function linkManualOnServer(entryId: string, paymentId: string, revision: string) {
  const { error } = await supabase.rpc("grl019_ofx_link_manual", {
    p_entry_id: entryId, p_payment_id: paymentId, p_revision: revision,
  });
  if (error) throw error;
}

export async function reverseOnServer(id: string, revision: string) {
  const previous = cached;
  const { data, error } = await supabase.rpc("grl019_estornar", { p_id: id, p_revision: revision });
  if (error) throw error;
  const saved = data as { reversedAt: string; revision: string };
  if (typeof saved?.reversedAt !== "string") throw new Error("grl019_history_incomplete");
  const nextRevision = requireRevision(saved.revision);
  if (previous && cached === previous && previous.revision === revision) {
    cached = { ...previous, revision: nextRevision, rows: previous.rows.map((row) => row.id === id ? { ...row, reversedAt: saved.reversedAt } : row) };
  }
  return { reversedAt: saved.reversedAt, revision: nextRevision };
}

// Postgres não aceita o caractere nulo, usado nas chaves de colunas sem título.
const NUL = "\\u0000";
const NUL_STORED = "\\ue000";
function encodeReport(report: Grl019Report, fiscalPayerAvailable: boolean) {
  const keys = report.columns.map(({ key }) => key);
  return JSON.stringify({ ...report, commercialShipments: fiscalPayerAvailable ? report.commercialShipments : undefined,
    originalEncoding: "columns", contratos: report.contratos.map(({ original, ...contract }) => ({
    ...contract, original: keys.map((key) => original[key] ?? null),
  })) }).split(NUL).join(NUL_STORED);
}

function decodeReport(text: string): Grl019Report | null {
  try {
    return restoreReport(JSON.parse(text.split(NUL_STORED).join(NUL)));
  } catch {
    return null;
  }
}

function restoreReport(value: (Grl019Report & { originalEncoding?: string }) | null): Grl019Report | null {
  if (!value || !Array.isArray(value.columns) || !Array.isArray(value.contratos) || typeof value.arquivo !== "string") return null;
  if (value.originalEncoding === undefined) return value;
  if (value.originalEncoding !== "columns") return null;
  const keys = value.columns.map(({ key }) => key);
  if (keys.some((key) => typeof key !== "string") || new Set(keys).size !== keys.length) return null;
  for (const contract of value.contratos) {
    const cells = contract.original;
    if (!Array.isArray(cells) || cells.length !== keys.length) return null;
    const original = Object.create(null) as typeof contract.original;
    for (let index = 0; index < keys.length; index++) original[keys[index]] = cells[index];
    contract.original = original;
  }
  return value;
}

export interface StoredImport {
  id: string;
  report: Grl019Report;
  importedAt: string;
  keys: (string | null)[] | null;
}

function parseImportKeys(keys: unknown, report: Grl019Report) {
  if (keys === null) return null;
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) throw new Error("grl019_history_incomplete");
  const positions = Array<string | null>(report.contratos.length).fill(null);
  for (const [key, pos] of Object.entries(keys)) {
    if (!key || typeof pos !== "number" || !Number.isSafeInteger(pos) || pos < 0 || pos >= positions.length || positions[pos] !== null) {
      throw new Error("grl019_history_incomplete");
    }
    positions[pos] = key;
  }
  return positions;
}

async function loadLatestImport(id: string | null, catalogVersion?: number): Promise<StoredImport | null> {
  if (id === null) return null;
  const { data, error } = await supabase.from("grl019_imports").select("id, imported_at, report, contract_keys")
    .eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data || data.id !== id) throw new Error("grl019_history_incomplete");
  const report = data.report ? decodeReport(data.report) : null;
  if (!report) throw new Error("grl019_history_incomplete");
  const latest = { id: data.id, report, importedAt: data.imported_at, keys: parseImportKeys(data.contract_keys, report) };
  return (catalogVersion === 6 || catalogVersion === 7 || catalogVersion === 8) && latest.keys ? loadCatalog(latest, catalogVersion) : latest;
}

interface CatalogSource {
  arquivo: string;
  imported_at: string;
  report_columns: ReportColumn[];
}

interface CatalogRow {
  key: string;
  source_import_id: string;
  source_row: unknown;
  source_current: boolean;
  company_code: string | null;
  updated_at: string | null;
  client_contract?: string | null;
  client_contract_carried?: boolean | null;
  source_position?: number | null;
  reason?: string | null;
}

const pendingReasons: Record<string, string> = {
  identity: "Identificação do contrato ou da cooperativa incompleta.",
  duplicate: "Contrato duplicado na extração da cooperativa.",
  trading: "Trading vinculada ausente ou inválida.",
  currency: "Moeda do contrato não reconhecida.",
  amount: "Valor de negociação inválido para conciliação.",
  conflict: "Conflito de identificação ou divergência com o cadastro financeiro.",
};

async function loadCatalog(latest: StoredImport, catalogVersion: number): Promise<StoredImport> {
  if (!latest.keys) throw new Error("grl019_history_incomplete");
  const keys = [...latest.keys];
  const latestPending = new Set<number>();
  const report = { ...latest.report, columns: [...latest.report.columns], contratos: [...latest.report.contratos] };
  const positions = new Map(keys.flatMap((key, index) => key ? [[key, index] as const] : []));
  const header = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
  const managed = new Set([...GRL019_LAYOUT.requiredColumns, "COD.EMPRESA", "CONTRATO CLIENTE"]);
  const identity = (column: ReportColumn) => managed.has(header(column.label)) ? header(column.label) : column.id;
  const columns = new Map(report.columns.map((column) => [identity(column), column]));
  const columnKeys = new Set(report.columns.map(({ key }) => key));
  const seen = new Set<string>();
  let after = "";

  for (;;) {
    const { data, error } = await supabase.rpc("grl019_catalog_page", { p_after: after });
    if (error) throw error;
    const page = data as unknown as { rows: CatalogRow[]; sources: Record<string, CatalogSource> };
    if (!Array.isArray(page?.rows) || !page.sources) throw new Error("grl019_history_incomplete");
    for (const entry of page.rows) {
      if (!entry.key || seen.has(entry.key)) throw new Error("grl019_history_incomplete");
      seen.add(entry.key);
      const source = page.sources[entry.source_import_id];
      if (!Array.isArray(source?.report_columns)) throw new Error("grl019_history_incomplete");
      const pendencia = entry.reason ? {
        motivo: pendingReasons[entry.reason] ?? pendingReasons.conflict,
        arquivo: source.arquivo, importadoEm: source.imported_at,
      } : undefined;
      const origem = { arquivo: source.arquivo, importadoEm: source.imported_at,
        atualizadoEm: entry.updated_at ?? source.imported_at, desatualizado: !entry.source_current };
      const withCatalog = (row: Grl019Contrato) => ({
        ...row, codigoCooperativa: entry.company_code ?? undefined,
        contratoCliente: entry.client_contract ?? row.contratoCliente,
        contratoClienteHerdado: entry.client_contract_carried === true,
        origem: pendencia ? undefined : origem, pendencia,
      });

      const index = positions.get(entry.key);
      if (entry.source_import_id === latest.id) {
        if (pendencia) {
          const position = entry.source_position;
          if (typeof position !== "number" || !Number.isSafeInteger(position) || position < 0 ||
            position >= latest.report.contratos.length || keys[position] || latestPending.has(position)) {
            throw new Error("grl019_history_incomplete");
          }
          latestPending.add(position);
          report.contratos[position] = withCatalog(report.contratos[position]);
        } else {
          if (index === undefined) throw new Error("grl019_history_incomplete");
          report.contratos[index] = withCatalog(report.contratos[index]);
        }
        continue;
      }
      if (!entry.source_row || typeof entry.source_row !== "object" || index !== undefined) {
        throw new Error("grl019_history_incomplete");
      }
      const archived = entry.source_row as { original: unknown };
      const sourceReport = decodeReport(JSON.stringify({
        arquivo: source.arquivo, columns: source.report_columns, contratos: [archived],
        originalEncoding: Array.isArray(archived.original) ? "columns" : undefined,
      }).split("\ue000").join(NUL_STORED));
      if (!sourceReport) throw new Error("grl019_history_incomplete");
      const row = sourceReport.contratos[0];
      const original: typeof row.original = Object.create(null);
      const formattedIds: Record<string, string> = Object.create(null);
      for (const column of sourceReport.columns) {
        let target = columns.get(identity(column));
        if (!target) {
          let key = column.key;
          while (columnKeys.has(key)) key = `\0catalog:${key}`;
          target = { ...column, key };
          columnKeys.add(key);
          columns.set(identity(target), target);
          report.columns.push(target);
        }
        const value = row.original[column.key];
        original[target.key] = typeof value === "number" && column.date && target.date && column.date1904 !== target.date1904
          ? value + (column.date1904 ? 1462 : -1462) : value;
        const formatted = row.formattedIds?.[column.key];
        if (formatted !== undefined) formattedIds[target.key] = formatted;
      }
      report.contratos.push(withCatalog({ ...row, original, formattedIds }));
      keys.push(pendencia ? null : entry.key);
    }
    if (page.rows.length < 200) break;
    after = page.rows[page.rows.length - 1].key;
  }
  if ([...positions.keys()].some((key) => !seen.has(key))) throw new Error("grl019_history_incomplete");
  const identifier = (value: string) => header(value).replace(/^0+(?=\d+$)/, "");
  const companyKey = columns.get("COD.EMPRESA")?.key;
  const scope = (row: Grl019Contrato) => ({
    code: identifier(row.codigoCooperativa || String(companyKey ? row.original[companyKey] ?? "" : "")),
    name: header(row.empresa),
  });
  const registered = new Map<string, (ReturnType<typeof scope> & { row: Grl019Contrato })[]>();
  report.contratos.forEach((row, index) => {
    if (!keys[index]) return;
    const mx = identifier(row.contrato);
    const scopes = registered.get(mx) ?? [];
    scopes.push({ ...scope(row), row });
    registered.set(mx, scopes);
  });
  const rows = report.contratos.flatMap((row, index) => {
    const key = keys[index];
    if (key) return [{ row, key }];
    const { code, name } = scope(row);
    if (catalogVersion >= 7 && !row.pendencia) return [];
    const matches = registered.get(identifier(row.contrato))?.filter((other) =>
      code && other.code ? code === other.code : !!name && name === other.name) ?? [];
    if (catalogVersion >= 7 && row.pendencia && matches.length === 1 &&
      matches[0].row.origem?.desatualizado && !matches[0].row.pendencia) {
      matches[0].row.pendencia = row.pendencia;
      return [];
    }
    return catalogVersion === 6 && matches.length > 0 ? [] : [{ row, key }];
  });
  return { ...latest, report: { ...report, contratos: rows.map(({ row }) => row) }, keys: rows.map(({ key }) => key) };
}

export async function saveImport(report: Grl019Report, previousId: string | null, revision: string) {
  const previous = cached;
  const epoch = cacheEpoch;
  if (previous && previous.catalogVersion !== 7 && previous.catalogVersion !== 8) throw new Error("grl019_catalog_upgrade");
  const id = crypto.randomUUID();
  const { data, error } = await supabase.rpc("grl019_registrar_importacao", {
    p_id: id, p_arquivo: report.arquivo, p_total: report.totalArquivo,
    p_recebimentos: report.contratos.length, p_expedicoes: report.expedicoes,
    p_report: encodeReport(report, previous?.catalogVersion === 8), p_previous_import_id: previousId, p_revision: revision,
  });
  if (error) throw error;
  const saved = data as { importedAt: string; keys: unknown; revision: string; consolidated?: boolean };
  if (typeof saved?.importedAt !== "string" || saved.keys === null) throw new Error("grl019_history_incomplete");
  let latest: StoredImport & { revision: string } = { id, report: { ...report, commercialShipments: undefined },
    importedAt: saved.importedAt, keys: parseImportKeys(saved.keys, report),
    revision: requireRevision(saved.revision) };
  if (saved.consolidated) {
    try {
      const consolidated = await loadCatalog(latest, previous?.catalogVersion ?? 7);
      const state = await readCloudState();
      if (state.importId !== id || state.revision !== latest.revision || (previous && (state.sessionId !== previous.sessionId || cacheEpoch !== epoch))) {
        throw new Error("grl019_history_changed");
      }
      latest = { ...consolidated, revision: latest.revision };
    } catch {
      clearCloudCache();
      throw new Error("grl019_history_changed");
    }
  }
  if (previous && cached === previous && previous.revision === revision && previous.importId === previousId) {
    cached = { ...previous, latest, importId: id, revision: latest.revision };
  }
  return latest;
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
