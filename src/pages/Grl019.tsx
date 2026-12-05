import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cloudErrorMessage, cloudNeedsReload, confirmOnServer, loadCloudData, reverseOnServer, saveImport, saveSharedPreferences,
  verifyExportRevision, type StoredImport,
} from "@/lib/grl019/history-store";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, ListChecks, Search, Unlink, type LucideIcon } from "lucide-react";
import { AnalysisExitGuard } from "@/components/AnalysisExitGuard";
import { BackToModules, ModuleStorage } from "@/components/ModuleNavigation";
import { AdvancedFilterDialog } from "@/components/grl019/AdvancedFilterDialog";
import { ColumnDialog } from "@/components/grl019/ColumnDialog";
import { ReconciliationBar } from "@/components/grl019/ReconciliationBar";
import { SessionHistory } from "@/components/grl019/SessionHistory";
import { ContractsTable } from "@/components/grl019/ContractsTable";
import { ImportDialog } from "@/components/grl019/ImportDialog";
import { TradingSelect } from "@/components/grl019/TradingSelect";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { emptyFilters, makeAdvancedPredicate } from "@/lib/grl019/filters";
import { GRL019_LAYOUT } from "@/lib/grl019/layout";
import type { Grl019Report, ReportColumn } from "@/lib/grl019/report";
import { buildCandidatos, candidateSearch, listTradings } from "@/lib/grl019/reconcile";
import type { Grl019Contrato } from "@/lib/grl019/parse";
import { amountDraftCaret, formatAmountDraft, formatCents, normalizeAmountText, normalizePtaxText, parseAmountCents, parsePtaxMicros, PTAX_SCALE } from "@/lib/grl019/money";
import { availableBalanceCents, distribute, makeAccounts, selectionContext, selectionIssue, tradingIssue, type Reconciliation } from "@/lib/grl019/session";
import {
  allocationColumnIds, cellText, mergePreferences, normalizeSearch, originalSearchText, preferenceKey, readPreferences, sortCandidates, systemColumns,
  type ColumnPreference, type ColumnSort, type SessionCandidate,
} from "@/lib/grl019/table-view";
import { cn } from "@/lib/utils";

const initialColumns: ReportColumn[] = GRL019_LAYOUT.requiredColumns.map((label) => ({
  id: `original:${JSON.stringify([label, 0])}`,
  label, key: label, date: false, date1904: false,
}));

function Kpi({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: number | null; tone: string }) {
  return (
    <Card className="flex items-center gap-3 p-3 shadow-sm sm:p-4">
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

export default function Grl019() {
  const [storedImport, setStoredImport] = useState<StoredImport | null>(null);
  const report = storedImport?.report ?? null;
  const [importOpen, setImportOpen] = useState(false);
  const [trading, setTrading] = useState<string[]>([]);
  const [reference, setReference] = useState("");
  const [ptaxText, setPtaxText] = useState("");
  const [search, setSearch] = useState("");
  const [advanced, setAdvanced] = useState(emptyFilters);
  const [page, setPage] = useState(0);
  const [history, setHistory] = useState<Reconciliation[]>([]);
  const [lastConfirmedId, setLastConfirmedId] = useState<string | null>(null);
  const lastConfirmed = lastConfirmedId ? history.find(({ id, reversedAt }) => id === lastConfirmedId && !reversedAt) : undefined;
  const [selected, setSelected] = useState(new Map<Grl019Contrato, string | null>());
  const [ptaxOverrides, setPtaxOverrides] = useState(new Map<Grl019Contrato, string>());
  const [showSelected, setShowSelected] = useState(false);
  const referenceInput = useRef<HTMLInputElement>(null);
  const confirming = useRef(false);
  const pendingPayment = useRef<{ signature: string; id: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const exportingRef = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [cloud, setCloud] = useState<"loading" | "ready" | "error">("loading");
  const [revision, setRevision] = useState<string | null>(null);
  const cloudRequest = useRef<AbortController>();
  const [saved, setSaved] = useState(readPreferences);
  const [sort, setSort] = useState<ColumnSort | null>(null);

  const clearSelection = useCallback(() => {
    setSelected(new Map());
    setShowSelected(false);
    setPage(0);
  }, []);

  const loadFromCloud = useCallback(async () => {
    cloudRequest.current?.abort();
    const request = new AbortController();
    cloudRequest.current = request;
    setCloud("loading");
    try {
      const { rows, latest, shared, revision: loadedRevision } = await loadCloudData();
      if (request.signal.aborted) return;
      setHistory(rows);
      setStoredImport(latest);
      const availableTradings = new Set(latest ? listTradings(latest.report.contratos) : []);
      setTrading((current) => current.filter((item) => availableTradings.has(item)));
      setRevision(loadedRevision);
      clearSelection();
      setPtaxOverrides(new Map());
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
  }, [clearSelection]);

  useEffect(() => {
    const request = cloudRequest;
    void loadFromCloud();
    return () => request.current?.abort();
  }, [loadFromCloud]);

  const originalColumns = report?.columns ?? initialColumns;
  const columns = useMemo(() => [...originalColumns, ...systemColumns], [originalColumns]);
  const columnById = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);
  const preferences = useMemo(() => mergePreferences(columns, saved), [columns, saved]);
  const forcedColumns = new Set<string>(selected.size ? allocationColumnIds : []);
  const visible = preferences.filter(({ id, visible }) => visible || forcedColumns.has(id));
  const displayColumns = [...visible.filter(({ pinned }) => pinned), ...visible.filter(({ pinned }) => !pinned)]
    .map(({ id, pinned }) => ({ column: columnById.get(id)!, pinned }));

  const tradings = useMemo(() => report ? listTradings(report.contratos) : [], [report]);
  const received = parseAmountCents(reference.endsWith(",") ? reference.slice(0, -1) : reference);
  const referenciaCents = received > 0 ? received : null;
  const commonRate = parsePtaxMicros(ptaxText);
  const invalidPtax = !!ptaxText.trim() && commonRate === null;
  const invalidReceived = !!reference.trim() && referenciaCents === null;
  const hasSearch = !!search.trim();
  const searchIndex = useMemo(() => report && hasSearch
    ? new Map(report.contratos.map((contract) => [contract, originalSearchText(contract, report.columns)]))
    : null, [report, hasSearch]);

  const rates = useMemo(() => new Map(report?.contratos.map((contract) => {
    const override = ptaxOverrides.get(contract)?.trim();
    return [contract, contract.moeda === "USD" ? (override ? parsePtaxMicros(override) : commonRate) : null];
  })), [report, ptaxOverrides, commonRate]);
  const accounts = useMemo(() => {
    const local = makeAccounts(report?.contratos ?? [], history, report?.columns, storedImport?.keys ?? undefined);
    report?.contratos.forEach((contract, index) => {
      const account = local.get(contract)!;
      if (!storedImport?.keys?.[index]) account.issue ??= "Contrato indisponível no cadastro vigente.";
    });
    return local;
  }, [storedImport, report, history]);
  const first = selected.keys().next().value;
  const context = useMemo(() => selectionContext(first, accounts), [first, accounts]);
  const distribution = useMemo(() => distribute(selected, accounts, rates, referenciaCents), [selected, accounts, rates, referenciaCents]);
  const allCandidates = useMemo(() => report ? buildCandidatos(report.contratos, {
    trading: null, referenciaCents, ptax: null, busca: "",
    ptaxFor: (contract) => {
      const rate = rates.get(contract);
      return rate ? rate / PTAX_SCALE : null;
    },
    balanceFor: (contract) => {
      const account = accounts.get(contract);
      return selectionIssue(contract, account, context) ? null : availableBalanceCents(account, rates.get(contract) ?? null);
    },
  }) : [], [report, rates, referenciaCents, accounts, context]);
  const rowIds = useMemo(() => new Map(report?.contratos.map((contract, index) => [contract, index])), [report]);
  const onlySelected = showSelected && selected.size > 0;
  const candidates = useMemo(() => {
    if (!report) return [];
    const matchesAdvanced = makeAdvancedPredicate(advanced, report.columns);
    const query = normalizeSearch(search);
    const matchesContract = candidateSearch(search);
    const selectedTradings = new Set(trading);

    return allCandidates.flatMap((candidate): SessionCandidate[] => {
      const contract = candidate.contrato;
      const draft = distribution.drafts.get(contract);
      if (onlySelected ? !draft : (selectedTradings.size > 0 && (!contract.trading || !selectedTradings.has(contract.trading))) || !matchesAdvanced(contract)) return [];
      const row: SessionCandidate = {
        ...candidate, rowId: rowIds.get(contract)!, account: accounts.get(contract)!, draft,
        ptaxMicros: rates.get(contract) ?? null, selectionIssue: selectionIssue(contract, accounts.get(contract), context),
      };
      if (onlySelected || !query || matchesContract(contract) || searchIndex?.get(contract)?.includes(query)) return [row];
      return systemColumns.some((column) => {
        const value = cellText(row, column);
        return value !== "—" && normalizeSearch(value).includes(query);
      }) ? [row] : [];
    });
  }, [report, allCandidates, advanced, search, searchIndex, trading, accounts, distribution.drafts, rates, rowIds, onlySelected, context]);

  const sorted = useMemo(() => sort ? sortCandidates(candidates, columnById.get(sort.id), sort.direction) : candidates,
    [candidates, columnById, sort]);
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
    if (exportingRef.current) throw new Error("Aguarde a exportação e tente novamente.");
    if (cloud !== "ready" || revision === null) throw new Error("O histórico ainda não foi carregado. Aguarde ou tente novamente.");
    try {
      const savedImport = await saveImport(next, storedImport?.id ?? null, revision);
      setStoredImport(savedImport);
      setRevision(savedImport.revision);
    } catch (error) {
      if (cloudNeedsReload(error)) setCloud("error");
      throw new Error(`Não foi possível salvar a importação. ${cloudErrorMessage(error)}`);
    }
    setTrading([]);
    setAdvanced(emptyFilters);
    setSort(null);
    setPtaxOverrides(new Map());
    clearSelection();
  }

  function selectContract(contract: Grl019Contrato, checked: boolean) {
    const account = accounts.get(contract);
    if (checked && (account?.issue || selectionIssue(contract, account, context))) return;
    if (checked) confirming.current = false;
    if (!checked && selected.size === 1) {
      setShowSelected(false);
      if (onlySelected) setPage(0);
    }
    setSelected((previous) => {
      const next = new Map(previous);
      if (checked) {
        const currentContext = selectionContext(previous.keys().next().value, accounts);
        if (!next.has(contract) && !selectionIssue(contract, account, currentContext)) next.set(contract, null);
      } else next.delete(contract);
      return next;
    });
  }

  async function confirmReconciliation() {
    if (!distribution.canConfirm || confirming.current || exportingRef.current || cloud !== "ready" || referenciaCents === null ||
      revision === null || !storedImport?.keys) return;
    confirming.current = true;
    setSaving(true);
    // Nova tentativa do mesmo pagamento reutiliza a id: o servidor não grava duas vezes.
    const signature = JSON.stringify([storedImport.id, revision, referenciaCents, distribution.allocations]);
    if (pendingPayment.current?.signature !== signature) pendingPayment.current = { signature, id: crypto.randomUUID() };
    const draft = { id: pendingPayment.current.id, receivedCents: referenciaCents, allocations: distribution.allocations };
    let confirmed: Awaited<ReturnType<typeof confirmOnServer>>;
    try {
      confirmed = await confirmOnServer(draft, storedImport.id, revision);
    } catch (error) {
      if (cloudNeedsReload(error)) setCloud("error");
      toast({ title: "Conciliação não confirmada", description: cloudErrorMessage(error), variant: "destructive" });
      return;
    } finally {
      confirming.current = false;
      setSaving(false);
    }
    pendingPayment.current = null;
    const { revision: nextRevision, ...savedPayment } = confirmed;
    const payment: Reconciliation = { id: draft.id, receivedCents: draft.receivedCents, ...savedPayment };
    setHistory((current) => [...current.filter(({ id }) => id !== payment.id), payment]);
    setLastConfirmedId(payment.id);
    setRevision(nextRevision);
    clearSelection();
    setReference("");
    setPtaxText("");
    setPtaxOverrides(new Map());
    referenceInput.current?.focus();
    toast({ title: "Conciliação confirmada", description: `${formatCents(payment.receivedCents)} registrados no histórico.` });
  }

  async function exportReconciliations(ids: string[]) {
    if (cloud !== "ready" || revision === null || confirming.current || exportingRef.current) return;
    const request = cloudRequest.current;
    exportingRef.current = true;
    setExporting(true);
    try {
      const { downloadGrl019Excel } = await import("@/lib/grl019/export-xlsx");
      await verifyExportRevision(revision);
      if (!request?.signal.aborted) downloadGrl019Excel(history, ids, storedImport);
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

  return (
    <div className="min-h-screen bg-background">
      <AnalysisExitGuard active={!!(importOpen || reference || ptaxText || selected.size || saving)} />
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-start justify-between gap-4 px-4 py-5 sm:px-6">
          <div>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Conciliação Bancária — GRL019</h1>
            <p className="mt-1 text-sm text-muted-foreground">Pesquise contratos, distribua o valor recebido e confirme a conciliação.</p>
            <ModuleStorage module="GRL019" />
          </div>
          <BackToModules />
        </div>
      </header>

      <main className={cn("mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6",
        selected.size > 0 && "pb-60 md:pb-40")}>
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 shadow-sm">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
              <FileSpreadsheet aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold" title={report?.arquivo}>{report?.arquivo ?? "Relatório original"}</h2>
              <p className="text-xs text-muted-foreground">
                {report ? `${report.totalArquivo.toLocaleString("pt-BR")} contratos no arquivo · ${report.contratos.length.toLocaleString("pt-BR")} recebimentos · ${report.expedicoes.toLocaleString("pt-BR")} expedições`
                  : cloud === "loading" ? "Carregando dados salvos…" : "Selecione o GRL019 do Maxicon para iniciar."}
              </p>
              {storedImport && <p className="text-xs text-muted-foreground">
                Última importação: {new Date(storedImport.importedAt).toLocaleString("pt-BR")}
              </p>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SessionHistory history={history} disabled={cloud !== "ready" || saving} exporting={exporting}
              onExport={exportReconciliations} onUndo={async (id) => {
              try {
                if (cloud !== "ready" || revision === null || exportingRef.current) return;
                const { reversedAt, revision: nextRevision } = await reverseOnServer(id, revision);
                setRevision(nextRevision);
                setHistory((current) => current.map((payment) => payment.id === id ? { ...payment, reversedAt } : payment));
                toast({ title: "Conciliação estornada", description: "O registro foi preservado e os saldos foram restituídos." });
              } catch (error) {
                if (cloudNeedsReload(error)) setCloud("error");
                toast({ title: "Estorno não realizado", description: cloudErrorMessage(error), variant: "destructive" });
              }
            }} />
            <ImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={handleImport} disabled={cloud !== "ready" || exporting} />
          </div>
        </Card>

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

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-4">
          <Kpi icon={ListChecks} label="Contratos candidatos" value={report ? metrics.available : null} tone="bg-primary-soft text-primary" />
          <Kpi icon={CheckCircle2} label="Valor exato" value={report ? metrics.exact : null} tone="bg-success-soft text-success" />
          <Kpi icon={Unlink} label="Sem vínculo" value={report ? metrics.unlinked : null} tone="bg-warning-soft text-amber-800" />
          <Kpi icon={AlertTriangle} label="USD sem PTAX" value={report ? metrics.noPtax : null} tone="bg-destructive-soft text-destructive" />
        </div>

        <Card className="grid grid-cols-2 gap-3 p-4 shadow-sm lg:grid-cols-[1fr_0.8fr_0.85fr_1.2fr_auto] lg:items-start">
          <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
            <Label id="grl019-trading-label" htmlFor="grl019-trading">Trading / Cliente</Label>
            <TradingSelect tradings={tradings} value={trading} disabled={!report}
              onChange={(value) => { setTrading(value); setPage(0); }} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="grl019-reference">Valor recebido (R$)</Label>
            <Input id="grl019-reference" ref={referenceInput} inputMode="decimal" placeholder="R$ 0,00" value={reference} disabled={!report}
              aria-invalid={invalidReceived} aria-describedby={invalidReceived ? "grl019-reference-error" : undefined}
              onBlur={() => setReference((value) => normalizeAmountText(value.endsWith(",") ? value.slice(0, -1) : value))}
              onChange={(event) => {
                const input = event.currentTarget;
                const original = input.value;
                const position = input.selectionStart ?? original.length;
                // Teclados numéricos podem emitir ponto como separador decimal.
                const typedDot = position > 0 && original[position - 1] === "." &&
                  ((event.nativeEvent as InputEvent).data === "." ||
                    original === reference.slice(0, position - 1) + "." + reference.slice(position - 1));
                const draft = typedDot ? original.slice(0, position - 1) + "," + original.slice(position) : original;
                const formatted = formatAmountDraft(draft, reference);
                if (formatted !== original) {
                  const caret = amountDraftCaret(draft, formatted, position);
                  input.value = formatted;
                  input.setSelectionRange(caret, caret);
                }
                setReference(formatted);
                setPage(0);
              }}
              onPaste={(event) => {
                // Colagem de um valor completo: conserva o parser monetário já homologado.
                const input = event.currentTarget;
                const start = input.selectionStart ?? 0;
                const end = input.selectionEnd ?? input.value.length;
                const pasted = event.clipboardData.getData("text");
                if (start !== 0 || end !== input.value.length) {
                  // Em edição parcial, aceita dígitos/vírgula; formatos completos exigem substituir o campo.
                  if (!/^[\d,]+$/.test(pasted)) event.preventDefault();
                  return;
                }
                event.preventDefault();
                const formatted = normalizeAmountText(pasted);
                input.value = formatted;
                input.setSelectionRange(formatted.length, formatted.length);
                setReference(formatted);
                setPage(0);
              }} />
            {invalidReceived && <p id="grl019-reference-error" className="text-xs text-destructive">Informe um valor positivo com até duas casas decimais.</p>}
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="grl019-ptax">PTAX negociada (USD)</Label>
            <Input id="grl019-ptax" inputMode="decimal" placeholder="0,0000" value={ptaxText} disabled={!report}
              aria-invalid={invalidPtax} aria-describedby={invalidPtax ? "grl019-ptax-error" : undefined}
              onBlur={() => setPtaxText(normalizePtaxText)}
              onChange={(event) => { setPtaxText(event.target.value); setPage(0); }} />
            {invalidPtax && <p id="grl019-ptax-error" className="text-xs text-destructive">Informe uma taxa positiva, até 6 casas.</p>}
          </div>
          <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
            <Label htmlFor="grl019-search">Pesquisa global</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
              <Input id="grl019-search" className="pl-9" placeholder="Pesquisar em todos os campos" value={search} disabled={!report}
                onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
            </div>
          </div>
          <div className="col-span-2 lg:col-span-1 lg:pt-6">
            <AdvancedFilterDialog columns={report?.columns ?? []} filters={advanced} onApply={(value) => { setAdvanced(value); setPage(0); }} />
          </div>
        </Card>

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
          <ContractsTable rows={sorted} columns={displayColumns} page={page} onPageChange={setPage} sort={sort}
            onSort={(id) => {
              if (!report) return;
              setSort((current) => ({ id, direction: current?.id === id && current.direction === "asc" ? "desc" : "asc" }));
              setPage(0);
            }}
            ptaxOverrides={ptaxOverrides} onSelect={selectContract}
            onAmount={(contract, text) => setSelected((current) => current.has(contract) ? new Map(current).set(contract, text) : current)}
            onPtax={(contract, text) => setPtaxOverrides((current) => new Map(current).set(contract, text))}
            imported={!!report} />
        </Card>
      </main>
      {selected.size > 0 && <ReconciliationBar count={selected.size} received={referenciaCents}
        payer={context?.payer ?? null} assigned={distribution.assignedCents} difference={distribution.differenceCents} issue={distribution.issue}
        canConfirm={distribution.canConfirm && cloud === "ready" && !exporting} busy={saving} onlySelected={onlySelected}
        onToggleSelected={() => { setShowSelected(!onlySelected); setPage(0); }}
        onClear={clearSelection} onConfirm={confirmReconciliation} />}
    </div>
  );
}
