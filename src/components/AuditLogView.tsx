import React, { useMemo, useState } from 'react';
import { History, Search } from 'lucide-react';
import { formatDateTime } from '../lib/formatters';
import type { AuditLogEntry } from '../types/workdesk';

export const AuditLogView: React.FC<{ entries: AuditLogEntry[] }> = ({ entries }) => {
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (entityFilter !== 'all' && entry.entity_type !== entityFilter) return false;
      if (q) {
        const hay = `${entry.entity_type} ${entry.action} ${entry.summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, search, entityFilter]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Audit Log
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Immutable activity history for task changes, invoice issuance, payments, and backups.
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row dark:border-slate-800 dark:bg-slate-900">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter audit summaries..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
        <select
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        >
          <option value="all">All Modules</option>
          <option value="task">Tasks</option>
          <option value="project">Projects</option>
          <option value="invoice">Invoices</option>
          <option value="payment">Payments</option>
          <option value="advance">Advances</option>
          <option value="advance_allocation">Advance Allocations</option>
          <option value="expense">Expenses</option>
          <option value="database">Database</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <History className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-2 text-sm text-slate-500">No matching audit entries.</p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-5 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {filtered.map((entry) => {
            const displayTime =
              typeof entry.metadata?.original_created_at === 'string' &&
              entry.metadata.original_created_at
                ? entry.metadata.original_created_at
                : entry.created_at;

            return (
              <div
                key={entry.id}
                className="flex flex-col justify-between gap-2 py-3.5 sm:flex-row sm:items-center"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {entry.summary}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {entry.entity_type.replace('_', ' ')} · {entry.action.replace('_', ' ')}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-xs tabular-nums text-slate-500">
                  {formatDateTime(displayTime)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
