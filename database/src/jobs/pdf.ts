import type { PrintableDocument } from './documents';

/**
 * Small dependency-free PDF writer (A4, Helvetica). Characters outside Latin-1 print as "?",
 * so amounts use the ISO currency code.
 */
const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 48;

function clean(text: string): string {
  return text
    .replace(/₹/g, 'INR ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/\t/g, '  ')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
}

function escapePdf(text: string): string {
  return clean(text).replace(/([\\()])/g, '\\$1');
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.replace(/\r/g, '').split('\n')) {
    let line = '';
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      while (word.length > width) {
        if (line) out.push(line);
        out.push(word.slice(0, width));
        word = word.slice(width);
        line = '';
      }
      if (line && line.length + 1 + word.length > width) {
        out.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    out.push(line);
  }
  return out;
}

export function renderPdf(doc: PrintableDocument, footer?: string): Buffer {
  const pages: string[][] = [[]];
  let y = PAGE_H - MARGIN;
  const page = () => pages[pages.length - 1] as string[];
  const need = (height: number) => {
    if (y - height < MARGIN) {
      pages.push([]);
      y = PAGE_H - MARGIN;
    }
  };
  const text = (x: number, value: string, size = 10, bold = false) => {
    page().push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${escapePdf(value)}) Tj ET`);
  };
  const block = (value: string, size = 10, bold = false) => {
    for (const line of wrap(value, Math.floor((PAGE_W - 2 * MARGIN) / (size * 0.52)))) {
      need(size + 4);
      y -= size + 4;
      text(MARGIN, line, size, bold);
    }
  };

  block(doc.heading, 18, true);
  block(`${doc.number}   ${doc.date}`, 10);
  y -= 8;
  block(doc.title, 13, true);
  block(`From: ${doc.from}`);
  block(`To: ${doc.to}`);
  for (const [label, value] of doc.facts) block(`${label}: ${value}`);

  if (doc.lines.length > 0) {
    y -= 12;
    const row = (cells: string[], bold: boolean) => {
      const wrapped = wrap(cells[0] ?? '', 42);
      need(wrapped.length * 13 + 4);
      y -= 14;
      [MARGIN, 290, 340, 420, 465].forEach((x, i) =>
        text(x, i === 0 ? (wrapped[0] ?? '') : (cells[i] ?? ''), 9, bold),
      );
      for (const extra of wrapped.slice(1)) {
        y -= 12;
        text(MARGIN, extra, 9, bold);
      }
    };
    row(['Description', 'Qty', 'Rate', 'Tax', `Amount (${doc.currency})`], true);
    for (const line of doc.lines)
      row([line.description, line.quantity, line.unitPrice, line.tax, line.total], false);
  }
  if (doc.totals.length > 0) {
    y -= 10;
    for (const [label, value] of doc.totals) {
      need(16);
      y -= 15;
      text(320, label, 10, label === 'Total');
      text(440, `${doc.currency} ${value}`, 10, label === 'Total');
    }
  }
  for (const section of doc.sections) {
    y -= 12;
    need(40);
    block(section.heading, 11, true);
    block(section.body);
  }
  if (footer) {
    y -= 16;
    block(footer, 8);
  }

  // Objects: 1 catalog, 2 pages, 3-4 fonts, then (page, content) pairs.
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  pages.forEach((ops, i) => {
    const stream = ops.join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    );
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
