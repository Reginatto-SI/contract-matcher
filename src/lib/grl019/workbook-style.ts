import * as XLSX from "xlsx";

interface SheetLayout {
  header: number;
  totals: ReadonlySet<number>;
}

const whiteBold = '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>';
const darkBold = '<font><b/><sz val="11"/><color rgb="FF18304A"/><name val="Calibri"/><family val="2"/></font>';
const fill = (color: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/><bgColor indexed="64"/></patternFill></fill>`;

// A edição comunitária do SheetJS grava números, filtros e larguras. Adicionamos ao XML
// somente os estilos de linha e o congelamento, preservando o tipo e o formato de cada célula.
export function writeStyledWorkbook(book: XLSX.WorkBook, layouts: readonly SheetLayout[]): ArrayBuffer {
  const zip = XLSX.CFB ?? (XLSX as typeof XLSX & { default?: typeof XLSX }).default?.CFB;
  const archive = zip.read(new Uint8Array(XLSX.write(book, { type: "array" }) as ArrayBuffer), { type: "array" });
  const reader = new TextDecoder();
  const writer = new TextEncoder();
  function change(path: string, transform: (xml: string) => string) {
    const entry = zip.find(archive, `/${path}`);
    entry.content = writer.encode(transform(reader.decode(entry.content)));
    entry.size = entry.content.length;
  }

  let headerStyles: number[] = [];
  let totalStyles: number[] = [];
  change("xl/styles.xml", (xml) => {
    let fontId = 0;
    let fillId = 0;
    return xml
      .replace(/<fonts count="(\d+)">/, (_, count: string) => {
        fontId = Number(count);
        return `<fonts count="${fontId + 2}">`;
      })
      .replace("</fonts>", whiteBold + darkBold + "</fonts>")
      .replace(/<fills count="(\d+)">/, (_, count: string) => {
        fillId = Number(count);
        return `<fills count="${fillId + 2}">`;
      })
      .replace("</fills>", fill("FF18304A") + fill("FFDCE8F4") + "</fills>")
      .replace(/<cellXfs count="(\d+)">(.*?)<\/cellXfs>/s, (_, rawCount: string, formats: string) => {
        const count = Number(rawCount);
        const numberFormats = [...formats.matchAll(/<xf\b[^>]*\bnumFmtId="(\d+)"/g)].map((match) => match[1]);
        const append = (font: number, background: number) => numberFormats.map((format) =>
          `<xf numFmtId="${format}" fontId="${font}" fillId="${background}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>`
        ).join("");
        headerStyles = numberFormats.map((_, index) => count + index);
        totalStyles = numberFormats.map((_, index) => count + numberFormats.length + index);
        return `<cellXfs count="${count + 2 * numberFormats.length}">${formats}${append(fontId, fillId)}${append(fontId + 1, fillId + 1)}</cellXfs>`;
      });
  });

  for (const [index, layout] of layouts.entries()) {
    change(`xl/worksheets/sheet${index + 1}.xml`, (xml) => {
      const firstData = `A${layout.header + 1}`;
      return xml
        .replace(/<sheetView\b([^>]*?)\/>/, (_, attributes: string) =>
          `<sheetView${attributes}><pane ySplit="${layout.header}" topLeftCell="${firstData}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${firstData}" sqref="${firstData}"/></sheetView>`
        )
        .replace(/<row r="(\d+)"[^>]*>.*?<\/row>/gs, (row: string, rowNumber: string) => {
          const number = Number(rowNumber);
          const styles = number === 1 || number === layout.header ? headerStyles : layout.totals.has(number) ? totalStyles : null;
          return styles ? row.replace(/<c\b([^>]*?)(\/?)>/g, (_, attributes: string, slash: string) => {
            const style = attributes.match(/ s="(\d+)"/)?.[1] ?? "0";
            return `<c${attributes.replace(/ s="\d+"/, "")} s="${styles[Number(style)]}"${slash}>`;
          }) : row;
        });
    });
  }
  return new Uint8Array(zip.write(archive, { fileType: "zip", type: "array", compression: true })).buffer;
}
