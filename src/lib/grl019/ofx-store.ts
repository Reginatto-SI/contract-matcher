import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { snapshotCompanyScope, type BankReference, type Reconciliation } from "./session";
import type { OfxStatement } from "./ofx";

export type AssociationReview = "ambiguous" | "changed" | "unverified";

export const associationReviewMessages: Record<AssociationReview, string> = {
  ambiguous: "Identidade ambígua no GRL019. Revise o vínculo histórico antes de importar.",
  changed: "A cooperativa passou a ter código. Revise o vínculo histórico antes de importar.",
  unverified: "A identidade histórica não pôde ser validada no GRL019. Revise o vínculo antes de importar.",
};

export interface BankAccount {
  id: string;
  scope: string;
  company: string;
  masked: string;
  associationReview: AssociationReview | null;
}

interface BankContext {
  accounts: BankAccount[];
  companies: { scope: string; company: string; code: string | null }[];
  matches: (string | null)[];
}

export const bankSituations = {
  pending: "Pendente",
  partial: "Parcialmente conciliado",
  reconciled: "Conciliado",
  nonGrain: "Fora de grãos",
  review: "Em revisão",
  debit: "Débito",
} as const;

export interface BankExportEntry {
  status: keyof typeof bankSituations;
  availableCents: number | null;
  blockedCents: number | null;
  reason: string | null;
}

export type BankExportStates = Record<string, BankExportEntry | undefined>;

export interface BankEntry extends BankReference {
  id: string;
  startOn: string;
  endOn: string;
  importedAt: string;
  review: "conflict" | "unstable" | null;
  associationReview: AssociationReview | null;
  nonGrain: boolean;
  usedCents: number;
  availableCents: number;
  status: keyof typeof bankSituations;
}

export interface FiscalTarget {
  cnpj: string;
  clifor: string;
  tradingRef: string;
  name: string;
  contractKeys: string[];
  linkableShipments: Record<string, string>;
}

export type FiscalPayer = (FiscalTarget & { status: "identified"; payerCnpj: string; basis: "exact" | "association" })
  | { status: "review"; payerCnpj: string; options: FiscalTarget[] }
  | { status: "unidentified" | "ambiguous"; payerCnpj?: string };

const isContractKeyList = (value: Json | undefined): value is string[] =>
  Array.isArray(value) && value.every((key) => typeof key === "string");
const isShipmentMap = (value: Json | undefined): value is Record<string, string> =>
  !!value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((shipment) => typeof shipment === "string");

function fiscalTarget(value: Json | undefined): FiscalTarget {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const { cnpj, clifor, tradingRef, name, contractKeys, linkableShipments } = value;
    if (typeof cnpj === "string" && typeof clifor === "string" && typeof tradingRef === "string" && typeof name === "string"
      && isContractKeyList(contractKeys) && isShipmentMap(linkableShipments)) {
      return { cnpj, clifor, tradingRef, name, contractKeys, linkableShipments };
    }
  }
  throw new Error("grl019_history_incomplete");
}

export async function identifyFiscalPayer(entryId: string, revision: string, signal: AbortSignal, document?: string): Promise<FiscalPayer> {
  const { data, error } = await supabase.rpc("grl019_ofx_payer", {
    p_entry_id: entryId, p_revision: revision, ...(document && { p_document: document }),
  }).abortSignal(signal);
  if (error) throw error;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const { status, basis, options } = data;
    const payerCnpj = typeof data.payerCnpj === "string" ? data.payerCnpj : undefined;
    if (status === "unidentified" || status === "ambiguous") return { status, payerCnpj };
    if (status === "identified" && payerCnpj && (basis === "exact" || basis === "association")) {
      return { ...fiscalTarget(data), status, payerCnpj, basis };
    }
    if (status === "review" && payerCnpj && Array.isArray(options)) {
      return { status, payerCnpj, options: options.map(fiscalTarget) };
    }
  }
  throw new Error("grl019_history_incomplete");
}

export async function validateFiscalPayer(entryId: string, revision: string, document: string | null, target: FiscalTarget) {
  const { data, error } = await supabase.rpc("grl019_ofx_validate_payer", {
    p_entry_id: entryId, p_revision: revision, p_document: document, p_contractor: target.cnpj,
    p_clifor: target.clifor, p_trading: target.tradingRef, p_reviewed: true,
  });
  if (error) throw error;
  if (typeof data !== "string" || !/^\d+$/.test(data)) throw new Error("grl019_history_incomplete");
  return data;
}

export function commercialManualCandidates(payments: readonly Reconciliation[], payer: FiscalTarget | null) {
  if (!payer) return [];
  const normalized = (value: string | null | undefined) => value?.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase() ?? "";
  return payments.filter(({ allocations }) => allocations.every(({ contract }) =>
    normalized(contract.trading) === payer.tradingRef
    && payer.linkableShipments[contract.key] === normalized(contract.linkedContract).replace(/^0+(?=\d+$)/, "")));
}

export function bankCompanyLabel({ company, scope }: Pick<BankReference, "company" | "scope">) {
  return scope.startsWith("code:") ? `${company} · cód. ${scope.slice(5)}` : `${company} · vínculo por nome`;
}

export function canUseBankCredit(row: BankEntry) {
  return (row.status === "pending" || row.status === "partial") && row.availableCents > 0;
}

export function manualBankCandidates(row: BankEntry, history: readonly Reconciliation[]) {
  if (!canUseBankCredit(row)) return [];
  return history.filter((payment) => !payment.reversedAt && !payment.bankLink
    && payment.receivedCents > 0 && payment.receivedCents <= row.availableCents && payment.allocations.length > 0
    && payment.allocations.every(({ contract, receivedOn }) =>
      snapshotCompanyScope(contract) === row.scope && (receivedOn == null || receivedOn === row.postedOn)));
}

export async function bankContext(accounts: string[] = []) {
  const { data, error } = await supabase.rpc("grl019_ofx_context", { p_accounts: accounts });
  if (error) throw error;
  return data as unknown as BankContext;
}

export async function importStatements(statements: (OfxStatement & { scope?: string })[]) {
  const { data, error } = await supabase.rpc("grl019_ofx_import", { p_statements: statements as unknown as Json });
  if (error) throw error;
  return data as unknown as { new: number; duplicates: number; review: number };
}

export async function listBankEntries(filter: Record<string, string | number>) {
  const { data, error } = await supabase.rpc("grl019_ofx_list", { p_filter: filter });
  if (error) throw error;
  return data as unknown as { rows: BankEntry[]; total: number };
}

export async function classifyBankEntry(id: string, nonGrain: boolean) {
  const { error } = await supabase.rpc("grl019_ofx_classify", { p_id: id, p_non_grain: nonGrain });
  if (error) throw error;
}

export function bankError(error: unknown) {
  const message = typeof error === "object" && error && "message" in error ? error.message : "";
  switch (message) {
    case "grl019_forbidden": return "Sessão da equipe expirada. Entre novamente para acessar o extrato.";
    case "grl019_ofx_unavailable": return "O lançamento não está disponível para esta operação. Atualize o extrato.";
    case "grl019_ofx_company": return "Selecione uma cooperativa válida do cadastro GRL019 para cada nova conta.";
    case "grl019_ofx_company_code": return "Novos vínculos exigem uma cooperativa aprovada com COD.EMPRESA no GRL019.";
    case "grl019_ofx_association_review": return "A identidade da cooperativa mudou ou ficou ambígua. Reabra a importação para consultar o vínculo histórico.";
    case "grl019_ofx_association": return "A associação da conta mudou. Selecione os arquivos novamente para conferir o vínculo.";
    case "grl019_ofx_invalid": return "O lote contém dados incompatíveis. Nenhum lançamento deste envio foi gravado.";
  }
  if (typeof error === "object" && error && "code" in error && error.code === "PGRST202") {
    return "O extrato bancário requer a migration 0007 no ambiente.";
  }
  return "Não foi possível acessar o extrato. Tente novamente.";
}
