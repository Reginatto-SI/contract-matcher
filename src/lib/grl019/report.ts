import * as XLSX from "xlsx";
import { readValidatedXlsxSheet, type RawRow } from "@/lib/parseXlsx";
import { GRL019_LAYOUT } from "./layout";
import { parseGrl019 } from "./parse";

const commercialFields = new Set([
  "CONTRATO", "COD.EMPRESA", "EMPRESA", "COD.CLIFOR", "NOME/RAZÃO SOCIAL", "CPF/CNPJ",
  "TP FATURAMENTO", "CONTRATO VINCULADO", "CLIFOR CONTR. VINCULADO",
]);
const commercialIds = new Set(["CONTRATO", "COD.EMPRESA", "COD.CLIFOR", "CPF/CNPJ", "CONTRATO VINCULADO", "CLIFOR CONTR. VINCULADO"]);

export interface ReportColumn {
  id: string;
  label: string;
  key: string;
  date: boolean;
  date1904: boolean;
}

export async function readGrl019Report(file: File) {
  const { workbook, sheet, sheetName } = await readValidatedXlsxSheet(file, GRL019_LAYOUT, { cellNF: true });
  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const headerRow = GRL019_LAYOUT.headerRow - 1;
  if (range.e.r <= headerRow) {
    throw new Error(`Relatório GRL019: planilha sem dados após o cabeçalho. Aba lida: "${sheetName}".`);
  }
  const date1904 = !!workbook.Workbook?.WBProps?.date1904;
  const names = new Map<string, number>();
  const critical = new Set([...GRL019_LAYOUT.requiredColumns, "COD.EMPRESA", "CONTRATO CLIENTE"]);
  const seen = new Set<string>();

  const columns = Array.from({ length: range.e.c - range.s.c + 1 }, (_, index): ReportColumn => {
    const c = range.s.c + index;
    const header = sheet[XLSX.utils.encode_cell({ r: headerRow, c })]?.v;
    const label = String(header ?? "");
    const normalized = label.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
    if (critical.has(normalized) && seen.has(normalized)) {
      throw new Error(`Relatório GRL019: cabeçalho duplicado "${normalized}".`);
    }
    seen.add(normalized);
    const occurrence = names.get(label) ?? 0;
    names.set(label, occurrence + 1);
    let date = /^DATA\b/i.test(label.trim());

    // O formato da célula permite reconhecer datas em colunas extras sem converter o valor original.
    for (let r = headerRow + 1; !date && r <= range.e.r; r++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
      if (cell?.t === "n" && cell.z) date = XLSX.SSF.is_date(cell.z);
    }

    return {
      id: label.trim() ? `original:${JSON.stringify([label, occurrence])}` : `original:blank:${c}`,
      label: label.trim() ? label : `Coluna ${XLSX.utils.encode_col(c)}`,
      key: label.trim() && occurrence === 0 && label !== "__proto__" && label !== "__rowNum__" ? label : `\0${c}`,
      date,
      date1904,
    };
  });

  const rows = XLSX.utils.sheet_to_json<RawRow>(sheet, {
    header: columns.map(({ key }) => key),
    range: { ...range, s: { ...range.s, r: headerRow + 1 } },
    raw: true,
    defval: null,
    blankrows: false,
  });

  if (rows.length === 0) {
    throw new Error(`Relatório GRL019: planilha sem dados após o cabeçalho. Aba lida: "${sheetName}".`);
  }

  const parsed = parseGrl019(rows);
  const identifierColumns = columns.flatMap((column, index) => {
    const label = column.label.trim().replace(/\s+/g, " ").toUpperCase();
    return ["CONTRATO", "CONTRATO CLIENTE", "CONTRATO VINCULADO", "COD.EMPRESA"].includes(label) ? [{ column, label, index }] : [];
  });
  const clientColumn = identifierColumns.find(({ label }) => label === "CONTRATO CLIENTE");
  for (const contract of parsed.contratos) {
    const sourceRow = contract.original.__rowNum__;
    if (typeof sourceRow !== "number") continue;
    const formattedIds: Record<string, string> = Object.create(null);
    for (const { column, label, index } of identifierColumns) {
      const source = sheet[XLSX.utils.encode_cell({ r: sourceRow, c: range.s.c + index })] as XLSX.CellObject | undefined;
      if (source?.t !== "n" || !source.w || !/^0\d+$/.test(source.w)) continue;
      formattedIds[column.key] = source.w;
      if (column.key === column.label) {
        if (label === "CONTRATO") contract.contrato = source.w;
        else if (label === "CONTRATO CLIENTE") contract.contratoCliente = source.w;
        else if (label === "CONTRATO VINCULADO") contract.contratoVinculado = source.w;
      }
    }
    if (clientColumn) contract.original[clientColumn.column.key] = contract.contratoCliente || null;
    if (Object.keys(formattedIds).length) contract.formattedIds = formattedIds;
  }

  const commercialColumns = columns.flatMap(({ label, key }, index) => {
    const header = label.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
    return commercialFields.has(header) ? [{ header, key, index }] : [];
  });
  const billingKey = commercialColumns.find(({ header }) => header === "TP FATURAMENTO")?.key;
  const commercialShipments = rows.flatMap((row) => {
    if (!billingKey || !/^EXPEDI[CÇ]/i.test(String(row[billingKey] ?? "").trim()) || typeof row.__rowNum__ !== "number") return [];
    const sourceRow = row.__rowNum__;
    return [Object.fromEntries(commercialColumns.map(({ header, key, index }) => {
      const cell = sheet[XLSX.utils.encode_cell({ r: sourceRow, c: range.s.c + index })] as XLSX.CellObject | undefined;
      const formatted = commercialIds.has(header) && cell?.t === "n" && cell.w && /^0\d+$/.test(cell.w);
      return [header, String(formatted ? cell.w : row[key] ?? "").trim()];
    }))];
  }).filter((row) => row.CONTRATO);

  return { ...parsed, columns, arquivo: file.name, commercialShipments };
}

export type Grl019Report = Omit<Awaited<ReturnType<typeof readGrl019Report>>, "commercialShipments"> & {
  commercialShipments?: Record<string, string>[];
};
