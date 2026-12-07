import { sql } from "drizzle-orm";
import {
  bigint, bigserial, boolean, check, index, integer, jsonb, pgPolicy, pgTable, text, timestamp, uuid,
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
