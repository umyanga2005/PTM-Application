import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';

interface DocTopic {
  id: string;
  title: string;
  summary: string;
  points: string[];
}

const TOPICS: DocTopic[] = [
  {
    id: 'overview',
    title: '01. Workspace Overview & Firebase Sync',
    summary:
      'Dragon DevDesk v0.4 unifies daily tasks, projects, deadline calendars, LKR invoicing, advance allocations, and expenses in one workspace synced directly via Firebase across Linux/Windows PC and Android.',
    points: [
      'Install on Linux or Windows Chrome/Edge via the Install App button to run as a standalone local-style desktop window.',
      'Install on Android Chrome via Add to Home Screen or Install App for thumb-friendly mobile management.',
      'All changes sync live through Firebase Firestore locked to your authorized Google account, with offline local cache support.',
    ],
  },
  {
    id: 'tasks',
    title: '02. Tasks, Agreed Rates & Recurring Work',
    summary:
      'Track every assignment from Pending to In Progress to Completed with priorities, agreed LKR rates, column resizing, sorting, pagination (10/25/50), archiving, and activity history.',
    points: [
      'Recurring tasks support Daily, Weekly, and Monthly schedules with optional end dates.',
      'Completing a recurring task automatically creates the next occurrence as a new Pending record while preserving the completed task history.',
      'Archive finished records to keep your active queue clean without losing audit history.',
    ],
  },
  {
    id: 'calendar',
    title: '03. Monthly Calendar & Projects',
    summary:
      'Visualize monthly deadlines with priority cues and group related assignments under projects such as Dragon Care Platform, Dragon POS system, Dragon POD System, and Dragon Shop.',
    points: [
      'Navigate across months, click any day to inspect scheduled deadlines, or click + to schedule a new task directly on that date.',
      'Project views show completion ratios, associated tasks, billed totals, and project expenses in LKR.',
    ],
  },
  {
    id: 'invoicing',
    title: '04. Invoices, Drafts & PDF Export',
    summary:
      'Generate professional LKR invoices directly from completed tasks (auto-filling agreed task amounts) or custom line items.',
    points: [
      'Subtotal = Sum(Quantity x Unit Price); Total = Subtotal - Discount + Tax.',
      'Draft invoices remain editable before issuance. Once issued, totals are protected from draft edits.',
      'Download A4 PDF invoices anytime for client delivery on PC or Android.',
    ],
  },
  {
    id: 'finance',
    title: '05. Payments, Advances & Expenses',
    summary:
      'Record direct invoice payments, client advance receipts, split advance allocations across multiple invoices, and operational expenses.',
    points: [
      'Split an advance across multiple open invoices with automatic balance validation.',
      'Outstanding receivables = Issued Invoice Total - Allocated Payments.',
      'Net Cash Flow = Total Cash Received - Recorded Expenses.',
    ],
  },
  {
    id: 'backup',
    title: '06. Daily Workflow & Backups',
    summary:
      'Maintain weekly JSON snapshots via Finance -> Database Backup & Restore before major updates.',
    points: [
      '1. Review Dashboard deadlines and unpaid balances each morning.',
      '2. Log new assignments under their project with due dates and agreed LKR rates.',
      '3. Update statuses, invoice completed work, record payments/expenses, and export periodic JSON backups.',
    ],
  },
];

export const HelpDocsView: React.FC = () => {
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState(TOPICS[0].id);

  const visibleTopics = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return TOPICS;
    return TOPICS.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.summary.toLowerCase().includes(q) ||
        t.points.some((p) => p.toLowerCase().includes(q))
    );
  }, [search]);

  const activeTopic = visibleTopics.find((t) => t.id === activeId) || visibleTopics[0] || null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Help & Documentation
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Searchable guide for Dragon DevDesk v0.4 workflows, LKR billing formulas, and Firebase sync.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="space-y-3 lg:col-span-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search documentation..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
            {visibleTopics.map((topic) => (
              <button
                key={topic.id}
                type="button"
                onClick={() => setActiveId(topic.id)}
                className={`block w-full rounded-lg px-3 py-2 text-left text-xs font-semibold transition ${
                  activeTopic?.id === topic.id
                    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                {topic.title}
              </button>
            ))}
          </div>
        </aside>

        <div className="space-y-6 lg:col-span-8">
          {activeTopic ? (
            <article className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                {activeTopic.title}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {activeTopic.summary}
              </p>
              <ul className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300">
                {activeTopic.points.map((pt, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            </article>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              No documentation topics match your search.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
