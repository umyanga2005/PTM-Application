import React, { useMemo, useRef, useState } from 'react';
import {
  Ban,
  CheckSquare,
  Download,
  Edit3,
  FileText,
  Plus,
  Send,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  addDaysISO,
  exportInvoicePDF,
  formatDateShort,
  formatLKR,
  todayISO,
} from '../lib/formatters';
import type { InvoiceInput, InvoiceLineInput } from '../hooks/useWorkDeskStore';
import type { Invoice, InvoiceItem, InvoiceStatus, Project, Task } from '../types/workdesk';

interface InvoicesViewProps {
  invoices: Invoice[];
  invoiceItems: InvoiceItem[];
  projects: Project[];
  tasks: Task[];
  invoicePaidMap: Map<string, number>;
  openCreateSignal: number;
  onCreateInvoice: (input: InvoiceInput) => Promise<void>;
  onUpdateDraftInvoice: (invoice: Invoice, input: InvoiceInput) => Promise<void>;
  onIssueInvoice: (invoice: Invoice) => Promise<void>;
  onVoidInvoice: (invoice: Invoice) => Promise<void>;
  onRecordPayment: (input: {
    invoice_id: string;
    amount: number;
    payment_date: string;
    method: string;
    reference: string;
    notes: string;
  }) => Promise<void>;
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  invoices,
  invoiceItems,
  projects,
  tasks,
  invoicePaidMap,
  openCreateSignal,
  onCreateInvoice,
  onUpdateDraftInvoice,
  onIssueInvoice,
  onVoidInvoice,
  onRecordPayment,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDraft, setEditingDraft] = useState<Invoice | null>(null);
  const [saving, setSaving] = useState(false);

  // Payment popup
  const [payingInvoice, setPayingInvoice] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(todayISO());
  const [payMethod, setPayMethod] = useState('Bank Transfer');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  // Form state
  const [projectId, setProjectId] = useState<string | null>(null);
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [issueDate, setIssueDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(addDaysISO(todayISO(), 14));
  const [discountAmount, setDiscountAmount] = useState(0);
  const [taxAmount, setTaxAmount] = useState(0);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceLineInput[]>([
    { description: '', quantity: 1, unit_price: 0 },
  ]);
  const [showTaskPicker, setShowTaskPicker] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);

  const lastSignalRef = useRef(0);
  if (openCreateSignal !== lastSignalRef.current) {
    lastSignalRef.current = openCreateSignal;
    if (openCreateSignal > 0 && !modalOpen) {
      setEditingDraft(null);
      setProjectId(projects[0]?.id || null);
      setClientName(projects[0]?.client_name || '');
      setClientEmail('');
      setIssueDate(todayISO());
      setDueDate(addDaysISO(todayISO(), 14));
      setDiscountAmount(0);
      setTaxAmount(0);
      setNotes('');
      setLines([{ description: '', quantity: 1, unit_price: 0 }]);
      setSelectedTaskIds([]);
      setModalOpen(true);
    }
  }

  const projectMap = useMemo(() => {
    const m = new Map<string, Project>();
    projects.forEach((p) => m.set(p.id, p));
    return m;
  }, [projects]);

  const itemsByInvoice = useMemo(() => {
    const m = new Map<string, InvoiceItem[]>();
    for (const item of invoiceItems) {
      const arr = m.get(item.invoice_id) || [];
      arr.push(item);
      m.set(item.invoice_id, arr);
    }
    return m;
  }, [invoiceItems]);

  const completedTasks = useMemo(
    () => tasks.filter((t) => t.status === 'completed' && !t.is_archived),
    [tasks]
  );

  const filteredInvoices = useMemo(() => {
    const today = todayISO();
    return invoices.filter((inv) => {
      const paid = invoicePaidMap.get(inv.id) || 0;
      const isOverdue =
        inv.status !== 'draft' &&
        inv.status !== 'paid' &&
        inv.status !== 'void' &&
        Boolean(inv.due_date) &&
        inv.due_date < today &&
        inv.total_amount - paid > 0.01;
      if (statusFilter === 'all') return true;
      if (statusFilter === 'overdue') return isOverdue || inv.status === 'overdue';
      return inv.status === statusFilter;
    });
  }, [invoices, statusFilter, invoicePaidMap]);

  const openCreateModal = () => {
    setEditingDraft(null);
    setProjectId(projects[0]?.id || null);
    setClientName(projects[0]?.client_name || '');
    setClientEmail('');
    setIssueDate(todayISO());
    setDueDate(addDaysISO(todayISO(), 14));
    setDiscountAmount(0);
    setTaxAmount(0);
    setNotes('');
    setLines([{ description: '', quantity: 1, unit_price: 0 }]);
    setSelectedTaskIds([]);
    setShowTaskPicker(false);
    setModalOpen(true);
  };

  const openEditDraftModal = (inv: Invoice) => {
    if (inv.status !== 'draft') return;
    const invItems = itemsByInvoice.get(inv.id) || [];
    setEditingDraft(inv);
    setProjectId(inv.project_id);
    setClientName(inv.client_name);
    setClientEmail(inv.client_email);
    setIssueDate(inv.issue_date);
    setDueDate(inv.due_date);
    setDiscountAmount(inv.discount_amount);
    setTaxAmount(inv.tax_amount);
    setNotes(inv.notes);
    setLines(
      invItems.length > 0
        ? invItems.map((it) => ({
            task_id: it.task_id,
            description: it.description,
            quantity: it.quantity,
            unit_price: it.unit_price,
          }))
        : [{ description: '', quantity: 1, unit_price: 0 }]
    );
    setShowTaskPicker(false);
    setModalOpen(true);
  };

  const importSelectedTasks = () => {
    const picked = completedTasks.filter((t) => selectedTaskIds.includes(t.id));
    if (picked.length === 0) return;
    const newLines: InvoiceLineInput[] = picked.map((t) => ({
      task_id: t.id,
      description: t.title,
      quantity: 1,
      unit_price: Number(t.agreed_amount || 0),
    }));
    const existingNonEmpty = lines.filter((l) => l.description.trim() !== '' || l.unit_price > 0);
    setLines([...existingNonEmpty, ...newLines]);
    setSelectedTaskIds([]);
    setShowTaskPicker(false);
  };

  const subtotal = lines.reduce(
    (sum, l) => sum + Number(l.quantity || 0) * Number(l.unit_price || 0),
    0
  );
  const grandTotal = Math.max(0, subtotal - Number(discountAmount || 0) + Number(taxAmount || 0));

  const saveInvoice = async (targetStatus: 'draft' | 'issued') => {
    const cleanLines = lines.filter((l) => l.description.trim() !== '');
    if (!clientName.trim() || cleanLines.length === 0) return;
    setSaving(true);
    try {
      const payload: InvoiceInput = {
        project_id: projectId,
        client_name: clientName.trim(),
        client_email: clientEmail.trim(),
        issue_date: issueDate,
        due_date: dueDate,
        discount_amount: Number(discountAmount || 0),
        tax_amount: Number(taxAmount || 0),
        notes: notes.trim(),
        status: targetStatus,
        items: cleanLines,
      };
      if (editingDraft) {
        await onUpdateDraftInvoice(editingDraft, payload);
      } else {
        await onCreateInvoice(payload);
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const openPaymentModal = (inv: Invoice) => {
    const paid = invoicePaidMap.get(inv.id) || 0;
    const balance = Math.max(0, inv.total_amount - paid);
    setPayingInvoice(inv);
    setPayAmount(balance.toFixed(2));
    setPayDate(todayISO());
    setPayMethod('Bank Transfer');
    setPayRef('');
    setPayNotes('');
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvoice) return;
    const amt = Number(payAmount);
    if (amt <= 0) return;
    await onRecordPayment({
      invoice_id: payingInvoice.id,
      amount: amt,
      payment_date: payDate,
      method: payMethod,
      reference: payRef.trim(),
      notes: payNotes.trim(),
    });
    setPayingInvoice(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Invoices & Billing
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Create invoices from completed tasks or manually, edit drafts, and export LKR PDFs.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <Plus className="h-4 w-4" />
          <span>New Invoice</span>
        </button>
      </div>

      {/* Status Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
        {(
          [
            ['all', 'All'],
            ['draft', 'Draft'],
            ['issued', 'Issued'],
            ['partially_paid', 'Partially Paid'],
            ['paid', 'Paid'],
            ['overdue', 'Overdue'],
            ['void', 'Void'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setStatusFilter(val)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              statusFilter === val
                ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Invoice List */}
      {filteredInvoices.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <FileText className="mx-auto h-9 w-9 text-slate-400" />
          <p className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            No invoices found
          </p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Generate your first LKR invoice from completed work or custom line items.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredInvoices.map((inv) => {
            const paid = invoicePaidMap.get(inv.id) || 0;
            const balance = Math.max(0, inv.total_amount - paid);
            const proj = inv.project_id ? projectMap.get(inv.project_id) : null;
            const invItems = itemsByInvoice.get(inv.id) || [];
            const isOverdue =
              inv.status !== 'draft' &&
              inv.status !== 'paid' &&
              inv.status !== 'void' &&
              inv.due_date < todayISO() &&
              balance > 0.01;

            return (
              <div
                key={inv.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {inv.invoice_number}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      {inv.client_name}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span
                      className={`text-xs font-semibold ${
                        inv.status === 'paid'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isOverdue
                            ? 'text-red-600 dark:text-red-400'
                            : inv.status === 'draft'
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {isOverdue
                        ? 'Overdue'
                        : inv.status.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                    </span>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {proj ? `${proj.name} · ` : ''}Issued {formatDateShort(inv.issue_date)} · Due{' '}
                    {formatDateShort(inv.due_date)} · {invItems.length} item
                    {invItems.length === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 sm:justify-end">
                  <div className="text-left sm:text-right">
                    <p className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatLKR(inv.total_amount)}
                    </p>
                    <p className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      Paid {formatLKR(paid)} · Bal {formatLKR(balance)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {inv.status === 'draft' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditDraftModal(inv)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 min-h-[36px]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edit Draft</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onIssueInvoice(inv)}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 min-h-[36px]"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>Issue</span>
                        </button>
                      </>
                    )}

                    {inv.status !== 'draft' && inv.status !== 'void' && balance > 0.01 && (
                      <button
                        type="button"
                        onClick={() => openPaymentModal(inv)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 min-h-[36px]"
                      >
                        <Wallet className="h-3.5 w-3.5" />
                        <span>Pay</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        exportInvoicePDF({
                          invoice: inv,
                          items: invItems,
                          paidAmount: paid,
                          projectName: proj?.name,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 min-h-[36px]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>PDF</span>
                    </button>

                    {inv.status !== 'void' && inv.status !== 'paid' && (
                      <button
                        type="button"
                        onClick={() => void onVoidInvoice(inv)}
                        title="Void invoice"
                        className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800"
                      >
                        <Ban className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Invoice Create / Draft Edit Popup (v0.4 responsive spacing & alignment) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  {editingDraft ? `Edit Draft ${editingDraft.invoice_number}` : 'Create Invoice'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Currency: LKR · Drafts remain editable until issued.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Project (Optional)
                  </label>
                  <select
                    value={projectId || ''}
                    onChange={(e) => {
                      const nextId = e.target.value || null;
                      setProjectId(nextId);
                      const proj = projects.find((p) => p.id === nextId);
                      if (proj?.client_name && !clientName) {
                        setClientName(proj.client_name);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">General / Independent</option>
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
                    placeholder="e.g., Dragon Group"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Client Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="accounts@client.com"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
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
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Due Date
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>

              {/* Completed Task Importer */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Line Items
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowTaskPicker((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <CheckSquare className="h-3.5 w-3.5 text-amber-600" />
                      <span>From Completed Tasks</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLines([...lines, { description: '', quantity: 1, unit_price: 0 }])
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white dark:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Row</span>
                    </button>
                  </div>
                </div>

                {showTaskPicker && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                    {completedTasks.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No completed tasks available to import.
                      </p>
                    ) : (
                      <>
                        <div className="max-h-36 space-y-1.5 overflow-y-auto">
                          {completedTasks.map((t) => (
                            <label
                              key={t.id}
                              className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300"
                            >
                              <input
                                type="checkbox"
                                checked={selectedTaskIds.includes(t.id)}
                                onChange={(e) =>
                                  setSelectedTaskIds((prev) =>
                                    e.target.checked
                                      ? [...prev, t.id]
                                      : prev.filter((id) => id !== t.id)
                                  )
                                }
                              />
                              <span className="truncate">{t.title}</span>
                            </label>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={importSelectedTasks}
                          className="mt-2 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Add Selected Tasks
                        </button>
                      </>
                    )}
                  </div>
                )}

                <div className="mt-3 space-y-2.5">
                  {lines.map((line, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-12 items-center gap-2"
                    >
                      <input
                        type="text"
                        placeholder="Work description"
                        value={line.description}
                        onChange={(e) => {
                          const next = [...lines];
                          next[idx] = { ...next[idx], description: e.target.value };
                          setLines(next);
                        }}
                        className="col-span-12 sm:col-span-6 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        placeholder="Qty"
                        value={line.quantity}
                        onChange={(e) => {
                          const next = [...lines];
                          next[idx] = { ...next[idx], quantity: Number(e.target.value) };
                          setLines(next);
                        }}
                        className="col-span-4 sm:col-span-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-right font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder="Unit LKR"
                        value={line.unit_price}
                        onChange={(e) => {
                          const next = [...lines];
                          next[idx] = { ...next[idx], unit_price: Number(e.target.value) };
                          setLines(next);
                        }}
                        className="col-span-6 sm:col-span-3 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-right font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={lines.length === 1}
                        onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                        className="col-span-2 sm:col-span-1 flex justify-center rounded-lg p-2 text-slate-400 hover:text-red-600 disabled:opacity-30"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totals & Notes */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Notes / Payment Terms
                  </label>
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Bank details or billing notes..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Subtotal</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatLKR(subtotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-600 dark:text-slate-400">Discount (LKR)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={discountAmount}
                      onChange={(e) => setDiscountAmount(Number(e.target.value))}
                      className="w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-600 dark:text-slate-400">Tax (LKR)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={taxAmount}
                      onChange={(e) => setTaxAmount(Number(e.target.value))}
                      className="w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-2.5 text-sm font-bold dark:border-slate-800">
                    <span className="text-slate-900 dark:text-slate-100">Total</span>
                    <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      {formatLKR(grandTotal)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveInvoice('draft')}
                className="rounded-lg border border-slate-300 bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-200 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                Save as Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveInvoice('issued')}
                className="rounded-lg bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Issue Invoice'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Direct Payment Modal */}
      {payingInvoice && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-t-3xl border border-slate-200 bg-white p-6 shadow-xl sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Record Payment · {payingInvoice.invoice_number}
              </h2>
              <button
                type="button"
                onClick={() => setPayingInvoice(null)}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void submitPayment(e)} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Amount Received (LKR)
                </label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Method
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Card">Card</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Reference
                </label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Receipt or transfer ID"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingInvoice(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Record Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
