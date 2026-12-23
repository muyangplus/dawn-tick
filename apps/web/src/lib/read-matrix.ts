import { parseCsv } from '@dawn-tick/core';

/** 日期格式的单元格：exceljs 按 UTC 给出，只有时刻的落在 1899 年。 */
function dateCellText(value: Date): string {
  const [date = '', clock = ''] = value.toISOString().split('T');
  const time = clock.slice(0, 5);
  if (value.getUTCFullYear() < 1901) return time;
  return time === '00:00' ? date : `${date} ${time}`;
}

/** Excel 的二维矩阵要靠 exceljs 读；CSV / TXT 直接按文本切。 */
export async function readMatrix(file: File): Promise<string[][]> {
  if (file.name.toLowerCase().endsWith('.xlsx')) {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const sheet = workbook.worksheets[0];
    if (sheet === undefined) return [];
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => values.push(cell.value instanceof Date ? dateCellText(cell.value) : (cell.text ?? String(cell.value ?? ''))));
      rows.push(values);
    });
    return rows;
  }
  return parseCsv(await file.text());
}
