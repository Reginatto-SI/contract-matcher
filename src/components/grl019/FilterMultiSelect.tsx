import { useMemo, useState, type Ref } from "react";
import { ChevronLeft, ChevronRight, ChevronsUpDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { filterSelectionLabel, type FilterOption } from "@/lib/grl019/filters";
import { normalizeSearch } from "@/lib/grl019/table-view";

interface Props {
  id: string;
  label: string;
  options: readonly FilterOption[];
  value: string[];
  disabled?: boolean;
  single?: boolean;
  placeholder?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  onChange: (value: string[]) => void;
}

const pageSize = 50;

export function FilterMultiSelect({ id, label, options, value, disabled, single, placeholder, triggerRef, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const selected = useMemo(() => new Set(value), [value]);
  const results = useMemo(() => {
    const term = normalizeSearch(query);
    return term ? options.filter(({ search }) => search.includes(term)) : options;
  }, [options, query]);
  const allResultsSelected = open && results.length > 0 && results.every(({ id }) => selected.has(id));
  const pages = Math.max(1, Math.ceil(results.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const start = currentPage * pageSize;
  const visible = results.slice(start, start + pageSize);
  const summary = filterSelectionLabel(options, value, options.length || disabled ? placeholder ?? "Todas" : "Sem opções");

  function toggle(id: string, checked: boolean) {
    onChange(checked ? single ? [id] : [...value, id] : value.filter((item) => item !== id));
    if (single) { setOpen(false); setQuery(""); setPage(0); }
  }

  function toggleResults() {
    const ids = new Set(results.map(({ id }) => id));
    onChange(allResultsSelected ? value.filter((id) => !ids.has(id)) : [...new Set([...value, ...ids])]);
  }

  return (
    <div className="min-w-0 space-y-1.5">
      <Label id={`${id}-label`} htmlFor={id}>{label}</Label>
      <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) { setQuery(""); setPage(0); } }}>
        <PopoverTrigger asChild>
          <Button id={id} ref={triggerRef} variant="outline" aria-expanded={open}
            aria-labelledby={`${id}-label ${id}-summary`}
            disabled={disabled || !options.length} className="w-full justify-between px-3 font-normal">
            <span id={`${id}-summary`} className="truncate" title={summary}>{summary}</span>
            <ChevronsUpDown aria-hidden="true" className="shrink-0 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={`Selecionar ${label.toLocaleLowerCase("pt-BR")}`}
          className="flex max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] min-w-[min(17rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] flex-col p-0">
          <div className="relative shrink-0 border-b p-2">
            <Search aria-hidden="true" className="absolute left-5 top-5 size-4 text-muted-foreground" />
            <Input aria-label={`Pesquisar ${label.toLocaleLowerCase("pt-BR")}`} placeholder="Pesquisar…"
              value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} className="pl-9" />
          </div>
          {!single && <div className="shrink-0 border-b px-2 py-1">
            <Button type="button" variant="ghost" size="sm" className="h-auto w-full justify-start whitespace-normal text-left text-xs"
              disabled={!results.length} onClick={toggleResults}>
              {allResultsSelected ? "Desmarcar todos os resultados" : "Selecionar todos os resultados"}
            </Button>
          </div>}
          <div key={currentPage} role="group" aria-label={`Opções de ${label.toLocaleLowerCase("pt-BR")}`}
            className="min-h-0 max-h-64 overflow-y-auto p-1">
            {!results.length && <p className="px-2 py-5 text-center text-sm text-muted-foreground">Nenhum resultado encontrado.</p>}
            {visible.map(({ id, label, detail }) => (
              <label key={id} className="flex cursor-pointer items-start gap-2 rounded-sm px-2 py-2 text-sm hover:bg-accent">
                <input type="checkbox" checked={selected.has(id)} onChange={(event) => toggle(id, event.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-primary" />
                <span className="min-w-0 break-words">
                  {label}{detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
                </span>
              </label>
            ))}
          </div>
          {pages > 1 && (
            <div className="flex shrink-0 items-center justify-between gap-1 border-t px-2 py-1 text-xs text-muted-foreground">
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Opções anteriores"
                disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft aria-hidden="true" /></Button>
              <span aria-live="polite">{start + 1}–{start + visible.length} de {results.length.toLocaleString("pt-BR")}</span>
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Próximas opções"
                disabled={currentPage === pages - 1} onClick={() => setPage(currentPage + 1)}><ChevronRight aria-hidden="true" /></Button>
            </div>
          )}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t px-2 py-1">
            <span className="text-xs text-muted-foreground" aria-live="polite">{value.length.toLocaleString("pt-BR")} selecionados</span>
            <Button type="button" variant="ghost" size="sm" disabled={!value.length} onClick={() => onChange([])}>Limpar filtro</Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
