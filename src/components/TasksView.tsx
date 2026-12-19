import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Play,
  Plus,
  Repeat,
  Search,
  X,
} from 'lucide-react';
import {
  formatCompactLKR,
  formatDateShort,
  formatDateTime,
  formatLKR,
  isTaskDueSoon,
  isTaskOverdue,
  todayISO,
} from '../lib/formatters';
import type { TaskInput } from '../hooks/useWorkDeskStore';
import type {
  Project,
  RecurrenceFrequency,
  Task,
  TaskActivity,
  TaskBillingInfo,
  TaskPriority,
  TaskStatus,
} from '../types/workdesk';

interface TasksViewProps {
  tasks: Task[];
  projects: Project[];
  taskActivity: TaskActivity[];
  taskBillingMap: Map<string, TaskBillingInfo>;
  selectedTask: Task | null;
  onSelectTask: (task: Task | null) => void;
  openCreateModalSignal: number;
  prefilledDate?: string | null;
  onCreateTask: (input: TaskInput) => Promise<void>;
  onUpdateTask: (id: string, patch: Partial<TaskInput>) => Promise<void>;
  onChangeStatus: (task: Task, status: TaskStatus) => Promise<void>;
  onToggleArchive: (task: Task) => Promise<void>;
  onStartTaskTimer?: (task: Task) => void;
}

type SortKey = 'title' | 'project' | 'priority' | 'status' | 'due_date';

const PRIORITY_RANK: Record<TaskPriority, number> = {
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4,
};

const STATUS_RANK: Record<TaskStatus, number> = {
  pending: 1,
  in_progress: 2,
  completed: 3,
};

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  projects,
  taskActivity,
  taskBillingMap,
  selectedTask,
  onSelectTask,
  openCreateModalSignal,
  prefilledDate,
  onCreateTask,
  onUpdateTask,
  onChangeStatus,
  onToggleArchive,
  onStartTaskTimer,
}) => {
  // Search & filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus | 'completed_unbilled'>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [deadlineFilter, setDeadlineFilter] = useState<'all' | 'overdue' | 'today' | 'week'>('all');
  const [showArchived, setShowArchived] = useState(false);

  // Table sorting, pagination & column resizing
  const [sortKey, setSortKey] = useState<SortKey>('due_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [pageSize, setPageSize] = useState<10 | 25 | 50>(10);
  const [page, setPage] = useState(1);
  const [colWidths, setColWidths] = useState<Record<string, number>>({
    title: 280,
    project: 140,
    priority: 110,
    status: 135,
    due_date: 140,
    actions: 140,
  });

  // Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [saving, setSaving] = useState(false);
  const [formState, setFormState] = useState<TaskInput>({
    title: '',
    description: '',
    project_id: null,
    priority: 'medium',
    status: 'pending',
    start_date: todayISO(),
    due_date: todayISO(),
    notes: '',
    assigned_by: 'Dragon Group Owner',
    agreed_amount: 0,
    recurrence_frequency: 'none',
    recurrence_end_date: null,
  });

  const lastSignalRef = useRef(0);
  if (openCreateModalSignal !== lastSignalRef.current) {
    lastSignalRef.current = openCreateModalSignal;
    if (openCreateModalSignal > 0 && !formOpen) {
      setEditingTask(null);
      setFormState({
        title: '',
        description: '',
        project_id: null,
        priority: 'medium',
        status: 'pending',
        start_date: prefilledDate || todayISO(),
        due_date: prefilledDate || todayISO(),
        notes: '',
        assigned_by: 'Dragon Group Owner',
        agreed_amount: 0,
        recurrence_frequency: 'none',
        recurrence_end_date: null,
      });
      setFormOpen(true);
    }
  }

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    projects.forEach((p) => map.set(p.id, p));
    return map;
  }, [projects]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayISO();

    return tasks.filter((t) => {
      if (t.is_archived !== showArchived) return false;
      if (statusFilter === 'completed_unbilled') {
        const billingState = taskBillingMap.get(t.id)?.state || 'unbilled';
        if (t.status !== 'completed' || billingState !== 'unbilled') return false;
      } else if (statusFilter !== 'all' && t.status !== statusFilter) {
        return false;
      }
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (projectFilter !== 'all' && t.project_id !== projectFilter) return false;

      if (deadlineFilter === 'overdue' && !isTaskOverdue(t.due_date, t.status)) return false;
      if (deadlineFilter === 'today' && t.due_date !== today) return false;
      if (deadlineFilter === 'week' && !isTaskDueSoon(t.due_date, t.status, 7)) return false;

      if (q) {
        const projName = (t.project_id ? projectMap.get(t.project_id)?.name : '') || '';
        const haystack = `${t.title} ${t.description} ${t.notes} ${projName}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    tasks,
    taskBillingMap,
    showArchived,
    statusFilter,
    priorityFilter,
    projectFilter,
    deadlineFilter,
    search,
    projectMap,
  ]);

  const sortedTasks = useMemo(() => {
    const arr = [...filteredTasks];
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'title') {
        cmp = a.title.localeCompare(b.title);
      } else if (sortKey === 'project') {
        const pa = a.project_id ? projectMap.get(a.project_id)?.name || '' : '';
        const pb = b.project_id ? projectMap.get(b.project_id)?.name || '' : '';
        cmp = pa.localeCompare(pb);
      } else if (sortKey === 'priority') {
        cmp = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      } else if (sortKey === 'status') {
        cmp = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      } else if (sortKey === 'due_date') {
        const da = a.due_date || '9999-12-31';
        const db = b.due_date || '9999-12-31';
        cmp = da.localeCompare(db);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [filteredTasks, sortKey, sortDir, projectMap]);

  const totalPages = Math.max(1, Math.ceil(sortedTasks.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedTasks = sortedTasks.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const startResize = (colKey: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = colWidths[colKey] || 150;
    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.max(90, Math.min(560, startW + (moveEvent.clientX - startX)));
      setColWidths((prev) => ({ ...prev, [colKey]: next }));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const openCreateModal = () => {
    setEditingTask(null);
    setFormState({
      title: '',
      description: '',
      project_id: projects[0]?.id || null,
      priority: 'medium',
      status: 'pending',
      start_date: todayISO(),
      due_date: todayISO(),
      notes: '',
      assigned_by: 'Dragon Group Owner',
      agreed_amount: 0,
      recurrence_frequency: 'none',
      recurrence_end_date: null,
    });
    setFormOpen(true);
  };

  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setFormState({
      title: task.title,
      description: task.description,
      project_id: task.project_id,
      priority: task.priority,
      status: task.status,
      start_date: task.start_date,
      due_date: task.due_date,
      notes: task.notes,
      assigned_by: task.assigned_by || '',
      agreed_amount: Number(task.agreed_amount || 0),
      recurrence_frequency: task.recurrence_frequency,
      recurrence_end_date: task.recurrence_end_date,
    });
    setFormOpen(true);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.title.trim()) return;
    setSaving(true);
    try {
      if (editingTask) {
        await onUpdateTask(editingTask.id, formState);
      } else {
        await onCreateTask(formState);
      }
      setFormOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const selectedActivities = useMemo(() => {
    if (!selectedTask) return [];
    return taskActivity.filter((a) => a.task_id === selectedTask.id);
  }, [selectedTask, taskActivity]);

  const renderBillingLabel = (task: Task) => {
    const billing = taskBillingMap.get(task.id);
    if (billing?.state === 'paid') {
      return (
        <span className="font-medium text-emerald-600 dark:text-emerald-400">
          Paid · {billing.invoiceNumber}
        </span>
      );
    }
    if (billing?.state === 'invoiced') {
      return (
        <span className="font-medium text-amber-600 dark:text-amber-400">
          Invoiced · {billing.invoiceNumber}
        </span>
      );
    }
    if (billing?.state === 'draft') {
      return (
        <span className="font-medium text-slate-600 dark:text-slate-300">
          Draft · {billing.invoiceNumber}
        </span>
      );
    }
    if (task.status === 'completed' && !task.is_archived) {
      return (
        <span className="font-medium text-sky-600 dark:text-sky-400">
          Unbilled
        </span>
      );
    }
    return null;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Tasks & Recurring Work
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {sortedTasks.length} {showArchived ? 'archived' : 'active'} tasks · Sortable,
            resizable, and synced across devices.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShowArchived((v) => !v);
              setPage(1);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition min-h-[40px] ${
              showArchived
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <Archive className="h-4 w-4" />
            <span>{showArchived ? 'Viewing Archived' : 'Show Archived'}</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-amber-700 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Plus className="h-4 w-4" />
            <span>New Task</span>
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search title, notes, project..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'all' | TaskStatus | 'completed_unbilled');
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="in_progress">In Progress</option>
          <option value="completed">Completed</option>
          <option value="completed_unbilled">Completed · Unbilled</option>
        </select>

        <select
          value={priorityFilter}
          onChange={(e) => {
            setPriorityFilter(e.target.value as 'all' | TaskPriority);
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
        >
          <option value="all">All Priorities</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>

        <select
          value={projectFilter}
          onChange={(e) => {
            setProjectFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
        >
          <option value="all">All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          value={deadlineFilter}
          onChange={(e) => {
            setDeadlineFilter(e.target.value as 'all' | 'overdue' | 'today' | 'week');
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
        >
          <option value="all">Any Deadline</option>
          <option value="overdue">Overdue Only</option>
          <option value="today">Due Today</option>
          <option value="week">Due Next 7 Days</option>
        </select>
      </div>

      {/* Desktop Resizable Sortable Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full table-fixed border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              {(
                [
                  ['title', 'Task'],
                  ['project', 'Project'],
                  ['priority', 'Priority'],
                  ['status', 'Status'],
                  ['due_date', 'Due Date'],
                ] as [SortKey, string][]
              ).map(([key, label]) => (
                <th
                  key={key}
                  style={{ width: colWidths[key] }}
                  className="relative select-none px-4 py-3"
                >
                  <button
                    type="button"
                    onClick={() => toggleSort(key)}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white"
                  >
                    <span>{label}</span>
                    {sortKey === key &&
                      (sortDir === 'asc' ? (
                        <ArrowUp className="h-3.5 w-3.5 text-amber-600" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5 text-amber-600" />
                      ))}
                  </button>
                  <div
                    onMouseDown={(e) => startResize(key, e)}
                    title="Drag to resize column"
                    className="absolute right-0 top-1.5 bottom-1.5 w-1.5 cursor-col-resize hover:bg-amber-500/40"
                  />
                </th>
              ))}
              <th style={{ width: colWidths.actions }} className="px-4 py-3 text-right">
                Actions
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {pagedTasks.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-sm text-slate-500">
                  No tasks match the current filters.
                </td>
              </tr>
            ) : (
              pagedTasks.map((task) => {
                const proj = task.project_id ? projectMap.get(task.project_id) : null;
                const overdue = isTaskOverdue(task.due_date, task.status);
                const billingTag = renderBillingLabel(task);
                return (
                  <tr
                    key={task.id}
                    className="transition hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onSelectTask(task)}
                        className="block w-full text-left"
                      >
                        <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {task.title}
                        </p>
                        {(task.agreed_amount > 0 ||
                          task.recurrence_frequency !== 'none' ||
                          billingTag !== null) && (
                          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            {task.agreed_amount > 0 && (
                              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                                {formatCompactLKR(task.agreed_amount)}
                              </span>
                            )}
                            {billingTag && (
                              <>
                                {task.agreed_amount > 0 && <span aria-hidden="true">·</span>}
                                {billingTag}
                              </>
                            )}
                            {task.recurrence_frequency !== 'none' && (
                              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                                <Repeat className="h-3 w-3" />
                                <span>Repeats {task.recurrence_frequency}</span>
                              </span>
                            )}
                          </p>
                        )}
                      </button>
                    </td>

                    <td className="truncate px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                      {proj ? proj.name : 'General'}
                    </td>

                    <td className="px-4 py-3 text-xs font-medium">
                      <span
                        className={
                          task.priority === 'urgent'
                            ? 'text-red-600 dark:text-red-400'
                            : task.priority === 'high'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }
                      >
                        {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}
                      </span>
                    </td>

                    <td className="px-4 py-3">
                      <select
                        value={task.status}
                        onChange={(e) =>
                          void onChangeStatus(task, e.target.value as TaskStatus)
                        }
                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      >
                        <option value="pending">Pending</option>
                        <option value="in_progress">In Progress</option>
                        <option value="completed">Completed</option>
                      </select>
                    </td>

                    <td
                      className={`px-4 py-3 font-mono text-xs tabular-nums ${
                        overdue
                          ? 'font-semibold text-red-600 dark:text-red-400'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {formatDateShort(task.due_date)}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {onStartTaskTimer && !task.is_archived && (
                          <button
                            type="button"
                            onClick={() => onStartTaskTimer(task)}
                            title="Start timer for this task"
                            className="rounded-md p-1.5 text-amber-600 hover:bg-amber-50 hover:text-amber-700 dark:text-amber-400 dark:hover:bg-amber-950/30"
                          >
                            <Play className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(task)}
                          title="Edit task"
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onToggleArchive(task)}
                          title={task.is_archived ? 'Restore task' : 'Archive task'}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        >
                          {task.is_archived ? (
                            <ArchiveRestore className="h-4 w-4" />
                          ) : (
                            <Archive className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Touch Cards (Android ergonomic list) */}
      <div className="space-y-2.5 md:hidden">
        {pagedTasks.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            No tasks match the current filters.
          </div>
        ) : (
          pagedTasks.map((task) => {
            const proj = task.project_id ? projectMap.get(task.project_id) : null;
            const overdue = isTaskOverdue(task.due_date, task.status);
            const billingTag = renderBillingLabel(task);
            return (
              <div
                key={task.id}
                className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectTask(task)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {task.title}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span>{proj ? proj.name : 'General'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{task.priority}</span>
                      <span aria-hidden="true">·</span>
                      <span className={overdue ? 'font-semibold text-red-600 dark:text-red-400' : ''}>
                        {formatDateShort(task.due_date)}
                      </span>
                      {task.agreed_amount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                            {formatCompactLKR(task.agreed_amount)}
                          </span>
                        </>
                      )}
                      {billingTag && (
                        <>
                          <span aria-hidden="true">·</span>
                          {billingTag}
                        </>
                      )}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(task)}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                  <select
                    value={task.status}
                    onChange={(e) => void onChangeStatus(task, e.target.value as TaskStatus)}
                    className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  >
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                  </select>
                  <div className="flex items-center gap-2">
                    {onStartTaskTimer && !task.is_archived && (
                      <button
                        type="button"
                        onClick={() => onStartTaskTimer(task)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 dark:text-amber-300"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Timer</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void onToggleArchive(task)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
                    >
                      {task.is_archived ? (
                        <>
                          <ArchiveRestore className="h-3.5 w-3.5" />
                          <span>Restore</span>
                        </>
                      ) : (
                        <>
                          <Archive className="h-3.5 w-3.5" />
                          <span>Archive</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Bar (10, 25, 50 rows) */}
      <div className="flex flex-col items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 sm:flex-row dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <div className="flex items-center gap-2">
          <span>Rows per page:</span>
          {([10, 25, 50] as const).map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => {
                setPageSize(sz);
                setPage(1);
              }}
              className={`rounded-md px-2.5 py-1 font-mono font-medium transition ${
                pageSize === sz
                  ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {sz}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono tabular-nums">
            Page {safePage} of {totalPages}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Create / Edit Task Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {editingTask ? 'Edit Task' : 'New Task'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveTask(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Task Title
                </label>
                <input
                  type="text"
                  required
                  value={formState.title}
                  onChange={(e) => setFormState({ ...formState, title: e.target.value })}
                  placeholder="e.g., Weekly Attendance Report"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={formState.description}
                  onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                  placeholder="Deliverable details and scope..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Project
                  </label>
                  <select
                    value={formState.project_id || ''}
                    onChange={(e) =>
                      setFormState({ ...formState, project_id: e.target.value || null })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                    Priority
                  </label>
                  <select
                    value={formState.priority}
                    onChange={(e) =>
                      setFormState({ ...formState, priority: e.target.value as TaskPriority })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Status
                  </label>
                  <select
                    value={formState.status}
                    onChange={(e) =>
                      setFormState({ ...formState, status: e.target.value as TaskStatus })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={formState.start_date || ''}
                    onChange={(e) =>
                      setFormState({ ...formState, start_date: e.target.value || null })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={formState.due_date || ''}
                    onChange={(e) =>
                      setFormState({ ...formState, due_date: e.target.value || null })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Recurring Task Settings (v0.4) */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-950/60">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Recurrence Schedule
                  </label>
                  <select
                    value={formState.recurrence_frequency}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        recurrence_frequency: e.target.value as RecurrenceFrequency,
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="none">One-time task</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Recurrence End Date (Optional)
                  </label>
                  <input
                    type="date"
                    disabled={formState.recurrence_frequency === 'none'}
                    value={formState.recurrence_end_date || ''}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        recurrence_end_date: e.target.value || null,
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Assigned By
                  </label>
                  <input
                    type="text"
                    value={formState.assigned_by || ''}
                    onChange={(e) => setFormState({ ...formState, assigned_by: e.target.value })}
                    placeholder="e.g., Dragon Group Owner"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Agreed Amount (LKR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={formState.agreed_amount ?? 0}
                    onChange={(e) =>
                      setFormState({ ...formState, agreed_amount: Number(e.target.value || 0) })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Notes
                </label>
                <input
                  type="text"
                  value={formState.notes}
                  onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                  placeholder="Additional context or links..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60 min-h-[40px]"
                >
                  {saving ? 'Saving...' : editingTask ? 'Save Changes' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Detail & Activity History Drawer */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
          <div className="h-full w-full max-w-lg overflow-y-auto border-l border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {selectedTask.project_id
                    ? projectMap.get(selectedTask.project_id)?.name || 'Project'
                    : 'General'}{' '}
                  · {selectedTask.priority} priority
                </p>
                <h2 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                  {selectedTask.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onSelectTask(null)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              {(['pending', 'in_progress', 'completed'] as TaskStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => void onChangeStatus(selectedTask, st)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition min-h-[36px] ${
                    selectedTask.status === st
                      ? 'bg-amber-600 text-white'
                      : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {st === 'pending' ? 'Pending' : st === 'in_progress' ? 'In Progress' : 'Completed'}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-2">
                {onStartTaskTimer && !selectedTask.is_archived && (
                  <button
                    type="button"
                    onClick={() => onStartTaskTimer(selectedTask)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 min-h-[36px]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Start Timer</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onSelectTask(null);
                    openEditModal(selectedTask);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 min-h-[36px]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
              </div>
            </div>

            <dl className="mt-6 grid grid-cols-2 gap-4 border-y border-slate-200 py-4 text-xs dark:border-slate-800">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Start Date</dt>
                <dd className="mt-1 font-mono font-medium text-slate-900 dark:text-slate-100">
                  {formatDateShort(selectedTask.start_date)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Due Date</dt>
                <dd className="mt-1 font-mono font-medium text-slate-900 dark:text-slate-100">
                  {formatDateShort(selectedTask.due_date)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Recurrence</dt>
                <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                  {selectedTask.recurrence_frequency === 'none'
                    ? 'One-time'
                    : `${selectedTask.recurrence_frequency} (next: ${formatDateShort(selectedTask.next_occurrence_date)})`}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Agreed Amount</dt>
                <dd className="mt-1 font-mono font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatLKR(selectedTask.agreed_amount || 0)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Assigned By</dt>
                <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                  {selectedTask.assigned_by || 'Self / Direct'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Billing Status</dt>
                <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                  {renderBillingLabel(selectedTask) || (
                    <span className="text-slate-500 dark:text-slate-400">Not Invoiced</span>
                  )}
                </dd>
              </div>
            </dl>

            <div className="mt-5 space-y-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Description
                </h3>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {selectedTask.description || 'No description provided.'}
                </p>
              </div>
              {selectedTask.notes && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Notes</h3>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {selectedTask.notes}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-7 border-t border-slate-200 pt-5 dark:border-slate-800">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Clock className="h-4 w-4 text-slate-400" />
                <span>Activity History</span>
              </h3>
              {selectedActivities.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">No recorded activity yet.</p>
              ) : (
                <div className="mt-3 space-y-3">
                  {selectedActivities.map((act) => (
                    <div
                      key={act.id}
                      className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {act.action}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatDateTime(act.created_at)}
                        </span>
                      </div>
                      {act.details && (
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                          {act.details}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
