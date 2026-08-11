'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import type { Broadcast } from '@/types';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { BarChart3, Download, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { getBroadcastStatus } from '@/lib/broadcast-status';

type ReportRow = Pick<
  Broadcast,
  | 'id'
  | 'name'
  | 'template_name'
  | 'status'
  | 'total_recipients'
  | 'sent_count'
  | 'delivered_count'
  | 'read_count'
  | 'failed_count'
  | 'created_at'
>;

function escapeCsv(value: string | number): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function buildCsvRows(broadcasts: ReportRow[]): string {
  const header = [
    'Name',
    'Template',
    'Status',
    'Recipients',
    'Sent',
    'Delivered',
    'Read',
    'Failed',
    'Created',
  ];
  const lines = broadcasts.map((b) =>
    [
      escapeCsv(b.name),
      escapeCsv(b.template_name),
      escapeCsv(b.status),
      b.total_recipients,
      b.sent_count,
      b.delivered_count,
      b.read_count,
      b.failed_count,
      escapeCsv(new Date(b.created_at).toISOString()),
    ].join(','),
  );
  return [header.join(','), ...lines].join('\r\n');
}

function downloadBlob(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportCsv(broadcasts: ReportRow[]) {
  downloadBlob(buildCsvRows(broadcasts), `broadcast-reports-${dateStamp()}.csv`, 'text/csv;charset=utf-8');
}

function exportExcel(broadcasts: ReportRow[]) {
  // UTF-8 BOM helps Excel open CSV with special characters correctly.
  const bom = '\uFEFF';
  downloadBlob(
    bom + buildCsvRows(broadcasts),
    `broadcast-reports-${dateStamp()}.xls`,
    'application/vnd.ms-excel;charset=utf-8',
  );
}

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

function exportPdf(broadcasts: ReportRow[]) {
  const rows = broadcasts
    .map(
      (b) => `
      <tr>
        <td>${escapeHtml(b.name)}</td>
        <td>${escapeHtml(b.template_name)}</td>
        <td>${escapeHtml(b.status)}</td>
        <td class="num">${b.total_recipients}</td>
        <td class="num">${b.sent_count}</td>
        <td class="num">${b.delivered_count}</td>
        <td class="num">${b.read_count}</td>
        <td class="num">${b.failed_count}</td>
        <td>${escapeHtml(new Date(b.created_at).toLocaleString())}</td>
      </tr>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Broadcast Reports</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; color: #0f172a; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    p.meta { color: #64748b; font-size: 12px; margin: 0 0 20px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; }
    td.num { text-align: right; font-variant-numeric: tabular-nums; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>Broadcast Reports</h1>
  <p class="meta">Generated ${escapeHtml(new Date().toLocaleString())} · ${broadcasts.length} broadcast(s)</p>
  <table>
    <thead>
      <tr>
        <th>Name</th><th>Template</th><th>Status</th><th>Recipients</th>
        <th>Sent</th><th>Delivered</th><th>Read</th><th>Failed</th><th>Created</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`;

  const win = window.open('', '_blank');
  if (!win) {
    toast.error('Popup blocked — allow popups for this site to export PDF.');
    return;
  }
  win.document.write(html);
  win.document.close();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default function ReportsPage() {
  const router = useRouter();
  const [broadcasts, setBroadcasts] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  useEffect(() => {
    async function fetchReports() {
      setLoading(true);
      setError(null);
      try {
        const supabase = createClient();
        let query = supabase
          .from('broadcasts')
          .select(
            'id, name, template_name, status, total_recipients, sent_count, delivered_count, read_count, failed_count, created_at',
          )
          .order('created_at', { ascending: false })
          .limit(500);

        if (dateFrom) {
          query = query.gte('created_at', new Date(dateFrom).toISOString());
        }
        if (dateTo) {
          const end = new Date(dateTo);
          end.setHours(23, 59, 59, 999);
          query = query.lte('created_at', end.toISOString());
        }

        const { data, error: fetchError } = await query;

        if (fetchError) throw fetchError;
        setBroadcasts(data ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load reports');
      } finally {
        setLoading(false);
      }
    }
    void fetchReports();
  }, [dateFrom, dateTo]);

  const hasData = broadcasts.length > 0;
  const summary = useMemo(
    () => ({
      sent: broadcasts.reduce((s, b) => s + b.sent_count, 0),
      delivered: broadcasts.reduce((s, b) => s + b.delivered_count, 0),
      read: broadcasts.reduce((s, b) => s + b.read_count, 0),
      failed: broadcasts.reduce((s, b) => s + b.failed_count, 0),
    }),
    [broadcasts],
  );

  if (loading && broadcasts.length === 0 && !error) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-red-400">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Reports</h1>
          <p className="mt-1 text-sm text-slate-400">
            Recent broadcast performance with delivery counts. Export for offline analysis.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:items-end">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-8 rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-200"
              aria-label="From date"
            />
            <span className="text-xs text-slate-500">to</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-8 rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-200"
              aria-label="To date"
            />
            {(dateFrom || dateTo) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-slate-400"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                }}
              >
                Clear
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!hasData}
            onClick={() => exportCsv(broadcasts)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <Download className="h-4 w-4" />
            CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!hasData}
            onClick={() => exportExcel(broadcasts)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Excel
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!hasData}
            onClick={() => exportPdf(broadcasts)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <FileText className="h-4 w-4" />
            PDF
          </Button>
          </div>
        </div>
      </div>

      {hasData && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Total sent', value: summary.sent },
            { label: 'Delivered', value: summary.delivered },
            { label: 'Read', value: summary.read },
            { label: 'Failed', value: summary.failed },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-slate-800 bg-slate-900 p-4"
            >
              <p className="text-xs text-slate-500">{item.label}</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-white">
                {item.value.toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}

      {broadcasts.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900">
          <BarChart3 className="mb-3 h-10 w-10 text-slate-600" />
          <p className="text-sm font-medium text-white">No broadcast data yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Send a broadcast to see delivery reports here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
          <Table>
            <TableHeader>
              <TableRow className="border-slate-800 hover:bg-transparent">
                <TableHead className="text-slate-400">Name</TableHead>
                <TableHead className="hidden text-slate-400 md:table-cell">Template</TableHead>
                <TableHead className="text-right text-slate-400">Recipients</TableHead>
                <TableHead className="text-right text-slate-400">Sent</TableHead>
                <TableHead className="hidden text-right text-slate-400 sm:table-cell">Delivered</TableHead>
                <TableHead className="hidden text-right text-slate-400 sm:table-cell">Read</TableHead>
                <TableHead className="hidden text-right text-slate-400 lg:table-cell">Failed</TableHead>
                <TableHead className="text-slate-400">Status</TableHead>
                <TableHead className="hidden text-slate-400 md:table-cell">Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {broadcasts.map((broadcast) => {
                const status = getBroadcastStatus(broadcast.status);
                return (
                  <TableRow
                    key={broadcast.id}
                    className="cursor-pointer border-slate-800 hover:bg-slate-800/50"
                    onClick={() => router.push(`/broadcasts/${broadcast.id}`)}
                  >
                    <TableCell className="font-medium text-white">{broadcast.name}</TableCell>
                    <TableCell className="hidden text-slate-300 md:table-cell">
                      {broadcast.template_name}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-slate-300">
                      {broadcast.total_recipients}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-slate-300">
                      {broadcast.sent_count}
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums text-slate-300 sm:table-cell">
                      {broadcast.delivered_count}
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums text-slate-300 sm:table-cell">
                      {broadcast.read_count}
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums text-slate-300 lg:table-cell">
                      {broadcast.failed_count}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${status.classes}`}
                      >
                        {status.label}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-slate-400 md:table-cell">
                      {new Date(broadcast.created_at).toLocaleDateString()}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
