import { inflateRawSync } from 'node:zlib';

export interface ParsedSheet {
  headers: string[];
  rows: Array<Record<string, string>>;
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const candidate of candidates) {
    let count = 0;
    let inQuotes = false;
    for (const char of firstLine) {
      if (char === '"') inQuotes = !inQuotes;
      else if (!inQuotes && char === candidate) count += 1;
    }
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

export function parseCsv(input: string): ParsedSheet {
  const text = input.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(text);
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        records.push(row);
      }
      row = [];
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      records.push(row);
    }
  }
  return recordsToSheet(records);
}

function recordsToSheet(records: string[][]): ParsedSheet {
  const headerRow = records[0];
  if (!headerRow) {
    return { headers: [], rows: [] };
  }
  const headers = headerRow.map((header) => header.trim());
  const rows: Array<Record<string, string>> = [];
  for (const record of records.slice(1)) {
    const row: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((header, index) => {
      if (!header) return;
      const value = (record[index] ?? '').trim();
      if (value !== '') hasValue = true;
      row[header] = value;
    });
    if (hasValue) {
      rows.push(row);
    }
  }
  return { headers, rows };
}

// ---------------------------------------------------------------------------
// Minimal XLSX reader (Office Open XML zip container) built on node:zlib.
// Supports shared strings, inline strings, numbers, booleans and the first
// worksheet. No external dependencies.
// ---------------------------------------------------------------------------

/** Total decompressed bytes one workbook may produce (zip bomb guard). */
export const MAX_XLSX_INFLATED_BYTES = 40 * 1024 * 1024;
const MAX_XLSX_ENTRIES = 2000;
/** Excel's own column limit (XFD). */
const MAX_XLSX_COLUMNS = 16_384;
const MAX_XLSX_CELLS = 2_000_000;

interface ZipEntry {
  name: string;
  compression: number;
  compressedSize: number;
  localHeaderOffset: number;
}

function readZipEntries(buffer: Buffer): ZipEntry[] {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error('Invalid XLSX file: zip directory not found');
  }
  const entryCount = buffer.readUInt16LE(eocd + 10);
  if (entryCount > MAX_XLSX_ENTRIES) {
    throw new Error('Invalid XLSX file: too many zip entries');
  }
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Invalid XLSX file: corrupt zip directory');
    }
    const compression = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    entries.push({ name, compression, compressedSize, localHeaderOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readZipFile(buffer: Buffer, entry: ZipEntry, budget: number): Buffer {
  const tooLarge = () => new Error('XLSX file is too large when decompressed');
  if (budget <= 0) throw tooLarge();
  const offset = entry.localHeaderOffset;
  if (buffer.readUInt32LE(offset) !== 0x04034b50) {
    throw new Error('Invalid XLSX file: corrupt local header');
  }
  const nameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  const start = offset + 30 + nameLength + extraLength;
  const data = buffer.subarray(start, start + entry.compressedSize);
  if (entry.compression === 0) {
    if (data.length > budget) throw tooLarge();
    return Buffer.from(data);
  }
  if (entry.compression === 8) {
    try {
      return inflateRawSync(data, { maxOutputLength: budget });
    } catch (error) {
      if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
      throw error;
    }
  }
  throw new Error('Unsupported XLSX compression method');
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  for (const siMatch of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const inner = siMatch[1] ?? '';
    const parts: string[] = [];
    for (const tMatch of inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
      parts.push(decodeXmlEntities(tMatch[1] ?? ''));
    }
    strings.push(parts.join(''));
  }
  return strings;
}

function columnIndexFromRef(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let index = 0;
  for (const char of letters) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

function parseSheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  let totalCells = 0;
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    const rowXml = rowMatch[1] ?? '';
    let autoIndex = 0;
    for (const cellMatch of rowXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1] ?? '';
      const inner = cellMatch[2] ?? '';
      const refMatch = /\br="([A-Z]+\d+)"/i.exec(attrs);
      const columnIndex = refMatch ? columnIndexFromRef(refMatch[1] ?? '') : autoIndex;
      if (columnIndex >= MAX_XLSX_COLUMNS) throw new Error('Invalid XLSX file: column out of range');
      autoIndex = columnIndex + 1;
      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const type = typeMatch?.[1] ?? 'n';
      let value: string;
      if (type === 'inlineStr') {
        const parts: string[] = [];
        for (const tMatch of inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
          parts.push(decodeXmlEntities(tMatch[1] ?? ''));
        }
        value = parts.join('');
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const raw = vMatch?.[1] ?? '';
        if (type === 's') {
          value = sharedStrings[Number(raw)] ?? '';
        } else if (type === 'b') {
          value = raw === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = decodeXmlEntities(raw);
        }
      }
      cells[columnIndex] = value.trim();
    }
    totalCells += cells.length;
    if (totalCells > MAX_XLSX_CELLS) throw new Error('XLSX file has too many cells');
    for (let i = 0; i < cells.length; i += 1) {
      if (cells[i] === undefined) cells[i] = '';
    }
    if (cells.some((cell) => cell.trim() !== '')) {
      rows.push(cells);
    }
  }
  return rows;
}

export function parseXlsx(buffer: Buffer): ParsedSheet {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Invalid XLSX file');
  }
  const entries = readZipEntries(buffer);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  let budget = MAX_XLSX_INFLATED_BYTES;
  const readText = (name: string): string | undefined => {
    const entry = byName.get(name);
    if (!entry) return undefined;
    const data = readZipFile(buffer, entry, budget);
    budget -= data.length;
    return data.toString('utf8');
  };

  const sharedStrings = parseSharedStrings(readText('xl/sharedStrings.xml'));

  let sheetPath: string | undefined;
  const workbookXml = readText('xl/workbook.xml');
  const relsXml = readText('xl/_rels/workbook.xml.rels');
  if (workbookXml && relsXml) {
    const firstSheetId = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbookXml)?.[1];
    if (firstSheetId) {
      const relRegex = new RegExp(`<Relationship\\b[^>]*Id="${firstSheetId}"[^>]*Target="([^"]+)"`);
      const target = relRegex.exec(relsXml)?.[1] ?? /<Relationship\b[^>]*Target="([^"]+)"[^>]*Id="([^"]+)"/.exec(relsXml)?.[0];
      if (target && /Target="([^"]+)"/.test(relsXml)) {
        const resolved = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\.\//, '')}`;
        if (byName.has(resolved)) sheetPath = resolved;
      }
    }
  }
  if (!sheetPath) {
    sheetPath = entries.find((entry) => /^xl\/worksheets\/sheet\d+\.xml$/.test(entry.name))?.name;
  }
  if (!sheetPath) {
    throw new Error('Invalid XLSX file: no worksheet found');
  }
  const sheetXml = readText(sheetPath) ?? '';
  const records = parseSheetXml(sheetXml, sharedStrings);
  return recordsToSheet(records);
}

export function toCsv(headers: string[], rows: Array<Record<string, string | number | null | undefined>>): string {
  const escape = (value: string | number | null | undefined): string => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers.map(escape).join(',')];
  for (const row of rows) {
    lines.push(headers.map((header) => escape(row[header])).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
