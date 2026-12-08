import { createPdfBytesFromPageContent } from "./zingaraTextPdf";
import { isCurrencyExportLabel } from "./adminReportFormatting";

export type ExportCellValue = Date | number | string;

export type ExportRow = Record<string, ExportCellValue>;

export type ExportSheet = {
  columns: string[];
  name: string;
  rows: ExportRow[];
  summary?: Array<[string, ExportCellValue]>;
};

function escapeXml(value: ExportCellValue) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function getExcelColumnName(index: number) {
  let columnName = "";
  let currentIndex = index + 1;

  while (currentIndex > 0) {
    const remainder = (currentIndex - 1) % 26;
    columnName = String.fromCharCode(65 + remainder) + columnName;
    currentIndex = Math.floor((currentIndex - 1) / 26);
  }

  return columnName;
}

function getExcelSerialDate(date: Date) {
  const epoch = Date.UTC(1899, 11, 30);

  return (date.getTime() - epoch) / 86400000;
}

function buildCrc32Table() {
  return Array.from({ length: 256 }, (_, index) => {
    let crc = index;

    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }

    return crc >>> 0;
  });
}

const crc32Table = buildCrc32Table();

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;

  bytes.forEach((byte) => {
    crc = crc32Table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  });

  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint16(bytes: number[], value: number) {
  bytes.push(value & 0xff, (value >>> 8) & 0xff);
}

function writeUint32(bytes: number[], value: number) {
  bytes.push(
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  );
}

function createZipBlob(files: Array<{ content: string; path: string }>) {
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  const centralDirectory: number[] = [];

  files.forEach((file) => {
    const nameBytes = encoder.encode(file.path);
    const contentBytes = encoder.encode(file.content);
    const checksum = crc32(contentBytes);
    const localHeaderOffset = bytes.length;

    writeUint32(bytes, 0x04034b50);
    writeUint16(bytes, 20);
    writeUint16(bytes, 0);
    writeUint16(bytes, 0);
    writeUint16(bytes, 0);
    writeUint16(bytes, 0);
    writeUint32(bytes, checksum);
    writeUint32(bytes, contentBytes.length);
    writeUint32(bytes, contentBytes.length);
    writeUint16(bytes, nameBytes.length);
    writeUint16(bytes, 0);
    bytes.push(...nameBytes, ...contentBytes);

    writeUint32(centralDirectory, 0x02014b50);
    writeUint16(centralDirectory, 20);
    writeUint16(centralDirectory, 20);
    writeUint16(centralDirectory, 0);
    writeUint16(centralDirectory, 0);
    writeUint16(centralDirectory, 0);
    writeUint16(centralDirectory, 0);
    writeUint32(centralDirectory, checksum);
    writeUint32(centralDirectory, contentBytes.length);
    writeUint32(centralDirectory, contentBytes.length);
    writeUint16(centralDirectory, nameBytes.length);
    writeUint16(centralDirectory, 0);
    writeUint16(centralDirectory, 0);
    writeUint16(centralDirectory, 0);
    writeUint16(centralDirectory, 0);
    writeUint32(centralDirectory, 0);
    writeUint32(centralDirectory, localHeaderOffset);
    centralDirectory.push(...nameBytes);
  });

  const centralDirectoryOffset = bytes.length;

  bytes.push(...centralDirectory);
  writeUint32(bytes, 0x06054b50);
  writeUint16(bytes, 0);
  writeUint16(bytes, 0);
  writeUint16(bytes, files.length);
  writeUint16(bytes, files.length);
  writeUint32(bytes, centralDirectory.length);
  writeUint32(bytes, centralDirectoryOffset);
  writeUint16(bytes, 0);

  return new Blob([new Uint8Array(bytes)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

function createWorksheetXml(sheet: ExportSheet) {
  const headerRows = [
    [`Generated`, new Date()],
    ...(sheet.summary ?? []),
    [],
  ];
  const rows: ExportCellValue[][] = [
    ...headerRows,
    sheet.columns,
    ...sheet.rows.map((row) =>
      sheet.columns.map((column) => row[column] ?? ""),
    ),
  ];
  const tableHeaderIndex = headerRows.length + 1;
  const lastColumn = getExcelColumnName(Math.max(sheet.columns.length - 1, 0));
  const lastRow = Math.max(rows.length, tableHeaderIndex);
  const sheetData = rows
    .map((row, rowIndex) => {
      const rowNumber = rowIndex + 1;
      const cells = row
        .map((value, columnIndex) => {
          const ref = `${getExcelColumnName(columnIndex)}${rowNumber}`;
          const tableColumnLabel =
            rowIndex > tableHeaderIndex - 1
              ? String(rows[tableHeaderIndex - 1]?.[columnIndex] ?? "")
              : "";
          const summaryLabel =
            rowIndex < tableHeaderIndex - 1 && columnIndex === 1
              ? String(row[0] ?? "")
              : "";

          if (value instanceof Date) {
            return `<c r="${ref}" s="2"><v>${getExcelSerialDate(value)}</v></c>`;
          }

          if (typeof value === "number") {
            const style =
              isCurrencyExportLabel(tableColumnLabel || summaryLabel) ? 1 : 0;

            return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
          }

          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
        })
        .join("");

      return `<row r="${rowNumber}">${cells}</row>`;
    })
    .join("");
  const autoFilter =
    sheet.columns.length > 0
      ? `<autoFilter ref="A${tableHeaderIndex}:${lastColumn}${lastRow}"/>`
      : "";
  const columnWidths = sheet.columns
    .map((column, index) => {
      const maxLength = Math.min(
        Math.max(
          column.length,
          ...sheet.rows.map((row) => String(row[column] ?? "").length),
          12,
        ),
        34,
      );

      return `<col min="${index + 1}" max="${index + 1}" width="${maxLength + 2}" customWidth="1"/>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${tableHeaderIndex}" topLeftCell="A${tableHeaderIndex + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columnWidths}</cols><sheetData>${sheetData}</sheetData>${autoFilter}</worksheet>`;
}

export function createXlsxBlob(sheets: ExportSheet[]) {
  const workbookSheets = sheets
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXml(sheet.name.slice(0, 31))}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join("");
  const workbookRels = sheets
    .map(
      (_, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
    )
    .join("");
  const contentTypes = sheets
    .map(
      (_, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("");
  const files = [
    {
      path: "[Content_Types].xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${contentTypes}</Types>`,
    },
    {
      path: "_rels/.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      path: "xl/workbook.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets}</sheets></workbook>`,
    },
    {
      path: "xl/_rels/workbook.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRels}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      path: "xl/styles.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="R #,##0.00"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Aptos"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    },
    ...sheets.map((sheet, index) => ({
      path: `xl/worksheets/sheet${index + 1}.xml`,
      content: createWorksheetXml(sheet),
    })),
  ];

  return createZipBlob(files);
}

function escapePdfText(value: string) {
  return value
    .replaceAll("·", "-")
    .replaceAll("–", "-")
    .replaceAll("—", "-")
    .replaceAll("’", "'")
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replaceAll("\u00a0", " ")
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
}

export function createReportPdfBlob({
  landscape = false,
  generatedAt,
  formatValue,
  sheets,
  subtitle,
  title,
}: {
  landscape?: boolean;
  generatedAt: string;
  formatValue: (label: string, value: ExportCellValue | undefined) => string;
  sheets: ExportSheet[];
  subtitle: string;
  title: string;
}) {
  const width = landscape ? 842 : 595;
  const height = landscape ? 595 : 842;
  const margin = 40;
  const lineHeight = 13;
  const pages: string[] = [];
  const addPage = () => {
    pages.push("");
  };
  const addLine = (text: string, x: number, y: number, size = 9) => {
    pages[pages.length - 1] += `BT /F1 ${size} Tf ${x} ${y} Td (${escapePdfText(text)}) Tj ET\n`;
  };

  addPage();
  let y = height - margin;
  addLine(title, margin, y, 16);
  y -= 18;
  addLine(subtitle, margin, y, 9);
  y -= 18;
  addLine(`Generated ${generatedAt}`, margin, y, 8);
  y -= 22;

  sheets.forEach((sheet) => {
    if (y < 120) {
      addPage();
      y = height - margin;
    }

    addLine(sheet.name, margin, y, 13);
    y -= 16;

    (sheet.summary ?? []).forEach(([label, value]) => {
      if (y < margin) {
        addPage();
        y = height - margin;
      }
      addLine(`${label}: ${formatValue(label, value)}`, margin, y, 8);
      y -= lineHeight;
    });

    const visibleColumns = sheet.columns.slice(
      0,
      landscape ? 9 : 7,
    );

    if (visibleColumns.length > 0) {
      if (y < 80) {
        addPage();
        y = height - margin;
      }
      addLine(visibleColumns.join(" | "), margin, y, 7);
      y -= lineHeight;
    }

    const rows = sheet.rows.length > 0 ? sheet.rows : [{ Notice: "No matching records" }];
    rows.forEach((row) => {
      if (y < margin + 24) {
        addPage();
        y = height - margin;
        if (visibleColumns.length > 0) {
          addLine(visibleColumns.join(" | "), margin, y, 7);
          y -= lineHeight;
        }
      }

      addLine(
        visibleColumns
          .map((column) => {
            const value = row[column];

            return formatValue(column, value);
          })
          .join(" | ")
          .slice(0, 150),
        margin,
        y,
        7,
      );
      y -= lineHeight;
    });

    y -= 14;
  });

  const pageContent = pages.map(
    (content, index) =>
      `${content}BT /F1 8 Tf ${width - 90} 24 Td (Page ${index + 1} of ${pages.length}) Tj ET\n`,
  );
  return new Blob(
    [createPdfBytesFromPageContent({ height, pages: pageContent, width })],
    { type: "application/pdf" },
  );
}
