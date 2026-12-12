import { GAME_CONTENT_LIMITS, type GameContentColumn, type GameContentRow, type GameContentTable } from '@openpixo/contracts';

export function blankRow(columns: GameContentColumn[]): GameContentRow {
  return Object.fromEntries(columns.map(column => [column.key,
    column.type === 'boolean' ? false : column.type === 'number' ? (column.min ?? 0) : (column.options?.[0] ?? '')]));
}

// Keep invalid cells editable. In particular, clearing a numeric cell must never silently write zero.
export function cellValue(column: GameContentColumn, text: string): string | number | boolean {
  if (column.type === 'number' && text.trim() && Number.isFinite(Number(text))) return Number(text);
  if (column.type === 'boolean' && /^(true|false|1|0)$/i.test(text)) return /^(true|1)$/i.test(text);
  return text;
}

/** Paste a rectangle atomically. Never truncate overflow or treat cells as formulas. */
export function pasteCells(table: GameContentTable, startRow: number, startColumn: number, text: string): GameContentRow[] | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  if (startRow + lines.length > GAME_CONTENT_LIMITS.rows) return null;
  const rows = table.rows.slice();
  for (const [offset, line] of lines.entries()) {
    const cells = line.split('\t');
    if (startColumn + cells.length > table.columns.length) return null;
    const index = startRow + offset;
    const row = { ...(rows[index] ?? blankRow(table.columns)) };
    for (const [dx, text] of cells.entries()) {
      const column = table.columns[startColumn + dx]!;
      if (text.length > GAME_CONTENT_LIMITS.text) return null;
      row[column.key] = cellValue(column, text);
    }
    rows[index] = row;
  }
  return rows;
}
