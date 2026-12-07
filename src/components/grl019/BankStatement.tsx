import { useEffect, useState } from "react";
import { ArrowDownUp, ChevronLeft, ChevronRight, Columns3, Link2, ListChecks, RefreshCw, Tags } from "lucide-react";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { associationReviewMessages, bankCompanyLabel, bankContext, bankError, bankSituations, canUseBankCredit, classifyBankEntry, listBankEntries, manualBankCandidates, type BankAccount, type BankEntry } from "@/lib/grl019/ofx-store";
import { cloudErrorMessage } from "@/lib/grl019/history-store";
import { reconciliationOrigin, type Reconciliation } from "@/lib/grl019/session";
import { cn } from "@/lib/utils";
import { displayCivil } from "@/lib/grl019/volume";
import { formatCents } from "@/lib/grl019/money";
import { OfxImportDialog } from "./OfxImportDialog";

const columns = [
  { id: "date", label: "Data", render: (row: BankEntry) => displayCivil(row.postedOn) },
  { id: "company", label: "Cooperativa", render: bankCompanyLabel },
  { id: "account", label: "Conta Sicredi", render: (row: BankEntry) => row.account },
  { id: "description", label: "Descrição", render: (row: BankEntry) => row.memo },
  { id: "reference", label: "Referência", render: (row: BankEntry) => row.reference ?? "—" },
  { id: "amount", label: "Valor original", render: (row: BankEntry) => formatCents(row.cents) },
  { id: "used", label: "Conciliado", render: (row: BankEntry) => row.cents > 0 ? formatCents(row.usedCents) : "—" },
  { id: "available", label: "Saldo disponível", render: (row: BankEntry) =>
    row.cents <= 0 ? "—" : row.status === "review" || row.status === "nonGrain" ? "Bloqueado" : formatCents(row.availableCents) },
  { id: "fitid", label: "FITID", render: (row: BankEntry) => row.fitid },
  { id: "nature", label: "Natureza", render: (row: BankEntry) => row.cents > 0 ? "Crédito" : "Débito" },
] as const;

const initial = { scope: "", accountId: "", from: "", to: "", nature: "", situation: "", query: "", sort: "date", direction: "desc", page: 0 };
const visibilityKey = "grl019.ofx.columns.v1";
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

const importTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Cuiaba", dateStyle: "short", timeStyle: "short",
});

interface Props {
  active: boolean;
  queue?: boolean;
  selectedId?: string;
  selectedTrading?: string;
  refreshToken?: number;
  history: Reconciliation[];
  revision: string | null;
  historyReady: boolean;
  historyLoading?: boolean;
  busy: boolean;
  canStart: boolean;
  onStart: (credit: BankEntry, reviewedRevision?: string) => void;
  onAssociate: (credit: BankEntry, payment: Reconciliation) => Promise<void>;
  onReload: () => Promise<void>;
  onStatementChange?: (entryId?: string) => void;
}

export function BankStatement({ active, queue = false, selectedId, selectedTrading, refreshToken, history, revision, historyReady,
  historyLoading, busy, canStart, onStart, onAssociate, onReload, onStatementChange }: Props) {
  const [filters, setFilters] = useState(() => ({ ...initial, ...(queue && { situation: "candidate", nature: "credit" }) }));
  const fieldPrefix = queue ? "queue" : "bank";
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [listing, setListing] = useState<{ rows: BankEntry[]; total: number }>();
  const [details, setDetails] = useState<{ row: BankEntry; reviewRevision?: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState("");
  const [listError, setListError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(visibilityKey) ?? '["fitid"]');
      return Array.isArray(stored) ? stored.filter((value: unknown) => typeof value === "string") : ["fitid"];
    } catch { return ["fitid"]; }
  });

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    bankContext().then((value) => { if (mounted) setAccounts(value.accounts); })
      .catch((error) => { if (mounted) setActionError(bankError(error)); });
    return () => { mounted = false; };
  }, [active, refresh, refreshToken, revision]);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    setLoading(true);
    setListError("");
    if (filters.from && filters.to && filters.from > filters.to) {
      setListError("A data inicial deve ser anterior ou igual à final.");
      setLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      listBankEntries(filters).then((value) => {
        if (!mounted) return;
        setListing(value);
        const last = Math.max(0, Math.ceil(value.total / 30) - 1);
        if (filters.page > last) setFilters((current) => ({ ...current, page: last }));
      })
        .catch((error) => { if (mounted) { setListing(undefined); setListError(bankError(error)); } })
        .finally(() => { if (mounted) setLoading(false); });
    }, 180);
    return () => { mounted = false; window.clearTimeout(timer); };
  }, [active, filters, refresh, refreshToken, revision]);

  const companies = [...new Map(accounts.map(({ scope, company }) => [scope, company]))];
  const accountsForReview = accounts.filter((account) => account.associationReview);
  const filteredAccounts = accounts.filter(({ scope }) => !filters.scope || scope === filters.scope);
  const visibleColumns = columns.filter(({ id }) => !hidden.includes(id));
  const pages = Math.max(1, Math.ceil((listing?.total ?? 0) / 30));

  function change(patch: Partial<typeof initial>) { setFilters((current) => ({ ...current, page: 0, ...patch })); }

  function selectCredit(row: BankEntry) {
    if (revision === null || loading || busy || !historyReady || !canStart || !canUseBankCredit(row)) return;
    if (manualBankCandidates(row, history).length) setDetails({ row, reviewRevision: revision });
    else onStart(row);
  }

  async function classify(row: BankEntry) {
    setPending(row.id);
    setActionError("");
    try {
      await classifyBankEntry(row.id, !row.nonGrain);
      onStatementChange?.(row.id);
      change({});
      setRefresh((n) => n + 1);
    } catch (error) { setActionError(bankError(error)); }
    finally { setPending(""); }
  }

  const searchField = (
        <div className="min-w-0 space-y-1"><Label htmlFor={`${fieldPrefix}-query`}>{queue ? "Pesquisar recebimentos" : "Pesquisar extrato"}</Label>
          <Input id={`${fieldPrefix}-query`} className={queue ? "h-9" : undefined} maxLength={120} value={filters.query} onChange={(event) => change({ query: event.target.value })} /></div>
  );
  const filterFields = (<>
        <div className="min-w-0 space-y-1"><Label htmlFor={`${fieldPrefix}-company`}>Cooperativa</Label>
          <select id={`${fieldPrefix}-company`} className={selectClass} value={filters.scope} onChange={(event) => change({ scope: event.target.value, accountId: "" })}>
            <option value="">Todas</option>{companies.map(([scope, company]) => <option key={scope} value={scope}>{bankCompanyLabel({ company, scope })}</option>)}
          </select></div>
        <div className="min-w-0 space-y-1"><Label htmlFor={`${fieldPrefix}-account`}>Conta bancária</Label>
          <select id={`${fieldPrefix}-account`} className={selectClass} value={filters.accountId} onChange={(event) => change({ accountId: event.target.value })}>
            <option value="">Todas</option>{filteredAccounts.map(({ id, masked, company, scope, associationReview }) => <option key={id} value={id}>
              {masked} · {bankCompanyLabel({ company, scope })}
              {associationReview ? " · revisar vínculo" : ""}</option>)}
          </select></div>
        <div className="min-w-0 space-y-1"><Label htmlFor={`${fieldPrefix}-from`}>De</Label>
          <Input id={`${fieldPrefix}-from`} type="date" value={filters.from} onChange={(event) => change({ from: event.target.value })} /></div>
        <div className="min-w-0 space-y-1"><Label htmlFor={`${fieldPrefix}-to`}>Até</Label>
          <Input id={`${fieldPrefix}-to`} type="date" value={filters.to} onChange={(event) => change({ to: event.target.value })} /></div>
        {!queue && <div className="min-w-0 space-y-1"><Label htmlFor={`${fieldPrefix}-nature`}>Natureza</Label>
          <select id={`${fieldPrefix}-nature`} className={selectClass} value={filters.nature} onChange={(event) => change({ nature: event.target.value })}>
            <option value="">Todas</option><option value="credit">Crédito</option><option value="debit">Débito</option>
          </select></div>}
        <div className="min-w-0 space-y-1"><Label htmlFor={`${fieldPrefix}-situation`}>Situação</Label>
          <select id={`${fieldPrefix}-situation`} className={selectClass} value={filters.situation} onChange={(event) => change({ situation: event.target.value })}>
            <option value={queue ? "candidate" : ""}>{queue ? "Pendentes e parciais" : "Todas"}</option>
            {Object.entries(bankSituations).filter(([value]) => !queue || value === "pending" || value === "partial").map(([value, label]) =>
              <option key={value} value={value}>{label}</option>)}
          </select></div>
  </>);

  return (
    <Card className={cn("overflow-hidden", queue && "flex min-h-0 flex-col")}>
      <div className={cn("flex flex-wrap items-center justify-between gap-2 border-b p-3", queue && "py-2")}>
        <h2 className="font-semibold">{queue ? "Recebimentos" : "Lançamentos bancários"}</h2>
        <div className="flex flex-wrap gap-2">
          {queue && <Button size="icon" variant="ghost" className="size-8" aria-label="Atualizar recebimentos" title="Atualizar recebimentos"
            disabled={loading || busy} onClick={() => { onStatementChange?.(); setRefresh((value) => value + 1); void onReload(); }}><RefreshCw aria-hidden="true" /></Button>}
          {!queue && <Popover><PopoverTrigger asChild><Button size="sm" variant="outline"><Columns3 aria-hidden="true" />Colunas</Button></PopoverTrigger>
            <PopoverContent align="end" aria-label="Colunas do extrato" className="grid gap-2">
              {columns.map(({ id, label }) => <label key={id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={!hidden.includes(id)} onChange={(event) => {
                  const next = event.target.checked ? hidden.filter((item) => item !== id) : [...hidden, id];
                  setHidden(next);
                  try { localStorage.setItem(visibilityKey, JSON.stringify(next)); } catch { /* preferências da sessão */ }
                }} />{label}
              </label>)}
            </PopoverContent></Popover>}
          <OfxImportDialog onImported={(message) => {
            onStatementChange?.();
            setNotice(message);
            setActionError("");
            change({});
            setRefresh((n) => n + 1);
          }} />
        </div>
      </div>
      {queue ? <div className="space-y-2 border-b px-3 py-2">
        {searchField}
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            Filtros e ordenação{filters.scope || filters.accountId || filters.from || filters.to || filters.situation !== "candidate"
              || filters.sort !== "date" || filters.direction !== "desc" ? " · ativos" : ""}
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {filterFields}
            <div className="min-w-0 space-y-1"><Label htmlFor="queue-sort">Ordenar por</Label>
              <select id="queue-sort" className={selectClass} value={`${filters.sort}:${filters.direction}`} onChange={(event) => {
                const [sort, direction] = event.target.value.split(":");
                change({ sort, direction });
              }}>
                <option value="date:desc">Data mais recente</option><option value="date:asc">Data mais antiga</option>
                <option value="available:desc">Maior saldo</option><option value="available:asc">Menor saldo</option>
                <option value="amount:desc">Maior valor original</option><option value="amount:asc">Menor valor original</option>
                <option value="description:asc">Descrição A–Z</option>
              </select>
            </div>
          </div>
        </details>
      </div> : <div className="grid grid-cols-2 gap-3 border-b p-3 sm:grid-cols-4 xl:grid-cols-7">{searchField}{filterFields}</div>}
      {!queue && accountsForReview.length > 0 && <details className="border-b px-3 py-2 text-sm">
        <summary>Vínculos de contas para revisão ({accountsForReview.length})</summary>
        <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
          {accountsForReview.map(({ id, company, masked, associationReview }) => <li key={id}>
            {masked} · {company}. {associationReview && associationReviewMessages[associationReview]}
          </li>)}
        </ul>
      </details>}
      {!historyReady && !historyLoading && !busy && <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <span>Carregue o histórico para conciliar ou consultar os vínculos.</span>
        <Button size="sm" variant="outline" onClick={() => void onReload()}>Atualizar dados salvos</Button>
      </div>}
      {notice && <p role="status" className="px-3 py-2 text-sm">{notice}</p>}
      {(listError || actionError) && <p role="alert" className="px-3 py-2 text-sm text-destructive">{listError || actionError}</p>}
      {queue ? <ul aria-label="Créditos para conciliação" aria-busy={loading}
        className="max-h-[42dvh] min-h-0 flex-1 divide-y overflow-y-auto lg:max-h-none">
        {!listError && listing?.rows.filter(canUseBankCredit).map((row) => (
          <li key={row.id} className={cn("relative", selectedId === row.id && "bg-primary-soft ring-1 ring-inset ring-primary/50")}>
            <button type="button" aria-pressed={selectedId === row.id} disabled={busy || loading || !historyReady || !canStart}
              className="block w-full space-y-1 px-3 py-2 pr-10 text-left text-sm enabled:hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => selectCredit(row)}>
              <span className="block truncate font-semibold" title={row.memo}>{row.memo}</span>
              <span className="block break-words text-xs text-muted-foreground">{bankCompanyLabel(row)} · {row.account}</span>
              {selectedId === row.id && selectedTrading && <span className="block truncate text-xs text-muted-foreground">{selectedTrading}</span>}
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span>{displayCivil(row.postedOn)}</span>
                <span className={cn(badgeVariants({ variant: row.status === "partial" ? "secondary" : "outline" }),
                  "whitespace-nowrap")}>{bankSituations[row.status]}</span>
              </span>
              <span className="flex flex-wrap justify-between gap-x-2 text-xs tabular-nums">
                <span>Original {formatCents(row.cents)}</span><span>Conciliado {formatCents(row.usedCents)}</span>
                <span className="font-semibold text-primary">Saldo {formatCents(row.availableCents)}</span>
              </span>
            </button>
            <Button variant="ghost" size="icon" className="absolute right-1 top-1 size-8" aria-label={`Detalhes do recebimento ${row.memo}`}
              title="Detalhes do recebimento" onClick={() => setDetails({ row })}><ListChecks aria-hidden="true" /></Button>
          </li>
        ))}
      </ul> : <div className="overflow-x-auto" aria-busy={loading}>
        <table className="w-full text-sm">
          <caption className="sr-only">Extrato bancário</caption>
          <TableHeader><TableRow>{visibleColumns.map(({ id, label }) => (
            <TableHead key={id} scope="col" aria-sort={filters.sort === id ? filters.direction === "asc" ? "ascending" : "descending" : undefined}>
              <Button size="sm" variant="ghost" className="-ml-2 whitespace-nowrap" onClick={() => change({
                sort: id, direction: filters.sort === id && filters.direction === "asc" ? "desc" : "asc",
              })}>{label}<ArrowDownUp aria-hidden="true" /></Button>
            </TableHead>
          ))}<TableHead scope="col">Situação</TableHead><TableHead scope="col"><span className="sr-only">Ações</span></TableHead></TableRow></TableHeader>
          <TableBody>{(listError ? [] : listing?.rows ?? []).map((row) => (
            <TableRow key={row.id}>{visibleColumns.map(({ id, render }) => (
              <TableCell key={id} className={id === "description" ? "min-w-36 max-w-56 truncate py-1.5" : "whitespace-nowrap py-1.5"}
                title={id === "description" ? row.memo : undefined}>{render(row)}</TableCell>
            ))}<TableCell className="py-1.5">
              <Badge variant={row.status === "review" ? "destructive" : "outline"} className="whitespace-nowrap">
                {bankSituations[row.status]}
              </Badge>
            </TableCell>
              <TableCell className="py-1.5"><div className="flex items-center">
                {canUseBankCredit(row) && <Button variant="ghost" size="icon" className="size-8" aria-label="Conciliar"
                  title={!canStart ? "Confira o cadastro ou limpe a seleção de contratos antes de conciliar." : "Conciliar"}
                  disabled={busy || !!pending || loading || !historyReady || !canStart || revision === null} onClick={() => selectCredit(row)}>
                  <Link2 aria-hidden="true" />
                </Button>}
                <Button variant="ghost" size="icon" className="size-8" aria-label="Detalhes do lançamento" title="Detalhes do lançamento"
                  onClick={() => setDetails({ row })}><ListChecks aria-hidden="true" /></Button>
                {(!row.usedCents || row.nonGrain) && <Button variant="ghost" size="icon" className="size-8"
                  aria-label={row.nonGrain ? "Desfazer classificação" : "Marcar fora de grãos"}
                  title={row.nonGrain ? "Desfazer classificação" : "Marcar fora de grãos"}
                  disabled={busy || !!pending || loading} onClick={() => void classify(row)}>
                  <Tags aria-hidden="true" />
                </Button>}
              </div></TableCell>
            </TableRow>
          ))}</TableBody>
        </table>
      </div>}
      {!listError && !listing?.rows.length && <p role="status" className="p-4 text-sm text-muted-foreground">
        {loading ? "Carregando extrato…" : queue ? "Nenhum crédito disponível para os filtros atuais." : "Nenhum lançamento encontrado."}
      </p>}
      {listing && !listError && <nav aria-label={queue ? "Páginas dos recebimentos" : "Páginas do extrato"} className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t p-2 text-sm">
        <span>{listing.total} lançamentos · Página {filters.page + 1} de {pages}</span>
        <Button size="icon" variant="outline" aria-label="Página anterior" disabled={loading || !filters.page}
          onClick={() => change({ page: filters.page - 1 })}><ChevronLeft aria-hidden="true" /></Button>
        <Button size="icon" variant="outline" aria-label="Próxima página" disabled={loading || filters.page >= pages - 1}
          onClick={() => change({ page: filters.page + 1 })}><ChevronRight aria-hidden="true" /></Button>
      </nav>}
      {details && active && <BankEntryDetails key={details.row.id} row={details.row} history={history} ready={historyReady}
        busy={busy || !!pending || loading || (details.reviewRevision !== undefined && details.reviewRevision !== revision)}
        onClose={() => setDetails(null)}
        onDistinctReceipt={details.reviewRevision === undefined ? undefined : () => {
          setDetails(null);
          onStart(details.row, details.reviewRevision);
        }}
        onAssociate={async (payment) => {
          await onAssociate(details.row, payment);
          setDetails(null);
          setNotice("Conciliação manual vinculada ao crédito.");
          setRefresh((n) => n + 1);
        }} />}
    </Card>
  );
}

function BankEntryDetails({ row, history, ready, busy, onClose, onDistinctReceipt, onAssociate }: {
  row: BankEntry;
  history: Reconciliation[];
  ready: boolean;
  busy: boolean;
  onClose: () => void;
  onDistinctReceipt?: () => void;
  onAssociate: (payment: Reconciliation) => Promise<void>;
}) {
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState("");
  const [linking, setLinking] = useState(false);
  const linked = history.filter(({ bankLink }) => bankLink?.entryId === row.id);
  const choices = ready ? manualBankCandidates(row, history).reverse() : [];
  const payment = choices.find(({ id }) => id === chosen);
  const balanceLabel = row.status === "review" || row.status === "nonGrain" ? "bloqueados" : "disponíveis";
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !linking) onClose(); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle>{onDistinctReceipt ? "Confira a conciliação manual" : "Detalhes do lançamento"}</DialogTitle>
          <DialogDescription>{bankCompanyLabel(row)} · {row.account} · {displayCivil(row.postedOn)} · {bankSituations[row.status]}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1 break-words text-sm">
          <p>{row.memo}</p>
          <p>FITID {row.fitid}{row.reference && ` · Ref. ${row.reference}`}</p>
          <p>{formatCents(row.cents)} originalmente{row.cents > 0 && ` · ${formatCents(row.usedCents)} conciliados · ${formatCents(row.availableCents)} ${balanceLabel}`}</p>
          {row.review && <p>{row.review === "conflict" ? "FITID em conflito" : "Revisar FITID"} · {displayCivil(row.startOn)} a {displayCivil(row.endOn)}
            {" · "}{importTime.format(new Date(row.importedAt))}</p>}
          {row.associationReview && <p>{associationReviewMessages[row.associationReview]}</p>}
          {row.status === "review" && row.nonGrain && <p>Classificado fora de grãos.</p>}
        </div>
        {ready && (linked.length ? <ul aria-label="Conciliações vinculadas" className="divide-y border-y text-sm">
          {linked.map((item) => <li key={item.id} className="py-2">
            <p>{reconciliationOrigin(item)} · {formatCents(item.receivedCents)} · {importTime.format(new Date(item.confirmedAt))}
              {item.reversedAt && ` · Estornada em ${importTime.format(new Date(item.reversedAt))}`}</p>
            <p className="text-xs text-muted-foreground">
              {item.allocations.map(({ contract }) =>
                `${contract.trading ?? "Trading indisponível"} · MX ${contract.contract}${contract.clientContract ? ` · Cliente ${contract.clientContract}` : ""}`).join(" / ")}
            </p>
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">Nenhuma conciliação vinculada.</p>)}
        {!ready && <p className="text-sm text-muted-foreground">Histórico indisponível. Atualize os dados salvos.</p>}
        {choices.length > 0 && <div className="space-y-2 border-t pt-3">
          {onDistinctReceipt && <p role="alert" className="rounded-md bg-muted p-2 text-sm">
            Há conciliações manuais compatíveis. Confira o comprovante antes de vincular uma baixa ou registrar outro recebimento.
          </p>}
          <Label htmlFor="bank-manual">Vincular conciliação manual existente</Label>
          <select id="bank-manual" className={selectClass} value={chosen} disabled={busy || linking}
            onChange={(event) => { setChosen(event.target.value); setError(""); }}>
            <option value="">Selecione uma conciliação</option>
            {choices.map((item) => <option key={item.id} value={item.id}>
              {formatCents(item.receivedCents)} · {importTime.format(new Date(item.confirmedAt))} · MX {item.allocations.map(({ contract }) => contract.contract).join(", ")}
            </option>)}
          </select>
          {payment && <div className="space-y-1 text-xs text-muted-foreground">
            <p>{payment.allocations.some(({ receivedOn }) => !receivedOn) && "O histórico tem parcelas sem data de recebimento. "}
              Confira o comprovante e os contratos antes de vincular. Os saldos contratuais permanecem os mesmos.</p>
            <ul className="max-h-24 overflow-y-auto">
              {payment.allocations.map(({ contract, brlCents, receivedOn }) => <li key={contract.key}>
                MX {contract.contract}{contract.clientContract && ` · Cliente ${contract.clientContract}`} · {contract.trading}
                {" · "}{formatCents(brlCents)} · {receivedOn ? displayCivil(receivedOn) : "Sem data"}
              </li>)}
            </ul>
          </div>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!payment || busy || linking} onClick={async () => {
              if (!payment || linking) return;
              setError("");
              setLinking(true);
              try { await onAssociate(payment); }
              catch (cause) { setError(cloudErrorMessage(cause)); }
              finally { setLinking(false); }
            }}>Vincular ao crédito</Button>
            {onDistinctReceipt && <Button size="sm" variant="outline" disabled={busy || linking} onClick={onDistinctReceipt}>
              É outro recebimento
            </Button>}
          </div>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
