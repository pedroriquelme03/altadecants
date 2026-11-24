export type CsvValue = string | number | boolean | null | undefined;

/** Célula entre aspas, com aspas internas duplicadas. */
function csvCell(value: CsvValue) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

/** Gera CSV no formato que o Excel em português abre direto: ponto e vírgula e BOM UTF-8. */
export function toCsv(headers: string[], rows: CsvValue[][]) {
  return `﻿${[headers, ...rows].map((line) => line.map(csvCell).join(';')).join('\n')}`;
}

/** Baixa um arquivo CSV no navegador. */
export function downloadCsv(fileName: string, headers: string[], rows: CsvValue[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
