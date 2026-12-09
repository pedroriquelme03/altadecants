import ExcelJS from 'exceljs';
import { AppError } from '../lib/db';
import { isValidCpf, maskCpf, onlyDigits } from '@alta/shared';

export const MAX_ROWS = 50_000;

export interface ParsedSheet {
  name: string;
  headers: string[];
  headerRow: number;
  rows: { row: number; values: Record<string, string> }[];
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    // Hora pura no Excel vira 30/12/1899 + horário: devolve só HH:MM.
    if (value.getUTCFullYear() < 1900) return value.toISOString().slice(11, 16);
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if ('result' in value || 'formula' in value || 'sharedFormula' in value) {
      // Fórmula sem valor calculado salvo no arquivo: trata como célula vazia.
      return cellText(((value as { result?: unknown }).result ?? null) as ExcelJS.CellValue);
    }
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return String(value.text);
    if ('error' in value) return '';
  }
  return String(value).trim();
}

/** Lê o .xlsx em memória. A primeira linha com ao menos duas colunas preenchidas é o cabeçalho. */
export async function parseWorkbook(buffer: Buffer): Promise<ParsedSheet[]> {
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new AppError(400, 'INVALID_FILE', 'O arquivo enviado não é um Excel .xlsx válido.');
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new AppError(400, 'INVALID_FILE', 'Não foi possível ler a planilha. Confirme se o arquivo é .xlsx e não está protegido por senha.');
  }

  const sheets: ParsedSheet[] = [];
  workbook.eachSheet((sheet) => {
    let headers: string[] | null = null;
    let headerRow = 0;
    const rows: ParsedSheet['rows'] = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: string[] = [];
      for (let col = 1; col <= sheet.columnCount; col += 1) {
        cells.push(cellText(row.getCell(col).value));
      }
      if (!headers) {
        if (cells.filter(Boolean).length >= 2) {
          const seen = new Map<string, number>();
          headers = cells.map((cell, index) => {
            const base = cell || `Coluna ${index + 1}`;
            const count = (seen.get(base) ?? 0) + 1;
            seen.set(base, count);
            return count > 1 ? `${base} (${count})` : base;
          });
          headerRow = rowNumber;
        }
        return;
      }
      if (!cells.some(Boolean)) return;
      const values: Record<string, string> = {};
      headers.forEach((header, index) => {
        if (cells[index]) values[header] = cells[index]!;
      });
      rows.push({ row: rowNumber, values });
    });
    if (headers) {
      sheets.push({ name: sheet.name, headers, headerRow, rows });
    }
  });

  if (!sheets.length) {
    throw new AppError(400, 'EMPTY_FILE', 'Nenhuma aba com cabeçalho foi encontrada na planilha.');
  }
  const total = sheets.reduce((sum, s) => sum + s.rows.length, 0);
  if (total > MAX_ROWS) {
    throw new AppError(400, 'TOO_MANY_ROWS', `A planilha excede o limite de ${MAX_ROWS} linhas.`);
  }
  return sheets;
}

/** Amostra exibida na pré-visualização nunca traz CPF completo. */
export function maskSampleValue(value: string): string {
  const digits = onlyDigits(value);
  return digits.length === 11 && isValidCpf(digits) ? maskCpf(digits) : value;
}

export function sheetsSummary(sheets: ParsedSheet[]) {
  return sheets.map((sheet) => ({
    name: sheet.name,
    headers: sheet.headers,
    header_row: sheet.headerRow,
    row_count: sheet.rows.length,
    sample: sheet.rows.slice(0, 10).map((r) => Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, maskSampleValue(v)]))),
  }));
}
