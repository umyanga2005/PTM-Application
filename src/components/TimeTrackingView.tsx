import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Clock,
  Edit3,
  FileSpreadsheet,
  FileText,
  Pause,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatDateShort,
  formatDurationHMS,
  formatDurationHours,
  formatLKR,
  todayISO,
} from '../lib/formatters';
import type { InvoiceInput, QuotationInput, TimeEntryInput } from '../hooks/useWorkDeskStore';
import type { ActiveTimerState, Invoice, Project, Task, TimeEntry } from '../types/workdesk';

interface TimeTrackingViewProps {
  timeEntries: TimeEntry[];
  projects: Project[];
  tasks: Task[];
  invoices: Invoice[];
  activeTimer: ActiveTimerState;
  activeTimerSeconds: number;
  onStartTimer: (opts?: {
    project_id?: string | null;
    task_id?: string | null;
    description?: string;
    hourly_rate?: number;
    billable?: boolean;
  }) => void;
  onPauseTimer: () => void;
  onResumeTimer: () => void;
  onDiscardTimer: () => void;
  onUpdateActiveTimerMeta: (
    patch: Partial<
      Pick<ActiveTimerState, 'project_id' | 'task_id' | 'description' | 'hourly_rate' | 'billable'>
    >
  ) => void;
  onStopAndSaveTimer: (overrideDescription?: string) => Promise<void>;
  onCreateTimeEntry: (input: TimeEntryInput) => Promise<void>;
  onUpdateTimeEntry: (id: string, patch: Partial<TimeEntryInput>) => Promise<void>;
  onDeleteTimeEntry: (entry: TimeEntry) => Promise<void>;
  onCreateInvoiceFromHours: (input: InvoiceInput) => Promise<void>;
  onCreateQuotationFromHours: (input: QuotationInput) => Promise<void>;
  onNavigateToInvoices: () => void;
  onNavigateToQuotes: () => void;
}

export const TimeTrackingView: React.FC<TimeTrackingViewProps> = ({
  timeEntries,
  projects,
  tasks,
  invoices,
  activeTimer,
  activeTimerSeconds,
  onStartTimer,
  onPauseTimer,
  onResumeTimer,
  onDiscardTimer,
  onUpdateActiveTimerMeta,
  onStopAndSaveTimer,
  onCreateTimeEntry,
  onUpdateTimeEntry,
  onDeleteTimeEntry,
  onCreateInvoiceFromHours,
  onCreateQuotationFromHours,
  onNavigateToInvoices,
  onNavigateToQuotes,
}) => {
  // New timer launcher state when idle
  const [draftProjectId, setDraftProjectId] = useState<string>('');
  const [draftTaskId, setDraftTaskId] = useState<string>('');
  const [draftDescription, setDraftDescription] = useState<string>('');
  const [draftRate, setDraftRate] = useState<string>('2500');
  const [draftBillable, setDraftBillable] = useState<boolean>(true);

  // Filters & multi-select billing
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [billingFilter, setBillingFilter] = useState<'all' | 'billable_unbilled' | 'billed' | 'non_billable'>('all');
  const [selectedEntryIds, setSelectedEntryIds] = useState<string[]>([]);

  // Manual / edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [formProjectId, setFormProjectId] = useState<string>('');
  const [formTaskId, setFormTaskId] = useState<string>('');
  const [formDescription, setFormDescription] = useState<string>('');
  const [formDate, setFormDate] = useState<string>(todayISO());
  const [formHours, setFormHours] = useState<string>('1');
  const [formMinutes, setFormMinutes] = useState<string>('0');
  const [formRate, setFormRate] = useState<string>('2500');
  const [formBillable, setFormBillable] = useState<boolean>(true);
  const [saving, setSaving] = useState(false);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const invoiceMap = useMemo(() => new Map(invoices.map((i) => [i.id, i])), [invoices]);

  const timerActive = activeTimer.running || activeTimerSeconds > 0;
  const currentMonthPrefix = todayISO().slice(0, 7);

  const stats = useMemo(() => {
    let totalSec = 0;
    let monthSec = 0;
    let unbilledAmount = 0;
    let unbilledSec = 0;

    for (const e of timeEntries) {
      totalSec += e.duration_seconds;
      if (e.entry_date.startsWith(currentMonthPrefix)) {
        monthSec += e.duration_seconds;
      }
      if (e.billable && !e.billed_invoice_id) {
        unbilledSec += e.duration_seconds;
        unbilledAmount += (e.duration_seconds / 3600) * Number(e.hourly_rate || 0);
      }
    }
    return { totalSec, monthSec, unbilledAmount, unbilledSec };
  }, [timeEntries, currentMonthPrefix]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return timeEntries.filter((e) => {
      if (projectFilter !== 'all' && (e.project_id || '') !== projectFilter) return false;
      if (billingFilter === 'billable_unbilled' && (!e.billable || Boolean(e.billed_invoice_id))) {
        return false;
      }
      if (billingFilter === 'billed' && !e.billed_invoice_id) return false;
      if (billingFilter === 'non_billable' && e.billable) return false;
      if (q) {
        const pName = e.project_id ? projectMap.get(e.project_id)?.name || '' : '';
        const tName = e.task_id ? taskMap.get(e.task_id)?.title || '' : '';
        if (!`${e.description} ${pName} ${tName}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [timeEntries, search, projectFilter, billingFilter, projectMap, taskMap]);

  const selectedEntries = useMemo(
    () =>
      timeEntries.filter(
        (e) => selectedEntryIds.includes(e.id) && e.billable && !e.billed_invoice_id
      ),
    [timeEntries, selectedEntryIds]
  );

  const selectedBillingSummary = useMemo(() => {
    let sec = 0;
    let total = 0;
    for (const e of selectedEntries) {
      sec += e.duration_seconds;
      total += (e.duration_seconds / 3600) * Number(e.hourly_rate || 0);
    }
    return { sec, total };
  }, [selectedEntries]);

  const openManualModal = () => {
    setEditingEntry(null);
    setFormProjectId(projects[0]?.id || '');
    setFormTaskId('');
    setFormDescription('');
    setFormDate(todayISO());
    setFormHours('1');
    setFormMinutes('30');
    setFormRate('2500');
    setFormBillable(true);
    setModalOpen(true);
  };

  const openEditModal = (entry: TimeEntry) => {
    setEditingEntry(entry);
    const hrs = Math.floor(entry.duration_seconds / 3600);
    const mins = Math.floor((entry.duration_seconds % 3600) / 60);
    setFormProjectId(entry.project_id || '');
    setFormTaskId(entry.task_id || '');
    setFormDescription(entry.description);
    setFormDate(entry.entry_date || todayISO());
    setFormHours(String(hrs));
    setFormMinutes(String(mins));
    setFormRate(String(entry.hourly_rate || 0));
    setFormBillable(entry.billable);
    setModalOpen(true);
  };

  const saveManualEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const h = Math.max(0, Number(formHours || 0));
    const m = Math.max(0, Number(formMinutes || 0));
    const durationSeconds = Math.max(60, Math.round(h * 3600 + m * 60));
    setSaving(true);
    try {
      const payload: TimeEntryInput = {
        project_id: formProjectId || null,
        task_id: formTaskId || null,
        description: formDescription.trim() || 'Manual work session',
        entry_date: formDate,
        duration_seconds: durationSeconds,
        hourly_rate: Math.max(0, Number(formRate || 0)),
        billable: formBillable,
      };
      if (editingEntry) {
        await onUpdateTimeEntry(editingEntry.id, payload);
      } else {
        await onCreateTimeEntry(payload);
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleStartNewTimer = () => {
    const linkedTask = draftTaskId ? taskMap.get(draftTaskId) : null;
    onStartTimer({
      project_id: draftProjectId || linkedTask?.project_id || null,
      task_id: draftTaskId || null,
      description: draftDescription.trim() || (linkedTask ? linkedTask.title : ''),
      hourly_rate: Math.max(0, Number(draftRate || 0)),
      billable: draftBillable,
    });
  };

  const toggleSelectEntry = (entry: TimeEntry) => {
    if (!entry.billable || entry.billed_invoice_id) return;
    setSelectedEntryIds((prev) =>
      prev.includes(entry.id) ? prev.filter((x) => x !== entry.id) : [...prev, entry.id]
    );
  };

  const convertSelectedToDocument = async (kind: 'invoice' | 'quote') => {
    if (selectedEntries.length === 0) return;
    const firstProjId = selectedEntries.find((e) => e.project_id)?.project_id || null;
    const proj = firstProjId ? projectMap.get(firstProjId) : null;
    const clientName = proj?.client_name || proj?.name || 'Client';

    const items = selectedEntries.map((e) => {
      const hours = Number((e.duration_seconds / 3600).toFixed(2));
      return {
        task_id: e.task_id || null,
        description: `${e.description} (${formatDateShort(e.entry_date)})`,
        quantity: Math.max(0.01, hours),
        unit_price: Number(e.hourly_rate || 0),
      };
    });

    const today = todayISO();
    const d = new Date();
    d.setDate(d.getDate() + 14);
    const plus14 = d.toISOString().slice(0, 10);

    if (kind === 'invoice') {
      await onCreateInvoiceFromHours({
        project_id: firstProjId,
        client_name: clientName,
        client_email: '',
        issue_date: today,
        due_date: plus14,
        discount_amount: 0,
        tax_amount: 0,
        notes: `Billed ${selectedEntries.length} tracked time session(s).`,
        status: 'draft',
        items,
        time_entry_ids: selectedEntries.map((e) => e.id),
      });
      setSelectedEntryIds([]);
      onNavigateToInvoices();
    } else {
      await onCreateQuotationFromHours({
        project_id: firstProjId,
        client_name: clientName,
        client_email: '',
        issue_date: today,
        valid_until: plus14,
        discount_amount: 0,
        tax_amount: 0,
        notes: `Estimated from ${selectedEntries.length} tracked time session(s).`,
        status: 'draft',
        items,
      });
      setSelectedEntryIds([]);
      onNavigateToQuotes();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Time Tracking
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Track live working hours per project and task with optional hourly LKR billing.
          </p>
        </div>

        <button
          type="button"
          onClick={openManualModal}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Log Time Manually</span>
        </button>
      </div>

      {/* KPI Summary Row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Logged</p>
          <p className="mt-2 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {formatDurationHours(stats.totalSec)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">This Month</p>
          <p className="mt-2 font-mono text-xl font-bold tabular-nums text-sky-600 dark:text-sky-400">
            {formatDurationHours(stats.monthSec)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unbilled Hours</p>
          <p className="mt-2 font-mono text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {formatDurationHours(stats.unbilledSec)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unbilled Value</p>
          <p className="mt-2 font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatLKR(stats.unbilledAmount)}
          </p>
        </div>
      </div>

      {/* Live Stopwatch Console */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-amber-400 dark:bg-slate-800">
              <Clock className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {activeTimer.running
                  ? 'Live Stopwatch Running'
                  : timerActive
                    ? 'Stopwatch Paused'
                    : 'Start New Work Session'}
              </p>
              <p className="font-mono text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
                {formatDurationHMS(timerActive ? activeTimerSeconds : 0)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!timerActive ? (
              <button
                type="button"
                onClick={handleStartNewTimer}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
              >
                <Play className="h-4 w-4" />
                <span>Start Timer</span>
              </button>
            ) : (
              <>
                {activeTimer.running ? (
                  <button
                    type="button"
                    onClick={onPauseTimer}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Pause className="h-4 w-4" />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onResumeTimer}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
                  >
                    <Play className="h-4 w-4" />
                    <span>Resume</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void onStopAndSaveTimer()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <Square className="h-4 w-4" />
                  <span>Stop & Save</span>
                </button>

                <button
                  type="button"
                  onClick={onDiscardTimer}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-600 dark:border-slate-700 dark:text-slate-300 whitespace-nowrap"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Discard</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              What are you working on?
            </label>
            <input
              type="text"
              value={timerActive ? activeTimer.description : draftDescription}
              onChange={(e) => {
                if (timerActive) {
                  onUpdateActiveTimerMeta({ description: e.target.value });
                } else {
                  setDraftDescription(e.target.value);
                }
              }}
              placeholder="e.g., API auth fix, Invoice PDF refinements..."
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Project
            </label>
            <select
              value={timerActive ? activeTimer.project_id || '' : draftProjectId}
              onChange={(e) => {
                const val = e.target.value || null;
                if (timerActive) {
                  onUpdateActiveTimerMeta({ project_id: val });
                } else {
                  setDraftProjectId(e.target.value);
                }
              }}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">General</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Task (Optional)
            </label>
            <select
              value={timerActive ? activeTimer.task_id || '' : draftTaskId}
              onChange={(e) => {
                const val = e.target.value || null;
                if (timerActive) {
                  onUpdateActiveTimerMeta({ task_id: val });
                } else {
                  setDraftTaskId(e.target.value);
                }
              }}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">No linked task</option>
              {tasks
                .filter((t) => !t.is_archived)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Rate (LKR/hr)
              </label>
              <input
                type="number"
                min={0}
                step="50"
                value={timerActive ? activeTimer.hourly_rate : draftRate}
                onChange={(e) => {
                  if (timerActive) {
                    onUpdateActiveTimerMeta({ hourly_rate: Math.max(0, Number(e.target.value || 0)) });
                  } else {
                    setDraftRate(e.target.value);
                  }
                }}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex items-end pb-1">
              <label className="flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={timerActive ? activeTimer.billable : draftBillable}
                  onChange={(e) => {
                    if (timerActive) {
                      onUpdateActiveTimerMeta({ billable: e.target.checked });
                    } else {
                      setDraftBillable(e.target.checked);
                    }
                  }}
                  className="h-3.5 w-3.5 accent-amber-600"
                />
                <span>Billable</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Filters & Bill Selected Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search session notes, project..."
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="all">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={billingFilter}
            onChange={(e) =>
              setBillingFilter(
                e.target.value as 'all' | 'billable_unbilled' | 'billed' | 'non_billable'
              )
            }
            className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="all">All Entries</option>
            <option value="billable_unbilled">Billable · Unbilled</option>
            <option value="billed">Already Invoiced</option>
            <option value="non_billable">Non-Billable</option>
          </select>
        </div>

        {selectedEntries.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 lg:border-t-0 lg:pt-0 dark:border-slate-800">
            <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
              {selectedEntries.length} selected · {formatDurationHours(selectedBillingSummary.sec)} ·{' '}
              {formatLKR(selectedBillingSummary.total)}
            </span>
            <button
              type="button"
              onClick={() => void convertSelectedToDocument('quote')}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-sky-300 px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-300 dark:hover:bg-sky-950/30 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Quote Hours</span>
            </button>
            <button
              type="button"
              onClick={() => void convertSelectedToDocument('invoice')}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Invoice Hours</span>
            </button>
          </div>
        )}
      </div>

      {/* Time Entries Table */}
      {filteredEntries.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <Clock className="mx-auto h-9 w-9 text-slate-400" />
          <p className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            No time entries yet
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Start the live stopwatch above or log hours manually to track time and LKR billables.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <th className="w-10 px-4 py-3">
                  <CheckSquare className="h-4 w-4 text-slate-400" />
                </th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Session / Task</th>
                <th className="px-4 py-3 font-semibold">Duration</th>
                <th className="px-4 py-3 text-right font-semibold">Rate & Value</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredEntries.map((entry) => {
                const proj = entry.project_id ? projectMap.get(entry.project_id) : null;
                const task = entry.task_id ? taskMap.get(entry.task_id) : null;
                const billedInv = entry.billed_invoice_id
                  ? invoiceMap.get(entry.billed_invoice_id)
                  : null;
                const hrs = entry.duration_seconds / 3600;
                const amount = entry.billable ? hrs * Number(entry.hourly_rate || 0) : 0;
                const selectable = entry.billable && !entry.billed_invoice_id;
                const checked = selectedEntryIds.includes(entry.id);

                return (
                  <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        disabled={!selectable}
                        checked={checked}
                        onChange={() => toggleSelectEntry(entry)}
                        className="h-4 w-4 accent-amber-600 disabled:opacity-30"
                      />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {formatDateShort(entry.entry_date)}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {entry.description}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {proj ? proj.name : 'General'}
                        {task ? ` · ${task.title}` : ''}
                        {billedInv
                          ? ` · Billed on ${billedInv.invoice_number}`
                          : entry.billable
                            ? ' · Billable'
                            : ' · Non-billable'}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatDurationHMS(entry.duration_seconds)}
                      <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                        ({hrs.toFixed(2)}h)
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                      {entry.billable ? (
                        <div>
                          <p className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {formatLKR(amount)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatLKR(entry.hourly_rate)}/hr
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-400">Internal</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(entry)}
                          title="Edit time entry"
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteTimeEntry(entry)}
                          title="Delete time entry"
                          className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Manual / Edit Time Entry Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {editingEntry ? 'Edit Time Entry' : 'Log Time Manually'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void saveManualEntry(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Work Description
                </label>
                <input
                  type="text"
                  required
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="e.g., Built encrypted backup scheduler"
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Project
                  </label>
                  <select
                    value={formProjectId}
                    onChange={(e) => setFormProjectId(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">General</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Task (Optional)
                  </label>
                  <select
                    value={formTaskId}
                    onChange={(e) => setFormTaskId(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">No linked task</option>
                    {tasks
                      .filter((t) => !t.is_archived)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Hours
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={formHours}
                    onChange={(e) => setFormHours(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Minutes
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={formMinutes}
                    onChange={(e) => setFormMinutes(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Hourly Rate (LKR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="50"
                    value={formRate}
                    onChange={(e) => setFormRate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-end">
                  <label className="flex min-h-[40px] w-full cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={formBillable}
                      onChange={(e) => setFormBillable(e.target.checked)}
                      className="h-4 w-4 accent-amber-600"
                    />
                    <span>Billable Session</span>
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[40px] rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Log Time'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
