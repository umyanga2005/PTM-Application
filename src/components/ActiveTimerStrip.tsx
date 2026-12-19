import React from 'react';
import { Clock, Pause, Play, Square, Trash2 } from 'lucide-react';
import { formatDurationHMS, formatLKR } from '../lib/formatters';
import type { ActiveTimerState, Project, Task } from '../types/workdesk';

interface ActiveTimerStripProps {
  activeTimer: ActiveTimerState;
  elapsedSeconds: number;
  projects: Project[];
  tasks: Task[];
  onPause: () => void;
  onResume: () => void;
  onStopAndSave: () => Promise<void>;
  onDiscard: () => void;
  onOpenTimeTracking: () => void;
}

export const ActiveTimerStrip: React.FC<ActiveTimerStripProps> = ({
  activeTimer,
  elapsedSeconds,
  projects,
  tasks,
  onPause,
  onResume,
  onStopAndSave,
  onDiscard,
  onOpenTimeTracking,
}) => {
  if (!activeTimer.running && elapsedSeconds <= 0) return null;

  const projectName = activeTimer.project_id
    ? projects.find((p) => p.id === activeTimer.project_id)?.name || null
    : null;
  const taskTitle = activeTimer.task_id
    ? tasks.find((t) => t.id === activeTimer.task_id)?.title || null
    : null;

  const estimatedLkr =
    activeTimer.billable && activeTimer.hourly_rate > 0
      ? (elapsedSeconds / 3600) * activeTimer.hourly_rate
      : 0;

  return (
    <div className="mb-5 flex flex-col gap-3 rounded-xl border border-amber-300/70 bg-amber-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-amber-500/30 dark:bg-amber-950/20">
      <button
        type="button"
        onClick={onOpenTimeTracking}
        className="flex min-w-0 items-center gap-3 text-left"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-600 text-white">
          <Clock className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {formatDurationHMS(elapsedSeconds)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-amber-700 dark:text-amber-300">
              {activeTimer.running ? 'Timer running' : 'Timer paused'}
            </span>
            {estimatedLkr > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatLKR(estimatedLkr)}
                </span>
              </>
            )}
          </div>
          <p className="truncate text-xs font-medium text-slate-700 dark:text-slate-300">
            {activeTimer.description || taskTitle || 'Active work session'}
            {projectName ? ` · ${projectName}` : ''}
          </p>
        </div>
      </button>

      <div className="flex items-center gap-2 shrink-0">
        {activeTimer.running ? (
          <button
            type="button"
            onClick={onPause}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
          >
            <Pause className="h-3.5 w-3.5" />
            <span>Pause</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onResume}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500 bg-white px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-50 dark:bg-slate-900 dark:text-amber-300 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Resume</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void onStopAndSave()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
        >
          <Square className="h-3.5 w-3.5" />
          <span>Save Session</span>
        </button>

        <button
          type="button"
          onClick={onDiscard}
          title="Discard timer"
          className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 text-slate-500 hover:text-red-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
