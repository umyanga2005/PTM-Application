import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { formatDateShort, isTaskOverdue, todayISO } from '../lib/formatters';
import type { Project, Task } from '../types/workdesk';

interface CalendarViewProps {
  tasks: Task[];
  projects: Project[];
  onSelectTask: (task: Task) => void;
  onQuickCreateOnDate: (isoDate: string) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const CalendarView: React.FC<CalendarViewProps> = ({
  tasks,
  projects,
  onSelectTask,
  onQuickCreateOnDate,
}) => {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth()); // 0-indexed
  const [selectedDayISO, setSelectedDayISO] = useState<string>(todayISO());

  const projectMap = useMemo(() => {
    const m = new Map<string, Project>();
    projects.forEach((p) => m.set(p.id, p));
    return m;
  }, [projects]);

  const activeTasks = useMemo(() => tasks.filter((t) => !t.is_archived), [tasks]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of activeTasks) {
      if (!t.due_date) continue;
      const list = map.get(t.due_date) || [];
      list.push(t);
      map.set(t.due_date, list);
    }
    return map;
  }, [activeTasks]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    // Monday-first offset
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const cells: { iso: string; dayNum: number; inMonth: boolean }[] = [];
    for (let i = 0; i < totalCells; i++) {
      const dt = new Date(year, month, 1 - startOffset + i);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const d = String(dt.getDate()).padStart(2, '0');
      cells.push({
        iso: `${y}-${m}-${d}`,
        dayNum: dt.getDate(),
        inMonth: dt.getMonth() === month,
      });
    }
    return cells;
  }, [year, month]);

  const monthLabel = new Date(year, month, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const prevMonth = () => {
    if (month === 0) {
      setYear((y) => y - 1);
      setMonth(11);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (month === 11) {
      setYear((y) => y + 1);
      setMonth(0);
    } else {
      setMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    const d = new Date();
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setSelectedDayISO(todayISO());
  };

  const today = todayISO();
  const selectedDayTasks = tasksByDate.get(selectedDayISO) || [];

  return (
    <div className="space-y-6">
      {/* Header & Navigation */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Deadline Calendar
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Visual monthly schedule of task deadlines and priority milestones.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={prevMonth}
            aria-label="Previous month"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[150px] text-center font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={nextMonth}
            aria-label="Next month"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 min-h-[40px]"
          >
            Today
          </button>
        </div>
      </div>

      {/* Calendar Grid + Selected Day Agenda */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
            {WEEKDAYS.map((day) => (
              <div key={day} className="py-2.5">
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800">
            {calendarCells.map((cell) => {
              const dayTasks = tasksByDate.get(cell.iso) || [];
              const isToday = cell.iso === today;
              const isSelected = cell.iso === selectedDayISO;

              return (
                <div
                  key={cell.iso}
                  onClick={() => setSelectedDayISO(cell.iso)}
                  className={`group relative min-h-[76px] sm:min-h-[104px] cursor-pointer p-1.5 sm:p-2 transition ${
                    !cell.inMonth
                      ? 'bg-slate-50/60 text-slate-400 dark:bg-slate-950/40 dark:text-slate-600'
                      : 'bg-white text-slate-900 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800/40'
                  } ${isSelected ? 'ring-2 ring-inset ring-amber-500' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs font-semibold tabular-nums ${
                        isToday
                          ? 'bg-amber-600 text-white'
                          : cell.inMonth
                            ? 'text-slate-800 dark:text-slate-200'
                            : 'text-slate-400 dark:text-slate-600'
                      }`}
                    >
                      {cell.dayNum}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onQuickCreateOnDate(cell.iso);
                      }}
                      title="Schedule task on this date"
                      className="hidden h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700 group-hover:inline-flex dark:hover:bg-slate-700 dark:hover:text-slate-200"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Desktop task titles */}
                  <div className="mt-1.5 hidden space-y-1 sm:block">
                    {dayTasks.slice(0, 3).map((t) => {
                      const overdue = isTaskOverdue(t.due_date, t.status);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTask(t);
                          }}
                          className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] font-medium transition ${
                            t.status === 'completed'
                              ? 'bg-emerald-500/10 text-emerald-700 line-through dark:text-emerald-400'
                              : overdue
                                ? 'bg-red-500/10 text-red-700 dark:text-red-400'
                                : t.priority === 'urgent' || t.priority === 'high'
                                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {t.title}
                        </button>
                      );
                    })}
                    {dayTasks.length > 3 && (
                      <p className="px-1 font-mono text-[10px] text-slate-500">
                        +{dayTasks.length - 3} more
                      </p>
                    )}
                  </div>

                  {/* Compact mobile dots */}
                  {dayTasks.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1 sm:hidden">
                      {dayTasks.slice(0, 4).map((t) => (
                        <span
                          key={t.id}
                          className={`h-1.5 w-1.5 rounded-full ${
                            t.status === 'completed'
                              ? 'bg-emerald-500'
                              : isTaskOverdue(t.due_date, t.status)
                                ? 'bg-red-500'
                                : 'bg-amber-500'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Date Agenda */}
        <aside className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Selected Date</p>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {formatDateShort(selectedDayISO)}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onQuickCreateOnDate(selectedDayISO)}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 min-h-[36px]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Task</span>
            </button>
          </div>

          {selectedDayTasks.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No deadlines scheduled on this date.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {selectedDayTasks.map((t) => {
                const proj = t.project_id ? projectMap.get(t.project_id) : null;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectTask(t)}
                    className="block w-full py-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-2 -mx-2 rounded-lg"
                  >
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {t.title}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {proj ? proj.name : 'General'} · {t.priority} · {t.status.replace('_', ' ')}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
