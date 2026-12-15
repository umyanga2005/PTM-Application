import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  FolderKanban,
  Plus,
  Receipt,
  Sparkles,
} from 'lucide-react';
import {
  formatCompactLKR,
  formatDateShort,
  isTaskDueSoon,
  isTaskOverdue,
} from '../lib/formatters';
import type { NavSection, Task, WorkDeskData } from '../types/workdesk';

interface DashboardViewProps {
  data: WorkDeskData;
  invoicePaidMap: Map<string, number>;
  advanceAllocatedMap: Map<string, number>;
  onNavigate: (section: NavSection) => void;
  onQuickNewTask: () => void;
  onQuickNewInvoice: () => void;
  onQuickNewExpense: () => void;
  onSelectTask: (task: Task) => void;
  onSeedSample: () => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  invoicePaidMap,
  advanceAllocatedMap,
  onNavigate,
  onQuickNewTask,
  onQuickNewInvoice,
  onQuickNewExpense,
  onSelectTask,
  onSeedSample,
}) => {
  const activeTasks = useMemo(
    () => data.tasks.filter((t) => !t.is_archived),
    [data.tasks]
  );

  const taskStats = useMemo(() => {
    const total = activeTasks.length;
    const pending = activeTasks.filter((t) => t.status === 'pending').length;
    const inProgress = activeTasks.filter((t) => t.status === 'in_progress').length;
    const completed = activeTasks.filter((t) => t.status === 'completed').length;
    const overdue = activeTasks.filter((t) => isTaskOverdue(t.due_date, t.status)).length;
    const upcoming = activeTasks.filter((t) => isTaskDueSoon(t.due_date, t.status, 7)).length;
    return { total, pending, inProgress, completed, overdue, upcoming };
  }, [activeTasks]);

  const financeStats = useMemo(() => {
    const validInvoices = data.invoices.filter((i) => i.status !== 'void');
    const issuedInvoices = validInvoices.filter((i) => i.status !== 'draft');

    const totalInvoiced = issuedInvoices.reduce((s, i) => s + Number(i.total_amount), 0);
    const allocatedOnIssued = issuedInvoices.reduce(
      (s, i) => s + (invoicePaidMap.get(i.id) || 0),
      0
    );
    const outstanding = Math.max(0, totalInvoiced - allocatedOnIssued);

    const directPayments = data.payments.reduce((s, p) => s + Number(p.amount), 0);
    const totalAdvances = data.advances.reduce((s, a) => s + Number(a.total_amount), 0);
    const allocatedAdvances = data.advances.reduce(
      (s, a) => s + (advanceAllocatedMap.get(a.id) || 0),
      0
    );
    const availableAdvances = Math.max(0, totalAdvances - allocatedAdvances);
    const totalCashReceived = directPayments + totalAdvances;
    const totalExpenses = data.expenses.reduce((s, e) => s + Number(e.amount), 0);
    const netCashFlow = totalCashReceived - totalExpenses;
    const unpaidCount = issuedInvoices.filter((i) => {
      const paid = invoicePaidMap.get(i.id) || 0;
      return i.total_amount - paid > 0.01;
    }).length;

    return {
      totalInvoiced,
      outstanding,
      availableAdvances,
      totalCashReceived,
      totalExpenses,
      netCashFlow,
      unpaidCount,
      issuedCount: issuedInvoices.length,
    };
  }, [data.invoices, data.payments, data.advances, data.expenses, invoicePaidMap, advanceAllocatedMap]);

  const attentionTasks = useMemo(() => {
    return activeTasks
      .filter((t) => t.status !== 'completed')
      .sort((a, b) => {
        const aOver = isTaskOverdue(a.due_date, a.status) ? 0 : 1;
        const bOver = isTaskOverdue(b.due_date, b.status) ? 0 : 1;
        if (aOver !== bOver) return aOver - bOver;
        if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date);
        if (a.due_date) return -1;
        if (b.due_date) return 1;
        return 0;
      })
      .slice(0, 6);
  }, [activeTasks]);

  const projectSummaries = useMemo(() => {
    return data.projects
      .filter((p) => p.status !== 'archived')
      .map((project) => {
        const projTasks = activeTasks.filter((t) => t.project_id === project.id);
        const done = projTasks.filter((t) => t.status === 'completed').length;
        return {
          project,
          total: projTasks.length,
          done,
          pct: projTasks.length > 0 ? Math.round((done / projTasks.length) * 100) : 0,
        };
      })
      .slice(0, 5);
  }, [data.projects, activeTasks]);

  const projectMap = useMemo(() => {
    const m = new Map<string, string>();
    data.projects.forEach((p) => m.set(p.id, p.name));
    return m;
  }, [data.projects]);

  const isEmptyWorkspace =
    data.tasks.length === 0 &&
    data.projects.length === 0 &&
    data.invoices.length === 0 &&
    data.expenses.length === 0;

  return (
    <div className="space-y-8">
      {/* Header & Quick Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Workspace Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Daily task execution, upcoming deadlines, and LKR financial balance at a glance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onQuickNewTask}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-amber-700 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Plus className="h-4 w-4" />
            <span>New Task</span>
          </button>
          <button
            type="button"
            onClick={onQuickNewInvoice}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Receipt className="h-4 w-4" />
            <span>New Invoice</span>
          </button>
          <button
            type="button"
            onClick={onQuickNewExpense}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Plus className="h-4 w-4" />
            <span>Log Expense</span>
          </button>
        </div>
      </div>

      {isEmptyWorkspace && (
        <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Your Dragon DevDesk is ready
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Load your attached Dragon Group projects, completed tasks, invoice DG-2026-0001, and
              audit history directly into Firebase.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onSeedSample()}
            className="inline-flex items-center gap-2 rounded-lg border border-amber-600/30 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 whitespace-nowrap shrink-0 min-h-[42px]"
          >
            <Sparkles className="h-4 w-4" />
            <span>Load Imported CSV Data</span>
          </button>
        </div>
      )}

      {/* Workload & Financial KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Tasks</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {taskStats.total - taskStats.completed}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {taskStats.pending} pending · {taskStats.inProgress} in progress · {taskStats.completed} done
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Deadlines</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              taskStats.overdue > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {taskStats.overdue} overdue
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {taskStats.upcoming} due in next 7 days
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Outstanding Receivables
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {formatCompactLKR(financeStats.outstanding)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {financeStats.unpaidCount} unpaid · {formatCompactLKR(financeStats.totalInvoiced)} invoiced
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Cash Flow</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              financeStats.netCashFlow >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatCompactLKR(financeStats.netCashFlow)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {formatCompactLKR(financeStats.totalCashReceived)} in · {formatCompactLKR(financeStats.totalExpenses)} out
          </p>
        </div>
      </div>

      {/* Main Split: Attention Queue + Project & Finance Summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Tasks needing attention */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Overdue & Upcoming Deadlines
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 hover:text-amber-700 dark:text-amber-400"
            >
              <span>All Tasks</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {attentionTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-500" />
              <p className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
                No pending or overdue tasks
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Create a new assignment or inspect your calendar schedule.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {attentionTasks.map((task) => {
                const overdue = isTaskOverdue(task.due_date, task.status);
                const soon = isTaskDueSoon(task.due_date, task.status, 3);
                const projName = task.project_id ? projectMap.get(task.project_id) : null;

                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onSelectTask(task)}
                    className="flex w-full items-center justify-between gap-3 py-3 text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-2 -mx-2 rounded-lg min-h-[52px]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {task.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {projName || 'General'} · {task.priority} priority ·{' '}
                        {task.status.replace('_', ' ')}
                        {task.recurrence_frequency !== 'none'
                          ? ` · Repeats ${task.recurrence_frequency}`
                          : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-xs font-medium tabular-nums ${
                          overdue
                            ? 'text-red-600 dark:text-red-400'
                            : soon
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {overdue ? (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        ) : (
                          <CalendarClock className="h-3.5 w-3.5" />
                        )}
                        {overdue
                          ? `Overdue (${formatDateShort(task.due_date)})`
                          : formatDateShort(task.due_date)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Projects & Financial Health */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Active Projects
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 hover:text-amber-700 dark:text-amber-400"
              >
                <span>Projects</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {projectSummaries.length === 0 ? (
              <div className="py-6 text-center">
                <FolderKanban className="mx-auto h-7 w-7 text-slate-400" />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  No active projects yet.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {projectSummaries.map(({ project, total, done, pct }) => (
                  <div key={project.id}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {project.name}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {done}/{total} ({pct}%)
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: project.color || '#D97706' }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Financial Summary
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('finance')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 hover:text-amber-700 dark:text-amber-400"
              >
                <span>Open Ledger</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <dl className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-slate-600 dark:text-slate-400">Total Invoiced</dt>
                <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {formatCompactLKR(financeStats.totalInvoiced)}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-600 dark:text-slate-400">Cash Received</dt>
                <dd className="font-mono font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatCompactLKR(financeStats.totalCashReceived)}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-600 dark:text-slate-400">Available Advances</dt>
                <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {formatCompactLKR(financeStats.availableAdvances)}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 dark:border-slate-800">
                <dt className="text-slate-600 dark:text-slate-400">Recorded Expenses</dt>
                <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {formatCompactLKR(financeStats.totalExpenses)}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
};
