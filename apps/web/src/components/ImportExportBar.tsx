'use client';

import { useState } from 'react';
import { Button } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function toCsv(headers: string[], rows: Array<Record<string, unknown>>) {
  const escape = (value: unknown) => {
    const text =
      value === null || value === undefined
        ? ''
        : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : JSON.stringify(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers.map(escape).join(','), ...rows.map((row) => headers.map((header) => escape(row[header])).join(','))].join(
    '\n',
  );
}

async function filePayload(file: File) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return { fileName: file.name, format: 'xlsx', contentBase64: btoa(binary) };
  }
  return { fileName: file.name, format: 'csv', content: await file.text() };
}

export function ImportExportBar({
  exportPath,
  importPath,
  exportName,
  extraImport,
  onImported,
}: {
  exportPath: string;
  importPath: string;
  exportName: string;
  extraImport?: Record<string, string>;
  onImported?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setMessage(null);
          void api<{ csv?: string; headers?: string[]; rows?: Array<Record<string, unknown>> }>(exportPath)
            .then((data) => {
              const csv = data.csv ?? toCsv(data.headers ?? [], data.rows ?? []);
              downloadCsv(exportName, csv);
            })
            .catch((error: unknown) => setMessage(describeError(error)))
            .finally(() => setBusy(false));
        }}
      >
        Export CSV / Excel
      </Button>
      <label className="inline-flex h-9 cursor-pointer items-center rounded-md border border-border-strong px-3 text-sm font-semibold">
        Import CSV / Excel
        <input
          type="file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setBusy(true);
            setMessage(null);
            void filePayload(file)
              .then((payload) => api(importPath, { method: 'POST', body: { ...payload, ...extraImport } }))
              .then(() => {
                setMessage('Import finished.');
                onImported?.();
              })
              .catch((error: unknown) => setMessage(describeError(error)))
              .finally(() => setBusy(false));
          }}
        />
      </label>
      {message ? <span className="text-sm text-text-muted">{message}</span> : null}
    </div>
  );
}
