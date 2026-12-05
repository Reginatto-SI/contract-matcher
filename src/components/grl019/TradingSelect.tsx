import { useMemo, useState } from "react";
import { ChevronsUpDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { normalizeSearch } from "@/lib/grl019/table-view";

interface Props {
  tradings: string[];
  value: string[];
  disabled: boolean;
  onChange: (value: string[]) => void;
}

export function TradingSelect({ tradings, value, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = useMemo(() => new Set(value), [value]);
  const results = useMemo(() => tradings.filter((trading) =>
    normalizeSearch(trading).includes(normalizeSearch(query))), [tradings, query]);
  const allResultsSelected = results.length > 0 && results.every((trading) => selected.has(trading));
  const summary = value.length === 0 ? "Todas" : value.length === 1 ? value[0] : `${value.length} clientes selecionados`;

  function toggle(trading: string, checked: boolean) {
    onChange(checked ? [...new Set([...value, trading])] : value.filter((item) => item !== trading));
  }

  function toggleResults() {
    if (allResultsSelected) {
      const visible = new Set(results);
      onChange(value.filter((trading) => !visible.has(trading)));
    } else {
      onChange([...new Set([...value, ...results])]);
    }
  }

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
      <PopoverTrigger asChild>
        <Button id="grl019-trading" variant="outline" aria-expanded={open}
          aria-labelledby="grl019-trading-label grl019-trading-summary"
          disabled={disabled} className="w-full justify-between px-3 font-normal">
          <span id="grl019-trading-summary" className="truncate" title={summary}>{summary}</span>
          <ChevronsUpDown aria-hidden="true" className="shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Selecionar tradings ou clientes"
        className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0">
        <div className="relative border-b p-2">
          <Search aria-hidden="true" className="absolute left-5 top-5 size-4 text-muted-foreground" />
          <Input aria-label="Pesquisar trading ou cliente" placeholder="Pesquisar trading…"
            value={query} onChange={(event) => setQuery(event.target.value)} className="pl-9" />
        </div>
        <div className="border-b px-2 py-1">
          <Button type="button" variant="ghost" size="sm" className="h-auto w-full justify-start whitespace-normal text-left text-xs"
            disabled={!results.length} onClick={toggleResults}>
            {allResultsSelected ? "Desmarcar todos os resultados" : "Selecionar todos os resultados"}
          </Button>
        </div>
        <div role="group" aria-label="Clientes disponíveis" className="max-h-[300px] overflow-y-auto p-1">
          {!results.length && <p className="px-2 py-5 text-center text-sm text-muted-foreground">Nenhuma trading encontrada.</p>}
          {results.map((trading) => (
            <label key={trading} className="flex cursor-pointer items-start gap-2 rounded-sm px-2 py-2 text-sm hover:bg-accent">
              <input type="checkbox" checked={selected.has(trading)} onChange={(event) => toggle(trading, event.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-primary" />
              <span className="min-w-0 break-words">{trading}</span>
            </label>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 border-t p-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">{value.length ? `${value.length} selecionado(s)` : "Todas"}</span>
          <Button type="button" variant="ghost" size="sm" disabled={!value.length} onClick={() => onChange([])}>Limpar filtro</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
