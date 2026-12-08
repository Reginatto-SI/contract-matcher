import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cloudErrorMessage, cloudNeedsReload, confirmOnServer, linkManualOnServer, loadCloudData, reverseOnServer, saveImport, saveSharedPreferences,
  verifyExportRevision, type StoredImport,
} from "@/lib/grl019/history-store";
import { AlertTriangle, CheckCircle2, Download, Eraser, Files, FileSpreadsheet, Landmark, ListChecks, Search, Unlink, X, type LucideIcon } from "lucide-react";
import { AnalysisExitGuard } from "@/components/AnalysisExitGuard";
import { bankCompanyLabel, canUseBankCredit, commercialManualCandidates, identifyFiscalPayer, manualBankCandidates,
  validateFiscalPayer, type BankEntry, type FiscalPayer, type FiscalTarget } from "@/lib/grl019/ofx-store";
import { DraftReviewDialog } from "@/components/grl019/DraftReviewDialog";
import { ReceiptAmount } from "@/components/grl019/ReceiptAmount";
import { BankStatement } from "@/components/grl019/BankStatement";
import { CommercialPayerReview } from "@/components/grl019/CommercialPayerReview";
import { ManualBankLink } from "@/components/grl019/ManualBankLink";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BackToModules } from "@/components/ModuleNavigation";
import { AdvancedFilterDialog } from "@/components/grl019/AdvancedFilterDialog";
import { ColumnDialog } from "@/components/grl019/ColumnDialog";
import { ReconciliationBar } from "@/components/grl019/ReconciliationBar";
import { SessionHistory } from "@/components/grl019/SessionHistory";
import { ContractsTable } from "@/components/grl019/ContractsTable";
import { ImportDialog } from "@/components/grl019/ImportDialog";
import { FilterMultiSelect } from "@/components/grl019/FilterMultiSelect";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { advancedFields, emptyFilters, filterSelectionLabel, makeAdvancedPredicate, makeFilterCatalog,
  type FilterOption } from "@/lib/grl019/filters";
import { GRL019_LAYOUT } from "@/lib/grl019/layout";
import type { Grl019Report, ReportColumn } from "@/lib/grl019/report";
import { buildCandidatos, candidateSearch } from "@/lib/grl019/reconcile";
import type { Grl019Contrato } from "@/lib/grl019/parse";
import { amountInput, formatCents, normalizePtaxText, parseAmountCents, parsePtaxMicros, PTAX_SCALE } from "@/lib/grl019/money";
import { availableBalanceCents, distribute, makeAccounts, selectionContext, selectionIssue, snapshotCompanyScope, tradingIssue, type Reconciliation } from "@/lib/grl019/session";
import {
  allocationColumnIds, cellText, mergePreferences, normalizeSearch, originalSearchText, preferenceKey, readPreferences, sortCandidates, systemColumns,
  sanitizePreferences, type ColumnPreference, type ColumnSort, type SessionCandidate,
} from "@/lib/grl019/table-view";
import { civilDate, civilInCuiaba, contractChronology, displayCivil, indexActiveParcels, makeContractTerms, todayCuiaba, volumeSummary } from "@/lib/grl019/volume";
import { eligibleBankContract, mergeWorkspacePreferences, workspaceColumns, workspaceDefaults, workspaceVolumes } from "@/lib/grl019/workspace";
import { cn } from "@/lib/utils";

const initialColumns: ReportColumn[] = [...GRL019_LAYOUT.requiredColumns, "CONTRATO CLIENTE"].map((label) => ({
  id: `original:${JSON.stringify([label, 0])}`,
  label, key: label, date: false, date1904: false,
}));

function availableOptions(value: string[], options: FilterOption[]) {
  if (!value.length) return value;
  const ids = new Set(options.map(({ id }) => id));
  const available = value.filter((id) => ids.has(id));
  return available.length === value.length ? value : available;
}

function Kpi({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: number | null; tone: string }) {
  return (
    <Card className="flex items-center gap-3 px-3 py-2.5 shadow-sm sm:px-4">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", tone)}>
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <dl>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="text-xl font-semibold tabular-nums">{value?.toLocaleString("pt-BR") ?? "—"}</dd>
      </dl>
    </Card>
  );
}

interface DraftContract {
  label: string;
  amount?: string | null;
  ptax?: string;
}

interface Draft {
  reviewedRevision: string | null;
  reviewedChronology: string | null;
  reference: string;
  receivedOn: string;
  ptaxText: string;
  contracts: Map<string, DraftContract>;
  showSelected: boolean;
}
const emptyDraft = (): Draft => ({
  reviewedRevision: null, reviewedChronology: null, reference: "", receivedOn: todayCuiaba(), ptaxText: "",
  contracts: new Map(), showSelected: false,
});
const workspacePreferenceKey = "grl019.workspace-columns.v1";
const workspaceColumnById = new Map(workspaceColumns.map((column) => [column.id, column]));

interface ParkedBankDraft {
  draft: Draft;
  availableCents: number;
  tradingFilter: string;
  search: string;
}

export default function Grl019() {
  const [tab, setTab] = useState("workspace");
  const inWorkspace = tab === "workspace";
  const [bankVisited, setBankVisited] = useState(false);
  const [activeCredit, setBankCredit] = useState<BankEntry | null>(null);
  const bankCredit = inWorkspace ? activeCredit : null;
  const [creditRevision, setCreditRevision] = useState<string | null>(null);
  const [creditNeedsReview, setCreditNeedsReview] = useState(false);
  const [commercialGuard, setCommercialGuard] = useState(false);
  const [payerLookupId, setPayerLookupId] = useState(0);
  const [payerLookup, setPayerLookup] = useState<{ key: string; result: FiscalPayer | null; error?: string } | null>(null);
  const [payerDocument, setPayerDocument] = useState<{ key: string; document: string } | null>(null);
  const [reviewedBankRevision, setReviewedBankRevision] = useState<string>();
  const [manualLinkOpen, setManualLinkOpen] = useState(false);
  const [bankTradingFilter, setBankTradingFilter] = useState("");
  const [bankSearch, setBankSearch] = useState("");
  const [confirmClearBankDraft, setConfirmClearBankDraft] = useState(false);
  const [parkedBankDrafts, setParkedBankDrafts] = useState(new Map<string, ParkedBankDraft>());
  const [bankRefresh, setBankRefresh] = useState(0);
  const [bankPreferences, setBankPreferences] = useState(() => {
    try {
      const saved = sanitizePreferences(JSON.parse(localStorage.getItem(workspacePreferenceKey) ?? "[]"));
      return mergeWorkspacePreferences(saved);
    } catch { return workspaceDefaults; }
  });
  const [storedImport, setStoredImport] = useState<StoredImport | null>(null);
  const report = storedImport?.report ?? null;
  const [importOpen, setImportOpen] = useState(false);
  const [trading, setTrading] = useState<string[]>([]);
  const [farmers, setFarmers] = useState<string[]>([]);
  const [manualSearch, setSearch] = useState("");
  const search = inWorkspace ? bankSearch : manualSearch;
  const [advanced, setAdvanced] = useState(emptyFilters);
  const [manualPage, setManualPage] = useState(0);
  const [bankPage, setBankPage] = useState(0);
  const [page, setPage] = inWorkspace ? [bankPage, setBankPage] : [manualPage, setManualPage];
  const [history, setHistory] = useState<Reconciliation[]>([]);
  const [lastConfirmedId, setLastConfirmedId] = useState<string | null>(null);
  const lastConfirmed = lastConfirmedId ? history.find(({ id, reversedAt }) => id === lastConfirmedId && !reversedAt) : undefined;
  const [manualDraft, setManualDraft] = useState(emptyDraft);
  const [bankDraft, setBankDraft] = useState(emptyDraft);
  const [draft, setDraft] = inWorkspace ? [bankDraft, setBankDraft] : [manualDraft, setManualDraft];
  const { reference, ptaxText, showSelected } = draft;
  const receivedOn = inWorkspace ? bankCredit?.postedOn ?? "" : draft.receivedOn;
  const normalizedReceivedOn = civilDate(receivedOn);
  const validReceivedOn = normalizedReceivedOn === receivedOn;
  const [draftReview, setDraftReview] = useState<{ revision: string; tab: string } | null>(null);
  const referenceInput = useRef<HTMLInputElement>(null);
  const contractSearchInput = useRef<HTMLInputElement>(null);
  const focusContractSearch = useRef(false);
  const confirming = useRef(false);
  const pendingPayments = useRef(new Map<string, { signature: string; id: string }>());
  const [saving, setSaving] = useState(false);
  const exportingRef = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [cloud, setCloud] = useState<"loading" | "ready" | "error">("loading");
  const [revision, setRevision] = useState<string | null>(null);
  const staleCredit = !!activeCredit && (creditNeedsReview || creditRevision !== revision);
  const entryId = activeCredit?.id;
  const payerKey = entryId && commercialGuard ? JSON.stringify([entryId, revision, payerLookupId]) : null;
  const proposedDocument = payerDocument?.key === payerKey ? payerDocument.document : undefined;
  const payerLookupKey = payerKey ? JSON.stringify([payerKey, proposedDocument]) : null;
  const resolvedPayer = payerLookup?.key === payerLookupKey ? payerLookup : null;
  const payer = resolvedPayer?.result;
  const identifiedPayer = payer?.status === "identified" ? payer : null;
  const bankDraftDirty = !!activeCredit && (bankDraft.contracts.size > 0 ||
    bankDraft.reference !== amountInput(activeCredit.availableCents));
  const manualDraftDirty = !!(manualDraft.reference || manualDraft.ptaxText || manualDraft.contracts.size);
  const draftNeedsReview = (inWorkspace ? bankDraftDirty : manualDraftDirty) && draft.reviewedRevision !== revision;
  const cloudRequest = useRef<AbortController>();
  const [saved, setSaved] = useState(readPreferences);
  const [manualSort, setManualSort] = useState<ColumnSort | null>(null);
  const [bankSort, setBankSort] = useState<ColumnSort | null>(null);
  const [sort, setSort] = inWorkspace ? [bankSort, setBankSort] : [manualSort, setManualSort];

  function editDraft(update: (current: Draft) => Draft) {
    setDraft((current) => {
      const dirty = inWorkspace
        ? current.contracts.size > 0 || current.reference !== amountInput(activeCredit?.availableCents ?? 0)
        : !!(current.reference || current.ptaxText || current.contracts.size);
      return { ...update(current), reviewedRevision: dirty ? current.reviewedRevision : revision };
    });
  }

  function setShowSelected(showSelected: boolean) {
    setDraft((current) => ({ ...current, showSelected }));
  }

  const rowIds = useMemo(() => new Map(report?.contratos.map((contract, index) => [contract, index])), [report]);
  const rowsByKey = useMemo(() => {
    const rows = new Map<string, Grl019Contrato>();
    storedImport?.keys?.forEach((key, index) => {
      if (key) rows.set(key, storedImport.report.contratos[index]);
    });
    return rows;
  }, [storedImport]);
  const { selected, ptaxOverrides, selectionCount } = useMemo(() => {
    const amounts = new Map<Grl019Contrato, string | null>();
    const rates = new Map<Grl019Contrato, string>();
    let count = 0;
    for (const [key, item] of draft.contracts) {
      const row = rowsByKey.get(key);
      if (item.amount !== undefined) {
        count++;
        if (row) amounts.set(row, item.amount);
      }
      if (item.ptax && row) rates.set(row, item.ptax);
    }
    return { selected: amounts, ptaxOverrides: rates, selectionCount: count };
  }, [draft.contracts, rowsByKey]);

  function editDraftContract(key: string, label: string, patch: Partial<Pick<DraftContract, "amount" | "ptax">>) {
    editDraft((current) => {
      const contracts = new Map(current.contracts);
      const previous = contracts.get(key);
      const item = { ...previous, ...patch, label };
      // A ordem da distribuição segue a seleção, mesmo quando a PTAX veio antes.
      if (previous?.amount === undefined && item.amount !== undefined) contracts.delete(key);
      if (item.amount === undefined && !item.ptax) contracts.delete(key);
      else contracts.set(key, item);
      const selectionChanged = (previous?.amount === undefined) !== (item.amount === undefined);
      return { ...current, contracts, reviewedChronology: selectionChanged ? null : current.reviewedChronology };
    });
  }

  function changeContract(contract: Grl019Contrato, patch: Partial<Pick<DraftContract, "amount" | "ptax">>) {
    const key = storedImport?.keys?.[rowIds.get(contract) ?? -1];
    if (key && !confirming.current) editDraftContract(key, `MX ${contract.contrato} · ${contract.empresa}`, patch);
  }

  function clearSelection() {
    setDraft((current) => ({
      ...current, showSelected: false, reviewedChronology: null,
      contracts: new Map([...current.contracts].filter(([, item]) => !!item.ptax)
        .map(([key, item]) => [key, { ...item, amount: undefined }])),
    }));
    setPage(0);
  }

  const loadFromCloud = useCallback(async () => {
    cloudRequest.current?.abort();
    const request = new AbortController();
    cloudRequest.current = request;
    setCloud("loading");
    try {
      const { rows, latest, shared, revision: loadedRevision, ofxCommercialGuard } = await loadCloudData();
      if (request.signal.aborted) return;
      setHistory(rows);
      setStoredImport(latest);
      setCommercialGuard(ofxCommercialGuard === true);
      setRevision(loadedRevision);
      if (shared) setSaved(shared);
      else {
        // Primeira sincronização: leva as preferências locais existentes para a configuração da equipe.
        const local = readPreferences();
        if (local.length) saveSharedPreferences(local).catch(() => undefined);
      }
      setCloud("ready");
    } catch {
      if (!request.signal.aborted) setCloud("error");
    }
  }, []);

  useEffect(() => {
    if (inWorkspace && bankCredit && focusContractSearch.current) {
      focusContractSearch.current = false;
      contractSearchInput.current?.focus();
    }
  }, [bankCredit, inWorkspace]);
  useEffect(() => {
    const request = cloudRequest;
    void loadFromCloud();
    return () => request.current?.abort();
  }, [loadFromCloud]);
  useEffect(() => {
    if (!entryId || !payerLookupKey || !revision || cloud !== "ready" || staleCredit) return;
    const request = new AbortController();
    identifyFiscalPayer(entryId, revision, request.signal, proposedDocument).then((result) => {
      if (!request.signal.aborted) setPayerLookup({ key: payerLookupKey, result });
    }).catch((error) => {
      if (!request.signal.aborted) setPayerLookup({ key: payerLookupKey, result: null, error: cloudErrorMessage(error) });
    });
    return () => request.abort();
  }, [entryId, payerLookupKey, revision, proposedDocument, cloud, staleCredit]);

  const originalColumns = report?.columns ?? initialColumns;
  const columns = useMemo(() => {
    const hasClientContract = originalColumns.some(({ label }) => label.trim().replace(/\s+/g, " ").toUpperCase() === "CONTRATO CLIENTE");
    const clientColumn = initialColumns[initialColumns.length - 1];
    return [...originalColumns, ...(hasClientContract ? [] : [clientColumn]), ...systemColumns];
  }, [originalColumns]);
  const columnById = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);
  const preferences = useMemo(() => mergePreferences(columns, saved), [columns, saved]);
  const forcedColumns = new Set<string>(selected.size ? allocationColumnIds : []);
  const visible = preferences.filter(({ id, visible }) => visible || forcedColumns.has(id));
  const displayColumns = [...visible.filter(({ pinned }) => pinned), ...visible.filter(({ pinned }) => !pinned)]
    .map(({ id, pinned }) => ({ column: columnById.get(id)!, pinned }));

  const catalog = useMemo(() => makeFilterCatalog(report), [report]);
  useEffect(() => {
    setTrading((current) => availableOptions(current, catalog.options.trading));
    setFarmers((current) => availableOptions(current, catalog.options.farmer));
    setAdvanced((current) => {
      const choices = { ...current.choices };
      let changed = false;
      for (const [field] of advancedFields) {
        const selected = current.choices[field];
        if (!selected) continue;
        choices[field] = availableOptions(selected, catalog.options[field]);
        changed ||= choices[field] !== selected;
      }
      const resetDate = !!current.dateColumn && !catalog.dates.some(({ id }) => id === current.dateColumn);
      const resetCurrency = !!current.currency && !catalog.currencies.has(current.currency);
      if (!changed && !resetDate && !resetCurrency) return current;
      return { ...current, choices, ...(resetDate && { dateColumn: "", from: "", to: "" }),
        ...(resetCurrency && { currency: "" }) };
    });
  }, [catalog]);
  const received = parseAmountCents(reference.endsWith(",") ? reference.slice(0, -1) : reference);
  const referenciaCents = received > 0 ? received : null;
  const commonRate = inWorkspace ? null : parsePtaxMicros(ptaxText);
  const invalidPtax = !!ptaxText.trim() && commonRate === null;
  const exceedsBankBalance = !!bankCredit && received > bankCredit.availableCents;
  const invalidReceived = !!reference.trim() && referenciaCents === null;
  const referenceError = exceedsBankBalance ? "O valor excede o saldo do crédito bancário."
    : invalidReceived ? "Informe um valor positivo com até duas casas decimais." : undefined;
  const originalSearch = useMemo(() => {
    const index = new Map<Grl019Contrato, string>();
    return (contract: Grl019Contrato) => {
      let text = index.get(contract);
      if (text === undefined && report) {
        text = originalSearchText(contract, report.columns);
        index.set(contract, text);
      }
      return text ?? "";
    };
  }, [report]);

  const accounts = useMemo(() => {
    const local = makeAccounts(report?.contratos ?? [], history, report?.columns, storedImport?.keys ?? undefined);
    report?.contratos.forEach((contract, index) => {
      const account = local.get(contract)!;
      if (contract.pendencia) {
        account.issue = contract.pendencia.motivo;
        if (!storedImport?.keys?.[index]) {
          account.balance = null;
          account.snapshot = null;
          account.paid = 0;
        }
      }
      if (contract.origem?.desatualizado) account.issue ??= "Contrato desatualizado. Reimporte um registro válido da cooperativa.";
      if (!storedImport?.keys?.[index]) account.issue ??= "Contrato indisponível no cadastro vigente.";
    });
    return local;
  }, [storedImport, report, history]);
  const eligibleInCooperative = useMemo(() => bankCredit && report ? report.contratos.filter((contract) =>
    eligibleBankContract(contract, accounts.get(contract), bankCredit.scope)) : [], [bankCredit, report, accounts]);
  const fiscalContracts = useMemo(() => new Set((payer?.status === "review"
    ? payer.options.flatMap(({ contractKeys }) => contractKeys) : identifiedPayer?.contractKeys ?? []).flatMap((key) => {
    const row = rowsByKey.get(key);
    return row ? [row] : [];
  })), [payer, identifiedPayer, rowsByKey]);
  const fiscalDraftMismatch = !!identifiedPayer && [...selected.keys()].some((row) => !fiscalContracts.has(row));
  const fiscalTrading = identifiedPayer ? `clifor:${identifiedPayer.clifor}` : "";
  const bankTradingOptions = useMemo(() => {
    if (identifiedPayer) return [{ id: fiscalTrading, label: identifiedPayer.name, search: identifiedPayer.clifor }];
    const current = new Set(eligibleInCooperative.filter((row) => fiscalContracts.has(row)).map(({ trading }) => trading));
    return catalog.options.trading.filter(({ id }) => current.has(id));
  }, [eligibleInCooperative, catalog, identifiedPayer, fiscalTrading, fiscalContracts]);
  const first = selected.keys().next().value;
  const context = useMemo(() => selectionContext(first, accounts), [first, accounts]);
  const lockedTrading = inWorkspace ? context?.payer : null;
  const bankTrading = (fiscalDraftMismatch ? "" : lockedTrading) || (identifiedPayer ? "" : bankTradingFilter);
  const showWorkspaceTrading = (!bankTrading && !identifiedPayer) || fiscalDraftMismatch;
  const relevantContracts = useMemo(() => inWorkspace ? eligibleInCooperative.filter((contract) =>
    selected.has(contract) || (fiscalContracts.has(contract) && !tradingIssue(contract, bankTrading || null))) : report?.contratos ?? [],
  [inWorkspace, bankTrading, eligibleInCooperative, fiscalContracts, report, selected]);
  const rates = useMemo(() => new Map(relevantContracts.map((contract) => {
    const override = ptaxOverrides.get(contract)?.trim();
    return [contract, contract.moeda === "USD" ? (override ? parsePtaxMicros(override) : commonRate) : null];
  })), [relevantContracts, ptaxOverrides, commonRate]);
  const distribution = useMemo(() => distribute(selected, accounts, rates, referenciaCents), [selected, accounts, rates, referenciaCents]);
  const allCandidates = useMemo(() => report ? buildCandidatos(relevantContracts, {
    trading: null, referenciaCents, ptax: null, busca: "",
    ptaxFor: (contract) => {
      const rate = rates.get(contract);
      return rate ? rate / PTAX_SCALE : null;
    },
    balanceFor: (contract) => {
      const account = accounts.get(contract);
      return selectionIssue(contract, account, context) ? null : availableBalanceCents(account, rates.get(contract) ?? null);
    },
  }) : [], [report, relevantContracts, rates, referenciaCents, accounts, context]);
  const activeParcels = useMemo(() => indexActiveParcels(history), [history]);
  const volumeByRow = useMemo(() => {
    const termsFor = makeContractTerms(report?.columns ?? []);
    return new Map(relevantContracts.map((row) => {
      const key = storedImport?.keys?.[rowIds.get(row)!];
      const verified = !!key && !row.pendencia && accounts.get(row)?.snapshot?.key === key;
      const active = verified && key ? activeParcels.get(key) : undefined;
      const terms = termsFor(row);
      const volume = volumeSummary(terms, row.valorNegociacaoCents, row.moeda, verified ? active?.allocations ?? [] : null);
      return [row, { terms, active, volume, verified }] as const;
    }));
  }, [report, relevantContracts, rowIds, accounts, activeParcels, storedImport]);
  const matchesAdvanced = useMemo(() => makeAdvancedPredicate(advanced, catalog, (row, field) => {
    const key = accounts.get(row)?.snapshot?.key;
    const active = key && activeParcels.get(key);
    if (!active) return null;
    if (field === "lastReceipt") return active.lastReceipt;
    return active.lastConfirmation ? civilInCuiaba(new Date(active.lastConfirmation)) : null;
  }), [advanced, catalog, accounts, activeParcels]);
  const onlySelected = showSelected && selected.size > 0;
  const candidateRows = useMemo(() => {
    return allCandidates.map((candidate): SessionCandidate => {
      const contract = candidate.contrato;
      const draft = distribution.drafts.get(contract);
      const account = accounts.get(contract)!;
      const { active, terms, volume, verified } = volumeByRow.get(contract)!;
      const draftUnits = draft?.balanceAfter != null && account.balance != null ? account.balance - draft.balanceAfter : null;
      const row: SessionCandidate = {
        terms, lastReceipt: active?.lastReceipt, lastConfirmation: active?.lastConfirmation,
        chronology: normalizedReceivedOn ? contractChronology(terms.issuedOn, normalizedReceivedOn) : undefined,
        volume: draftUnits === null ? volume
          : volumeSummary(terms, contract.valorNegociacaoCents, contract.moeda, verified ? active?.allocations ?? [] : null, draftUnits),
        ...candidate, rowId: rowIds.get(contract)!, account, draft,
        ptaxMicros: rates.get(contract) ?? null,
        selectionIssue: inWorkspace && !identifiedPayer
          ? { label: "Em conferência", message: "Confira o vínculo comercial do pagador." }
          : selectionIssue(contract, account, context),
      };
      return row;
    });
  }, [allCandidates, accounts, distribution.drafts, rates, rowIds, context, volumeByRow, normalizedReceivedOn, inWorkspace, identifiedPayer]);

  const candidates = useMemo(() => {
    const query = normalizeSearch(search);
    const matchesContract = candidateSearch(search);
    const selectedTradings = new Set(trading);
    const selectedFarmers = new Set(farmers);
    return candidateRows.filter((row) => {
      if (onlySelected) return !!row.draft;
      const contract = row.contrato;
      if (!inWorkspace && ((selectedTradings.size > 0 && !selectedTradings.has(contract.trading)) ||
        (selectedFarmers.size > 0 && !selectedFarmers.has(catalog.farmers.get(contract))) || !matchesAdvanced(contract))) return false;
      if (!query || matchesContract(contract) || originalSearch(contract).includes(query)) return true;
      return systemColumns.some((column) => {
        const value = cellText(row, column);
        return value !== "—" && normalizeSearch(value).includes(query);
      });
    });
  }, [candidateRows, search, originalSearch, trading, farmers, catalog, matchesAdvanced, onlySelected, inWorkspace]);

  const sorted = useMemo(() => sort ? sortCandidates(candidates,
    (inWorkspace ? workspaceColumnById : columnById).get(sort.id), sort.direction) : candidates,
    [candidates, columnById, sort, inWorkspace]);
  const volumes = useMemo(() => inWorkspace ? workspaceVolumes(candidateRows) : [], [candidateRows, inWorkspace]);
  const metrics = useMemo(() => {
    const totals = { available: 0, exact: 0, unlinked: 0, noPtax: 0 };
    for (const row of candidates) {
      if (tradingIssue(row.contrato, null)) totals.unlinked++;
      if (row.account.issue || row.selectionIssue) continue;
      totals.available++;
      if (row.exato) totals.exact++;
      if (row.contrato.moeda === "USD" && row.ptaxMicros === null) totals.noPtax++;
    }
    return totals;
  }, [candidates]);

  async function handleImport(next: Grl019Report) {
    if (exportingRef.current || confirming.current) throw new Error("Aguarde a operação em andamento e tente novamente.");
    if (cloud !== "ready" || revision === null) throw new Error("O histórico ainda não foi carregado. Aguarde ou tente novamente.");
    confirming.current = true;
    setSaving(true);
    try {
      const savedImport = await saveImport(next, storedImport?.id ?? null, revision);
      setStoredImport(savedImport);
      setRevision(savedImport.revision);
    } catch (error) {
      if (cloudNeedsReload(error)) setCloud("error");
      throw new Error(`Não foi possível salvar a importação. ${cloudErrorMessage(error)}`);
    } finally {
      confirming.current = false;
      setSaving(false);
    }
    setManualPage(0);
  }

  function selectContract(contract: Grl019Contrato, checked: boolean) {
    const account = accounts.get(contract);
    if (checked && (selected.has(contract) || account?.issue || selectionIssue(contract, account, context)
      || (inWorkspace && (!bankCredit || staleCredit || !identifiedPayer || !fiscalContracts.has(contract) ||
        !eligibleBankContract(contract, account, bankCredit.scope) || tradingIssue(contract, bankTrading || null))))) return;
    if (confirming.current) return;
    if (!checked && selected.size === 1) {
      setShowSelected(false);
      if (onlySelected) setPage(0);
    }
    if (inWorkspace && (checked ? !selected.size : selected.size === 1)) setBankPage(0);
    changeContract(contract, { amount: checked ? null : undefined });
  }

  function startBankReconciliation(credit: BankEntry) {
    if (cloud !== "ready" || revision === null || !storedImport?.keys || !canUseBankCredit(credit)
      || confirming.current || exportingRef.current) return;

    if (activeCredit?.id !== credit.id) {
      const parked = parkedBankDrafts.get(credit.id);
      setParkedBankDrafts((current) => {
        const next = new Map(current);
        if (activeCredit && bankDraftDirty) next.set(activeCredit.id, {
          draft: bankDraft, availableCents: activeCredit.availableCents, tradingFilter: bankTradingFilter, search: bankSearch,
        });
        next.delete(credit.id);
        return next;
      });
      setBankDraft(parked ? {
        ...parked.draft,
        reviewedRevision: parked.availableCents === credit.availableCents ? parked.draft.reviewedRevision : null,
      } : { ...emptyDraft(), reviewedRevision: revision, reference: amountInput(credit.availableCents) });
      setBankTradingFilter(parked?.tradingFilter ?? "");
      setBankSearch(parked?.search ?? "");
      focusContractSearch.current = true;
    } else if (!bankDraftDirty) {
      setBankDraft({ ...emptyDraft(), reviewedRevision: revision, reference: amountInput(credit.availableCents) });
    } else if (credit.availableCents !== activeCredit.availableCents) {
      setBankDraft((current) => ({ ...current, reviewedRevision: null }));
    }

    setBankCredit(credit);
    setPayerLookupId((id) => id + 1);
    setCreditRevision(revision);
    setCreditNeedsReview(false);
    setReviewedBankRevision(undefined);
    setManualLinkOpen(false);
    setBankPage(0);
    setTab("workspace");
  }

  function clearBankDraft() {
    setBankCredit(null);
    setBankDraft(emptyDraft());
    setBankTradingFilter("");
    setBankSearch("");
    setReviewedBankRevision(undefined);
    setManualLinkOpen(false);
    setCreditNeedsReview(false);
    setBankPage(0);
  }

  async function associateManual(credit: BankEntry, payment: Reconciliation) {
    if (!commercialGuard || !canUseBankCredit(credit) || cloud !== "ready" || revision === null || exportingRef.current || confirming.current) {
      throw new Error("grl019_history_changed");
    }
    confirming.current = true;
    setSaving(true);
    try {
      await linkManualOnServer(credit.id, payment.id, revision);
      await loadFromCloud();
      setBankRefresh((value) => value + 1);
      if (credit.id === activeCredit?.id) {
        if (bankDraftDirty) {
          setManualLinkOpen(false);
          setCreditNeedsReview(true);
        } else clearBankDraft();
        toast({ title: "Conciliação manual vinculada ao crédito" });
      }
    } catch (error) {
      if (cloudNeedsReload(error)) setCloud("error");
      throw error;
    } finally {
      confirming.current = false;
      setSaving(false);
    }
  }

  async function validateCommercialPayer(target: FiscalTarget) {
    if (!bankCredit || !commercialGuard || !revision || staleCredit || cloud !== "ready" || confirming.current || exportingRef.current) {
      throw new Error("grl019_history_changed");
    }
    confirming.current = true;
    setSaving(true);
    try {
      const nextRevision = await validateFiscalPayer(bankCredit.id, revision, proposedDocument ?? null, target);
      setCreditRevision(nextRevision);
      setBankTradingFilter("");
      setBankPage(0);
      await loadFromCloud();
    } catch (error) {
      if (cloudNeedsReload(error)) {
        setCreditNeedsReview(true);
        setBankRefresh((value) => value + 1);
        void loadFromCloud();
      }
      throw error;
    } finally {
      confirming.current = false;
      setSaving(false);
    }
  }

  const relevantSet = useMemo(() => new Set(relevantContracts), [relevantContracts]);
  const unavailableDraftContracts = [...draft.contracts].filter(([key, item]) => {
    const row = rowsByKey.get(key);
    return !row || (inWorkspace && item.amount !== undefined && !relevantSet.has(row));
  });
  const canReview = revision !== null && distribution.canConfirm && !exceedsBankBalance && validReceivedOn
    && cloud === "ready" && !exporting && !unavailableDraftContracts.some(([, item]) => item.amount !== undefined)
    && (!inWorkspace || (!!bankCredit && !staleCredit && !!identifiedPayer && !fiscalDraftMismatch));
  const manualEntriesToReview = useMemo(() => bankCredit ? manualBankCandidates(bankCredit, history).reverse() : [], [bankCredit, history]);
  const compatibleManualEntries = useMemo(() => commercialManualCandidates(manualEntriesToReview, identifiedPayer), [manualEntriesToReview, identifiedPayer]);
  const distinctReceipt = !!bankCredit && reviewedBankRevision === revision;
  const needsReceiptReview = manualEntriesToReview.length > 0 && !distinctReceipt;
  const dateExceptions = candidateRows.filter((row) => row.draft && row.chronology === "later").sort((a, b) => a.rowId - b.rowId);
  const chronologyReviewKey = dateExceptions.length ? JSON.stringify([revision, bankCredit?.id, receivedOn,
    dateExceptions.map((row) => [row.account.snapshot?.key, row.terms?.issuedOn])]) : null;
  const chronologyAccepted = draft.reviewedChronology === chronologyReviewKey;
  const canConfirm = canReview && draft.reviewedRevision === revision && !needsReceiptReview
    && (!chronologyReviewKey || chronologyAccepted);
  const possibleReceipt = draftNeedsReview && !inWorkspace && referenciaCents !== null && validReceivedOn
    && !!context?.companyKey && history.some((payment) => !payment.reversedAt && payment.receivedCents === referenciaCents
      && payment.allocations.every(({ contract, receivedOn: day }) => snapshotCompanyScope(contract) === context.companyKey
        && !tradingIssue(contract, context.payer) && (!day || day === receivedOn))
      && (payment.bankLink?.bank.postedOn === receivedOn || payment.allocations.some(({ receivedOn: day }) => day === receivedOn)));

  async function confirmReconciliation() {
    const checkedRevision = draft.reviewedRevision;
    if (!canConfirm || confirming.current || exportingRef.current || referenciaCents === null || checkedRevision === null || !storedImport?.keys) return;
    confirming.current = true;
    setSaving(true);
    // Nova tentativa do mesmo pagamento reutiliza a id: o servidor não grava duas vezes.
    const signature = JSON.stringify([storedImport.id, checkedRevision, referenciaCents, receivedOn, bankCredit?.id, distinctReceipt, distribution.allocations]);
    const mode = bankCredit ? `bank:${bankCredit.id}` : "manual";
    const previous = pendingPayments.current.get(mode);
    const request = previous?.signature === signature ? previous : { signature, id: crypto.randomUUID() };
    pendingPayments.current.set(mode, request);
    const payload = { id: request.id, receivedCents: referenciaCents, allocations: distribution.allocations };
    let confirmed: Awaited<ReturnType<typeof confirmOnServer>>;
    try {
      confirmed = await confirmOnServer(payload, storedImport.id, checkedRevision, receivedOn, bankCredit?.id, distinctReceipt);
    } catch (error) {
      if (cloudNeedsReload(error)) setCloud("error");
      const code = error && typeof error === "object" && "message" in error ? error.message : null;
      if (bankCredit && (cloudNeedsReload(error) || code === "grl019_ofx_balance" || code === "grl019_ofx_unavailable"
        || code === "grl019_ofx_manual_review" || code === "grl019_ofx_commercial")) {
        setCreditNeedsReview(true);
        setBankRefresh((value) => value + 1);
      }
      toast({ title: "Conciliação não confirmada", description: cloudErrorMessage(error), variant: "destructive" });
      return;
    } finally {
      confirming.current = false;
      setSaving(false);
    }
    pendingPayments.current.delete(mode);
    const { revision: nextRevision, ...savedPayment } = confirmed;
    const payment: Reconciliation = { id: payload.id, receivedCents: payload.receivedCents, ...savedPayment };
    setHistory((current) => [...current.filter(({ id }) => id !== payment.id), payment]);
    setLastConfirmedId(payment.id);
    setRevision(nextRevision);
    if (bankCredit) clearBankDraft();
    else {
      setManualDraft(emptyDraft());
      setManualPage(0);
      referenceInput.current?.focus();
    }
    toast({ title: "Conciliação confirmada", description: `${formatCents(payment.receivedCents)} registrados no histórico.` });
  }

  async function exportReconciliations(ids: string[]) {
    if (cloud !== "ready" || revision === null || confirming.current || exportingRef.current) return;
    const request = cloudRequest.current;
    exportingRef.current = true;
    setExporting(true);
    try {
      const { downloadGrl019Excel } = await import("@/lib/grl019/export-xlsx");
      const selectedIds = new Set(ids);
      const entryIds = history.flatMap(({ id, bankLink }) => selectedIds.has(id) && bankLink ? [bankLink.entryId] : []);
      const bankStates = await verifyExportRevision(revision, entryIds);
      if (!request?.signal.aborted) downloadGrl019Excel(history, ids, storedImport, bankStates);
    } catch (error) {
      if (request?.signal.aborted) return;
      if (cloudNeedsReload(error)) setCloud("error");
      const message = error instanceof Error && !error.message.startsWith("grl019_")
        ? error.message : cloudErrorMessage(error);
      toast({ title: "Excel não gerado", description: message, variant: "destructive" });
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  }

  function savePreferences(next: ColumnPreference[]) {
    const updated = [...next, ...saved.filter(({ id }) => !columnById.has(id))];
    setSaved(updated);
    if (sort && !next.some(({ id, visible }) => id === sort.id && visible)) {
      setSort(null);
      setPage(0);
    }
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(updated));
    } catch { /* a cópia da equipe no servidor é a principal */ }
    saveSharedPreferences(updated).catch(() => toast({
      title: "Preferências não sincronizadas",
      description: "Foram aplicadas neste navegador, mas não ficaram salvas para a equipe. Tente novamente.",
    }));
  }

  function applyAdvanced(value: typeof advanced) {
    setAdvanced(value);
    setPage(0);
  }

  function clearSearchFilters() {
    setTrading([]);
    setFarmers([]);
    setSearch("");
    applyAdvanced(emptyFilters);
  }

  const filterChips = [
    { id: "trading", label: "Trading", value: filterSelectionLabel(catalog.options.trading, trading, ""),
      remove: () => { setTrading([]); setPage(0); } },
    { id: "farmer", label: "Agricultor", value: filterSelectionLabel(catalog.options.farmer, farmers, ""),
      remove: () => { setFarmers([]); setPage(0); } },
    { id: "search", label: "Pesquisa global", value: search.trim(), remove: () => { setSearch(""); setPage(0); } },
    ...advancedFields.map(([field, label]) => ({
      id: field, label, value: filterSelectionLabel(catalog.options[field], advanced.choices[field] ?? [], ""),
      remove: () => applyAdvanced({ ...advanced, choices: { ...advanced.choices, [field]: [] } }),
    })),
    { id: "clientContract", label: "Contrato cliente", value: advanced.clientContract.trim(),
      remove: () => applyAdvanced({ ...advanced, clientContract: "" }) },
    { id: "contract", label: "Contrato MX", value: advanced.contract.trim(), remove: () => applyAdvanced({ ...advanced, contract: "" }) },
    { id: "currency", label: "Moeda", value: advanced.currency, remove: () => applyAdvanced({ ...advanced, currency: "" }) },
    { id: "period", label: "Período", value: advanced.dateColumn && (advanced.from || advanced.to)
      ? [catalog.dates.find(({ id }) => id === advanced.dateColumn)?.label,
        advanced.from && `de ${advanced.from.split("-").reverse().join("/")}`,
        advanced.to && `até ${advanced.to.split("-").reverse().join("/")}`].filter(Boolean).join(" ") : "",
      remove: () => applyAdvanced({ ...advanced, dateColumn: "", from: "", to: "" }) },
    { id: "range", label: "Valor negociado", value: [advanced.min && `mín. ${advanced.min}`,
      advanced.max && `máx. ${advanced.max}`].filter(Boolean).join(" · "),
      remove: () => applyAdvanced({ ...advanced, min: "", max: "" }) },
  ].filter(({ value }) => !!value);

  const identityColumn = bankPreferences.find(({ id }) => id === "workspace:identity") ?? workspaceDefaults[0];
  const workspaceDisplayColumns = [
    identityColumn,
    ...bankPreferences.filter(({ id, pinned }) => id !== "workspace:identity" && pinned),
    ...bankPreferences.filter(({ id, pinned }) => id !== "workspace:identity" && !pinned),
  ].filter(({ id, visible }) => id === "workspace:identity" || (showWorkspaceTrading && id === "workspace:party")
    || visible || (selected.size > 0 && allocationColumnIds.some((forced) => id === forced)))
    .map(({ id, pinned }) => ({ column: workspaceColumnById.get(id)!, pinned: id === "workspace:identity" || pinned }));
  const contractTable = (compact: boolean) => <ContractsTable rows={sorted} columns={compact ? workspaceDisplayColumns : displayColumns}
    page={page} onPageChange={setPage} sort={sort} onSort={(id) => {
      setSort((current) => ({ id, direction: current?.id === id && current.direction === "asc" ? "desc" : "asc" }));
      setPage(0);
    }}
    ptaxOverrides={ptaxOverrides} onSelect={selectContract}
    onAmount={(contract, text) => changeContract(contract, { amount: text })}
    onPtax={(contract, text) => changeContract(contract, { ptax: text })}
    imported={!!report} compact={compact} showTrading={compact && showWorkspaceTrading}
    editingDisabled={saving || (compact && staleCredit)}
    sourceColumns={report?.columns} history={history} />;
  const reconciliationBar = (credit?: BankEntry) => <ReconciliationBar count={selectionCount} received={referenciaCents}
    payer={context?.payer ?? null} assigned={distribution.assignedCents} difference={distribution.differenceCents}
    issue={credit && (staleCredit || !identifiedPayer) ? null : distribution.issue} canConfirm={canConfirm} busy={saving} onlySelected={onlySelected}
    bank={credit && { original: credit.cents, available: credit.availableCents, volumes }}
    onToggleSelected={() => { setShowSelected(!onlySelected); setPage(0); }}
    onClear={clearSelection} onConfirm={confirmReconciliation} />;
  const bankProps = {
    history, revision, historyReady: cloud === "ready", historyLoading: cloud === "loading", busy: saving || exporting, onReload: loadFromCloud,
    canStart: !!storedImport?.keys, commercialGuard, onStart: startBankReconciliation, onAssociate: associateManual, refreshToken: bankRefresh,
    onStatementChange: (entryId?: string) => {
      if (activeCredit && (!entryId || activeCredit.id === entryId)) {
        setCreditNeedsReview(true);
        setReviewedBankRevision(undefined);
      }
    },
  };
  const receiptAmount = (workspace: boolean) => <ReceiptAmount id={workspace ? "grl019-bank-amount" : "grl019-reference"}
    label={workspace ? "Valor a conciliar (R$)" : "Valor recebido (R$)"} value={reference}
    inputRef={workspace ? undefined : referenceInput} error={referenceError}
    disabled={!report || saving || (workspace && (!bankCredit || staleCredit))}
    onChange={(value) => { if (value !== reference) { editDraft((current) => ({ ...current, reference: value })); setPage(0); } }} />;

  const reviewNotice = (draftNeedsReview || unavailableDraftContracts.length > 0 || chronologyReviewKey) && (
    <div className="space-y-2 rounded-md border border-warning p-2 text-sm">
      {draftNeedsReview && <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">O histórico ou os saldos mudaram. Confira o rascunho antes de confirmar.
          {possibleReceipt && " Pode ser um recebimento já registrado."}</p>
        <Button size="sm" variant="outline" disabled={!canReview || saving} onClick={() => {
          if (revision !== null) setDraftReview({ revision, tab });
        }}>Conferir valores e saldos</Button>
      </div>}
      {chronologyReviewKey && <fieldset className="min-w-0 space-y-1">
        <legend className="font-medium">Divergência de data</legend>
        <p>Emissões posteriores ao recebimento de {displayCivil(normalizedReceivedOn)}.</p>
        <ul className="max-h-14 overflow-auto break-words text-xs text-muted-foreground">
          {dateExceptions.map(({ rowId, contrato, terms }) => <li key={rowId}>
            {contrato.contratoCliente ? `Cliente ${contrato.contratoCliente}` : `MX ${contrato.contrato}`} · {displayCivil(terms?.issuedOn)}
          </li>)}
        </ul>
        <label className="flex items-start gap-2">
          <Checkbox className="mt-0.5" checked={chronologyAccepted} disabled={saving || cloud !== "ready" || (inWorkspace && staleCredit)}
            onCheckedChange={(checked) => setDraft((current) => ({ ...current,
              reviewedChronology: checked === true ? chronologyReviewKey : null,
            }))} />
          Conferi as datas e quero prosseguir.
        </label>
      </fieldset>}
      {unavailableDraftContracts.length > 0 && <div>
        <p>Itens do rascunho indisponíveis no cadastro ou na seleção atual</p>
        <ul className="max-h-28 divide-y overflow-auto">
          {unavailableDraftContracts.map(([key, item]) => <li key={key} className="flex flex-wrap items-center justify-between gap-2">
            <span>{item.label}{item.amount && ` · Valor informado ${item.amount}`}{item.ptax && ` · PTAX ${item.ptax}`}</span>
            <Button size="sm" variant="ghost" disabled={saving} aria-label={`Remover ${item.label} do rascunho`}
              onClick={() => editDraftContract(key, item.label, { amount: undefined, ptax: undefined })}>Remover</Button>
          </li>)}
        </ul>
      </div>}
    </div>
  );

  return (
    <Tabs value={tab} onValueChange={(value) => {
        if (value === "bank") setBankVisited(true);
        setTab(value);
      }} className={cn("flex min-h-screen flex-col bg-background", inWorkspace && "lg:h-dvh lg:min-h-0")}>
      <AnalysisExitGuard active={!!(importOpen || manualDraftDirty || bankDraftDirty || parkedBankDrafts.size || saving)} />
      <header className="shrink-0 border-b bg-card">
        <div className={cn("mx-auto flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6", !inWorkspace && "max-w-[1440px]")}>
          <div className="min-w-0 flex-1 basis-[23rem]">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Conciliação Bancária — GRL019</h1>
            {tab === "contracts" && (report && storedImport ? (
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <FileSpreadsheet aria-hidden="true" className="size-3.5 shrink-0" />
                <h2 className="min-w-0 max-w-full truncate font-medium text-foreground" title={report.arquivo}>{report.arquivo}</h2>
                <span>{report.totalArquivo.toLocaleString("pt-BR")} registros · {(report.totalArquivo - report.expedicoes).toLocaleString("pt-BR")} recebimentos · {report.expedicoes.toLocaleString("pt-BR")} expedições</span>
                <time dateTime={storedImport.importedAt} title="Última importação">
                  · {new Date(storedImport.importedAt).toLocaleString("pt-BR", { timeZone: "America/Cuiaba", dateStyle: "short", timeStyle: "short" })}
                </time>
              </div>
            ) : cloud === "loading" ? <p role="status" className="mt-1 text-xs text-muted-foreground">Carregando dados salvos…</p> : null)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <BackToModules />
            {tab !== "bank" && <>
              <SessionHistory history={history} disabled={cloud !== "ready" || saving} exporting={exporting}
                onExport={exportReconciliations} onUndo={async (id) => {
                if (cloud !== "ready" || revision === null || exportingRef.current || confirming.current) return;
                confirming.current = true;
                setSaving(true);
                try {
                  const { reversedAt, revision: nextRevision } = await reverseOnServer(id, revision);
                  setRevision(nextRevision);
                  setHistory((current) => current.map((payment) => payment.id === id ? { ...payment, reversedAt } : payment));
                  toast({ title: "Conciliação estornada", description: "O registro foi preservado e os saldos foram restituídos." });
                } catch (error) {
                  if (cloudNeedsReload(error)) setCloud("error");
                  toast({ title: "Estorno não realizado", description: cloudErrorMessage(error), variant: "destructive" });
                } finally {
                  confirming.current = false;
                  setSaving(false);
                }
              }} />
              <ImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={handleImport} disabled={cloud !== "ready" || exporting || saving} />
            </>}
          </div>
        </div>
        <div className={cn("mx-auto px-4 pb-2 sm:px-6", !inWorkspace && "max-w-[1440px]")}>
          <TabsList aria-label="Áreas do GRL019" className="flex h-auto flex-wrap justify-start sm:inline-flex sm:h-10">
            <TabsTrigger value="workspace" className="gap-1.5 px-2 text-xs sm:px-3 sm:text-sm"><ListChecks aria-hidden="true" className="size-3.5" />Conciliação</TabsTrigger>
            <TabsTrigger value="contracts" className="gap-1.5 px-2 text-xs sm:px-3 sm:text-sm"><Files aria-hidden="true" className="size-3.5" />Contratos</TabsTrigger>
            <TabsTrigger value="bank" className="gap-1.5 px-2 text-xs sm:px-3 sm:text-sm"><Landmark aria-hidden="true" className="size-3.5" />Extrato completo</TabsTrigger>
          </TabsList>
        </div>
      </header>

      <TabsContent value="workspace" forceMount hidden={!inWorkspace}
        className="mt-0 min-h-0 flex-1 data-[state=active]:flex data-[state=active]:flex-col">
        <main className="grid min-h-0 flex-1 gap-3 p-3 lg:grid-cols-[minmax(19rem,3fr)_minmax(0,7fr)]">
          <BankStatement {...bankProps} queue active={inWorkspace} selectedId={activeCredit?.id}
            selectedTrading={identifiedPayer?.name ?? lockedTrading ?? undefined} />
          {inWorkspace && <Card className="flex min-h-0 min-w-0 flex-col">
            <div className="shrink-0 space-y-2 border-b p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-semibold">Contratos elegíveis</h2>
                  {bankCredit && <p className="break-words text-xs text-muted-foreground" title={bankCredit.memo}>
                    <strong className="text-foreground">{bankCredit.memo}</strong> · {bankCompanyLabel(bankCredit)} · {bankCredit.account}
                    {" · "}<time dateTime={bankCredit.postedOn}>{displayCivil(bankCredit.postedOn)}</time>
                  </p>}
                </div>
                {bankCredit && <Button variant="ghost" size="icon" aria-label="Cancelar uso do crédito" title="Cancelar uso do crédito"
                  disabled={saving} onClick={() => bankDraftDirty ? setConfirmClearBankDraft(true) : clearBankDraft()}>
                  <X aria-hidden="true" />
                </Button>}
              </div>
              {bankCredit && <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(10rem,1fr)_minmax(10rem,1fr)_minmax(9rem,.65fr)_auto]">
                <FilterMultiSelect id="grl019-work-trading" label="Trading" single placeholder="Todas"
                  options={bankTradingOptions} value={fiscalTrading ? [fiscalTrading] : bankTrading ? [bankTrading] : []}
                  disabled={saving || !!lockedTrading || !!identifiedPayer || !bankTradingOptions.length} onChange={([value = ""]) => {
                    setBankTradingFilter(value);
                    setBankPage(0);
                  }} />
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="grl019-work-search">Pesquisar contratos</Label>
                  <Input id="grl019-work-search" ref={contractSearchInput} placeholder="Contrato cliente, MX ou agricultor" value={bankSearch}
                    onChange={(event) => { setBankSearch(event.target.value); setBankPage(0); }} />
                </div>
                {receiptAmount(true)}
                <div className="self-end">
                  <ColumnDialog columns={workspaceColumns} preferences={bankPreferences} defaults={workspaceDefaults}
                    disabled={!eligibleInCooperative.length} selectionActive={selected.size > 0} onSave={(next) => {
                      setBankPreferences(next);
                      try { localStorage.setItem(workspacePreferenceKey, JSON.stringify(next)); } catch { /* preferências desta sessão */ }
                      if (bankSort && !next.some(({ id, visible }) => id === bankSort.id && visible)) setBankSort(null);
                    }} />
                </div>
              </div>}
              {bankCredit && !staleCredit && (payerKey
                ? <CommercialPayerReview key={payerKey} payer={payer ?? null} lookupError={resolvedPayer?.error}
                  proposedDocument={proposedDocument} busy={saving || exporting || cloud !== "ready"}
                  onLookup={(document) => setPayerDocument({ key: payerKey, document })} onValidate={validateCommercialPayer} />
                : <p role="status" className="text-xs text-muted-foreground">A conciliação pelo extrato requer a migration 0013 neste ambiente.</p>)}
              {fiscalDraftMismatch && <p role="alert" className="text-xs text-destructive">
                O rascunho contém contratos fora do vínculo fiscal conferido. Confira a distribuição e remova esses contratos para confirmar.
              </p>}
              {lockedTrading && <p role="status" className="text-xs text-muted-foreground">
                Seleção restrita a <strong>{lockedTrading}</strong> pelo primeiro contrato. Limpe a seleção para trocar de trading.
              </p>}
              {bankCredit && identifiedPayer && manualEntriesToReview.length > 0 && <section aria-label="Conciliações manuais compatíveis"
                className="space-y-1 rounded-md border border-warning/35 bg-muted/25 px-2">
                <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
                  <p>{distinctReceipt ? "Outro recebimento conferido." : "Há uma baixa manual compatível. Confira o comprovante antes de confirmar."}</p>
                  <Button size="sm" variant="ghost" aria-expanded={manualLinkOpen} aria-controls="grl019-manual-review"
                    onClick={() => setManualLinkOpen((open) => !open)}>
                    {manualLinkOpen ? "Recolher baixas anteriores" : "Conferir baixa anterior"}
                  </Button>
                </div>
                <div id="grl019-manual-review" hidden={!manualLinkOpen} className="pb-2">
                  {manualLinkOpen && <ManualBankLink key={bankCredit.id} choices={compatibleManualEntries}
                    busy={saving || exporting || cloud !== "ready" || staleCredit}
                    onAssociate={(payment) => associateManual(bankCredit, payment)}
                    onDistinctReceipt={distinctReceipt ? undefined : () => {
                      if (revision !== null && cloud === "ready" && !staleCredit && !confirming.current) {
                        setReviewedBankRevision(revision);
                        setManualLinkOpen(false);
                      }
                    }} />}
                </div>
              </section>}
              {reviewNotice}
              {(staleCredit || cloud === "error") && <p role="alert" className="text-sm text-destructive">
                {cloud === "error" ? "Atualize os dados salvos para continuar." : "Confira novamente o recebimento na fila antes de confirmar."}
              </p>}
            </div>
            {cloud === "loading" ? <p role="status" className="p-4 text-sm text-muted-foreground">Carregando o cadastro…</p>
              : !storedImport?.keys ? <p className="p-4 text-sm text-muted-foreground">Importe um GRL019 válido para consultar contratos elegíveis.</p>
              : !bankCredit ? <p className="p-4 text-sm text-muted-foreground">Selecione um recebimento para começar.</p>
              : relevantContracts.length ? contractTable(true)
              : identifiedPayer || payer?.status === "review" ? <p className="p-4 text-sm text-muted-foreground">
                Nenhum contrato com saldo e vínculo fiscal compatível nesta cooperativa.
              </p> : null}
          </Card>}
        </main>
        {bankCredit && reconciliationBar(bankCredit)}
      </TabsContent>
      <TabsContent value="bank" forceMount hidden={tab !== "bank"} className="mx-auto w-full max-w-[1440px] px-4 py-3 sm:px-6">
        {bankVisited && <BankStatement {...bankProps} active={tab === "bank"} />}
      </TabsContent>
      <TabsContent value="contracts">
      <main className={cn("mx-auto max-w-[1440px] space-y-3 px-4 py-4 sm:px-6",
        selected.size > 0 && "pb-60 md:pb-40")}>

        {reviewNotice}
        {lastConfirmed && (
          <Card className="flex flex-wrap items-center justify-between gap-2 p-3 shadow-sm">
            <span className="text-sm">Última conciliação confirmada · {formatCents(lastConfirmed.receivedCents)}</span>
            <Button size="sm" variant="outline" disabled={cloud !== "ready" || saving || exporting}
              onClick={() => void exportReconciliations([lastConfirmed.id])}>
              <Download aria-hidden="true" />{exporting ? "Preparando Excel…" : "Exportar Excel"}
            </Button>
          </Card>
        )}
        {cloud === "ready" && storedImport && !storedImport.keys && (
          <p className="rounded-md border bg-card p-3 text-sm">Reimporte o GRL019 para habilitar conciliações no cadastro verificado.</p>
        )}
        {cloud === "error" && (
          <Card role="alert" className="flex flex-wrap items-center justify-between gap-3 border-destructive/40 bg-destructive-soft p-4 text-sm">
            <span>Atualize os dados salvos para liberar confirmações, estornos, importações e exportações.</span>
            <Button size="sm" variant="outline" onClick={() => void loadFromCloud()}>Tentar novamente</Button>
          </Card>
        )}

        <Card className="min-w-0 overflow-hidden shadow-sm">
          <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(21rem,25rem)]">
            <section aria-labelledby="contract-filter-title" className="min-w-0 space-y-2.5 p-3 sm:px-4 lg:border-r">
              <div className="flex min-h-10 flex-wrap items-center justify-between gap-1.5">
                <h2 id="contract-filter-title" className="text-sm font-semibold">Filtros de contratos</h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button type="button" variant="ghost" size="sm" disabled={!filterChips.length} onClick={clearSearchFilters}>
                    <Eraser aria-hidden="true" />Limpar filtros
                  </Button>
                  <AdvancedFilterDialog catalog={catalog} disabled={!report} filters={advanced} onApply={applyAdvanced} />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-[1.1fr_1fr_1.1fr]">
                <FilterMultiSelect id="grl019-trading" label="Trading / Armazém vinculado" options={catalog.options.trading}
                  value={trading} disabled={!report} onChange={(value) => { setTrading(value); setPage(0); }} />
                <FilterMultiSelect id="grl019-farmer" label="Agricultor / Razão social" options={catalog.options.farmer}
                  value={farmers} disabled={!report} onChange={(value) => { setFarmers(value); setPage(0); }} />
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="grl019-search">Pesquisa global</Label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
                    <Input id="grl019-search" className="pl-9" placeholder="Pesquisar em todos os campos" value={search} disabled={!report}
                      onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
                  </div>
                </div>
              </div>
            </section>
            <section aria-labelledby="receipt-title" className="min-w-0 space-y-2.5 border-t bg-muted/30 p-3 sm:px-4 lg:border-t-0">
              <h2 id="receipt-title" className="flex min-h-10 items-center text-sm font-semibold">Dados do recebimento</h2>
              <div className="grid grid-cols-2 gap-3">
                {receiptAmount(false)}
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="grl019-received-on">Recebimento bancário</Label>
                  <Input id="grl019-received-on" type="date" value={receivedOn} disabled={!report || saving}
                    aria-invalid={!validReceivedOn} required onChange={(event) => editDraft((current) => ({
                      ...current, receivedOn: event.target.value, reviewedChronology: null,
                    }))} />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="grl019-ptax">PTAX negociada (USD)</Label>
                  <Input id="grl019-ptax" inputMode="decimal" placeholder="0,0000" value={ptaxText} disabled={!report}
                    aria-invalid={invalidPtax} aria-describedby={invalidPtax ? "grl019-ptax-error" : undefined}
                    onBlur={() => editDraft((current) => ({ ...current, ptaxText: normalizePtaxText(current.ptaxText) }))}
                    onChange={(event) => { editDraft((current) => ({ ...current, ptaxText: event.target.value })); setPage(0); }} />
                  {invalidPtax && <p id="grl019-ptax-error" className="text-xs text-destructive">Informe uma taxa positiva, até 6 casas.</p>}
                </div>
              </div>
            </section>
          </div>
          {filterChips.length > 0 && (
            <ul aria-label="Filtros ativos" className="flex min-w-0 flex-wrap gap-1.5 border-t px-3 py-2 sm:px-4">
              {filterChips.map(({ id, label, value, remove }) => (
                <li key={id} className="min-w-0 max-w-full">
                  <button type="button" onClick={remove} aria-label={`Remover filtro de ${label}`} title={`${label}: ${value}`}
                    className="flex max-w-full items-center gap-1.5 rounded-full border border-primary/20 bg-primary-soft px-2.5 py-1 text-xs text-primary hover:bg-primary/10 focus-visible:outline focus-visible:outline-ring">
                    <span className="truncate"><span className="font-medium">{label}:</span> {value}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-4">
          <Kpi icon={ListChecks} label="Contratos candidatos" value={report ? metrics.available : null} tone="bg-primary-soft text-primary" />
          <Kpi icon={CheckCircle2} label="Valor exato" value={report ? metrics.exact : null} tone="bg-success-soft text-success" />
          <Kpi icon={Unlink} label="Sem vínculo" value={report ? metrics.unlinked : null} tone="bg-warning-soft text-amber-800" />
          <Kpi icon={AlertTriangle} label="USD sem PTAX" value={report ? metrics.noPtax : null} tone="bg-destructive-soft text-destructive" />
        </div>

        <Card className="min-w-0 overflow-hidden shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="font-semibold">Contratos de recebimento</h2>
              <p className="text-xs text-muted-foreground">{onlySelected
                ? "Exibindo contratos selecionados em todos os filtros e páginas."
                : "O saldo considera todas as conciliações salvas, exceto as estornadas."}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {sort && <Button size="sm" variant="ghost" onClick={() => { setSort(null); setPage(0); }}>Ordenação automática</Button>}
              <ColumnDialog columns={columns} preferences={preferences} disabled={!report} selectionActive={selected.size > 0} onSave={savePreferences} />
            </div>
          </div>
          {contractTable(false)}
        </Card>
      </main>
      {tab === "contracts" && selected.size > 0 && reconciliationBar()}
      </TabsContent>
      <DraftReviewDialog open={draftReview !== null}
        onClose={() => setDraftReview(null)}
        canAccept={canReview && !saving && draftReview?.revision === revision && draftReview?.tab === tab}
        onAccept={() => {
          if (canReview && !saving && draftReview?.revision === revision && draftReview?.tab === tab) {
            setDraft((current) => ({ ...current, reviewedRevision: revision }));
          }
        }}
        possibleReceipt={possibleReceipt} receivedOn={receivedOn} receivedCents={referenciaCents}
        bankBalance={bankCredit?.availableCents}
        allocations={draftReview ? distribution.allocations.flatMap((item) => {
          const row = rowsByKey.get(item.contract.key);
          const balance = row && accounts.get(row)?.balance;
          return balance == null ? [] : [{ ...item, balance }];
        }) : []} />
      <AlertDialog open={confirmClearBankDraft} onOpenChange={setConfirmClearBankDraft}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Descartar distribuição?</AlertDialogTitle>
            <AlertDialogDescription>Os valores e as taxas desta distribuição serão descartados. O histórico de conciliações permanecerá disponível.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Manter rascunho</AlertDialogCancel>
            <AlertDialogAction onClick={clearBankDraft}>Descartar distribuição</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Tabs>
  );
}
