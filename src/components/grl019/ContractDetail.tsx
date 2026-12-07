import type { ReactNode } from "react";
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatBalance, formatCents, formatPtax } from "@/lib/grl019/money";
import type { ReportColumn } from "@/lib/grl019/report";
import type { Reconciliation } from "@/lib/grl019/session";
import { originalText, type SessionCandidate } from "@/lib/grl019/table-view";
import { displayCivil, displayVolume, volumeMessages, type ExactVolume } from "@/lib/grl019/volume";
import { cn } from "@/lib/utils";

const detailGrid = "grid gap-x-5 gap-y-2 min-[360px]:grid-cols-2 2xl:grid-cols-3";
const timestampFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Cuiaba", dateStyle: "short", timeStyle: "short",
});
const formattedDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : timestampFormat.format(date);
};
const volumeWithUnits = (volume?: ExactVolume | null) => volume ? `${displayVolume(volume, "sc")} · ${displayVolume(volume)}` : "—";

function Field({ label, value, note }: { label: string; value?: ReactNode; note?: string }) {
  return <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="break-words font-medium">{value == null || value === "" ? "—" : value}</dd>
    {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
  </div>;
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <details className="border-t py-2.5">
    <summary className="cursor-pointer rounded font-semibold focus-visible:outline focus-visible:outline-ring">{title}</summary>
    <div className="mt-2">{children}</div>
  </details>;
}

interface Props {
  row: SessionCandidate;
  compact?: boolean;
  sourceColumns?: ReportColumn[];
  history?: Reconciliation[];
}

export function ContractDetail({ row, compact, sourceColumns = [], history = [] }: Props) {
  const { contrato, account, terms, volume, lastReceipt, lastConfirmation, chronology } = row;
  const { origem, pendencia, original, moeda } = contrato;
  const contractKey = account.snapshot?.key;
  const parcels = contractKey ? history.flatMap((payment) => payment.allocations
    .filter(({ contract }) => contract.key === contractKey).map((item) => ({ payment, item }))).reverse() : [];
  const originalColumns = sourceColumns.filter(({ key }) => Object.prototype.hasOwnProperty.call(original, key));
  const deliveryColumns = originalColumns.filter(({ label }) => label.trim().replace(/\s+/g, " ").toUpperCase() === "PESO ENTREGUE");
  const deliveryColumn = deliveryColumns.length === 1 ? deliveryColumns[0] : undefined;
  const delivered = deliveryColumn ? originalText(original[deliveryColumn.key], deliveryColumn) : "";

  return <>
    <SheetHeader className="shrink-0 space-y-1 border-b bg-card px-4 py-3 pr-14 text-left sm:px-5 sm:pr-14">
      <SheetTitle>{compact && contrato.contratoCliente ? `Contrato cliente ${contrato.contratoCliente}` : `Contrato MX ${contrato.contrato}`}</SheetTitle>
      <SheetDescription className={cn(!account.issue && "sr-only")}>
        {account.issue ?? "Dados comerciais, financeiros e volumétricos do contrato."}
      </SheetDescription>
    </SheetHeader>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 text-sm sm:px-5">
      <section aria-label="Resumo comercial">
        <h3 className="mb-2 font-semibold">Resumo comercial</h3>
        <dl className={detailGrid}>
          <Field label="Contrato cliente" value={contrato.contratoCliente}
            note={contrato.contratoClienteHerdado ? "Referência anterior. A extração mais recente veio sem a coluna Contrato cliente." : undefined} />
          <Field label="Contrato MX" value={contrato.contrato} />
          <Field label="Contrato vinculado" value={contrato.contratoVinculado} />
          <Field label="Agricultor" value={contrato.agricultor} />
          <Field label="Cooperativa" value={contrato.empresa} />
          <Field label="Trading" value={contrato.trading} />
          <Field label="Produto" value={terms?.product} />
          <Field label="Moeda" value={moeda ?? contrato.moedaOriginal} />
          <Field label="Data de emissão" value={displayCivil(terms?.issuedOn)}
            note={chronology === "later" ? "Emissão após o recebimento." : chronology === "unknown" ? "Sem data de emissão válida." : undefined} />
          <Field label="Vencimento" value={displayCivil(terms?.dueOn)} />
          <Field label="Peso contratado" value={displayVolume(volume?.contracted)} />
          <Field label="Preço por saca" value={terms?.sackPrice ? `${terms.sackPrice.replace(".", ",")} ${moeda ?? ""}`.trim() : null} />
        </dl>
      </section>

      <section aria-label="Posição financeira e volumétrica" className="rounded-md border bg-muted/25 p-2.5 sm:p-3">
        <h3 className="mb-2 font-semibold">Posição financeira e volumétrica</h3>
        <dl className={cn(detailGrid, "tabular-nums")}>
          <Field label="Valor negociado" value={moeda ? formatCents(contrato.valorNegociacaoCents, moeda) : "—"} />
          <Field label="Valor conciliado" value={moeda && account.balance !== null ? formatBalance(account.paid, moeda) : "—"} />
          <Field label="Saldo financeiro" value={moeda && account.balance !== null ? formatBalance(account.balance, moeda) : "—"} />
          <Field label="Volume contratado" value={volumeWithUnits(volume?.contracted)} />
          <Field label="Volume financeiro conciliado" value={volumeWithUnits(volume?.settled)} />
          <Field label="Saldo volumétrico" value={volumeWithUnits(volume?.balance)} />
          {delivered && <Field label="Peso entregue (físico)" value={`${delivered} kg`} />}
        </dl>
        {volume?.issue && <p className="mt-2 text-xs text-muted-foreground">{volumeMessages[volume.issue]}</p>}
      </section>

      <div>
        <DetailSection title="Parcelas e estornos">
          {parcels.length ? <ul className="divide-y">
            {parcels.map(({ payment, item }) => <li key={payment.id} className="py-2 first:pt-0">
              <p>{formatCents(item.brlCents)} · {displayCivil(item.receivedOn)} · {payment.bankLink?.origin === "ofx" ? "Extrato OFX" : "Manual"}</p>
              <p className="text-xs text-muted-foreground">Confirmada em {formattedDate(payment.confirmedAt)}
                {payment.reversedAt && ` · Estornada em ${formattedDate(payment.reversedAt)}`}
                {item.ptaxMicros && ` · PTAX ${formatPtax(item.ptaxMicros)}`}
                {item.volume?.kg && ` · ${volumeWithUnits(item.volume.kg)}`}</p>
            </li>)}
          </ul> : <p className="text-muted-foreground">Nenhuma parcela registrada.</p>}
        </DetailSection>
        <DetailSection title="Datas complementares">
          <dl className={detailGrid}>
            <Field label="Data de pagamento no ERP" value={displayCivil(terms?.erpPaidOn)} />
            <Field label="Último recebimento conciliado" value={displayCivil(lastReceipt)} />
            <Field label="Última conciliação" value={lastConfirmation ? formattedDate(lastConfirmation) : "—"} />
          </dl>
        </DetailSection>
        <DetailSection title="Identificação fiscal e origem">
          <dl className={detailGrid}>
            <Field label="CPF/CNPJ do agricultor" value={contrato.cpfCnpj} />
            <Field label="CLIFOR do agricultor" value={contrato.codClifor} />
            <Field label="Código da cooperativa" value={account.snapshot?.companyCode || contrato.codigoCooperativa} />
            {pendencia && <>
              <Field label="Arquivo da pendência" value={pendencia.arquivo} />
              <Field label="Importação da pendência" value={formattedDate(pendencia.importadoEm)} />
            </>}
            {origem && <>
              <Field label="Arquivo de origem" value={origem.arquivo} />
              <Field label="Última importação do contrato" value={formattedDate(origem.importadoEm)} />
              <Field label="Última alteração do cadastro financeiro" value={formattedDate(origem.atualizadoEm)} />
            </>}
          </dl>
        </DetailSection>
        {originalColumns.length > 0 && <DetailSection title="Dados do GRL019">
          <dl className={detailGrid}>
            {originalColumns.map((column) => <Field key={column.id} label={column.label}
              value={contrato.formattedIds?.[column.key] ?? originalText(original[column.key], column)} />)}
          </dl>
        </DetailSection>}
      </div>
    </div>
  </>;
}
