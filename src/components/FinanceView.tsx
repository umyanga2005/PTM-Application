import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Download,
  Eye,
  EyeOff,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Split,
  Trash2,
  TrendingUp,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  formatCompactLKR,
  formatDateShort,
  formatDateTime,
  formatLKR,
  todayISO,
} from '../lib/formatters';
import type {
  Advance,
  EncryptedBackup,
  EncryptedBackupCadence,
  EncryptedBackupScheduleConfig,
  Project,
  WorkDeskData,
} from '../types/workdesk';

interface FinanceViewProps {
  data: WorkDeskData;
  invoicePaidMap: Map<string, number>;
  advanceAllocatedMap: Map<string, number>;
  openExpenseSignal: number;
  backupScheduleConfig: EncryptedBackupScheduleConfig;
  onUpdateBackupScheduleConfig: (patch: Partial<EncryptedBackupScheduleConfig>) => void;
  onCreateEncryptedBackup: (opts: {
    passphrase: string;
    label?: string;
    backupType?: 'auto' | 'manual';
  }) => Promise<void>;
  onExportEncryptedBackupFile: (passphrase: string, label?: string) => Promise<void>;
  onRestoreFromEncryptedBackup: (source: EncryptedBackup | File, passphrase: string) => Promise<void>;
  onDeleteEncryptedBackup: (backup: EncryptedBackup) => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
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

type FinanceTab = 'payments' | 'advances' | 'expenses' | 'analytics' | 'backup';
type AnalyticsRange = '6m' | '12m' | 'all';

const EXPENSE_CATEGORIES = [
  'Internet',
  'Hosting',
  'Software subscription',
  'Transportation',
  'Hardware & Tools',
  'Operations',
];

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const dt = new Date(y, m - 1, 1);
  return dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

export const FinanceView: React.FC<FinanceViewProps> = ({
  data,
  invoicePaidMap,
  advanceAllocatedMap,
  openExpenseSignal,
  backupScheduleConfig,
  onUpdateBackupScheduleConfig,
  onCreateEncryptedBackup,
  onExportEncryptedBackupFile,
  onRestoreFromEncryptedBackup,
  onDeleteEncryptedBackup,
  onNotify,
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

  // Analytics state
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRange>('6m');
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);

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

  // Plain JSON restore confirmation
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Encrypted backup state
  const [schedCadence, setSchedCadence] = useState<EncryptedBackupCadence>(
    backupScheduleConfig.cadence
  );
  const [schedPassphrase, setSchedPassphrase] = useState(backupScheduleConfig.localPassphrase);
  const [showSchedPass, setShowSchedPass] = useState(false);

  const [manualEncPass, setManualEncPass] = useState(backupScheduleConfig.localPassphrase || '');
  const [manualEncLabel, setManualEncLabel] = useState('');
  const [showManualPass, setShowManualPass] = useState(false);
  const [creatingCloudEnc, setCreatingCloudEnc] = useState(false);
  const [exportingEncFile, setExportingEncFile] = useState(false);

  const encFileInputRef = useRef<HTMLInputElement>(null);
  const [decryptTarget, setDecryptTarget] = useState<{
    kind: 'cloud' | 'file';
    backup?: EncryptedBackup;
    file?: File;
    title: string;
  } | null>(null);
  const [decryptPassphrase, setDecryptPassphrase] = useState('');
  const [decrypting, setDecrypting] = useState(false);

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

  // Monthly Financial Analytics Aggregation
  const monthlySeries = useMemo(() => {
    const buckets = new Map<
      string,
      { month: string; invoiced: number; income: number; expenses: number; profit: number }
    >();

    const ensureBucket = (ym: string) => {
      if (!buckets.has(ym)) {
        buckets.set(ym, { month: ym, invoiced: 0, income: 0, expenses: 0, profit: 0 });
      }
      return buckets.get(ym)!;
    };

    const now = new Date();
    const trailingCount = analyticsRange === '6m' ? 6 : analyticsRange === '12m' ? 12 : 0;
    if (trailingCount > 0) {
      for (let i = trailingCount - 1; i >= 0; i -= 1) {
        const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        ensureBucket(ym);
      }
    }

    const cutoffMonth =
      trailingCount > 0
        ? Array.from(buckets.keys()).sort()[0]
        : '0000-00';

    for (const inv of data.invoices) {
      if (inv.status === 'draft' || inv.status === 'void') continue;
      const ym = (inv.issue_date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym) || ym < cutoffMonth) continue;
      ensureBucket(ym).invoiced += Number(inv.total_amount || 0);
    }

    for (const pay of data.payments) {
      const ym = (pay.payment_date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym) || ym < cutoffMonth) continue;
      ensureBucket(ym).income += Number(pay.amount || 0);
    }

    for (const adv of data.advances) {
      const ym = (adv.received_date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym) || ym < cutoffMonth) continue;
      ensureBucket(ym).income += Number(adv.total_amount || 0);
    }

    for (const exp of data.expenses) {
      const ym = (exp.expense_date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym) || ym < cutoffMonth) continue;
      ensureBucket(ym).expenses += Number(exp.amount || 0);
    }

    const sorted = Array.from(buckets.values()).sort((a, b) => a.month.localeCompare(b.month));
    sorted.forEach((row) => {
      row.profit = row.income - row.expenses;
    });
    return sorted;
  }, [data.invoices, data.payments, data.advances, data.expenses, analyticsRange]);

  const analyticsSummary = useMemo(() => {
    const invoiced = monthlySeries.reduce((s, r) => s + r.invoiced, 0);
    const income = monthlySeries.reduce((s, r) => s + r.income, 0);
    const expenses = monthlySeries.reduce((s, r) => s + r.expenses, 0);
    const profit = income - expenses;
    const collectionPct = invoiced > 0 ? Math.min(999, Math.round((income / invoiced) * 100)) : 0;
    return { invoiced, income, expenses, profit, collectionPct };
  }, [monthlySeries]);

  const expenseBreakdown = useMemo(() => {
    const totals = new Map<string, number>();
    let grand = 0;
    for (const e of data.expenses) {
      const amt = Number(e.amount || 0);
      totals.set(e.category || 'Operations', (totals.get(e.category || 'Operations') || 0) + amt);
      grand += amt;
    }
    return Array.from(totals.entries())
      .map(([category, amount]) => ({
        category,
        amount,
        pct: grand > 0 ? Math.round((amount / grand) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [data.expenses]);

  const activeAnalyticsMonth = useMemo(() => {
    if (monthlySeries.length === 0) return null;
    if (hoveredMonth) {
      const found = monthlySeries.find((m) => m.month === hoveredMonth);
      if (found) return found;
    }
    return monthlySeries[monthlySeries.length - 1];
  }, [monthlySeries, hoveredMonth]);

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

  const handleSaveSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (schedCadence !== 'off' && schedPassphrase.trim().length < 6) {
      onNotify('error', 'Scheduled backups require a local passphrase of at least 6 characters.');
      return;
    }
    onUpdateBackupScheduleConfig({
      cadence: schedCadence,
      localPassphrase: schedPassphrase,
    });
    onNotify(
      'success',
      schedCadence === 'off'
        ? 'Automatic encrypted backups paused'
        : `Scheduled ${schedCadence} AES-256-GCM backups enabled on this device`
    );
  };

  const handleCreateCloudEncrypted = async () => {
    if (manualEncPass.trim().length < 6) {
      onNotify('error', 'Enter a passphrase of at least 6 characters.');
      return;
    }
    setCreatingCloudEnc(true);
    try {
      await onCreateEncryptedBackup({
        passphrase: manualEncPass,
        label: manualEncLabel.trim() || undefined,
        backupType: 'manual',
      });
      setManualEncLabel('');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to encrypt snapshot');
    } finally {
      setCreatingCloudEnc(false);
    }
  };

  const handleExportEncryptedFile = async () => {
    if (manualEncPass.trim().length < 6) {
      onNotify('error', 'Enter a passphrase of at least 6 characters.');
      return;
    }
    setExportingEncFile(true);
    try {
      await onExportEncryptedBackupFile(manualEncPass, manualEncLabel.trim() || undefined);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to export encrypted file');
    } finally {
      setExportingEncFile(false);
    }
  };

  const handleDecryptAndRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decryptTarget) return;
    setDecrypting(true);
    try {
      const source = decryptTarget.kind === 'cloud' ? decryptTarget.backup! : decryptTarget.file!;
      await onRestoreFromEncryptedBackup(source, decryptPassphrase);
      setDecryptTarget(null);
      setDecryptPassphrase('');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Decryption failed');
    } finally {
      setDecrypting(false);
    }
  };

  // Chart scaling helpers
  const maxBarValue = useMemo(() => {
    let m = 1000;
    for (const r of monthlySeries) {
      m = Math.max(m, r.invoiced, r.income, r.expenses, Math.abs(r.profit));
    }
    return m;
  }, [monthlySeries]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Finance, Analytics & Backups
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          LKR cash flow, advance allocations, monthly profit charts, and AES-256-GCM encrypted restore points.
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
            ['analytics', 'Monthly Analytics'],
            ['backup', 'Encrypted Backups'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition whitespace-nowrap ${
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

      {/* Tab 4: Monthly Profit, Expenses & Income Analytics */}
      {tab === 'analytics' && (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
            <div>
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-amber-600" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Monthly Income, Expenses & Net Profit
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Inspect billed vs. collected LKR cash flow and operating expenses across months.
              </p>
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950">
              {(
                [
                  ['6m', '6 Months'],
                  ['12m', '12 Months'],
                  ['all', 'All Time'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setAnalyticsRange(key);
                    setHoveredMonth(null);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                    analyticsRange === key
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Range Summary Cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Period Income</p>
              <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatLKR(analyticsSummary.income)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Period Expenses
              </p>
              <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {formatLKR(analyticsSummary.expenses)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Net Cash Profit
              </p>
              <p
                className={`mt-1.5 font-mono text-lg font-bold tabular-nums ${
                  analyticsSummary.profit >= 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatLKR(analyticsSummary.profit)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Collection Ratio
              </p>
              <p className="mt-1.5 font-mono text-lg font-bold tabular-nums text-sky-600 dark:text-sky-400">
                {analyticsSummary.collectionPct}%
              </p>
            </div>
          </div>

          {/* Interactive SVG Chart + Active Month Breakdown */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-sky-500" /> Invoiced
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" /> Income
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-rose-500" /> Expenses
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-4 bg-amber-500" /> Net Profit
                  </span>
                </div>
                {activeAnalyticsMonth && (
                  <div className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                    <strong className="font-semibold">{formatMonthLabel(activeAnalyticsMonth.month)}:</strong>{' '}
                    Profit{' '}
                    <span
                      className={
                        activeAnalyticsMonth.profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
                      }
                    >
                      {formatCompactLKR(activeAnalyticsMonth.profit)}
                    </span>
                  </div>
                )}
              </div>

              {monthlySeries.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500">
                  No financial activity recorded for this range yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  {(() => {
                    const width = Math.max(560, monthlySeries.length * 64);
                    const height = 240;
                    const padTop = 18;
                    const padBottom = 34;
                    const padLeft = 10;
                    const padRight = 10;
                    const plotH = height - padTop - padBottom;
                    const colW = (width - padLeft - padRight) / monthlySeries.length;
                    const zeroY = padTop + plotH;

                    const profitPoints = monthlySeries
                      .map((row, idx) => {
                        const cx = padLeft + idx * colW + colW / 2;
                        const norm = Math.max(0, row.profit) / maxBarValue;
                        const cy = zeroY - norm * plotH;
                        return `${cx},${cy}`;
                      })
                      .join(' ');

                    return (
                      <svg
                        viewBox={`0 0 ${width} ${height}`}
                        className="h-60 w-full min-w-[520px] select-none"
                        role="img"
                        aria-label="Monthly Financial Analytics Chart"
                      >
                        {[0.25, 0.5, 0.75, 1].map((t) => {
                          const y = zeroY - t * plotH;
                          return (
                            <line
                              key={t}
                              x1={padLeft}
                              y1={y}
                              x2={width - padRight}
                              y2={y}
                              stroke="currentColor"
                              className="text-slate-200 dark:text-slate-800"
                              strokeDasharray="3 3"
                            />
                          );
                        })}
                        <line
                          x1={padLeft}
                          y1={zeroY}
                          x2={width - padRight}
                          y2={zeroY}
                          stroke="currentColor"
                          className="text-slate-300 dark:text-slate-700"
                        />

                        {monthlySeries.map((row, idx) => {
                          const gx = padLeft + idx * colW;
                          const isActive = activeAnalyticsMonth?.month === row.month;
                          const barW = Math.min(13, Math.max(6, (colW - 18) / 3));
                          const groupW = barW * 3 + 4;
                          const startX = gx + (colW - groupW) / 2;

                          const invH = (row.invoiced / maxBarValue) * plotH;
                          const incH = (row.income / maxBarValue) * plotH;
                          const expH = (row.expenses / maxBarValue) * plotH;

                          return (
                            <g
                              key={row.month}
                              onMouseEnter={() => setHoveredMonth(row.month)}
                              onClick={() => setHoveredMonth(row.month)}
                              className="cursor-pointer"
                            >
                              <rect
                                x={gx + 2}
                                y={padTop - 4}
                                width={colW - 4}
                                height={plotH + 8}
                                rx={6}
                                fill="currentColor"
                                className={
                                  isActive
                                    ? 'text-slate-100/90 dark:text-slate-800/50'
                                    : 'text-transparent'
                                }
                              />
                              <rect
                                x={startX}
                                y={zeroY - invH}
                                width={barW}
                                height={Math.max(2, invH)}
                                rx={2}
                                fill="#0284C7"
                              />
                              <rect
                                x={startX + barW + 2}
                                y={zeroY - incH}
                                width={barW}
                                height={Math.max(2, incH)}
                                rx={2}
                                fill="#10B981"
                              />
                              <rect
                                x={startX + (barW + 2) * 2}
                                y={zeroY - expH}
                                width={barW}
                                height={Math.max(2, expH)}
                                rx={2}
                                fill="#F43F5E"
                              />
                              <text
                                x={gx + colW / 2}
                                y={height - 10}
                                textAnchor="middle"
                                fontSize="10"
                                fill="currentColor"
                                className={
                                  isActive
                                    ? 'font-semibold text-slate-900 dark:text-slate-100'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {formatMonthLabel(row.month)}
                              </text>
                            </g>
                          );
                        })}

                        {monthlySeries.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#F59E0B"
                            strokeWidth="2.2"
                            points={profitPoints}
                          />
                        )}
                        {monthlySeries.map((row, idx) => {
                          const cx = padLeft + idx * colW + colW / 2;
                          const norm = Math.max(0, row.profit) / maxBarValue;
                          const cy = zeroY - norm * plotH;
                          return (
                            <circle
                              key={`pt-${row.month}`}
                              cx={cx}
                              cy={cy}
                              r={activeAnalyticsMonth?.month === row.month ? 4.5 : 3}
                              fill="#F59E0B"
                            />
                          );
                        })}
                      </svg>
                    );
                  })()}
                </div>
              )}

              {activeAnalyticsMonth && (
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs sm:grid-cols-4 dark:border-slate-800">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">
                      {formatMonthLabel(activeAnalyticsMonth.month)} Invoiced
                    </span>
                    <p className="mt-0.5 font-mono font-semibold tabular-nums text-sky-600 dark:text-sky-400">
                      {formatLKR(activeAnalyticsMonth.invoiced)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Cash Income</span>
                    <p className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {formatLKR(activeAnalyticsMonth.income)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Expenses</span>
                    <p className="mt-0.5 font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                      {formatLKR(activeAnalyticsMonth.expenses)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Net Profit</span>
                    <p
                      className={`mt-0.5 font-mono font-semibold tabular-nums ${
                        activeAnalyticsMonth.profit >= 0
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatLKR(activeAnalyticsMonth.profit)}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Expense Category Breakdown */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Expenses by Category
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Cumulative spend distribution across operating categories.
              </p>

              {expenseBreakdown.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">
                  No expenses logged yet.
                </p>
              ) : (
                <div className="mt-4 space-y-3.5">
                  {expenseBreakdown.map((item) => (
                    <div key={item.category}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {item.category}
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {formatCompactLKR(item.amount)} ({item.pct}%)
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-rose-500"
                          style={{ width: `${Math.max(4, item.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: Encrypted Scheduled Backups, Cloud Restore Points & JSON/CSV */}
      {tab === 'backup' && (
        <div className="space-y-6">
          {/* Scheduled & Manual AES-256-GCM Backups */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Schedule Config Card */}
            <form
              onSubmit={handleSaveSchedule}
              className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-amber-600" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Automatic Scheduled Backups
                </h3>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Automatically encrypts your 12-table workspace locally with{' '}
                <strong className="font-semibold">AES-256-GCM + PBKDF2</strong> and stores up to 10
                rolling cloud restore points in Firestore. Your passphrase never leaves this device.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Schedule Cadence
                  </label>
                  <select
                    value={schedCadence}
                    onChange={(e) => setSchedCadence(e.target.value as EncryptedBackupCadence)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="off">Off (Manual Only)</option>
                    <option value="daily">Daily (Every 24 Hours)</option>
                    <option value="weekly">Weekly (Every 7 Days)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Local Encryption Passphrase
                  </label>
                  <div className="relative">
                    <input
                      type={showSchedPass ? 'text' : 'password'}
                      value={schedPassphrase}
                      onChange={(e) => setSchedPassphrase(e.target.value)}
                      placeholder="Min 6 characters"
                      autoComplete="off"
                      className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-3 pr-9 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSchedPass((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showSchedPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {backupScheduleConfig.lastAutoBackupAt
                    ? `Last auto: ${formatDateTime(backupScheduleConfig.lastAutoBackupAt)}`
                    : 'No auto snapshot created on this device yet'}
                </span>
                <button
                  type="submit"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-600 dark:hover:bg-amber-700 whitespace-nowrap"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Save Schedule</span>
                </button>
              </div>
            </form>

            {/* Manual Encrypted Restore Point & .ddenc Export */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Encrypted Restore Point & .ddenc Export
                </h3>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Create an on-demand encrypted restore point in Firebase or download an offline{' '}
                <span className="font-mono">.ddenc</span> encrypted archive protected by SHA-256 checksums.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Restore Point Label (Optional)
                  </label>
                  <input
                    type="text"
                    value={manualEncLabel}
                    onChange={(e) => setManualEncLabel(e.target.value)}
                    placeholder={`Before release (${todayISO()})`}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Encryption Passphrase
                  </label>
                  <div className="relative">
                    <input
                      type={showManualPass ? 'text' : 'password'}
                      value={manualEncPass}
                      onChange={(e) => setManualEncPass(e.target.value)}
                      placeholder="Min 6 characters"
                      autoComplete="off"
                      className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-3 pr-9 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowManualPass((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showManualPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <input
                ref={encFileInputRef}
                type="file"
                accept=".ddenc,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setDecryptPassphrase(manualEncPass || '');
                    setDecryptTarget({
                      kind: 'file',
                      file,
                      title: `Restore from ${file.name}`,
                    });
                  }
                  e.target.value = '';
                }}
              />

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  disabled={creatingCloudEnc}
                  onClick={() => void handleCreateCloudEncrypted()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>{creatingCloudEnc ? 'Encrypting...' : 'Save Cloud Restore Point'}</span>
                </button>

                <button
                  type="button"
                  disabled={exportingEncFile}
                  onClick={() => void handleExportEncryptedFile()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exportingEncFile ? 'Exporting...' : 'Export .ddenc'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => encFileInputRef.current?.click()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  <span>Restore .ddenc</span>
                </button>
              </div>
            </div>
          </div>

          {/* Cloud Encrypted Restore Points List */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Cloud Encrypted Restore Points ({data.encryptedBackups.length})
              </h3>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                AES-256-GCM · Client-Side Zero-Knowledge
              </span>
            </div>

            {data.encryptedBackups.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No encrypted cloud restore points saved yet. Create a manual snapshot or enable Daily/Weekly scheduling above.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.encryptedBackups.map((bk) => (
                  <div
                    key={bk.id}
                    className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {bk.label}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold uppercase text-emerald-700 dark:text-emerald-400">
                          {bk.backup_type}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">{bk.record_count} records</span>
                        <span aria-hidden="true"> · </span>
                        <span>{formatDateTime(bk.created_at)}</span>
                        {bk.checksum && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono">SHA {bk.checksum.slice(0, 8)}</span>
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setDecryptPassphrase(manualEncPass || schedPassphrase || '');
                          setDecryptTarget({
                            kind: 'cloud',
                            backup: bk,
                            title: `Decrypt & Restore "${bk.label}"`,
                          });
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 whitespace-nowrap"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        <span>Decrypt & Restore</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteEncryptedBackup(bk)}
                        title="Delete restore point"
                        className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-slate-200 px-2.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Plain JSON & CSV Sync Row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Export Plain JSON Snapshot
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Download a readable JSON backup of all tasks, time entries, quotations, invoices,
                payments, advances, expenses, and audit logs.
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
                Restore Plain JSON Backup
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Select a Dragon DevDesk JSON backup file to restore missing records into your
                Firebase workspace.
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
                <span>Choose JSON File</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Imported CSV History
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Upsert all 27 tasks, 5 Dragon Group projects, invoice DG-2026-0001, and 80 audit
                entries into Firebase without duplicates.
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

      {/* Decrypt & Restore Modal */}
      {decryptTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              {decryptTarget.title}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Enter your AES-256-GCM passphrase to decrypt, verify the SHA-256 checksum, and restore
              missing records into Firebase.
            </p>
            <form onSubmit={(e) => void handleDecryptAndRestore(e)} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Backup Passphrase
                </label>
                <input
                  type="password"
                  required
                  value={decryptPassphrase}
                  onChange={(e) => setDecryptPassphrase(e.target.value)}
                  placeholder="Enter passphrase"
                  autoFocus
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDecryptTarget(null);
                    setDecryptPassphrase('');
                  }}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={decrypting}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {decrypting ? 'Decrypting...' : 'Decrypt & Restore'}
                </button>
              </div>
            </form>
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

      {/* Restore Confirmation Dialog (Plain JSON) */}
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

