import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { normalizeSearch } from "@/lib/grl019/table-view";
import { cn } from "@/lib/utils";

interface Props {
  tradings: string[];
  value: string | null;
  disabled: boolean;
  onChange: (value: string | null) => void;
}

export function TradingSelect({ tradings, value, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id="grl019-trading" variant="outline" role="combobox" aria-expanded={open} aria-labelledby="grl019-trading-label"
          disabled={disabled} className="w-full justify-between px-3 font-normal">
          <span className="truncate">{value ?? "Todas"}</span>
          <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0">
        <Command filter={(_key, query, keywords) => Number(normalizeSearch(keywords?.[0] ?? "").includes(normalizeSearch(query)))}>
          <CommandInput aria-label="Pesquisar trading ou cliente" placeholder="Pesquisar trading…" />
          <CommandList>
            <CommandEmpty>Nenhuma trading encontrada.</CommandEmpty>
            {[null, ...tradings].map((trading) => (
              <CommandItem key={trading ?? "all-tradings"} value={JSON.stringify(trading)} keywords={[trading ?? "Todas"]}
                onSelect={() => { onChange(trading); setOpen(false); }}>
                <Check aria-hidden="true" className={cn("size-4 shrink-0", value !== trading && "opacity-0")} />
                <span className="break-words">{trading ?? "Todas"}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
