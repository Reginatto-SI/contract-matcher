import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Candidato } from "@/lib/grl019/reconcile";
import type { ReportColumn } from "@/lib/grl019/report";
import { cellText, originalText, systemColumns } from "@/lib/grl019/table-view";

const groups: { title: string; matches: RegExp }[] = [
  { title: "Identificação do contrato", matches: /^(CONTRATO$|STATUS CONTRATO|COD\.EMPRESA|EMPRESA|TP FATURAMENTO|ANO SAFRA)/i },
  { title: "Agricultor", matches: /^(COD\.CLIFOR|NOME\/RAZÃO SOCIAL|CPF\/CNPJ)/i },
  { title: "Trading e vínculo comercial", matches: /^(CONTRATO VINCULADO|CLIFOR CONTR\. VINCULADO)/i },
  { title: "Informações financeiras", matches: /^(MOEDA|VALOR|PREÇO|SALDO À FIXAR FINANC)/i },
  { title: "Informações físicas", matches: /^(PESO|DESC\.ITEM|TP FRETE|SALDO À RECEBER)/i },
  { title: "Datas e observações", matches: /^(DATA|OBSERVA)/i },
];

interface Props {
  row: Candidato | null;
  columns: ReportColumn[];
  onClose: () => void;
  restoreFocus: () => void;
}

export function ContractDetails({ row, columns, onClose, restoreFocus }: Props) {
  const originalGroups = new Map<string, { id: string; label: string; value: string }[]>(
    [...groups.map(({ title }) => title), "Demais campos originais"].map((title) => [title, []]),
  );
  if (row) {
    for (const column of columns) {
      const group = groups.find(({ matches }) => matches.test(column.label.trim()));
      originalGroups.get(group?.title ?? "Demais campos originais")!.push({
        id: column.id,
        label: column.label,
        value: originalText(row.contrato.original[column.key], column),
      });
    }
  }
  const sections = [
    { title: "Análise do sistema", fields: row ? systemColumns.map((column) => ({ ...column, value: cellText(row, column) })) : [] },
    ...Array.from(originalGroups, ([title, fields]) => ({ title, fields })),
  ];

  return (
    <Sheet open={!!row} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl" onCloseAutoFocus={(event) => {
        event.preventDefault();
        restoreFocus();
      }}>
        <SheetHeader>
          <SheetTitle>Contrato {row?.contrato.contrato}</SheetTitle>
          <SheetDescription>{row?.contrato.agricultor || "Detalhes do relatório GRL019"}</SheetDescription>
        </SheetHeader>
        {!!row?.alertas.length && (
          <ul className="mt-5 list-disc space-y-1 rounded-lg bg-warning-soft py-3 pl-8 pr-3 text-sm">
            {row.alertas.map((alerta) => <li key={alerta}>{alerta}</li>)}
          </ul>
        )}
        <div className="mt-6 space-y-5">
          {sections.filter(({ fields }) => fields.length > 0).map(({ title, fields }) => (
            <section key={title}>
              <h3 className="border-b pb-2 text-sm font-semibold">{title}</h3>
              <dl className="grid gap-3 pt-3 text-sm sm:grid-cols-2">
                {fields.map(({ id, label, value }) => (
                  <div key={id} className="min-w-0 rounded-md bg-muted/50 p-2.5">
                    <dt className="break-words text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1 break-words whitespace-pre-wrap font-medium">{value || "—"}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
