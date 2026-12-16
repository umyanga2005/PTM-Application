import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  Plus,
  RefreshCw,
  Split,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatCompactLKR, formatDateShort, formatLKR, todayISO } from '../lib/formatters';
import type { Advance, Project, WorkDeskData } from '../types/workdesk';

interface FinanceViewProps {
  data: WorkDeskData;
  invoicePaidMap: Map<string, number>;
  advanceAllocatedMap: Map<string, number>;
  openExpenseSignal: number;
  onRecordPayment: (input: {
    invoice_id: string;
    amount: number;
    payment_date: string;
    method: string;
    reference: string;
    notes: string;
  }) => Promise<void>;
  onRecordAdvance: (input: {
    client_name: string;
    project_id: string | null;
    total_amount: number;
    received_date: string;
    reference: string;
    notes: string;
  }) => Promise<void>;
  onAllocateAdvance: (
    advance: Advance,
    allocations: { invoice_id: string; amount: number }[]
  ) => Promise<void>;
  onCreateExpense: (input: {
    description: string;
    category: string;
    amount: number;
    expense_date: string;
    project_id: string | null;
    notes: string;
  }) => Promise<void>;
  onDeleteExpense: (expense: WorkDeskData['expenses'][number]) => Promise<void>;
  onExportBackup: () => Promise<void>;
  onRestoreBackup: (file: File) => Promise<void>;
  onImportCSV: () => Promise<void>;
}

type FinanceTab = 'payments' | 'advances' | 'expenses' | 'backup';

const EXPENSE_CATEGORIES = [
  'Internet',
  'Hosting',
  'Software subscription',
  'Transportation',
  'Hardware & Tools',
  'Operations',
];

export const FinanceView: React.FC<FinanceViewProps> = ({
  data,
  invoicePaidMap,
  advanceAllocatedMap,
  openExpenseSignal,
  onRecordAdvance,
  onAllocateAdvance,
  onCreateExpense,
  onDeleteExpense,
  onExportBackup,
  onRestoreBackup,
  onImportCSV,
}) => {
  const [tab, setTab] = useState<FinanceTab>('payments');
  const [importingCsv, setImportingCsv] = useState(false);

  // Advance form
  const [advModalOpen, setAdvModalOpen] = useState(false);
  const [advClient, setAdvClient] = useState('');
  const [advProjectId, setAdvProjectId] = useState<string | null>(null);
  const [advAmount, setAdvAmount] = useState('');
  const [advDate, setAdvDate] = useState(todayISO());
  const [advRef, setAdvRef] = useState('');
  const [advNotes, setAdvNotes] = useState('');

  // Split allocation modal
  const [allocatingAdvance, setAllocatingAdvance] = useState<Advance | null>(null);
  const [allocInputs, setAllocInputs] = useState<Record<string, string>>({});

  // Expense form
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expDesc, setExpDesc] = useState('');
  const [expCategory, setExpCategory] = useState('Internet');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(todayISO());
  const [expProjectId, setExpProjectId] = useState<string | null>(null);
  const [expNotes, setExpNotes] = useState('');

  // Restore confirmation
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const lastExpSignalRef = useRef(0);
  if (openExpenseSignal !== lastExpSignalRef.current) {
    lastExpSignalRef.current = openExpenseSignal;
    if (openExpenseSignal > 0) {
      setTab('expenses');
      setExpModalOpen(true);
    }
  }

  const projectMap = useMemo(() => {
    const m = new Map<string, Project>();
    data.projects.forEach((p) => m.set(p.id, p));
    return m;
  }, [data.projects]);

  const invoiceMap = useMemo(() => {
    const m = new Map<string, WorkDeskData['invoices'][number]>();
    data.invoices.forEach((i) => m.set(i.id, i));
    return m;
  }, [data.invoices]);

  const metrics = useMemo(() => {
    const issued = data.invoices.filter((i) => i.status !== 'draft' && i.status !== 'void');
    const totalInvoiced = issued.reduce((s, i) => s + Number(i.total_amount), 0);
    const allocatedOnIssued = issued.reduce(
      (s, i) => s + (invoicePaidMap.get(i.id) || 0),
      0
    );
    const outstanding = Math.max(0, totalInvoiced - allocatedOnIssued);
    const directReceived = data.payments.reduce((s, p) => s + Number(p.amount), 0);
    const advancesReceived = data.advances.reduce((s, a) => s + Number(a.total_amount), 0);
    const advancesAllocated = data.advances.reduce(
      (s, a) => s + (advanceAllocatedMap.get(a.id) || 0),
      0
    );
    const availableAdvances = Math.max(0, advancesReceived - advancesAllocated);
    const totalReceived = directReceived + advancesReceived;
    const totalExpenses = data.expenses.reduce((s, e) => s + Number(e.amount), 0);
    const netCashFlow = totalReceived - totalExpenses;

    return {
      totalInvoiced,
      totalReceived,
      outstanding,
      availableAdvances,
      totalExpenses,
      netCashFlow,
    };
  }, [data, invoicePaidMap, advanceAllocatedMap]);

  const openInvoices = useMemo(() => {
    return data.invoices.filter((inv) => {
      if (inv.status === 'draft' || inv.status === 'void') return false;
      const paid = invoicePaidMap.get(inv.id) || 0;
      return inv.total_amount - paid > 0.01;
    });
  }, [data.invoices, invoicePaidMap]);

  const submitAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(advAmount);
    if (!advClient.trim() || amt <= 0) return;
    await onRecordAdvance({
      client_name: advClient.trim(),
      project_id: advProjectId,
      total_amount: amt,
      received_date: advDate,
      reference: advRef.trim(),
      notes: advNotes.trim(),
    });
    setAdvModalOpen(false);
    setAdvClient('');
    setAdvAmount('');
    setAdvRef('');
    setAdvNotes('');
  };

  const openAllocateModal = (adv: Advance) => {
    setAllocatingAdvance(adv);
    setAllocInputs({});
  };

  const submitAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocatingAdvance) return;
    const entries = Object.entries(allocInputs)
      .map(([invoice_id, val]) => ({ invoice_id, amount: Number(val || 0) }))
      .filter((x) => x.amount > 0);
    if (entries.length === 0) return;
    await onAllocateAdvance(allocatingAdvance, entries);
    setAllocatingAdvance(null);
  };

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!expDesc.trim() || amt < 0) return;
    await onCreateExpense({
      description: expDesc.trim(),
      category: expCategory,
      amount: amt,
      expense_date: expDate,
      project_id: expProjectId,
      notes: expNotes.trim(),
    });
    setExpModalOpen(false);
    setExpDesc('');
    setExpAmount('');
    setExpNotes('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Finance, Payments & Backup
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          LKR cash flow, advance allocations across invoices, expenses, and database backups.
        </p>
      </div>

      {/* 6 Financial Indicators */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ['Total Invoiced', formatCompactLKR(metrics.totalInvoiced), 'text-slate-900 dark:text-slate-100'],
          ['Cash Received', formatCompactLKR(metrics.totalReceived), 'text-emerald-600 dark:text-emerald-400'],
          ['Outstanding', formatCompactLKR(metrics.outstanding), 'text-amber-600 dark:text-amber-400'],
          ['Available Advances', formatCompactLKR(metrics.availableAdvances), 'text-slate-900 dark:text-slate-100'],
          ['Total Expenses', formatCompactLKR(metrics.totalExpenses), 'text-slate-900 dark:text-slate-100'],
          [
            'Net Cash Flow',
            formatCompactLKR(metrics.netCashFlow),
            metrics.netCashFlow >= 0
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-red-600 dark:text-red-400',
          ],
        ].map(([label, val, cls]) => (
          <div
            key={label}
            className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</p>
            <p className={`mt-1.5 font-mono text-base font-bold tabular-nums ${cls}`}>{val}</p>
          </div>
        ))}
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
        {(
          [
            ['payments', 'Invoice Payments'],
            ['advances', 'Advances & Allocation'],
            ['expenses', 'Expenses'],
            ['backup', 'Database Backup & Restore'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === key
                ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Payments */}
      {tab === 'payments' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Recorded Invoice Payments ({data.payments.length})
            </h2>
          </div>

          {data.payments.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No direct invoice payments recorded yet. Record payments from the Invoices module.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.payments.map((p) => {
                const inv = invoiceMap.get(p.invoice_id);
                return (
                  <div key={p.id} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {inv ? `${inv.invoice_number} · ${inv.client_name}` : 'Invoice Payment'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {formatDateShort(p.payment_date)} · {p.method}
                        {p.reference ? ` · Ref: ${p.reference}` : ''}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {formatLKR(p.amount)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Advances & Split Allocation */}
      {tab === 'advances' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Client Advance Receipts
            </h2>
            <button
              type="button"
              onClick={() => setAdvModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <Plus className="h-4 w-4" />
              <span>Record Advance</span>
            </button>
          </div>

          {data.advances.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              No advance payments recorded yet.
            </div>
          ) : (
            <div className="space-y-3">
              {data.advances.map((adv) => {
                const used = advanceAllocatedMap.get(adv.id) || 0;
                const remaining = Math.max(0, adv.total_amount - used);
                const proj = adv.project_id ? projectMap.get(adv.project_id) : null;
                return (
                  <div
                    key={adv.id}
                    className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {adv.client_name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Received {formatDateShort(adv.received_date)}
                        {proj ? ` · ${proj.name}` : ''}
                        {adv.reference ? ` · Ref: ${adv.reference}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatLKR(adv.total_amount)}
                        </p>
                        <p className="font-mono text-xs tabular-nums text-amber-600 dark:text-amber-400">
                          Available: {formatLKR(remaining)}
                        </p>
                      </div>

                      {remaining > 0.01 && (
                        <button
                          type="button"
                          onClick={() => openAllocateModal(adv)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                        >
                          <Split className="h-3.5 w-3.5" />
                          <span>Allocate</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Expenses */}
      {tab === 'expenses' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Recorded Expenses ({data.expenses.length})
            </h2>
            <button
              type="button"
              onClick={() => setExpModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <Plus className="h-4 w-4" />
              <span>Add Expense</span>
            </button>
          </div>

          {data.expenses.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              No expenses recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-5 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {data.expenses.map((exp) => {
                const proj = exp.project_id ? projectMap.get(exp.project_id) : null;
                return (
                  <div key={exp.id} className="flex items-center justify-between gap-4 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {exp.description}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {exp.category} · {formatDateShort(exp.expense_date)}
                        {proj ? ` · ${proj.name}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatLKR(exp.amount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void onDeleteExpense(exp)}
                        className="rounded-lg p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Database Backup, Restore & CSV History */}
      {tab === 'backup' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Export Database Snapshot
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Download a complete JSON backup of your tasks, projects, invoices, payments,
                advances, expenses, and audit logs for safekeeping on your PC or external drive.
              </p>
              <button
                type="button"
                onClick={() => void onExportBackup()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950"
              >
                <Download className="h-4 w-4" />
                <span>Download Backup (.json)</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Restore from Backup
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Select a Dragon DevDesk JSON backup file to restore records into your Firebase
                workspace. Confirmation is required before applying changes.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  if (file) setPendingRestoreFile(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Upload className="h-4 w-4" />
                <span>Choose Backup File</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Imported CSV History
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Upsert all 27 tasks, 5 Dragon Group projects, invoice DG-2026-0001, and 80 audit
                entries into Firebase without duplicates (updates changed statuses automatically).
              </p>
              <button
                type="button"
                disabled={importingCsv}
                onClick={async () => {
                  setImportingCsv(true);
                  try {
                    await onImportCSV();
                  } finally {
                    setImportingCsv(false);
                  }
                }}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-4 w-4 ${importingCsv ? 'animate-spin' : ''}`} />
                <span>{importingCsv ? 'Syncing CSV...' : 'Sync CSV History'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Record Advance Modal */}
      {advModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Record Client Advance
              </h2>
              <button
                type="button"
                onClick={() => setAdvModalOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void submitAdvance(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Client Name
                </label>
                <input
                  type="text"
                  required
                  value={advClient}
                  onChange={(e) => setAdvClient(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Amount (LKR)
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="0.01"
                    value={advAmount}
                    onChange={(e) => setAdvAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Date Received
                  </label>
                  <input
                    type="date"
                    value={advDate}
                    onChange={(e) => setAdvDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Project (Optional)
                </label>
                <select
                  value={advProjectId || ''}
                  onChange={(e) => setAdvProjectId(e.target.value || null)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">General</option>
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Reference / Notes
                </label>
                <input
                  type="text"
                  value={advRef}
                  onChange={(e) => setAdvRef(e.target.value)}
                  placeholder="Receipt or transfer ref"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdvModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white"
                >
                  Save Advance
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Split Advance Allocation Modal */}
      {allocatingAdvance && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  Allocate Advance · {allocatingAdvance.client_name}
                </h2>
                <p className="font-mono text-xs text-amber-600 dark:text-amber-400">
                  Available:{' '}
                  {formatLKR(
                    allocatingAdvance.total_amount -
                      (advanceAllocatedMap.get(allocatingAdvance.id) || 0)
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAllocatingAdvance(null)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void submitAllocation(e)} className="space-y-4">
              {openInvoices.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No issued invoices with an outstanding balance.
                </p>
              ) : (
                <div className="max-h-64 space-y-2.5 overflow-y-auto pr-1">
                  {openInvoices.map((inv) => {
                    const paid = invoicePaidMap.get(inv.id) || 0;
                    const out = Math.max(0, inv.total_amount - paid);
                    return (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                      >
                        <div>
                          <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {inv.invoice_number} · {inv.client_name}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            Outstanding: {formatLKR(out)}
                          </p>
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={out}
                          step="0.01"
                          placeholder="0.00"
                          value={allocInputs[inv.id] || ''}
                          onChange={(e) =>
                            setAllocInputs((prev) => ({ ...prev, [inv.id]: e.target.value }))
                          }
                          className="w-32 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAllocatingAdvance(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={openInvoices.length === 0}
                  className="rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Apply Allocation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Expense Modal */}
      {expModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Log Expense
              </h2>
              <button
                type="button"
                onClick={() => setExpModalOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void submitExpense(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <input
                  type="text"
                  required
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="e.g., Fiber Internet"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Category
                  </label>
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Amount (LKR)
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    step="0.01"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Date
                  </label>
                  <input
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Project (Optional)
                  </label>
                  <select
                    value={expProjectId || ''}
                    onChange={(e) => setExpProjectId(e.target.value || null)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="">General</option>
                    {data.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Notes
                </label>
                <input
                  type="text"
                  value={expNotes}
                  onChange={(e) => setExpNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExpModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white"
                >
                  Save Expense
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Restore Confirmation Dialog */}
      {pendingRestoreFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Confirm Database Restore
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Restoring from <strong>{pendingRestoreFile.name}</strong> will import missing records
              into your Firebase workspace. Make sure you have exported a current backup first.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRestoreFile(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = pendingRestoreFile;
                  setPendingRestoreFile(null);
                  void onRestoreBackup(f);
                }}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Confirm Restore
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
