import { grl019ColumnTitle } from "@/lib/grl019/filters";
import { useState } from "react";
import { ArrowDown, ArrowUp, Columns3, Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { defaultPreferences, isOriginal, normalizeSearch, type ColumnPreference, type ViewColumn } from "@/lib/grl019/table-view";

interface Props {
  columns: ViewColumn[];
  preferences: ColumnPreference[];
  disabled: boolean;
  selectionActive: boolean;
  defaults?: ColumnPreference[];
  onSave: (preferences: ColumnPreference[]) => void;
}

export function ColumnDialog({ columns, preferences, disabled, selectionActive, defaults, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ColumnPreference[]>([]);
  const [query, setQuery] = useState("");
  const byId = new Map(columns.map((column) => [column.id, column]));
  const matches = draft.filter(({ id }) => normalizeSearch(grl019ColumnTitle(byId.get(id)?.label ?? "")).includes(normalizeSearch(query)));

  function update(id: string, change: Partial<Omit<ColumnPreference, "id">>) {
    setDraft((current) => current.map((item) => item.id === id ? { ...item, ...change } : item));
  }

  function move(index: number, delta: number) {
    setDraft((current) => {
      const next = [...current];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) { setDraft(preferences); setQuery(""); }
      setOpen(next);
    }}>
      <DialogTrigger asChild><Button variant="outline" size="sm" disabled={disabled}><Columns3 aria-hidden="true" />Colunas</Button></DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl flex-col rounded-xl">
        <DialogHeader>
          <DialogTitle>Colunas da tabela</DialogTitle>
          <DialogDescription>
            Ajuste visibilidade, ordem e fixação à esquerda. As preferências são salvas neste navegador.
            {selectionActive && " PTAX, valor a conciliar e saldo ficam visíveis durante a seleção."}
          </DialogDescription>
        </DialogHeader>
        <Input aria-label="Pesquisar colunas" placeholder="Pesquisar colunas" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setDraft((current) => current.map((item) => ({ ...item, visible: true })))}>Selecionar todas</Button>
          <Button variant="ghost" size="sm" onClick={() => setDraft(defaults ?? defaultPreferences(columns))}>Restaurar padrão</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border">
          {matches.length === 0 && <p className="p-4 text-sm text-muted-foreground">Nenhuma coluna encontrada.</p>}
          {[true, false].map((original) => {
            const items = matches.filter(({ id }) => isOriginal(byId.get(id)!) === original);
            if (!items.length) return null;
            return (
              <section key={String(original)}>
                <h3 className="sticky top-0 z-10 border-b bg-muted px-3 py-2 text-xs font-semibold">
                  {original ? "Colunas originais do GRL019" : "Colunas calculadas pelo sistema"}
                </h3>
                <ul className="divide-y">
                  {items.map((item) => {
                    const label = grl019ColumnTitle(byId.get(item.id)!.label);
                    const index = draft.findIndex(({ id }) => id === item.id);
                    return (
                      <li key={item.id} className="flex items-center gap-1 px-2 py-1.5 sm:gap-2 sm:px-3">
                        <label className="flex min-w-0 flex-1 items-center gap-2 text-xs sm:text-sm">
                          <Checkbox checked={item.visible} onCheckedChange={(checked) => update(item.id, { visible: checked === true })} />
                          <span className="break-all sm:break-words">{label}</span>
                        </label>
                        <span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground" title="Posição na ordem">{index + 1}</span>
                        <Button variant={item.pinned ? "secondary" : "ghost"} size="icon" className="size-8"
                          aria-label={`Fixar ${label} à esquerda`} aria-pressed={item.pinned}
                          onClick={() => update(item.id, { pinned: !item.pinned })}><Pin aria-hidden="true" /></Button>
                        <Button variant="ghost" size="icon" className="size-8" disabled={index === 0}
                          aria-label={`Mover ${label} para antes`} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" /></Button>
                        <Button variant="ghost" size="icon" className="size-8" disabled={index === draft.length - 1}
                          aria-label={`Mover ${label} para depois`} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" /></Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
          <Button disabled={!draft.some(({ visible }) => visible)} onClick={() => { onSave(draft); setOpen(false); }}>
            Salvar preferências
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
