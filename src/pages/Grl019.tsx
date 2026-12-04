import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, ListChecks, Search, Unlink, type LucideIcon } from "lucide-react";
import { AnalysisExitGuard } from "@/components/AnalysisExitGuard";
import { BackToModules, ModuleStorage } from "@/components/ModuleNavigation";
import { AdvancedFilterDialog } from "@/components/grl019/AdvancedFilterDialog";
import { ColumnDialog } from "@/components/grl019/ColumnDialog";
import { ContractDetails } from "@/components/grl019/ContractDetails";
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
import { buildCandidatos, candidateSearch, listTradings, parseDecimalBR, parsePtax, type Candidato } from "@/lib/grl019/reconcile";
import {
  cellText, mergePreferences, normalizeSearch, originalSearchText, preferenceKey, readPreferences, sortCandidates, systemColumns,
  type ColumnPreference, type ColumnSort,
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
  const [report, setReport] = useState<Grl019Report | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [trading, setTrading] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [ptaxText, setPtaxText] = useState("");
  const [search, setSearch] = useState("");
  const [advanced, setAdvanced] = useState(emptyFilters);
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState<Candidato | null>(null);
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const [saved, setSaved] = useState(readPreferences);
  const [sort, setSort] = useState<ColumnSort | null>(null);

  const originalColumns = report?.columns ?? initialColumns;
  const columns = useMemo(() => [...originalColumns, ...systemColumns], [originalColumns]);
  const columnById = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns]);
  const preferences = useMemo(() => mergePreferences(columns, saved), [columns, saved]);
  const visible = preferences.filter(({ visible }) => visible);
  const displayColumns = [...visible.filter(({ pinned }) => pinned), ...visible.filter(({ pinned }) => !pinned)]
    .map(({ id, pinned }) => ({ column: columnById.get(id)!, pinned }));

  const tradings = useMemo(() => report ? listTradings(report.contratos) : [], [report]);
  const referenceValue = parseDecimalBR(reference);
  const referenciaCents = referenceValue !== null && referenceValue > 0 ? Math.round(referenceValue * 100) : null;
  const ptax = parsePtax(ptaxText);
  const invalidPtax = !!ptaxText.trim() && ptax === null;
  const hasSearch = !!search.trim();
  const searchIndex = useMemo(() => report && hasSearch
    ? new Map(report.contratos.map((contract) => [contract, originalSearchText(contract, report.columns)]))
    : null, [report, hasSearch]);

  const calculated = useMemo(() => {
    if (!report) return [];
    const matchesAdvanced = makeAdvancedPredicate(advanced, report.columns);
    return buildCandidatos(report.contratos.filter(matchesAdvanced), { trading, referenciaCents, ptax, busca: "" });
  }, [report, advanced, trading, referenciaCents, ptax]);

  const candidates = useMemo(() => {
    const query = normalizeSearch(search);
    if (!query) return calculated;
    const matchesContract = candidateSearch(search);
    return calculated.filter((row) => matchesContract(row.contrato) || searchIndex?.get(row.contrato)?.includes(query) ||
      systemColumns.some((column) => {
        const text = cellText(row, column);
        return text !== "—" && normalizeSearch(text).includes(query);
      }));
  }, [calculated, search, searchIndex]);

  const sorted = useMemo(() => sort ? sortCandidates(candidates, columnById.get(sort.id), sort.direction) : candidates,
    [candidates, columnById, sort]);
  const metrics = useMemo(() => {
    const totals = { exact: 0, unlinked: 0, noPtax: 0 };
    for (const row of candidates) {
      if (row.exato) totals.exact++;
      if (!row.contrato.trading) totals.unlinked++;
      if (row.contrato.moeda === "USD" && ptax === null) totals.noPtax++;
    }
    return totals;
  }, [candidates, ptax]);

  function handleImport(next: Grl019Report) {
    setReport(next);
    setTrading(null);
    setAdvanced(emptyFilters);
    setPage(0);
    setSort(null);
    setDetail(null);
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
    } catch {
      toast({ title: "Preferências aplicadas nesta sessão", description: "O navegador não permitiu salvar as configurações." });
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <AnalysisExitGuard active={!!(report || importOpen || reference || ptaxText || search)} />
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-start justify-between gap-4 px-4 py-5 sm:px-6">
          <div>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Conciliação Bancária — GRL019</h1>
            <p className="mt-1 text-sm text-muted-foreground">Pesquise contratos de recebimento e compare os valores negociados.</p>
            <ModuleStorage module="GRL019" />
          </div>
          <BackToModules />
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6">
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 shadow-sm">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
              <FileSpreadsheet aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold" title={report?.arquivo}>{report?.arquivo ?? "Relatório original"}</h2>
              <p className="text-xs text-muted-foreground">
                {report ? `${report.totalArquivo.toLocaleString("pt-BR")} contratos no arquivo · ${report.contratos.length.toLocaleString("pt-BR")} recebimentos · ${report.expedicoes.toLocaleString("pt-BR")} expedições`
                  : "Selecione o GRL019 do Maxicon para iniciar."}
              </p>
            </div>
          </div>
          <ImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={handleImport} />
        </Card>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-4">
          <Kpi icon={ListChecks} label="Contratos candidatos" value={report ? candidates.length : null} tone="bg-primary-soft text-primary" />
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
            <Input id="grl019-reference" inputMode="decimal" placeholder="0,00" value={reference} disabled={!report}
              onChange={(event) => { setReference(event.target.value); setPage(0); }} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="grl019-ptax">PTAX negociada (USD)</Label>
            <Input id="grl019-ptax" inputMode="decimal" placeholder="0,0000" value={ptaxText} disabled={!report}
              aria-invalid={invalidPtax} aria-describedby={invalidPtax ? "grl019-ptax-error" : undefined}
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
            <h2 className="font-semibold">Contratos de recebimento</h2>
            <div className="flex flex-wrap items-center gap-2">
              {sort && <Button size="sm" variant="ghost" onClick={() => { setSort(null); setPage(0); }}>Ordenação automática</Button>}
              <ColumnDialog columns={columns} preferences={preferences} disabled={!report} onSave={savePreferences} />
            </div>
          </div>
          <ContractsTable rows={sorted} columns={displayColumns} page={page} onPageChange={setPage} sort={sort}
            onSort={(id) => {
              if (!report) return;
              setSort((current) => ({ id, direction: current?.id === id && current.direction === "asc" ? "desc" : "asc" }));
              setPage(0);
            }}
            onDetails={(row, trigger) => { detailTrigger.current = trigger; setDetail(row); }} imported={!!report} />
        </Card>
      </main>
      <ContractDetails row={detail} columns={report?.columns ?? []} onClose={() => setDetail(null)}
        restoreFocus={() => detailTrigger.current?.focus()} />
    </div>
  );
}
