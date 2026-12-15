import React, { useMemo, useState } from 'react';
import { Edit3, FolderKanban, Plus, X } from 'lucide-react';
import { formatCompactLKR, formatDateShort } from '../lib/formatters';
import type { Expense, Invoice, Project, ProjectStatus, Task } from '../types/workdesk';

interface ProjectsViewProps {
  projects: Project[];
  tasks: Task[];
  invoices: Invoice[];
  expenses: Expense[];
  onCreateProject: (input: {
    name: string;
    client_name: string;
    description: string;
    color: string;
  }) => Promise<void>;
  onUpdateProject: (
    id: string,
    patch: Partial<Pick<Project, 'name' | 'client_name' | 'description' | 'color' | 'status'>>
  ) => Promise<void>;
  onSelectTask: (task: Task) => void;
}

const COLOR_OPTIONS = ['#D97706', '#0284C7', '#16A34A', '#DC2626', '#7C3AED', '#475569'];

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  tasks,
  invoices,
  expenses,
  onCreateProject,
  onUpdateProject,
  onSelectTask,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(projects[0]?.id || null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [name, setName] = useState('');
  const [clientName, setClientName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('#D97706');
  const [status, setStatus] = useState<ProjectStatus>('active');
  const [saving, setSaving] = useState(false);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedId) || projects[0] || null,
    [projects, selectedId]
  );

  const openCreate = () => {
    setEditing(null);
    setName('');
    setClientName('');
    setDescription('');
    setColor('#D97706');
    setStatus('active');
    setModalOpen(true);
  };

  const openEdit = (p: Project) => {
    setEditing(p);
    setName(p.name);
    setClientName(p.client_name);
    setDescription(p.description);
    setColor(p.color || '#D97706');
    setStatus(p.status);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await onUpdateProject(editing.id, {
          name: name.trim(),
          client_name: clientName.trim(),
          description: description.trim(),
          color,
          status,
        });
      } else {
        await onCreateProject({
          name: name.trim(),
          client_name: clientName.trim(),
          description: description.trim(),
          color,
        });
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const selectedTasks = useMemo(() => {
    if (!selectedProject) return [];
    return tasks.filter((t) => t.project_id === selectedProject.id && !t.is_archived);
  }, [selectedProject, tasks]);

  const selectedProjectFinance = useMemo(() => {
    if (!selectedProject) return { invoiced: 0, expenseTotal: 0 };
    const invoiced = invoices
      .filter((i) => i.project_id === selectedProject.id && i.status !== 'void' && i.status !== 'draft')
      .reduce((s, i) => s + Number(i.total_amount), 0);
    const expenseTotal = expenses
      .filter((e) => e.project_id === selectedProject.id)
      .reduce((s, e) => s + Number(e.amount), 0);
    return { invoiced, expenseTotal };
  }, [selectedProject, invoices, expenses]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Projects
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Organize assignments, track project completion, and monitor project billing.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <Plus className="h-4 w-4" />
          <span>New Project</span>
        </button>
      </div>

      {projects.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <FolderKanban className="mx-auto h-9 w-9 text-slate-400" />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            No projects created yet
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Group tasks under projects like Dragoncare, Client Website, or RNCOE.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
          >
            <Plus className="h-4 w-4" />
            <span>Create First Project</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Project List */}
          <div className="space-y-3 lg:col-span-5">
            {projects.map((p) => {
              const pTasks = tasks.filter((t) => t.project_id === p.id && !t.is_archived);
              const done = pTasks.filter((t) => t.status === 'completed').length;
              const pct = pTasks.length > 0 ? Math.round((done / pTasks.length) * 100) : 0;
              const isSelected = selectedProject?.id === p.id;

              return (
                <div
                  key={p.id}
                  onClick={() => setSelectedId(p.id)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    isSelected
                      ? 'border-amber-500 bg-white dark:bg-slate-900'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: p.color || '#D97706' }}
                        />
                        <h3 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {p.name}
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {p.client_name || 'Internal'} · {p.status} · {done}/{pTasks.length} tasks
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEdit(p);
                      }}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct}%`, backgroundColor: p.color || '#D97706' }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected Project Details */}
          {selectedProject && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div>
                  <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                    {selectedProject.name}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Client: {selectedProject.client_name || 'Personal'} · Status:{' '}
                    {selectedProject.status}
                  </p>
                  {selectedProject.description && (
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                      {selectedProject.description}
                    </p>
                  )}
                </div>

                <div className="flex gap-6 text-right">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Billed</p>
                    <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCompactLKR(selectedProjectFinance.invoiced)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Expenses</p>
                    <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCompactLKR(selectedProjectFinance.expenseTotal)}
                    </p>
                  </div>
                </div>
              </div>

              <h3 className="mt-5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                Associated Tasks ({selectedTasks.length})
              </h3>

              {selectedTasks.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No active tasks assigned to this project yet.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedTasks.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => onSelectTask(task)}
                      className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-2 -mx-2 rounded-lg"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                          {task.title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {task.status.replace('_', ' ')} · {task.priority} priority
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-xs tabular-nums text-slate-500">
                        {formatDateShort(task.due_date)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Project Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {editing ? 'Edit Project' : 'New Project'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Project Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Dragoncare"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Client / Organization
                </label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="e.g., Dragon Group"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Marker Color
                  </label>
                  <div className="flex items-center gap-2">
                    {COLOR_OPTIONS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        className={`h-6 w-6 rounded-full transition ${
                          color === c ? 'ring-2 ring-offset-2 ring-amber-500 dark:ring-offset-slate-900' : ''
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>

                {editing && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Status
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="active">Active</option>
                      <option value="completed">Completed</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
