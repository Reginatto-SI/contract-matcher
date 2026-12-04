import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronLeft, ChevronRight, FileSearch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { Candidato } from "@/lib/grl019/reconcile";
import { cellText, isMonetary, isOriginal, type ColumnSort, type ViewColumn } from "@/lib/grl019/table-view";

const PAGE_SIZE = 25;
const ACTIONS_WIDTH = 84;
const SCROLLABLE_COLUMN_WIDTH = 136;

interface Props {
  rows: Candidato[];
  columns: { column: ViewColumn; pinned: boolean }[];
  page: number;
  onPageChange: (page: number) => void;
  sort: ColumnSort | null;
  onSort: (id: string) => void;
  onDetails: (row: Candidato, trigger: HTMLButtonElement) => void;
  imported: boolean;
}

export function ContractsTable({ rows, columns, page, onPageChange, sort, onSort, onDetails, imported }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);

  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setViewportWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const start = safePage * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);

  let offset = 0;
  const tableColumns = columns.map(({ column, pinned }) => {
    const width = pinned && viewportWidth < 500 ? 128 : column.label.length > 18 ? 216 : 152;
    const pinLimit = viewportWidth - ACTIONS_WIDTH - SCROLLABLE_COLUMN_WIDTH;
    const left = pinned && offset + width <= pinLimit ? offset : undefined;
    offset += width;
    return { column, left, width, monetary: isMonetary(column) };
  });
  const actionsWidth = Math.max(ACTIONS_WIDTH, viewportWidth - offset);
  const partialPinning = tableColumns.some(({ left }, index) => columns[index].pinned && left === undefined);

  return (
    <>
      {partialPinning && <p className="border-b px-4 py-2 text-xs text-muted-foreground">
        A largura disponível limita quantas colunas podem ficar fixas ao mesmo tempo.
      </p>}
      <div ref={viewport} role="region" aria-label="Tabela de contratos" tabIndex={0}
        className="max-h-[60vh] overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <table className="table-fixed border-separate border-spacing-0 text-sm" style={{ width: offset + actionsWidth }}>
          <caption className="sr-only">Candidatos à conciliação do GRL019</caption>
          <colgroup>
            {tableColumns.map(({ column, width }) => <col key={column.id} style={{ width }} />)}
            <col style={{ width: actionsWidth }} />
          </colgroup>
          <TableHeader>
            <TableRow>
              {tableColumns.map(({ column, left, monetary }) => {
                const direction = sort?.id === column.id ? sort.direction : null;
                const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowDownUp;
                return (
                  <TableHead key={column.id} scope="col"
                    aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}
                    className={cn("sticky top-0 z-10 h-auto border-b bg-muted px-2 py-2", left !== undefined && "z-20 border-r")}
                    style={{ left }}>
                    <button type="button" disabled={!imported} onClick={() => onSort(column.id)}
                      className={cn("flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs font-semibold text-foreground enabled:hover:bg-accent focus-visible:outline focus-visible:outline-ring", monetary && "justify-end text-right")}>
                      <span className="min-w-0 break-words">
                        {column.label}
                        {!isOriginal(column) && <span className="block text-[10px] font-normal text-muted-foreground">Sistema</span>}
                      </span>
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </TableHead>
                );
              })}
              <TableHead scope="col" className="sticky right-0 top-0 z-20 h-auto border-b border-l bg-muted px-3 py-2 text-right text-xs">Detalhes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.map((row, index) => (
              <TableRow key={start + index} className={cn("group", row.exato && "bg-success-soft")}>
                {tableColumns.map(({ column, left, monetary }) => {
                  const text = cellText(row, column);
                  return (
                    <TableCell key={column.id} title={text || undefined}
                      className={cn("border-b px-3 py-2.5", monetary && "text-right tabular-nums",
                        left !== undefined && "sticky z-[1] border-r bg-card group-hover:bg-muted",
                        left !== undefined && row.exato && "bg-success-soft group-hover:bg-success-soft",
                        column.id === "system:difference" && row.exato && "font-semibold text-success")}
                      style={{ left }}>
                      {column.id === "system:status" ? (
                        <Badge variant={row.alertas.length && !row.exato ? "outline" : "secondary"}
                          className={cn(row.exato && "bg-success-soft text-success", !row.exato && row.alertas.length && "border-warning text-foreground")}>
                          {text}
                        </Badge>
                      ) : <span className="block truncate">{text || "—"}</span>}
                    </TableCell>
                  );
                })}
                <TableCell className={cn("sticky right-0 z-[1] border-b border-l bg-card px-3 py-1.5 text-right group-hover:bg-muted",
                  row.exato && "bg-success-soft group-hover:bg-success-soft")}>
                  <Button variant="ghost" size="icon" className="size-8" aria-label={`Ver detalhes do contrato ${row.contrato.contrato}`}
                    onClick={(event) => onDetails(row, event.currentTarget)}>
                    <FileSearch aria-hidden="true" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </table>
      </div>
      {rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <FileSearch aria-hidden="true" className="mb-1 size-7 text-muted-foreground" />
          <p className="font-medium">{imported ? "Nenhum candidato encontrado" : "Nenhum relatório importado"}</p>
          <p className="text-sm text-muted-foreground">
            {imported ? "Revise os filtros para ampliar a pesquisa." : "Importe o GRL019 original do Maxicon para consultar os contratos."}
          </p>
        </div>
      )}
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
          <p className="text-sm tabular-nums text-muted-foreground">{start + 1}–{start + pageRows.length} de {rows.length} candidatos</p>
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
