import { useState } from "react";
import { CalendarDays, Check, Coins, Eraser, Files, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FilterMultiSelect } from "@/components/grl019/FilterMultiSelect";
import { advancedFields, countAdvancedFilters, emptyFilters, filterAmount, type AdvancedFilters, type makeFilterCatalog } from "@/lib/grl019/filters";
import { amountDraftCaret, amountInput, formatAmountDraft } from "@/lib/grl019/money";
import type { Moeda } from "@/lib/grl019/parse";

interface Props {
  catalog: ReturnType<typeof makeFilterCatalog>;
  disabled: boolean;
  filters: AdvancedFilters;
  onApply: (filters: AdvancedFilters) => void;
}

const selectStyle = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function AmountRangeInput({ id, label, value, onChange, invalid }: {
  id: string; label: string; value: string; onChange: (value: string) => void; invalid: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="decimal" placeholder="0,00" value={value}
        aria-invalid={invalid} aria-describedby={invalid ? "grl019-range-error" : undefined}
        onBlur={() => {
          const amount = filterAmount(value);
          if (amount !== null) onChange(`${amount < 0 ? "-" : ""}${amountInput(Math.abs(amount))}`);
        }}
        onChange={(event) => {
          const input = event.currentTarget;
          const raw = input.value;
          const caret = input.selectionStart ?? raw.length;
          const typedDot = caret > 0 && raw[caret - 1] === "." && (event.nativeEvent as InputEvent).data === ".";
          const draft = typedDot ? raw.slice(0, caret - 1) + "," + raw.slice(caret) : raw;
          const negative = draft.startsWith("-");
          const formatted = `${negative ? "-" : ""}${formatAmountDraft(draft.replace(/^-/, ""), value.replace(/^-/, ""))}`;
          if (formatted !== raw) {
            const position = amountDraftCaret(draft, formatted, caret);
            input.value = formatted;
            input.setSelectionRange(position, position);
          }
          onChange(formatted);
        }} />
    </div>
  );
}

export function AdvancedFilterDialog({ catalog, disabled, filters, onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const { dates, options, currencies } = catalog;
  const count = countAdvancedFilters(filters);
  const min = filterAmount(draft.min);
  const max = filterAmount(draft.max);
  const invalidAmounts = (!!draft.min.trim() && min === null) || (!!draft.max.trim() && max === null) ||
    (min !== null && max !== null && min > max);
  const invalidDates = !!draft.dateColumn && !!draft.from && !!draft.to && draft.from > draft.to;

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) setDraft(filters);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          <SlidersHorizontal aria-hidden="true" />Mais filtros{count > 0 && ` (${count})`}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel="Fechar filtros" className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-xl p-0">
        <DialogHeader className="flex shrink-0 flex-row items-start gap-3 space-y-0 border-b px-4 py-4 pr-11 text-left sm:px-6 sm:pr-12">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
            <SlidersHorizontal aria-hidden="true" className="size-4" />
          </span>
          <div className="space-y-1">
            <DialogTitle>Filtros avançados</DialogTitle>
            <DialogDescription>Refine os contratos por cadastro, período ou valor negociado.</DialogDescription>
          </div>
        </DialogHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => {
          event.preventDefault();
          if (!invalidAmounts && !invalidDates) {
            onApply({ ...draft, min: draft.min.trim(), max: draft.max.trim() });
            setOpen(false);
          }
        }}>
          <Tabs defaultValue="contracts" className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 border-b px-4 py-2.5 sm:px-6">
              <TabsList aria-label="Categorias de filtro" className="grid w-full grid-cols-3">
                <TabsTrigger value="contracts" className="gap-1 px-1 text-xs sm:gap-1.5 sm:text-sm"><Files aria-hidden="true" className="size-3.5 shrink-0 sm:size-4" />Contratos</TabsTrigger>
                <TabsTrigger value="period" className="gap-1 px-1 text-xs sm:gap-1.5 sm:text-sm"><CalendarDays aria-hidden="true" className="size-3.5 shrink-0 sm:size-4" />Período</TabsTrigger>
                <TabsTrigger value="finance" className="gap-1 px-1 text-xs sm:gap-1.5 sm:text-sm"><Coins aria-hidden="true" className="size-3.5 shrink-0 sm:size-4" />Financeiro</TabsTrigger>
              </TabsList>
            </div>
            <div className="min-h-0 overflow-y-auto px-4 py-4 sm:px-6">
              <TabsContent value="contracts" className="mt-0">
                <div className="grid gap-3 sm:grid-cols-2">
                  {advancedFields.map(([field, label]) => (
                    <FilterMultiSelect key={field} id={`grl019-filter-${field}`} label={label} options={options[field]}
                      value={draft.choices[field] ?? []} onChange={(items) =>
                        setDraft((current) => ({ ...current, choices: { ...current.choices, [field]: items } }))} />
                  ))}
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="grl019-contract-filter">Contrato MX</Label>
                    <Input id="grl019-contract-filter" value={draft.contract} placeholder="Número do contrato"
                      onChange={(event) => setDraft({ ...draft, contract: event.target.value })} />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="grl019-client-contract-filter">Contrato cliente</Label>
                    <Input id="grl019-client-contract-filter" value={draft.clientContract}
                      onChange={(event) => setDraft({ ...draft, clientContract: event.target.value })} />
                  </div>
                </div>
              </TabsContent>
              <TabsContent value="period" className="mt-0">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5 sm:col-span-2">
                    <Label htmlFor="grl019-date-column">Campo de data</Label>
                    <select id="grl019-date-column" className={selectStyle} disabled={!dates.length} value={draft.dateColumn}
                      onChange={(event) => setDraft({ ...draft, dateColumn: event.target.value })}>
                      <option value="">{dates.length ? "Selecione uma coluna" : "Sem colunas de data"}</option>
                      {dates.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                    </select>
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="grl019-from">Data inicial</Label>
                    <Input id="grl019-from" type="date" lang="pt-BR" className="min-w-0" disabled={!draft.dateColumn} value={draft.from}
                      aria-invalid={invalidDates} aria-describedby={invalidDates ? "grl019-period-error" : undefined}
                      onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="grl019-to">Data final</Label>
                    <Input id="grl019-to" type="date" lang="pt-BR" className="min-w-0" disabled={!draft.dateColumn} value={draft.to}
                      aria-invalid={invalidDates} aria-describedby={invalidDates ? "grl019-period-error" : undefined}
                      onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
                  </div>
                  {invalidDates && <p id="grl019-period-error" role="alert" className="text-sm text-destructive sm:col-span-2">A data final deve ser igual ou posterior à inicial.</p>}
                </div>
              </TabsContent>
              <TabsContent value="finance" className="mt-0">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5 sm:col-span-2">
                    <Label htmlFor="grl019-currency">Moeda</Label>
                    <select id="grl019-currency" className={selectStyle} value={draft.currency}
                      onChange={(event) => setDraft({ ...draft, currency: event.target.value as Moeda | "" })}>
                      <option value="">Todas</option>
                      {(["BRL", "USD"] as const).filter((currency) => currencies.has(currency))
                        .map((currency) => <option key={currency} value={currency}>{currency}</option>)}
                    </select>
                  </div>
                  <AmountRangeInput id="grl019-min" label="Valor negociado mínimo" value={draft.min} invalid={invalidAmounts}
                    onChange={(min) => setDraft((current) => ({ ...current, min }))} />
                  <AmountRangeInput id="grl019-max" label="Valor negociado máximo" value={draft.max} invalid={invalidAmounts}
                    onChange={(max) => setDraft((current) => ({ ...current, max }))} />
                  <p className="text-xs text-muted-foreground sm:col-span-2">A faixa considera os valores na moeda original do contrato.</p>
                  {invalidAmounts && <p id="grl019-range-error" role="alert" className="text-sm text-destructive sm:col-span-2">Informe valores válidos, com o mínimo menor ou igual ao máximo.</p>}
                </div>
              </TabsContent>
            </div>
          </Tabs>
          <DialogFooter className="grid shrink-0 grid-cols-2 gap-2 border-t bg-card px-4 py-3 sm:flex sm:space-x-0 sm:px-6">
            <Button type="button" variant="ghost" className="col-span-2 justify-self-start sm:mr-auto"
              onClick={() => setDraft(emptyFilters)}><Eraser aria-hidden="true" />Limpar filtros</Button>
            <DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose>
            <Button type="submit" disabled={invalidAmounts || invalidDates}><Check aria-hidden="true" />Aplicar filtros</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
