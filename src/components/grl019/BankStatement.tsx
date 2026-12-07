import { useEffect, useState } from "react";
import { ArrowDownUp, ChevronLeft, ChevronRight, Columns3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { associationReviewMessages, bankContext, bankError, classifyBankEntry, listBankEntries, type BankAccount, type BankEntry } from "@/lib/grl019/ofx-store";
import { displayCivil } from "@/lib/grl019/volume";
import { formatCents } from "@/lib/grl019/money";
import { OfxImportDialog } from "./OfxImportDialog";

const columns = [
  { id: "date", label: "Data", render: (row: BankEntry) => displayCivil(row.postedOn) },
  { id: "company", label: "Cooperativa", render: (row: BankEntry) => row.company },
  { id: "account", label: "Conta Sicredi", render: (row: BankEntry) => row.account },
  { id: "description", label: "Descrição", render: (row: BankEntry) => row.memo },
  { id: "reference", label: "Referência", render: (row: BankEntry) => row.reference ?? "—" },
  { id: "amount", label: "Valor", render: (row: BankEntry) => formatCents(row.cents) },
  { id: "fitid", label: "FITID", render: (row: BankEntry) => row.fitid },
  { id: "nature", label: "Natureza", render: (row: BankEntry) => row.cents > 0 ? "Crédito" : "Débito" },
] as const;

const initial = { scope: "", accountId: "", from: "", to: "", nature: "", situation: "", query: "", sort: "date", direction: "desc", page: 0 };
const visibilityKey = "grl019.ofx.columns.v1";
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

const importTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Cuiaba", dateStyle: "short", timeStyle: "short",
});

function bankStatus(row: BankEntry) {
  if (row.review === "conflict") return "FITID em conflito";
  if (row.review === "unstable") return "Revisar FITID";
  if (row.nonGrain) return "Fora de grãos";
  return row.cents > 0 ? "Crédito a analisar" : "Débito";
}

export function BankStatement() {
  const [filters, setFilters] = useState(initial);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [listing, setListing] = useState<{ rows: BankEntry[]; total: number }>();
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
    let mounted = true;
    bankContext().then((value) => { if (mounted) setAccounts(value.accounts); })
      .catch((error) => { if (mounted) setActionError(bankError(error)); });
    return () => { mounted = false; };
  }, [refresh]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setListError("");
    if (filters.from && filters.to && filters.from > filters.to) {
      setListError("A data inicial deve ser anterior ou igual à final.");
      setLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      listBankEntries(filters).then((value) => { if (mounted) setListing(value); })
        .catch((error) => { if (mounted) { setListing(undefined); setListError(bankError(error)); } })
        .finally(() => { if (mounted) setLoading(false); });
    }, 180);
    return () => { mounted = false; window.clearTimeout(timer); };
  }, [filters, refresh]);

  const companies = [...new Map(accounts.map(({ scope, company }) => [scope, company]))];
  const accountsForReview = accounts.filter((account) => account.associationReview);
  const filteredAccounts = accounts.filter(({ scope }) => !filters.scope || scope === filters.scope);
  const visibleColumns = columns.filter(({ id }) => !hidden.includes(id));
  const pages = Math.max(1, Math.ceil((listing?.total ?? 0) / 30));

  function change(patch: Partial<typeof initial>) { setFilters((current) => ({ ...current, page: 0, ...patch })); }

  async function classify(row: BankEntry) {
    setPending(row.id);
    setActionError("");
    try {
      await classifyBankEntry(row.id, !row.nonGrain);
      change({});
      setRefresh((n) => n + 1);
    } catch (error) { setActionError(bankError(error)); }
    finally { setPending(""); }
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
        <h2 className="font-semibold">Lançamentos bancários</h2>
        <div className="flex flex-wrap gap-2">
          <Popover><PopoverTrigger asChild><Button size="sm" variant="outline"><Columns3 aria-hidden="true" />Colunas</Button></PopoverTrigger>
            <PopoverContent align="end" aria-label="Colunas do extrato" className="grid gap-2">
              {columns.map(({ id, label }) => <label key={id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={!hidden.includes(id)} onChange={(event) => {
                  const next = event.target.checked ? hidden.filter((item) => item !== id) : [...hidden, id];
                  setHidden(next);
                  try { localStorage.setItem(visibilityKey, JSON.stringify(next)); } catch { /* preferências da sessão */ }
                }} />{label}
              </label>)}
            </PopoverContent></Popover>
          <OfxImportDialog onImported={(message) => {
            setNotice(message);
            setActionError("");
            change({});
            setRefresh((n) => n + 1);
          }} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 border-b p-3 sm:grid-cols-4 xl:grid-cols-7">
        <div className="min-w-0 space-y-1"><Label htmlFor="bank-query">Pesquisar extrato</Label>
          <Input id="bank-query" maxLength={120} value={filters.query} onChange={(event) => change({ query: event.target.value })} /></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="bank-company">Cooperativa</Label>
          <select id="bank-company" className={selectClass} value={filters.scope} onChange={(event) => change({ scope: event.target.value, accountId: "" })}>
            <option value="">Todas</option>{companies.map(([scope, company]) => <option key={scope} value={scope}>{company}{scope.startsWith("code:") ? ` · ${scope.slice(5)}` : " · vínculo por nome"}</option>)}
          </select></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="bank-account">Conta bancária</Label>
          <select id="bank-account" className={selectClass} value={filters.accountId} onChange={(event) => change({ accountId: event.target.value })}>
            <option value="">Todas</option>{filteredAccounts.map(({ id, masked, company, scope, associationReview }) => <option key={id} value={id}>
              {masked} · {company}{scope.startsWith("code:") ? ` · ${scope.slice(5)}` : " · vínculo por nome"}
              {associationReview ? " · revisar vínculo" : ""}</option>)}
          </select></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="bank-from">De</Label>
          <Input id="bank-from" type="date" value={filters.from} onChange={(event) => change({ from: event.target.value })} /></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="bank-to">Até</Label>
          <Input id="bank-to" type="date" value={filters.to} onChange={(event) => change({ to: event.target.value })} /></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="bank-nature">Natureza</Label>
          <select id="bank-nature" className={selectClass} value={filters.nature} onChange={(event) => change({ nature: event.target.value })}>
            <option value="">Todas</option><option value="credit">Crédito</option><option value="debit">Débito</option>
          </select></div>
        <div className="min-w-0 space-y-1"><Label htmlFor="bank-situation">Situação</Label>
          <select id="bank-situation" className={selectClass} value={filters.situation} onChange={(event) => change({ situation: event.target.value })}>
            <option value="">Todas</option><option value="candidate">Crédito a analisar</option>
            <option value="review">Revisão</option><option value="nonGrain">Fora de grãos</option>
          </select></div>
      </div>
      {accountsForReview.length > 0 && <details className="border-b px-3 py-2 text-sm">
        <summary>Vínculos de contas para revisão ({accountsForReview.length})</summary>
        <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
          {accountsForReview.map(({ id, company, masked, associationReview }) => <li key={id}>
            {masked} · {company}. {associationReview && associationReviewMessages[associationReview]}
          </li>)}
        </ul>
      </details>}
      {notice && <p role="status" className="px-3 py-2 text-sm">{notice}</p>}
      {(listError || actionError) && <p role="alert" className="px-3 py-2 text-sm text-destructive">{listError || actionError}</p>}
      <div className="overflow-x-auto" aria-busy={loading}>
        <table className="w-full text-sm">
          <caption className="sr-only">Extrato bancário</caption>
          <TableHeader><TableRow>{visibleColumns.map(({ id, label }) => (
            <TableHead key={id} scope="col" aria-sort={filters.sort === id ? filters.direction === "asc" ? "ascending" : "descending" : undefined}>
              <Button size="sm" variant="ghost" className="-ml-2 whitespace-nowrap" onClick={() => change({
                sort: id, direction: filters.sort === id && filters.direction === "asc" ? "desc" : "asc",
              })}>{label}<ArrowDownUp aria-hidden="true" /></Button>
            </TableHead>
          ))}<TableHead scope="col">Situação</TableHead><TableHead scope="col"><span className="sr-only">Classificação</span></TableHead></TableRow></TableHeader>
          <TableBody>{(listError ? [] : listing?.rows ?? []).map((row) => (
            <TableRow key={row.id}>{visibleColumns.map(({ id, render }) => (
              <TableCell key={id} className={id === "description" ? "min-w-44 max-w-md break-words" : "whitespace-nowrap"}>{render(row)}</TableCell>
            ))}<TableCell><Badge variant="outline">{bankStatus(row)}</Badge>
              {row.review && <p className="mt-1 text-xs text-muted-foreground">
                {displayCivil(row.startOn)} a {displayCivil(row.endOn)} · {importTime.format(new Date(row.importedAt))}
              </p>}
              {row.review && row.nonGrain && <span className="ml-1 text-xs">Fora de grãos</span>}</TableCell>
              <TableCell><Button variant="ghost" size="sm" disabled={!!pending || loading} onClick={() => void classify(row)}>
                {row.nonGrain ? "Desfazer classificação" : "Marcar fora de grãos"}
              </Button></TableCell>
            </TableRow>
          ))}</TableBody>
        </table>
      </div>
      {!listError && !listing?.rows.length && <p role="status" className="p-4 text-sm text-muted-foreground">
        {loading ? "Carregando extrato…" : "Nenhum lançamento encontrado."}
      </p>}
      {listing && !listError && <nav aria-label="Páginas do extrato" className="flex flex-wrap items-center justify-end gap-2 border-t p-2 text-sm">
        <span>{listing.total} lançamentos · Página {filters.page + 1} de {pages}</span>
        <Button size="icon" variant="outline" aria-label="Página anterior" disabled={loading || !filters.page}
          onClick={() => change({ page: filters.page - 1 })}><ChevronLeft aria-hidden="true" /></Button>
        <Button size="icon" variant="outline" aria-label="Próxima página" disabled={loading || filters.page >= pages - 1}
          onClick={() => change({ page: filters.page + 1 })}><ChevronRight aria-hidden="true" /></Button>
      </nav>}
    </Card>
  );
}
