import { sql } from "drizzle-orm";
import {
  bigint, bigserial, boolean, check, date as civilDate, foreignKey, index, integer, jsonb, pgPolicy, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

// A migration SQL também contém funções, GRANTs e a transição de versões legadas.
const date = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });
const team = sql`(select public.grl019_is_team())`;
const teamRead = (name: string) => pgPolicy(name, { for: "select", to: "authenticated", using: team });

export const grl019AuthState = pgTable("grl019_auth_state", {
  id: integer("id").primaryKey().default(1),
  version: text("version"),
  userId: uuid("user_id"),
  updatedAt: date("updated_at").notNull().defaultNow(),
  dataRevision: bigint("data_revision", { mode: "number" }).notNull().default(0),
}, (table) => [check("grl019_auth_state_id_check", sql`${table.id} = 1`)]).enableRLS();

export const grl019TeamSessions = pgTable("grl019_team_sessions", {
  sessionId: uuid("session_id").primaryKey(),
  version: text("version").notNull(),
}).enableRLS();

export const grl019LoginAttempts = pgTable("grl019_login_attempts", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  ip: text("ip").notNull(),
  ok: boolean("ok").notNull(),
  attemptedAt: date("attempted_at").notNull().defaultNow(),
}, (table) => [
  index("grl019_login_attempts_ip_idx").on(table.ip, table.attemptedAt.desc()),
  index("grl019_login_attempts_time_idx").on(table.attemptedAt),
]).enableRLS();

export const grl019Imports = pgTable("grl019_imports", {
  id: uuid("id").primaryKey(),
  file: text("arquivo").notNull(),
  importedAt: date("imported_at").notNull().defaultNow(),
  total: integer("total_arquivo").notNull().default(0),
  receipts: integer("recebimentos").notNull().default(0),
  shipments: integer("expedicoes").notNull().default(0),
  report: text("report"),
  reportColumns: jsonb("report_columns"),
  contractKeys: jsonb("contract_keys"),
  validatedRevision: bigint("validated_revision", { mode: "number" }),
}, (table) => [
  index("grl019_imports_imported_idx").on(table.importedAt.desc()),
  teamRead("Equipe le importacoes"),
]).enableRLS();

export const grl019Contracts = pgTable("grl019_contratos", {
  key: text("key").primaryKey(),
  contract: text("contract").notNull(),
  company: text("company").notNull().default(""),
  currency: text("currency").notNull(),
  negotiatedUnits: bigint("negotiated_units", { mode: "number" }).notNull(),
  trading: text("trading"),
  importId: uuid("import_id").notNull(),
  updatedAt: date("updated_at").notNull().defaultNow(),
  snapshot: jsonb("snapshot"),
  companyScope: text("company_scope"),
  sourceImportId: uuid("source_import_id"),
  sourceRow: jsonb("source_row"),
  sourceCurrent: boolean("source_current").notNull().default(false),
}, (table) => [
  check("grl019_contratos_currency_check", sql`${table.currency} in ('BRL', 'USD')`),
  check("grl019_contratos_negotiated_units_check", sql`${table.negotiatedUnits} > 0`),
  index("grl019_contratos_import_idx").on(table.importId),
  teamRead("Equipe le contratos"),
]).enableRLS();

export const grl019PendingContracts = pgTable("grl019_pendencias", {
  key: text("key").primaryKey(),
  number: text("contract_number").notNull(),
  companyCode: text("company_code").notNull(),
  companyName: text("company_name").notNull(),
  sourceImportId: uuid("source_import_id").notNull(),
  sourcePosition: integer("source_position").notNull(),
  sourceRow: jsonb("source_row"),
  reason: text("reason").notNull(),
}, (table) => [
  index("grl019_pendencias_source_idx").on(table.sourceImportId),
  index("grl019_pendencias_number_idx").on(table.number),
  teamRead("Equipe le pendencias"),
]).enableRLS();

export const grl019CommercialLinks = pgTable("grl019_vinculos_comerciais", {
  contractKey: text("contract_key").notNull().references(() => grl019Contracts.key),
  companyScope: text("company_scope").notNull(),
  shipment: text("shipment").notNull(),
  tradingRef: text("trading_ref").notNull(),
  clifor: text("clifor").notNull(),
  cnpj: text("cnpj").notNull(),
  legalName: text("legal_name").notNull(),
  sourceImportId: uuid("source_import_id").notNull().references(() => grl019Imports.id),
  verified: boolean("verified").notNull(),
}, (table) => [
  primaryKey({ name: "grl019_vinculos_comerciais_pk", columns: [table.contractKey, table.companyScope, table.shipment, table.tradingRef, table.clifor, table.cnpj] }),
  index("grl019_vinculos_comerciais_scope_document_idx").on(table.companyScope, table.cnpj),
]).enableRLS();

export const grl019Reconciliations = pgTable("grl019_conciliacoes", {
  id: text("id").primaryKey(),
  confirmedAt: date("confirmed_at").notNull().defaultNow(),
  receivedCents: bigint("received_cents", { mode: "number" }).notNull(),
  allocations: jsonb("allocations").notNull().default(sql`'[]'::jsonb`),
  createdAt: date("created_at").notNull().defaultNow(),
  reversedAt: date("reversed_at"),
  requestHash: text("request_hash"),
}, (table) => [
  index("grl019_conciliacoes_confirmed_idx").on(table.confirmedAt),
  index("grl019_conciliacoes_history_idx").on(table.confirmedAt, table.id),
  index("grl019_conciliacoes_active_allocations_idx")
    .using("gin", table.allocations.op("jsonb_path_ops")).where(sql`${table.reversedAt} is null`),
  teamRead("Equipe le conciliacoes"),
]).enableRLS();

export const grl019Preferences = pgTable("grl019_preferencias", {
  id: text("id").primaryKey().default("shared"),
  columns: jsonb("columns").notNull().default(sql`'[]'::jsonb`),
  updatedAt: date("updated_at").notNull().defaultNow(),
}, (table) => [
  check("grl019_preferencias_id_check", sql`${table.id} = 'shared'`),
  check("grl019_preferencias_columns_check", sql`jsonb_typeof(${table.columns}) = 'array'`),
  teamRead("Equipe le preferencias"),
  pgPolicy("Equipe cria preferencias", { for: "insert", to: "authenticated", withCheck: team }),
  pgPolicy("Equipe altera preferencias", { for: "update", to: "authenticated", using: team, withCheck: team }),
]).enableRLS();

export const grl019BankAccounts = pgTable("grl019_ofx_contas", {
  id: uuid("id").primaryKey().defaultRandom(),
  bank: text("bank").notNull(),
  account: text("account").notNull(),
  companyScope: text("company_scope").notNull(),
  company: text("company").notNull(),
  createdAt: date("created_at").notNull().defaultNow(),
}, (table) => [unique("grl019_ofx_conta_identity").on(table.bank, table.account)]).enableRLS();

export const grl019BankImports = pgTable("grl019_ofx_importacoes", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id").notNull().references(() => grl019BankAccounts.id),
  startOn: civilDate("start_on").notNull(),
  endOn: civilDate("end_on").notNull(),
  fingerprint: text("fingerprint").notNull(),
  entryCount: integer("entry_count").notNull(),
  importedAt: date("imported_at").notNull().defaultNow(),
}, (table) => [unique("grl019_ofx_import_identity").on(table.accountId, table.fingerprint)]).enableRLS();

export const grl019BankEntries = pgTable("grl019_ofx_lancamentos", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id").notNull().references(() => grl019BankAccounts.id),
  importId: uuid("import_id").notNull().references(() => grl019BankImports.id),
  fitid: text("fitid").notNull(),
  fingerprint: text("fingerprint").notNull(),
  postedOn: civilDate("posted_on").notNull(),
  type: text("type").notNull(),
  cents: bigint("cents", { mode: "number" }).notNull(),
  memo: text("memo").notNull(),
  reference: text("reference"),
  review: text("review"),
  nonGrain: boolean("non_grain").notNull().default(false),
  classifiedAt: date("classified_at"),
}, (table) => [
  unique("grl019_ofx_lancamento_identity").on(table.accountId, table.fitid, table.fingerprint),
  index("grl019_ofx_lancamento_importacao").on(table.importId),
  index("grl019_ofx_lancamento_data").on(table.postedOn.desc(), table.id),
  index("grl019_ofx_lancamento_referencia").on(table.accountId, table.reference, table.postedOn),
  check("grl019_ofx_lancamento_valor", sql`${table.cents} <> 0 and abs(${table.cents}) <= 9007199254740991`),
  check("grl019_ofx_lancamento_revisao", sql`${table.review} in ('conflict', 'unstable')`),
]).enableRLS();

export const grl019BankLinks = pgTable("grl019_ofx_vinculos", {
  reconciliationId: text("reconciliation_id").primaryKey().references(() => grl019Reconciliations.id),
  entryId: uuid("entry_id").notNull().references(() => grl019BankEntries.id),
  origin: text("origin").notNull(),
  bankSnapshot: jsonb("bank_snapshot").notNull(),
  linkedAt: date("linked_at").notNull().defaultNow(),
}, (table) => [
  index("grl019_ofx_vinculos_entry_idx").on(table.entryId),
  check("grl019_ofx_vinculos_origem", sql`${table.origin} in ('ofx', 'manual')`),
  teamRead("Equipe le vinculos bancarios"),
]).enableRLS();

export const grl019BankCommercialReviews = pgTable("grl019_ofx_validacoes_comerciais", {
  entryId: uuid("entry_id").notNull(),
  companyScope: text("company_scope").notNull(),
  payerCnpj: text("payer_cnpj").notNull(),
  contractorCnpj: text("contractor_cnpj").notNull(),
  clifor: text("clifor").notNull(),
  tradingRef: text("trading_ref").notNull(),
  origin: text("origin").notNull(),
  validatedAt: date("validated_at").notNull().defaultNow(),
  review: boolean("review").notNull().default(false),
}, (table) => [
  foreignKey({ name: "grl019_validacoes_lancamento_fk", columns: [table.entryId], foreignColumns: [grl019BankEntries.id] }),
  primaryKey({ name: "grl019_ofx_validacoes_comerciais_pk", columns: [table.entryId, table.payerCnpj, table.contractorCnpj, table.clifor, table.tradingRef] }),
  uniqueIndex("grl019_ofx_validacoes_comerciais_active_entry").on(table.entryId).where(sql`not ${table.review}`),
  index("grl019_ofx_validacoes_comerciais_scope_payer").on(table.companyScope, table.payerCnpj),
  check("grl019_ofx_validacoes_comerciais_origin", sql`${table.origin} in ('memo', 'comprovante')`),
  check("grl019_ofx_validacoes_comerciais_root", sql`${table.payerCnpj} ~ '^[0-9]{14}$' and ${table.contractorCnpj} ~ '^[0-9]{14}$' and left(${table.payerCnpj}, 8) = left(${table.contractorCnpj}, 8)`),
]).enableRLS();
