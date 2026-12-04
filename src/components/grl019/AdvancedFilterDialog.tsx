import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { advancedFields, countAdvancedFilters, emptyFilters, type AdvancedFilters } from "@/lib/grl019/filters";
import { parseDecimalBR } from "@/lib/grl019/reconcile";
import type { ReportColumn } from "@/lib/grl019/report";
import { normalizeSearch } from "@/lib/grl019/table-view";

interface Props {
  columns: ReportColumn[];
  filters: AdvancedFilters;
  onApply: (filters: AdvancedFilters) => void;
}

export function AdvancedFilterDialog({ columns, filters, onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const dates = columns.filter(({ date }) => date);
  const fields = advancedFields.filter(([header]) => columns.some(({ label }) =>
    normalizeSearch(label).replace(/\s+/g, " ") === normalizeSearch(header)));
  const count = countAdvancedFilters(filters);
  const min = parseDecimalBR(draft.min);
  const max = parseDecimalBR(draft.max);
  const invalidAmounts = (!!draft.min.trim() && min === null) || (!!draft.max.trim() && max === null) ||
    (min !== null && max !== null && min > max);
  const invalidDates = !!draft.dateColumn && !!draft.from && !!draft.to && draft.from > draft.to;

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) setDraft(filters);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={!columns.length}><SlidersHorizontal aria-hidden="true" />Mais filtros{count > 0 && ` (${count})`}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle>Mais filtros</DialogTitle>
          <DialogDescription>Combine campos do relatório original para refinar os candidatos.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (!invalidAmounts && !invalidDates) { onApply(draft); setOpen(false); }
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([header, label], index) => (
              <div key={header} className="space-y-1">
                <Label htmlFor={`grl019-filter-${index}`}>{label}</Label>
                <Input id={`grl019-filter-${index}`} value={draft.terms[header] ?? ""} onChange={(event) =>
                  setDraft((current) => ({ ...current, terms: { ...current.terms, [header]: event.target.value } }))} />
              </div>
            ))}
            <div className="space-y-1">
              <Label htmlFor="grl019-currency">Moeda</Label>
              <select id="grl019-currency" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={draft.terms.MOEDA ?? ""} onChange={(event) =>
                  setDraft({ ...draft, terms: { ...draft.terms, MOEDA: event.target.value } })}>
                <option value="">Todas</option>
                <option value="BRL">BRL</option>
                <option value="USD">USD</option>
              </select>
            </div>
          </div>
          {dates.length > 0 && (
            <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
              <legend className="px-1 text-sm font-medium">Período</legend>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="grl019-date-column">Campo de data</Label>
                <select id="grl019-date-column" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={draft.dateColumn} onChange={(event) => setDraft({ ...draft, dateColumn: event.target.value })}>
                  <option value="">Todas as datas</option>
                  {dates.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="grl019-from">Data inicial</Label>
                <Input id="grl019-from" type="date" disabled={!draft.dateColumn} value={draft.from}
                  onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="grl019-to">Data final</Label>
                <Input id="grl019-to" type="date" disabled={!draft.dateColumn} value={draft.to}
                  onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
              </div>
              {invalidDates && <p role="alert" className="text-sm text-destructive sm:col-span-2">A data final deve ser igual ou posterior à inicial.</p>}
            </fieldset>
          )}
          <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
            <legend className="px-1 text-sm font-medium">Valor negociado (moeda original)</legend>
            <div className="space-y-1">
              <Label htmlFor="grl019-min">Valor mínimo</Label>
              <Input id="grl019-min" inputMode="decimal" value={draft.min} onChange={(event) => setDraft({ ...draft, min: event.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="grl019-max">Valor máximo</Label>
              <Input id="grl019-max" inputMode="decimal" value={draft.max} onChange={(event) => setDraft({ ...draft, max: event.target.value })} />
            </div>
            {invalidAmounts && <p role="alert" className="text-sm text-destructive sm:col-span-2">Informe valores válidos, com o mínimo menor ou igual ao máximo.</p>}
          </fieldset>
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="outline" onClick={() => setDraft(emptyFilters)}>Limpar filtros</Button>
            <Button type="submit" disabled={invalidAmounts || invalidDates}>Aplicar filtros</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
