import React, { useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  addDaysISO,
  exportQuotationPDF,
  formatDateShort,
  formatLKR,
  todayISO,
} from '../lib/formatters';
import type { InvoiceLineInput, QuotationInput } from '../hooks/useWorkDeskStore';
import type {
  Project,
  Quotation,
  QuotationItem,
  QuotationStatus,
  Task,
  TimeEntry,
} from '../types/workdesk';

interface QuotationsViewProps {
  quotations: Quotation[];
  quotationItems: QuotationItem[];
  projects: Project[];
  tasks: Task[];
  timeEntries: TimeEntry[];
  onCreateQuotation: (input: QuotationInput) => Promise<void>;
  onUpdateQuotation: (quotation: Quotation, input: QuotationInput) => Promise<void>;
  onUpdateQuotationStatus: (
    quotation: Quotation,
    status: Exclude<QuotationStatus, 'converted'>
  ) => Promise<void>;
  onDeleteQuotation: (quotation: Quotation) => Promise<void>;
  onConvertToInvoice: (quotation: Quotation) => Promise<string | null>;
  onNavigateToInvoices: () => void;
}

export const QuotationsView: React.FC<QuotationsViewProps> = ({
  quotations,
  quotationItems,
  projects,
  tasks,
  timeEntries,
  onCreateQuotation,
  onUpdateQuotation,
  onUpdateQuotationStatus,
  onDeleteQuotation,
  onConvertToInvoice,
  onNavigateToInvoices,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | QuotationStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingQuote, setEditingQuote] = useState<Quotation | null>(null);
  const [saving, setSaving] = useState(false);

  // Form state
  const [projectId, setProjectId] = useState<string | null>(null);
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [issueDate, setIssueDate] = useState(todayISO());
  const [validUntil, setValidUntil] = useState(addDaysISO(todayISO(), 14));
  const [discountAmount, setDiscountAmount] = useState(0);
  const [taxAmount, setTaxAmount] = useState(0);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceLineInput[]>([
    { description: '', quantity: 1, unit_price: 0 },
  ]);
  const [showTaskPicker, setShowTaskPicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const itemsByQuote = useMemo(() => {
    const m = new Map<string, QuotationItem[]>();
    for (const it of quotationItems) {
      const arr = m.get(it.quotation_id) || [];
      arr.push(it);
      m.set(it.quotation_id, arr);
    }
    return m;
  }, [quotationItems]);

  const filteredQuotes = useMemo(() => {
    if (statusFilter === 'all') return quotations;
    return quotations.filter((q) => q.status === statusFilter);
  }, [quotations, statusFilter]);

  const openCreateModal = () => {
    const defaultProjId = projects[0]?.id || null;
    setEditingQuote(null);
    setProjectId(defaultProjId);
    setClientName(projects[0]?.client_name || '');
    setClientEmail('');
    setIssueDate(todayISO());
    setValidUntil(addDaysISO(todayISO(), 14));
    setDiscountAmount(0);
    setTaxAmount(0);
    setNotes('Valid for 14 days from issue date.');
    setLines([{ description: '', quantity: 1, unit_price: 0 }]);
    setShowTaskPicker(false);
    setShowTimePicker(false);
    setModalOpen(true);
  };

  const openEditModal = (quote: Quotation) => {
    if (quote.status === 'converted') return;
    const items = itemsByQuote.get(quote.id) || [];
    setEditingQuote(quote);
    setProjectId(quote.project_id);
    setClientName(quote.client_name);
    setClientEmail(quote.client_email);
    setIssueDate(quote.issue_date);
    setValidUntil(quote.valid_until);
    setDiscountAmount(quote.discount_amount);
    setTaxAmount(quote.tax_amount);
    setNotes(quote.notes);
    setLines(
      items.length > 0
        ? items.map((it) => ({
            task_id: it.task_id,
            description: it.description,
            quantity: it.quantity,
            unit_price: it.unit_price,
          }))
        : [{ description: '', quantity: 1, unit_price: 0 }]
    );
    setShowTaskPicker(false);
    setShowTimePicker(false);
    setModalOpen(true);
  };

  const appendTaskAsLine = (task: Task) => {
    const existingNonEmpty = lines.filter((l) => l.description.trim() !== '' || l.unit_price > 0);
    setLines([
      ...existingNonEmpty,
      {
        task_id: task.id,
        description: task.title,
        quantity: 1,
        unit_price: Number(task.agreed_amount || 0),
      },
    ]);
  };

  const appendTimeAsLine = (entry: TimeEntry) => {
    const hours = Number((entry.duration_seconds / 3600).toFixed(2));
    const existingNonEmpty = lines.filter((l) => l.description.trim() !== '' || l.unit_price > 0);
    setLines([
      ...existingNonEmpty,
      {
        task_id: entry.task_id || null,
        description: `${entry.description} (${formatDateShort(entry.entry_date)})`,
        quantity: Math.max(0.01, hours),
        unit_price: Number(entry.hourly_rate || 0),
      },
    ]);
  };

  const subtotal = lines.reduce(
    (sum, l) => sum + Number(l.quantity || 0) * Number(l.unit_price || 0),
    0
  );
  const grandTotal = Math.max(0, subtotal - Number(discountAmount || 0) + Number(taxAmount || 0));

  const saveQuotation = async (targetStatus: 'draft' | 'sent') => {
    const cleanLines = lines.filter((l) => l.description.trim() !== '');
    if (!clientName.trim() || cleanLines.length === 0) return;
    setSaving(true);
    try {
      const payload: QuotationInput = {
        project_id: projectId,
        client_name: clientName.trim(),
        client_email: clientEmail.trim(),
        issue_date: issueDate,
        valid_until: validUntil,
        discount_amount: Number(discountAmount || 0),
        tax_amount: Number(taxAmount || 0),
        notes: notes.trim(),
        status: targetStatus,
        items: cleanLines,
      };
      if (editingQuote) {
        await onUpdateQuotation(editingQuote, payload);
      } else {
        await onCreateQuotation(payload);
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleConvert = async (quote: Quotation) => {
    const newInvId = await onConvertToInvoice(quote);
    if (newInvId) {
      onNavigateToInvoices();
    }
  };

  const scopedTasks = useMemo(
    () =>
      tasks.filter(
        (t) => !t.is_archived && (!projectId || t.project_id === projectId)
      ),
    [tasks, projectId]
  );

  const scopedTimeEntries = useMemo(
    () =>
      timeEntries.filter(
        (e) =>
          e.billable &&
          !e.billed_invoice_id &&
          (!projectId || e.project_id === projectId)
      ),
    [timeEntries, projectId]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Quotations & Estimates
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Prepare formal LKR proposals, export PDFs, and convert accepted quotes into draft invoices in one click.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>New Quotation</span>
        </button>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
        {(
          [
            ['all', 'All'],
            ['draft', 'Draft'],
            ['sent', 'Sent'],
            ['accepted', 'Accepted'],
            ['declined', 'Declined'],
            ['expired', 'Expired'],
            ['converted', 'Converted'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setStatusFilter(val)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
              statusFilter === val
                ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Quotations List */}
      {filteredQuotes.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <FileSpreadsheet className="mx-auto h-9 w-9 text-slate-400" />
          <p className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            No quotations found
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Create an LKR estimate for upcoming client work and convert it directly into an invoice when approved.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredQuotes.map((quote) => {
            const proj = quote.project_id ? projectMap.get(quote.project_id) : null;
            const qItems = itemsByQuote.get(quote.id) || [];
            const isExpired =
              quote.status !== 'converted' &&
              quote.status !== 'accepted' &&
              quote.status !== 'declined' &&
              quote.valid_until < todayISO();

            return (
              <div
                key={quote.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {quote.quote_number}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      {quote.client_name}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span
                      className={`text-xs font-semibold ${
                        quote.status === 'converted' || quote.status === 'accepted'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : quote.status === 'declined' || isExpired
                            ? 'text-red-600 dark:text-red-400'
                            : quote.status === 'sent'
                              ? 'text-sky-600 dark:text-sky-400'
                              : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {isExpired && quote.status !== 'expired'
                        ? 'Expired'
                        : quote.status.charAt(0).toUpperCase() + quote.status.slice(1)}
                    </span>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {proj ? `${proj.name} · ` : ''}Issued {formatDateShort(quote.issue_date)} ·
                    Valid until {formatDateShort(quote.valid_until)} · {qItems.length} item
                    {qItems.length === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 sm:justify-end">
                  <div className="text-left sm:text-right">
                    <p className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatLKR(quote.total_amount)}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {quote.status === 'converted' ? 'Converted to Invoice' : 'Estimated Total'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        exportQuotationPDF({
                          quotation: quote,
                          items: qItems,
                          projectName: proj?.name,
                        })
                      }
                      title="Export Quotation PDF"
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>PDF</span>
                    </button>

                    {quote.status === 'draft' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(quote)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onUpdateQuotationStatus(quote, 'sent')}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>Mark Sent</span>
                        </button>
                      </>
                    )}

                    {quote.status === 'sent' && (
                      <button
                        type="button"
                        onClick={() => void onUpdateQuotationStatus(quote, 'accepted')}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Accept</span>
                      </button>
                    )}

                    {quote.status !== 'converted' && quote.status !== 'declined' && (
                      <button
                        type="button"
                        onClick={() => void handleConvert(quote)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
                      >
                        <ArrowRightCircle className="h-3.5 w-3.5" />
                        <span>Convert to Invoice</span>
                      </button>
                    )}

                    {quote.status !== 'converted' && (
                      <button
                        type="button"
                        onClick={() => void onDeleteQuotation(quote)}
                        title="Delete quotation"
                        className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-slate-200 px-2.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Quotation Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {editingQuote ? `Edit ${editingQuote.quote_number}` : 'New LKR Quotation'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Project
                  </label>
                  <select
                    value={projectId || ''}
                    onChange={(e) => {
                      const nextId = e.target.value || null;
                      setProjectId(nextId);
                      const matched = projects.find((p) => p.id === nextId);
                      if (matched?.client_name && !clientName.trim()) {
                        setClientName(matched.client_name);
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
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Client Name
                  </label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Client / Company"
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Client Email
                  </label>
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="client@example.com"
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Issue Date
                  </label>
                  <input
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Valid Until
                  </label>
                  <input
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Quick Import Helpers */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowTaskPicker((v) => !v);
                    setShowTimePicker(false);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5 text-amber-600" />
                  <span>Add From Tasks ({scopedTasks.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowTimePicker((v) => !v);
                    setShowTaskPicker(false);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Clock className="h-3.5 w-3.5 text-sky-600" />
                  <span>Add Tracked Hours ({scopedTimeEntries.length})</span>
                </button>
              </div>

              {showTaskPicker && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
                  {scopedTasks.length === 0 ? (
                    <p className="p-2 text-xs text-slate-500">No tasks found for this project.</p>
                  ) : (
                    scopedTasks.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => appendTaskAsLine(t)}
                        className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-white dark:hover:bg-slate-900"
                      >
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {t.title}
                        </span>
                        <span className="font-mono text-emerald-600 dark:text-emerald-400">
                          + {formatLKR(t.agreed_amount || 0)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {showTimePicker && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
                  {scopedTimeEntries.length === 0 ? (
                    <p className="p-2 text-xs text-slate-500">
                      No unbilled billable hours found for this project.
                    </p>
                  ) : (
                    scopedTimeEntries.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => appendTimeAsLine(entry)}
                        className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-white dark:hover:bg-slate-900"
                      >
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {entry.description} · {(entry.duration_seconds / 3600).toFixed(2)}h
                        </span>
                        <span className="font-mono text-sky-600 dark:text-sky-400">
                          + {formatLKR((entry.duration_seconds / 3600) * entry.hourly_rate)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* Line Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Line Items
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setLines([...lines, { description: '', quantity: 1, unit_price: 0 }])
                    }
                    className="text-xs font-semibold text-amber-600 hover:underline"
                  >
                    + Add Row
                  </button>
                </div>

                {lines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={line.description}
                      onChange={(e) =>
                        setLines(
                          lines.map((l, i) =>
                            i === idx ? { ...l, description: e.target.value } : l
                          )
                        )
                      }
                      placeholder="Deliverable or scope"
                      className="col-span-6 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="number"
                      min={0.01}
                      step="0.01"
                      value={line.quantity}
                      onChange={(e) =>
                        setLines(
                          lines.map((l, i) =>
                            i === idx ? { ...l, quantity: Number(e.target.value || 1) } : l
                          )
                        )
                      }
                      className="col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.unit_price}
                      onChange={(e) =>
                        setLines(
                          lines.map((l, i) =>
                            i === idx ? { ...l, unit_price: Number(e.target.value || 0) } : l
                          )
                        )
                      }
                      className="col-span-3 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={lines.length <= 1}
                      onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                      className="col-span-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Totals & Notes */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Discount (LKR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(Number(e.target.value || 0))}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Tax (LKR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={taxAmount}
                    onChange={(e) => setTaxAmount(Number(e.target.value || 0))}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Terms & Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-col items-stretch justify-between gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center dark:border-slate-800">
                <div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Estimated Total</span>
                  <p className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatLKR(grandTotal)}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveQuotation('draft')}
                    className="min-h-[40px] rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveQuotation('sent')}
                    className="min-h-[40px] rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                  >
                    {saving ? 'Saving...' : 'Save & Mark Sent'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
