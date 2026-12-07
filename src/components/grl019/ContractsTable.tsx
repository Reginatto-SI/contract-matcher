import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronLeft, ChevronRight, FileSearch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { displayCivil, displayVolume, projectedVolume, volumeMessages } from "@/lib/grl019/volume";
import { cn } from "@/lib/utils";
import { grl019ColumnTitle } from "@/lib/grl019/filters";
import { exactUsd, formatBalance, formatCents, formatPtax, normalizeAmountText, normalizePtaxText } from "@/lib/grl019/money";
import type { Grl019Contrato } from "@/lib/grl019/parse";
import { cellText, isMonetary, isOriginal, originalText, type ColumnSort, type SessionCandidate, type ViewColumn } from "@/lib/grl019/table-view";

import type { ReportColumn } from "@/lib/grl019/report";
import type { Reconciliation } from "@/lib/grl019/session";
import { workspaceColumnWidths } from "@/lib/grl019/workspace";

const PAGE_SIZE = 25;
const SELECTION_WIDTH = 46;
const SCROLLABLE_COLUMN_WIDTH = 136;

interface Props {
  rows: SessionCandidate[];
  columns: { column: ViewColumn; pinned: boolean }[];
  page: number;
  onPageChange: (page: number) => void;
  sort: ColumnSort | null;
  onSort: (id: string) => void;
  ptaxOverrides: ReadonlyMap<Grl019Contrato, string>;
  onSelect: (contract: Grl019Contrato, checked: boolean) => void;
  onAmount: (contract: Grl019Contrato, text: string) => void;
  onPtax: (contract: Grl019Contrato, text: string) => void;
  imported: boolean;
  compact?: boolean;
  showTrading?: boolean;
  editingDisabled?: boolean;
  sourceColumns?: ReportColumn[];
  history?: Reconciliation[];
}

export function ContractsTable({
  rows, columns, page, onPageChange, sort, onSort, ptaxOverrides, onSelect, onAmount, onPtax, imported, compact, showTrading, editingDisabled, sourceColumns, history,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [detail, setDetail] = useState<Grl019Contrato | null>(null);
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const detailRow = detail && rows.find(({ contrato }) => contrato === detail);
  const provenance = detailRow?.contrato.origem;
  const detailKey = detailRow?.account.snapshot?.key;
  const detailParcels = detailKey ? history?.flatMap((payment) => payment.allocations
    .filter(({ contract }) => contract.key === detailKey).map((item) => ({ payment, item }))).reverse() : [];
  const formattedDate = (date: string) => new Date(date).toLocaleString("pt-BR", {
    timeZone: "America/Cuiaba", dateStyle: "short", timeStyle: "short",
  });

  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setViewportWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Mantenha a linha no lugar enquanto o operador digita em uma coluna que afeta a ordem.
  const [editingOrder, setEditingOrder] = useState<Map<number, number> | null>(null);
  const orderedRows = editingOrder ? [...rows].sort((a, b) =>
    (editingOrder.get(a.rowId) ?? rows.length) - (editingOrder.get(b.rowId) ?? rows.length)) : rows;
  function keepOrder() {
    setEditingOrder(new Map(rows.map(({ rowId }, index) => [rowId, index])));
  }

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const start = safePage * PAGE_SIZE;
  const pageRows = orderedRows.slice(start, start + PAGE_SIZE);

  // Largura proporcional ao conteúdo, medida numa amostra estável das linhas filtradas.
  const sample = rows.slice(0, 200);
  const selectionWidth = compact ? 40 : SELECTION_WIDTH;
  const baseWidths = columns.map(({ column }) => {
    if (compact) return workspaceColumnWidths[column.id];
    let longest = 0;
    for (const row of sample) longest = Math.max(longest, cellText(row, column).length);
    const heading = isOriginal(column) ? grl019ColumnTitle(column.label) : column.label;
    const words = heading.split(/\s+/);
    const label = Math.max(...words.map((word) => word.length * 8.6), Math.min(heading.length, 20) * 6.6);
    const editable = column.id === "system:allocation" || column.id === "system:ptax";
    const max = column.id === "system:status" ? 184 : 280;
    return Math.round(Math.min(max, Math.max(editable ? 136 : 84, label + 48, longest * 7.2 + 28)));
  });

  const totalWidth = baseWidths.reduce((sum, width) => sum + width, 0);
  const stretch = compact ? Math.max(1, (viewportWidth - selectionWidth) / totalWidth) : 1;
  const contentWidths = baseWidths.map((width) => Math.floor(width * stretch));
  let offset = selectionWidth;
  const tableColumns = columns.map(({ column, pinned }, index) => {
    const width = pinned && viewportWidth < 500 ? Math.min(128, contentWidths[index]) : contentWidths[index];
    const pinLimit = viewportWidth - SCROLLABLE_COLUMN_WIDTH;
    const left = pinned && offset + width <= pinLimit ? offset : undefined;
    offset += width;
    return { column, left, width, monetary: isMonetary(column) };
  });
  const partialPinning = tableColumns.some(({ left }, index) => columns[index].pinned && left === undefined);

  return (
    <>
      {partialPinning && <p className="border-b px-4 py-2 text-xs text-muted-foreground">
        A largura disponível limita quantas colunas podem ficar fixas ao mesmo tempo.
      </p>}
      <div ref={viewport} role="region" aria-label="Tabela de contratos" tabIndex={0}
        className={cn("overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          compact && "max-h-[60dvh] min-h-0 flex-1 overflow-auto lg:max-h-none")}>
        <table className="table-fixed border-separate border-spacing-0 text-sm" style={{ width: Math.max(offset, viewportWidth) }}>
          <caption className="sr-only">Candidatos à conciliação do GRL019</caption>
          <colgroup>
            <col style={{ width: selectionWidth }} />
            {tableColumns.map(({ column, width }, index) => (
              <col key={column.id} style={{ width: width + (index === tableColumns.length - 1 ? Math.max(0, viewportWidth - offset) : 0) }} />
            ))}
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="sticky left-0 top-0 z-30 h-auto border-b border-r bg-muted px-0">
                <span className="sr-only">Selecionar contratos</span>
              </TableHead>
              {tableColumns.map(({ column, left }) => {
                const direction = sort?.id === column.id ? sort.direction : null;
                const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowDownUp;
                const label = isOriginal(column) ? grl019ColumnTitle(column.label) : column.label;
                const source = label !== column.label ? `Cabeçalho no GRL019: ${column.label}` : undefined;
                return (
                  <TableHead key={column.id} scope="col"
                    aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}
                    className={cn("sticky top-0 z-10 h-auto border-b bg-muted px-2 py-2", compact && "py-1.5", left !== undefined && "z-20 border-r")}
                    style={{ left }}>
                    <button type="button" disabled={!imported} onClick={() => onSort(column.id)} title={source} aria-description={source}
                      className={cn("flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs font-semibold text-foreground enabled:hover:bg-accent focus-visible:outline focus-visible:outline-ring")}>
                      <span className="min-w-0 break-words">
                        {label}
                        {!compact && !isOriginal(column) && <span className="block text-[10px] font-normal text-muted-foreground">Sistema</span>}
                      </span>
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.map((row) => {
              const selected = !!row.draft;
              const block = row.account.issue ?? row.selectionIssue?.message;
              const description = `${row.contrato.contrato} · ${row.contrato.empresa}`;
              const highlight = selected ? "bg-primary-soft" : row.exato ? "bg-success-soft" : "";
              const detailButton = (label: string) => (
                <button type="button" className="block w-full truncate text-left font-medium text-primary underline-offset-2 hover:underline"
                  aria-label={`Detalhes do contrato ${description}${compact && row.contrato.contratoCliente ? ` · Cliente ${row.contrato.contratoCliente}` : ""}`}
                  onClick={(event) => { detailTrigger.current = event.currentTarget; setDetail(row.contrato); }}>
                  {label || "—"}
                </button>
              );
              const amount = row.draft && <Input aria-label={`Valor a conciliar do contrato ${description}`} inputMode="decimal"
                className="h-8 min-w-0 bg-card px-2 text-left text-sm tabular-nums"
                value={row.draft.text} placeholder="0,00" aria-invalid={!!row.draft.issue} disabled={editingDisabled}
                onFocus={keepOrder} onBlur={(event) => {
                  setEditingOrder(null);
                  const next = normalizeAmountText(event.target.value);
                  if (next !== event.target.value) onAmount(row.contrato, next);
                }}
                onChange={(event) => onAmount(row.contrato, event.target.value)} />;
              const ptax = row.contrato.moeda === "USD" && !row.account.issue && <Input aria-label={`PTAX do contrato ${description}`}
                inputMode="decimal" className="h-8 min-w-0 bg-card px-2 text-left text-sm tabular-nums"
                placeholder={compact ? "PTAX" : row.ptaxMicros === null ? "PTAX comum" : formatPtax(row.ptaxMicros)}
                value={ptaxOverrides.get(row.contrato) ?? ""} disabled={editingDisabled}
                aria-invalid={row.ptaxMicros === null && (selected || !!ptaxOverrides.get(row.contrato))}
                onFocus={keepOrder} onBlur={(event) => {
                  setEditingOrder(null);
                  const next = normalizePtaxText(event.target.value);
                  if (next !== event.target.value) onPtax(row.contrato, next);
                }}
                onChange={(event) => onPtax(row.contrato, event.target.value)} />;
              return (
                <TableRow key={row.rowId} className={cn("group", highlight)}>
                  <TableCell className={cn("sticky left-0 z-10 border-b border-r bg-card px-0 py-2 text-center", highlight)}
                    title={block ?? `Contrato ${description}`}>
                    <Checkbox checked={selected} disabled={editingDisabled || (!!block && !selected)}
                      aria-label={`Selecionar contrato ${description}`}
                      aria-description={block ?? undefined}
                      onCheckedChange={(checked) => onSelect(row.contrato, checked === true)} />
                  </TableCell>
                  {tableColumns.map(({ column, left, monetary }) => {
                    const text = cellText(row, column);
                    const issue = block ?? row.alertas.join(" · ");
                    const tooltip = column.id === "system:status" && issue ? issue
                      : (column.id === "system:volume-balance" || column.id === "workspace:volume") && row.volume?.issue ? volumeMessages[row.volume.issue]
                      : column.id === "system:balance" && row.account.balance !== null && row.contrato.moeda === "USD"
                        ? exactUsd(row.account.balance) : text || undefined;
                    const projection = compact && column.id === "workspace:volume" ? projectedVolume(row.volume) : null;
                    return (
                      <TableCell key={column.id} title={tooltip}
                        className={cn("border-b px-3 py-2.5 text-left", compact && "px-2 py-2 align-top", monetary && "tabular-nums",
                          left !== undefined && "sticky z-[1] border-r bg-card",
                          left !== undefined && highlight,
                          column.id === "system:difference" && row.exato && "font-semibold text-success")}
                        style={{ left }}>
                        {compact ? (
                          <div className="space-y-0.5">
                            {column.id === "workspace:identity" && <>{detailButton(row.contrato.contratoCliente || "Sem contrato cliente")}
                              <span className="block truncate text-xs text-muted-foreground">MX {row.contrato.contrato}</span></>}
                            {column.id === "workspace:party" && <>
                              <span className="block truncate">{row.contrato.agricultor || "—"}</span>
                              <span className="block truncate text-xs text-muted-foreground">{row.terms?.product || "—"}</span>
                              {showTrading && <span className="block truncate text-xs font-medium" title={row.contrato.trading ?? undefined}>
                                {row.contrato.trading}
                              </span>}
                            </>}
                            {column.id === "workspace:terms" && <>
                              <span className="block whitespace-nowrap">{displayVolume(row.volume?.contracted)}</span>
                              <span className="block whitespace-nowrap text-xs text-muted-foreground">
                                {row.terms?.sackPrice ? `${row.terms.sackPrice.replace(".", ",")} ${row.contrato.moeda}/sc` : "—"}
                              </span>
                            </>}
                            {column.id === "system:balance" && <>
                              <span className="block whitespace-nowrap font-medium">{text || "—"}</span>
                              <span className="block text-xs text-muted-foreground" title="Valor negociado">
                                Neg. {formatCents(row.contrato.valorNegociacaoCents, row.contrato.moeda ?? "BRL")}
                              </span>
                              {row.draft?.balanceAfter != null && row.contrato.moeda && <span className="block text-xs text-muted-foreground">
                                Após {formatBalance(row.draft.balanceAfter, row.contrato.moeda)}</span>}
                            </>}
                            {column.id === "system:allocation" && <div className="space-y-1">
                              {amount || <span className="text-muted-foreground">—</span>}
                              {ptax}
                            </div>}
                            {column.id === "workspace:volume" && <>
                              <span className="block">{row.volume?.issue ? "Indisponível" : `Saldo ${displayVolume(row.volume?.balance)}`}</span>
                              {row.volume?.settled && BigInt(row.volume.settled.numerator) > 0n && <span className="block text-xs">
                                Conciliado {displayVolume(row.volume.settled, "sc")} · {displayVolume(row.volume.settled)}</span>}
                              {row.volume?.draft && !row.volume.issue && <span className="block text-xs">
                                Parcela {displayVolume(row.volume.draft, "sc")} · {displayVolume(row.volume.draft)}</span>}
                              {projection && <span className="block text-xs text-muted-foreground">
                                Após {displayVolume(projection, "sc")} · {displayVolume(projection)}</span>}
                            </>}
                          </div>
                        ) : column.id === "system:ptax" && ptax ? ptax
                          : column.id === "system:allocation" && amount ? amount
                          : column.id === "system:status" ? (
                          <Badge variant={issue ? "outline" : "secondary"}
                            className={cn("whitespace-normal", !row.contrato.origem?.desatualizado && row.account.paid > 0 && row.account.balance === 0 && "bg-success-soft text-success",
                              row.exato && !row.account.issue && "bg-success-soft text-success",
                              block && row.account.balance !== 0 && "border-warning text-foreground")}>
                            {text}
                          </Badge>
                        ) : isOriginal(column) && column.label.trim().toUpperCase() === "CONTRATO" ? (
                          detailButton(text)
                        ) : (
                          <>
                            <span className="block truncate">{text || "—"}</span>
                            {column.id === "system:balance" && row.draft?.balanceAfter != null && row.contrato.moeda &&
                              <span className="block text-xs text-muted-foreground">
                                Após: {formatBalance(row.draft.balanceAfter, row.contrato.moeda)}
                              </span>}
                          </>
                        )}
                        {!compact && column.id === "system:allocation" && row.draft && !row.draft.issue && row.volume &&
                          <span className="block text-xs text-muted-foreground" title={row.volume.issue ? volumeMessages[row.volume.issue] : undefined}>
                            {row.volume.draft ? `${displayVolume(row.volume.draft)} previstas${row.volume.adjusted ? " (ajuste de arredondamento)" : ""}`
                              : "Volume indisponível"}
                          </span>}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </table>
      </div>
      <Sheet open={!!detailRow} onOpenChange={(open) => { if (!open) setDetail(null); }}>
        {detailRow && <SheetContent className="overflow-y-auto" onCloseAutoFocus={(event) => {
          if (detailTrigger.current?.isConnected) {
            event.preventDefault();
            detailTrigger.current.focus();
          }
        }}>
          <SheetHeader>
            <SheetTitle>{compact && detailRow.contrato.contratoCliente
              ? `Contrato cliente ${detailRow.contrato.contratoCliente}` : `Contrato MX ${detailRow.contrato.contrato}`}</SheetTitle>
            <SheetDescription>{detailRow.account.issue ?? "Identificação e origem do contrato no cadastro."}</SheetDescription>
          </SheetHeader>
          <dl className="mt-4 space-y-3 break-words text-sm">
            {compact && <div><dt className="font-medium">Contrato MX</dt><dd>{detailRow.contrato.contrato}</dd></div>}
            <div><dt className="font-medium">Cooperativa</dt><dd>{detailRow.contrato.empresa || "—"}</dd></div>
            <div>
              <dt className="font-medium">Contrato cliente</dt>
              <dd>{detailRow.contrato.contratoCliente || "—"}</dd>
              {detailRow.contrato.contratoClienteHerdado &&
                <dd className="text-muted-foreground">Referência anterior. A extração mais recente veio sem a coluna Contrato cliente.</dd>}
            </div>
            <div><dt className="font-medium">Contrato vinculado</dt><dd>{detailRow.contrato.contratoVinculado || "—"}</dd></div>
            {detailRow.terms && <>
              <div><dt className="font-medium">Produto</dt><dd>{detailRow.terms.product || "—"}</dd></div>
              <div><dt className="font-medium">Preço por saca ({detailRow.contrato.moeda ?? "moeda do contrato"})</dt>
                <dd>{detailRow.terms.sackPrice?.replace(".", ",") ?? "—"}</dd></div>
              <div><dt className="font-medium">Datas do ERP</dt>
                <dd>Contrato {displayCivil(detailRow.terms.issuedOn)} · vencimento {displayCivil(detailRow.terms.dueOn)}</dd>
                <dd>Pagamento {displayCivil(detailRow.terms.erpPaidOn)}</dd></div>
              <div><dt className="font-medium">Último recebimento conciliado</dt><dd>{displayCivil(detailRow.lastReceipt)}</dd></div>
              <div><dt className="font-medium">Última conciliação</dt><dd>{detailRow.lastConfirmation ? formattedDate(detailRow.lastConfirmation) : "—"}</dd></div>
            </>}
            {detailRow.volume && <>
              <div><dt className="font-medium">Volume contratado</dt><dd>{displayVolume(detailRow.volume.contracted)}</dd></div>
              <div><dt className="font-medium">Volume financeiro conciliado</dt>
                <dd>{displayVolume(detailRow.volume.settled)} · {displayVolume(detailRow.volume.settled, "sc")}</dd></div>
              <div><dt className="font-medium">Saldo volumétrico</dt>
                <dd>{displayVolume(detailRow.volume.balance)} · {displayVolume(detailRow.volume.balance, "sc")}</dd>
                {detailRow.volume.issue && <dd className="text-muted-foreground">{volumeMessages[detailRow.volume.issue]}</dd>}</div>
            </>}
            {detailRow.account.balance !== null && detailRow.contrato.moeda &&
              <div><dt className="font-medium">Saldo registrado</dt><dd>{formatBalance(detailRow.account.balance, detailRow.contrato.moeda)}</dd></div>}
            {detailRow.contrato.pendencia && <>
              <div><dt className="font-medium">Arquivo da pendência</dt><dd>{detailRow.contrato.pendencia.arquivo}</dd></div>
              <div><dt className="font-medium">Importação da pendência</dt><dd>{formattedDate(detailRow.contrato.pendencia.importadoEm)}</dd></div>
            </>}
            {provenance && <>
              <div><dt className="font-medium">Arquivo de origem</dt><dd>{provenance.arquivo}</dd></div>
              <div><dt className="font-medium">Última importação do contrato</dt><dd>{formattedDate(provenance.importadoEm)}</dd></div>
              <div><dt className="font-medium">Última alteração do cadastro financeiro</dt><dd>{formattedDate(provenance.atualizadoEm)}</dd></div>
            </>}
          </dl>
          <h3 className="mt-5 text-sm font-semibold">Parcelas e estornos</h3>
          {detailParcels?.length ? <ul className="mt-2 divide-y text-sm">
            {detailParcels.map(({ payment, item }) => <li key={payment.id} className="py-2">
              <p>{formatCents(item.brlCents)} · {displayCivil(item.receivedOn)} · {payment.bankLink?.origin === "ofx" ? "Extrato OFX" : "Manual"}</p>
              <p className="text-xs text-muted-foreground">Confirmada em {formattedDate(payment.confirmedAt)}
                {payment.reversedAt && ` · Estornada em ${formattedDate(payment.reversedAt)}`}
                {item.ptaxMicros && ` · PTAX ${formatPtax(item.ptaxMicros)}`}
                {item.volume?.kg && ` · ${displayVolume(item.volume.kg, "sc")} · ${displayVolume(item.volume.kg)}`}</p>
            </li>)}
          </ul> : <p className="mt-1 text-sm text-muted-foreground">Nenhuma parcela registrada.</p>}
          {!!sourceColumns?.length && <details className="mt-4 border-t pt-3 text-sm">
            <summary className="cursor-pointer font-semibold">Dados do GRL019</summary>
            <dl className="mt-2 space-y-2 break-words">
              {sourceColumns.filter(({ key }) => detailRow.contrato.original[key] != null && detailRow.contrato.original[key] !== "")
                .map((column) => <div key={column.id}>
                  <dt className="font-medium">{column.label}</dt>
                  <dd>{detailRow.contrato.formattedIds?.[column.key] ?? originalText(detailRow.contrato.original[column.key], column)}</dd>
                </div>)}
            </dl>
          </details>}
        </SheetContent>}
      </Sheet>
      {rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <FileSearch aria-hidden="true" className="mb-1 size-7 text-muted-foreground" />
          <p className="font-medium">{imported ? "Nenhum contrato encontrado" : "Nenhum relatório importado"}</p>
          <p className="text-sm text-muted-foreground">
            {imported ? "Revise os filtros para ampliar a pesquisa." : "Importe o GRL019 original do Maxicon para consultar os contratos."}
          </p>
        </div>
      )}
      {rows.length > 0 && (
        <div className={cn("flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-4 py-3", compact && "py-2")}>
          <p className="text-sm tabular-nums text-muted-foreground">{start + 1}–{start + pageRows.length} de {rows.length} {rows.length === 1 ? "contrato" : "contratos"}</p>
          <nav aria-label="Paginação de contratos" className="flex items-center gap-2">
            <Button size="icon" variant="outline" className="size-8" aria-label="Página anterior" disabled={safePage === 0}
              onClick={() => onPageChange(safePage - 1)}><ChevronLeft aria-hidden="true" /></Button>
            <span className="text-sm tabular-nums">Página {safePage + 1} de {pages}</span>
            <Button size="icon" variant="outline" className="size-8" aria-label="Próxima página" disabled={safePage === pages - 1}
              onClick={() => onPageChange(safePage + 1)}><ChevronRight aria-hidden="true" /></Button>
          </nav>
        </div>
      )}
    </>
  );
}
