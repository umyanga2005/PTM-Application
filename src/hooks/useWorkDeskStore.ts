import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { computeNextOccurrenceDate, generateInvoiceNumber, todayISO } from '../lib/formatters';
import type {
  Advance,
  AdvanceAllocation,
  AuditLogEntry,
  Expense,
  Invoice,
  InvoiceItem,
  Payment,
  Project,
  RecurrenceFrequency,
  Task,
  TaskActivity,
  TaskPriority,
  TaskStatus,
  WorkDeskData,
} from '../types/workdesk';

const EMPTY_DATA: WorkDeskData = {
  projects: [],
  tasks: [],
  taskActivity: [],
  invoices: [],
  invoiceItems: [],
  payments: [],
  advances: [],
  advanceAllocations: [],
  expenses: [],
  auditLog: [],
};

export interface TaskInput {
  title: string;
  description: string;
  project_id: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  start_date: string | null;
  due_date: string | null;
  notes: string;
  recurrence_frequency: RecurrenceFrequency;
  recurrence_end_date: string | null;
}

export interface InvoiceLineInput {
  task_id?: string | null;
  description: string;
  quantity: number;
  unit_price: number;
}

export interface InvoiceInput {
  project_id: string | null;
  client_name: string;
  client_email: string;
  issue_date: string;
  due_date: string;
  discount_amount: number;
  tax_amount: number;
  notes: string;
  status: 'draft' | 'issued';
  items: InvoiceLineInput[];
}

export function useWorkDeskStore(params: {
  supabase: SupabaseClient | null;
  user: User | null;
  accessToken: string | null;
  supabaseUrl: string;
  supabasePublishableKey: string;
  isOnline: boolean;
}) {
  const { supabase, user, accessToken, supabaseUrl, supabasePublishableKey, isOnline } = params;
  const [data, setData] = useState<WorkDeskData>(EMPTY_DATA);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSchemaSetup, setNeedsSchemaSetup] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  const cacheKey = user ? `dw_cache_${user.id}` : null;

  const loadAll = useCallback(async () => {
    if (!supabase || !user) {
      setData(EMPTY_DATA);
      return;
    }

    if (!isOnline && cacheKey) {
      try {
        const cached = window.localStorage.getItem(cacheKey);
        if (cached) {
          setData(JSON.parse(cached) as WorkDeskData);
        }
      } catch {
        // ignore cache parse errors
      }
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [
        projectsRes,
        tasksRes,
        activityRes,
        invoicesRes,
        itemsRes,
        paymentsRes,
        advancesRes,
        allocationsRes,
        expensesRes,
        auditRes,
      ] = await Promise.all([
        supabase.from('dw_projects').select('*').order('created_at', { ascending: false }),
        supabase.from('dw_tasks').select('*').order('created_at', { ascending: false }),
        supabase.from('dw_task_activity').select('*').order('created_at', { ascending: false }),
        supabase.from('dw_invoices').select('*').order('created_at', { ascending: false }),
        supabase.from('dw_invoice_items').select('*').order('sort_order', { ascending: true }),
        supabase.from('dw_payments').select('*').order('payment_date', { ascending: false }),
        supabase.from('dw_advances').select('*').order('received_date', { ascending: false }),
        supabase.from('dw_advance_allocations').select('*').order('allocated_at', { ascending: false }),
        supabase.from('dw_expenses').select('*').order('expense_date', { ascending: false }),
        supabase.from('dw_audit_log').select('*').order('created_at', { ascending: false }).limit(250),
      ]);

      const firstError = [
        projectsRes.error,
        tasksRes.error,
        activityRes.error,
        invoicesRes.error,
        itemsRes.error,
        paymentsRes.error,
        advancesRes.error,
        allocationsRes.error,
        expensesRes.error,
        auditRes.error,
      ].find(Boolean);

      if (firstError) {
        const msg = firstError.message || 'Database query error';
        if (
          firstError.code === '42P01' ||
          firstError.code === 'PGRST205' ||
          msg.includes('does not exist') ||
          msg.includes('Could not find the table')
        ) {
          setNeedsSchemaSetup(true);
          setLoading(false);
          return;
        }
        throw new Error(msg);
      }

      setNeedsSchemaSetup(false);
      const nextData: WorkDeskData = {
        projects: (projectsRes.data || []) as Project[],
        tasks: (tasksRes.data || []) as Task[],
        taskActivity: (activityRes.data || []) as TaskActivity[],
        invoices: (invoicesRes.data || []).map((inv) => ({
          ...inv,
          discount_amount: Number(inv.discount_amount || 0),
          tax_amount: Number(inv.tax_amount || 0),
          subtotal: Number(inv.subtotal || 0),
          total_amount: Number(inv.total_amount || 0),
        })) as Invoice[],
        invoiceItems: (itemsRes.data || []).map((item) => ({
          ...item,
          quantity: Number(item.quantity || 0),
          unit_price: Number(item.unit_price || 0),
          line_total: Number(item.line_total || 0),
        })) as InvoiceItem[],
        payments: (paymentsRes.data || []).map((p) => ({
          ...p,
          amount: Number(p.amount || 0),
        })) as Payment[],
        advances: (advancesRes.data || []).map((a) => ({
          ...a,
          total_amount: Number(a.total_amount || 0),
        })) as Advance[],
        advanceAllocations: (allocationsRes.data || []).map((al) => ({
          ...al,
          amount: Number(al.amount || 0),
        })) as AdvanceAllocation[],
        expenses: (expensesRes.data || []).map((ex) => ({
          ...ex,
          amount: Number(ex.amount || 0),
        })) as Expense[],
        auditLog: (auditRes.data || []) as AuditLogEntry[],
      };

      setData(nextData);
      if (cacheKey) {
        try {
          window.localStorage.setItem(cacheKey, JSON.stringify(nextData));
        } catch {
          // ignore storage quota
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace data');
    } finally {
      setLoading(false);
    }
  }, [supabase, user, isOnline, cacheKey]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Real-time sync across PC & Android
  useEffect(() => {
    if (!supabase || !user || needsSchemaSetup) return;
    const channel = supabase
      .channel(`workdesk-sync-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dw_tasks' },
        () => void loadAll()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dw_projects' },
        () => void loadAll()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dw_invoices' },
        () => void loadAll()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dw_payments' },
        () => void loadAll()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dw_advances' },
        () => void loadAll()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dw_advance_allocations' },
        () => void loadAll()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dw_expenses' },
        () => void loadAll()
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, user, needsSchemaSetup, loadAll]);

  const writeAudit = useCallback(
    async (
      entityType: string,
      entityId: string,
      action: string,
      summary: string,
      metadata: Record<string, unknown> = {}
    ) => {
      if (!supabase || !user) return;
      await supabase.from('dw_audit_log').insert({
        user_id: user.id,
        entity_type: entityType,
        entity_id: entityId,
        action,
        summary,
        metadata,
      });
    },
    [supabase, user]
  );

  // Derived financial helpers
  const invoicePaidMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of data.payments) {
      map.set(p.invoice_id, (map.get(p.invoice_id) || 0) + Number(p.amount));
    }
    for (const a of data.advanceAllocations) {
      map.set(a.invoice_id, (map.get(a.invoice_id) || 0) + Number(a.amount));
    }
    return map;
  }, [data.payments, data.advanceAllocations]);

  const advanceAllocatedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of data.advanceAllocations) {
      map.set(a.advance_id, (map.get(a.advance_id) || 0) + Number(a.amount));
    }
    return map;
  }, [data.advanceAllocations]);

  // Project mutations
  const createProject = async (input: {
    name: string;
    client_name: string;
    description: string;
    color: string;
  }) => {
    if (!supabase || !user) return;
    const { data: created, error: err } = await supabase
      .from('dw_projects')
      .insert({ ...input, user_id: user.id })
      .select()
      .single();
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await writeAudit('project', created.id, 'created', `Created project "${input.name}"`);
    notify('success', `Project "${input.name}" created`);
    await loadAll();
  };

  const updateProject = async (
    id: string,
    patch: Partial<Pick<Project, 'name' | 'client_name' | 'description' | 'color' | 'status'>>
  ) => {
    if (!supabase || !user) return;
    const { error: err } = await supabase
      .from('dw_projects')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await writeAudit('project', id, 'updated', `Updated project ${patch.name || ''}`.trim());
    notify('success', 'Project updated');
    await loadAll();
  };

  // Task mutations
  const createTask = async (input: TaskInput) => {
    if (!supabase || !user) return;
    const nextOcc =
      input.recurrence_frequency !== 'none'
        ? computeNextOccurrenceDate(input.due_date || todayISO(), input.recurrence_frequency)
        : null;

    const { data: created, error: err } = await supabase
      .from('dw_tasks')
      .insert({
        ...input,
        user_id: user.id,
        next_occurrence_date: nextOcc,
        completed_at: input.status === 'completed' ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await supabase.from('dw_task_activity').insert({
      user_id: user.id,
      task_id: created.id,
      action: 'Task created',
      details: `Priority: ${input.priority} · Status: ${input.status.replace('_', ' ')}`,
    });
    await writeAudit('task', created.id, 'created', `Created task "${input.title}"`);
    notify('success', `Task "${input.title}" saved`);
    await loadAll();
  };

  const updateTask = async (id: string, patch: Partial<TaskInput>) => {
    if (!supabase || !user) return;
    const existing = data.tasks.find((t) => t.id === id);
    const nextFreq = patch.recurrence_frequency ?? existing?.recurrence_frequency ?? 'none';
    const nextDue = patch.due_date !== undefined ? patch.due_date : existing?.due_date ?? null;
    const nextOcc =
      nextFreq !== 'none' ? computeNextOccurrenceDate(nextDue || todayISO(), nextFreq) : null;

    const { error: err } = await supabase
      .from('dw_tasks')
      .update({
        ...patch,
        next_occurrence_date: nextOcc,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await supabase.from('dw_task_activity').insert({
      user_id: user.id,
      task_id: id,
      action: 'Task updated',
      details: `Updated fields: ${Object.keys(patch).join(', ')}`,
    });
    await writeAudit('task', id, 'updated', `Updated task "${patch.title || existing?.title || id}"`);
    notify('success', 'Task updated');
    await loadAll();
  };

  const changeTaskStatus = async (task: Task, newStatus: TaskStatus) => {
    if (!supabase || !user || task.status === newStatus) return;
    const completedAt = newStatus === 'completed' ? new Date().toISOString() : null;
    const { error: err } = await supabase
      .from('dw_tasks')
      .update({
        status: newStatus,
        completed_at: completedAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', task.id);
    if (err) {
      notify('error', err.message);
      throw err;
    }

    await supabase.from('dw_task_activity').insert({
      user_id: user.id,
      task_id: task.id,
      action: 'Status changed',
      details: `${task.status.replace('_', ' ')} -> ${newStatus.replace('_', ' ')}`,
    });
    await writeAudit(
      'task',
      task.id,
      'status_changed',
      `Task "${task.title}" marked ${newStatus.replace('_', ' ')}`
    );

    // Recurring task generation when completed (v0.4 rule: create new record, preserve history)
    if (newStatus === 'completed' && task.recurrence_frequency !== 'none') {
      const nextDue = computeNextOccurrenceDate(
        task.due_date || todayISO(),
        task.recurrence_frequency
      );
      const withinEndDate =
        !task.recurrence_end_date || (nextDue && nextDue <= task.recurrence_end_date);

      if (nextDue && withinEndDate) {
        const followingOcc = computeNextOccurrenceDate(nextDue, task.recurrence_frequency);
        const { data: nextTask, error: nextErr } = await supabase
          .from('dw_tasks')
          .insert({
            user_id: user.id,
            project_id: task.project_id,
            title: task.title,
            description: task.description,
            priority: task.priority,
            status: 'pending',
            start_date: nextDue,
            due_date: nextDue,
            notes: task.notes,
            is_archived: false,
            recurrence_frequency: task.recurrence_frequency,
            recurrence_end_date: task.recurrence_end_date,
            next_occurrence_date: followingOcc,
            parent_task_id: task.id,
          })
          .select()
          .single();

        if (!nextErr && nextTask) {
          await supabase.from('dw_task_activity').insert({
            user_id: user.id,
            task_id: nextTask.id,
            action: 'Recurring occurrence generated',
            details: `Scheduled from completed task (${task.recurrence_frequency}) for ${nextDue}`,
          });
          await writeAudit(
            'task',
            nextTask.id,
            'recurrence_created',
            `Generated next ${task.recurrence_frequency} occurrence for "${task.title}" (${nextDue})`
          );
          notify('success', `Completed! Next occurrence scheduled for ${nextDue}`);
          await loadAll();
          return;
        }
      }
    }

    notify('success', `Task marked ${newStatus.replace('_', ' ')}`);
    await loadAll();
  };

  const toggleArchiveTask = async (task: Task) => {
    if (!supabase || !user) return;
    const nextArchived = !task.is_archived;
    const { error: err } = await supabase
      .from('dw_tasks')
      .update({ is_archived: nextArchived, updated_at: new Date().toISOString() })
      .eq('id', task.id);
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await supabase.from('dw_task_activity').insert({
      user_id: user.id,
      task_id: task.id,
      action: nextArchived ? 'Archived' : 'Restored from archive',
      details: nextArchived ? 'Moved out of active list' : 'Restored to active task list',
    });
    await writeAudit(
      'task',
      task.id,
      nextArchived ? 'archived' : 'unarchived',
      `${nextArchived ? 'Archived' : 'Unarchived'} task "${task.title}"`
    );
    notify('success', nextArchived ? 'Task archived' : 'Task restored');
    await loadAll();
  };

  // Invoice mutations
  const createInvoice = async (input: InvoiceInput) => {
    if (!supabase || !user) return;
    const subtotal = input.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0
    );
    const total = Math.max(0, subtotal - Number(input.discount_amount) + Number(input.tax_amount));
    const invoiceNumber = generateInvoiceNumber(data.invoices.length);

    const { data: createdInv, error: invErr } = await supabase
      .from('dw_invoices')
      .insert({
        user_id: user.id,
        invoice_number: invoiceNumber,
        project_id: input.project_id,
        client_name: input.client_name,
        client_email: input.client_email,
        issue_date: input.issue_date,
        due_date: input.due_date,
        status: input.status,
        discount_amount: Number(input.discount_amount),
        tax_amount: Number(input.tax_amount),
        subtotal,
        total_amount: total,
        notes: input.notes,
      })
      .select()
      .single();

    if (invErr || !createdInv) {
      notify('error', invErr?.message || 'Failed to create invoice');
      throw invErr;
    }

    if (input.items.length > 0) {
      const itemRows = input.items.map((item, idx) => ({
        user_id: user.id,
        invoice_id: createdInv.id,
        task_id: item.task_id || null,
        description: item.description,
        quantity: Number(item.quantity),
        unit_price: Number(item.unit_price),
        line_total: Number(item.quantity) * Number(item.unit_price),
        sort_order: idx,
      }));
      const { error: itemsErr } = await supabase.from('dw_invoice_items').insert(itemRows);
      if (itemsErr) {
        notify('error', itemsErr.message);
        throw itemsErr;
      }
    }

    await writeAudit(
      'invoice',
      createdInv.id,
      input.status === 'issued' ? 'issued' : 'draft_created',
      `${input.status === 'issued' ? 'Issued' : 'Created draft'} invoice ${invoiceNumber} (${total.toFixed(2)} LKR)`
    );
    notify('success', `Invoice ${invoiceNumber} saved`);
    await loadAll();
  };

  const updateDraftInvoice = async (invoice: Invoice, input: InvoiceInput) => {
    if (!supabase || !user) return;
    if (invoice.status !== 'draft') {
      notify('error', 'Issued invoices are locked and cannot be edited.');
      return;
    }
    const subtotal = input.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0
    );
    const total = Math.max(0, subtotal - Number(input.discount_amount) + Number(input.tax_amount));

    const { error: invErr } = await supabase
      .from('dw_invoices')
      .update({
        project_id: input.project_id,
        client_name: input.client_name,
        client_email: input.client_email,
        issue_date: input.issue_date,
        due_date: input.due_date,
        status: input.status,
        discount_amount: Number(input.discount_amount),
        tax_amount: Number(input.tax_amount),
        subtotal,
        total_amount: total,
        notes: input.notes,
        updated_at: new Date().toISOString(),
      })
      .eq('id', invoice.id);
    if (invErr) {
      notify('error', invErr.message);
      throw invErr;
    }

    await supabase.from('dw_invoice_items').delete().eq('invoice_id', invoice.id);
    if (input.items.length > 0) {
      const itemRows = input.items.map((item, idx) => ({
        user_id: user.id,
        invoice_id: invoice.id,
        task_id: item.task_id || null,
        description: item.description,
        quantity: Number(item.quantity),
        unit_price: Number(item.unit_price),
        line_total: Number(item.quantity) * Number(item.unit_price),
        sort_order: idx,
      }));
      await supabase.from('dw_invoice_items').insert(itemRows);
    }

    await writeAudit(
      'invoice',
      invoice.id,
      input.status === 'issued' ? 'issued' : 'draft_updated',
      `${input.status === 'issued' ? 'Issued' : 'Updated draft'} invoice ${invoice.invoice_number}`
    );
    notify('success', `Invoice ${invoice.invoice_number} updated`);
    await loadAll();
  };

  const issueInvoice = async (invoice: Invoice) => {
    if (!supabase || !user || invoice.status !== 'draft') return;
    const { error: err } = await supabase
      .from('dw_invoices')
      .update({ status: 'issued', updated_at: new Date().toISOString() })
      .eq('id', invoice.id);
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await writeAudit('invoice', invoice.id, 'issued', `Issued invoice ${invoice.invoice_number}`);
    notify('success', `Invoice ${invoice.invoice_number} issued`);
    await loadAll();
  };

  const voidInvoice = async (invoice: Invoice) => {
    if (!supabase || !user) return;
    const { error: err } = await supabase
      .from('dw_invoices')
      .update({ status: 'void', updated_at: new Date().toISOString() })
      .eq('id', invoice.id);
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await writeAudit('invoice', invoice.id, 'voided', `Voided invoice ${invoice.invoice_number}`);
    notify('success', `Invoice ${invoice.invoice_number} voided`);
    await loadAll();
  };

  const syncInvoicePaidStatus = async (invoiceId: string, additionalPaid: number) => {
    if (!supabase) return;
    const inv = data.invoices.find((i) => i.id === invoiceId);
    if (!inv || inv.status === 'void' || inv.status === 'draft') return;
    const currentPaid = invoicePaidMap.get(invoiceId) || 0;
    const newPaid = currentPaid + additionalPaid;
    const nextStatus = newPaid >= inv.total_amount ? 'paid' : newPaid > 0 ? 'partially_paid' : 'issued';
    await supabase
      .from('dw_invoices')
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq('id', invoiceId);
  };

  // Payments & Advances
  const recordPayment = async (input: {
    invoice_id: string;
    amount: number;
    payment_date: string;
    method: string;
    reference: string;
    notes: string;
  }) => {
    if (!supabase || !user) return;
    const inv = data.invoices.find((i) => i.id === input.invoice_id);
    if (!inv) return;
    const { data: created, error: err } = await supabase
      .from('dw_payments')
      .insert({ ...input, user_id: user.id })
      .select()
      .single();
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await syncInvoicePaidStatus(input.invoice_id, Number(input.amount));
    await writeAudit(
      'payment',
      created.id,
      'received',
      `Received LKR ${Number(input.amount).toLocaleString()} against ${inv.invoice_number}`
    );
    notify('success', 'Payment recorded');
    await loadAll();
  };

  const recordAdvance = async (input: {
    client_name: string;
    project_id: string | null;
    total_amount: number;
    received_date: string;
    reference: string;
    notes: string;
  }) => {
    if (!supabase || !user) return;
    const { data: created, error: err } = await supabase
      .from('dw_advances')
      .insert({ ...input, user_id: user.id })
      .select()
      .single();
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await writeAudit(
      'advance',
      created.id,
      'received',
      `Recorded advance of LKR ${Number(input.total_amount).toLocaleString()} from ${input.client_name}`
    );
    notify('success', 'Advance receipt recorded');
    await loadAll();
  };

  const allocateAdvance = async (
    advance: Advance,
    allocations: { invoice_id: string; amount: number }[]
  ) => {
    if (!supabase || !user) return;
    const validAllocations = allocations.filter((a) => a.amount > 0);
    if (validAllocations.length === 0) return;

    const alreadyUsed = advanceAllocatedMap.get(advance.id) || 0;
    const available = advance.total_amount - alreadyUsed;
    const totalToAllocate = validAllocations.reduce((s, a) => s + a.amount, 0);

    if (totalToAllocate > available + 0.01) {
      notify('error', 'Allocation exceeds remaining advance balance.');
      return;
    }

    for (const alloc of validAllocations) {
      const inv = data.invoices.find((i) => i.id === alloc.invoice_id);
      if (!inv) continue;
      const paid = invoicePaidMap.get(inv.id) || 0;
      const outstanding = Math.max(0, inv.total_amount - paid);
      if (alloc.amount > outstanding + 0.01) {
        notify('error', `Allocation exceeds outstanding balance on ${inv.invoice_number}.`);
        return;
      }
    }

    const rows = validAllocations.map((a) => ({
      user_id: user.id,
      advance_id: advance.id,
      invoice_id: a.invoice_id,
      amount: a.amount,
    }));

    const { error: err } = await supabase.from('dw_advance_allocations').insert(rows);
    if (err) {
      notify('error', err.message);
      throw err;
    }

    for (const alloc of validAllocations) {
      await syncInvoicePaidStatus(alloc.invoice_id, alloc.amount);
      const inv = data.invoices.find((i) => i.id === alloc.invoice_id);
      await writeAudit(
        'advance_allocation',
        advance.id,
        'allocated',
        `Allocated LKR ${alloc.amount.toLocaleString()} from ${advance.client_name} advance to ${inv?.invoice_number || alloc.invoice_id}`
      );
    }

    notify('success', 'Advance allocated across selected invoices');
    await loadAll();
  };

  // Expenses
  const createExpense = async (input: {
    description: string;
    category: string;
    amount: number;
    expense_date: string;
    project_id: string | null;
    notes: string;
  }) => {
    if (!supabase || !user) return;
    const { data: created, error: err } = await supabase
      .from('dw_expenses')
      .insert({ ...input, user_id: user.id })
      .select()
      .single();
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await writeAudit(
      'expense',
      created.id,
      'created',
      `Recorded expense "${input.description}" (${Number(input.amount).toLocaleString()} LKR)`
    );
    notify('success', 'Expense recorded');
    await loadAll();
  };

  const deleteExpense = async (expense: Expense) => {
    if (!supabase || !user) return;
    const { error: err } = await supabase.from('dw_expenses').delete().eq('id', expense.id);
    if (err) {
      notify('error', err.message);
      throw err;
    }
    await writeAudit('expense', expense.id, 'deleted', `Removed expense "${expense.description}"`);
    notify('success', 'Expense deleted');
    await loadAll();
  };

  // Backup & Restore via Express @supabase/server API
  const exportBackup = async () => {
    if (!accessToken) {
      notify('error', 'Sign in required for backup export.');
      return;
    }
    const res = await fetch('/api/backup', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-supabase-url': supabaseUrl,
        'x-supabase-apikey': supabasePublishableKey,
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      notify('error', body.error || 'Backup export failed');
      return;
    }
    const snapshot = await res.json();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dragon-workdesk-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('success', 'Database backup downloaded');
  };

  const restoreBackup = async (file: File) => {
    if (!accessToken) {
      notify('error', 'Sign in required for restore.');
      return;
    }
    const text = await file.text();
    const parsed = JSON.parse(text) as unknown;
    const res = await fetch('/api/restore', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'x-supabase-url': supabaseUrl,
        'x-supabase-apikey': supabasePublishableKey,
      },
      body: JSON.stringify(parsed),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      notify('error', body.error || 'Restore failed');
      return;
    }
    notify('success', 'Database backup restored');
    await loadAll();
  };

  const seedSampleWorkspace = async () => {
    if (!supabase || !user) return;
    const { data: projects, error: projErr } = await supabase
      .from('dw_projects')
      .insert([
        {
          user_id: user.id,
          name: 'Dragoncare',
          client_name: 'Dragon Group',
          description: 'Attendance module, weekly reporting, and system stability',
          color: '#D97706',
          status: 'active',
        },
        {
          user_id: user.id,
          name: 'Client Website',
          client_name: 'Horizon Retail',
          description: 'Homepage redesign, responsive layout, and production deployment',
          color: '#0284C7',
          status: 'active',
        },
        {
          user_id: user.id,
          name: 'RNCOE',
          client_name: 'RNCOE Operations',
          description: 'Website updates and annual event management workflow',
          color: '#16A34A',
          status: 'active',
        },
      ])
      .select();
    if (projErr || !projects) {
      notify('error', projErr?.message || 'Failed seeding projects');
      return;
    }
    const today = todayISO();
    const p1 = projects[0]?.id || null;
    const p2 = projects[1]?.id || null;
    const p3 = projects[2]?.id || null;

    await supabase.from('dw_tasks').insert([
      {
        user_id: user.id,
        project_id: p1,
        title: 'Weekly Attendance Report',
        description: 'Compile branch attendance logs and submit summary to management.',
        priority: 'high',
        status: 'pending',
        start_date: today,
        due_date: today,
        recurrence_frequency: 'weekly',
        next_occurrence_date: computeNextOccurrenceDate(today, 'weekly'),
        notes: 'Every Friday deliverable',
      },
      {
        user_id: user.id,
        project_id: p2,
        title: 'Deploy Responsive Landing Page',
        description: 'Verify mobile breakpoints and push production build.',
        priority: 'urgent',
        status: 'in_progress',
        start_date: today,
        due_date: today,
        recurrence_frequency: 'none',
        notes: 'Awaiting final asset sign-off',
      },
      {
        user_id: user.id,
        project_id: p3,
        title: 'Event Registration Form Update',
        description: 'Publish updated speaker schedule and registration fields.',
        priority: 'medium',
        status: 'completed',
        start_date: today,
        due_date: today,
        completed_at: new Date().toISOString(),
        recurrence_frequency: 'none',
        notes: 'Ready for billing',
      },
    ]);

    await supabase.from('dw_expenses').insert([
      {
        user_id: user.id,
        description: 'Fiber Internet',
        category: 'Internet',
        amount: 3500,
        expense_date: today,
        project_id: p1,
        notes: 'Monthly office connectivity',
      },
      {
        user_id: user.id,
        description: 'Cloud Hosting',
        category: 'Hosting',
        amount: 5000,
        expense_date: today,
        project_id: p2,
        notes: 'Production server allocation',
      },
    ]);

    await writeAudit('workspace', user.id, 'seeded', 'Initialized sample Dragon WorkDesk workspace');
    notify('success', 'Starter workspace data added');
    await loadAll();
  };

  return {
    data,
    loading,
    error,
    needsSchemaSetup,
    toast,
    dismissToast: () => setToast(null),
    reload: loadAll,
    invoicePaidMap,
    advanceAllocatedMap,
    createProject,
    updateProject,
    createTask,
    updateTask,
    changeTaskStatus,
    toggleArchiveTask,
    createInvoice,
    updateDraftInvoice,
    issueInvoice,
    voidInvoice,
    recordPayment,
    recordAdvance,
    allocateAdvance,
    createExpense,
    deleteExpense,
    exportBackup,
    restoreBackup,
    seedSampleWorkspace,
  };
}
