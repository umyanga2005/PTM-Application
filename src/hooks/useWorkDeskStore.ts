import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { computeNextOccurrenceDate, generateInvoiceNumber, todayISO } from '../lib/formatters';
import { db, handleFirestoreError, isAllowedFirebaseUser, OperationType } from '../lib/firebase';
import {
  IMPORTED_AUDIT_LOGS,
  IMPORTED_INVOICE_ITEMS,
  IMPORTED_INVOICES,
  IMPORTED_PROJECTS,
  IMPORTED_TASKS,
} from '../data/importedWorkData';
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
  assigned_by?: string;
  agreed_amount?: number;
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

function toISO(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return String(val);
}

function makeId(): string {
  return crypto.randomUUID();
}

export function useWorkDeskStore(params: {
  user: User | null;
  authReady: boolean;
  isOnline: boolean;
}) {
  const { user, authReady, isOnline } = params;
  const [data, setData] = useState<WorkDeskData>(EMPTY_DATA);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  const uid = user && isAllowedFirebaseUser(user) ? user.uid : null;
  const cacheKey = uid ? `dw_cache_${uid}` : null;

  // Hydrate offline cache immediately when offline
  useEffect(() => {
    if (!uid) {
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
        // ignore cache errors
      }
    }
  }, [uid, isOnline, cacheKey]);

  // Persist snapshot to localStorage when data changes
  useEffect(() => {
    if (!cacheKey || !uid) return;
    try {
      window.localStorage.setItem(cacheKey, JSON.stringify(data));
    } catch {
      // ignore quota
    }
  }, [data, cacheKey, uid]);

  // Real-time Firestore listeners scoped strictly to the authorized user
  useEffect(() => {
    if (!authReady || !uid) return;

    setLoading(true);
    setError(null);

    const readySet = new Set<string>();
    const markReady = (name: string) => {
      readySet.add(name);
      if (readySet.size >= 10) setLoading(false);
    };

    const unsubs: (() => void)[] = [];

    const subscribeCol = <T,>(
      colName: string,
      mapDoc: (raw: Record<string, unknown>, id: string) => T,
      sortFn: (a: T, b: T) => number,
      assignKey: keyof WorkDeskData
    ) => {
      const q = query(collection(db, colName), where('user_id', '==', uid), limit(250));
      const unsub = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs.map((d) => mapDoc(d.data() as Record<string, unknown>, d.id));
          rows.sort(sortFn);
          setData((prev) => ({ ...prev, [assignKey]: rows }));
          markReady(colName);
        },
        (err) => {
          setLoading(false);
          setError(err.message);
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      );
      unsubs.push(unsub);
    };

    subscribeCol<Project>(
      'projects',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        name: String(r.name || ''),
        client_name: String(r.client_name || ''),
        description: String(r.description || ''),
        color: String(r.color || '#D97706'),
        status: (r.status as Project['status']) || 'active',
        created_at: toISO(r.created_at),
        updated_at: toISO(r.updated_at),
      }),
      (a, b) => b.created_at.localeCompare(a.created_at),
      'projects'
    );

    subscribeCol<Task>(
      'tasks',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        project_id: r.project_id ? String(r.project_id) : null,
        title: String(r.title || ''),
        description: String(r.description || ''),
        priority: (r.priority as Task['priority']) || 'medium',
        status: (r.status as Task['status']) || 'pending',
        start_date: r.start_date ? String(r.start_date) : null,
        due_date: r.due_date ? String(r.due_date) : null,
        notes: String(r.notes || ''),
        assigned_by: String(r.assigned_by || ''),
        agreed_amount: Number(r.agreed_amount || 0),
        is_archived: Boolean(r.is_archived),
        recurrence_frequency: (r.recurrence_frequency as Task['recurrence_frequency']) || 'none',
        recurrence_end_date: r.recurrence_end_date ? String(r.recurrence_end_date) : null,
        next_occurrence_date: r.next_occurrence_date ? String(r.next_occurrence_date) : null,
        parent_task_id: r.parent_task_id ? String(r.parent_task_id) : null,
        completed_at: r.completed_at ? String(r.completed_at) : null,
        created_at: toISO(r.created_at),
        updated_at: toISO(r.updated_at),
      }),
      (a, b) => {
        const cmp = (b.start_date || b.created_at).localeCompare(a.start_date || a.created_at);
        if (cmp !== 0) return cmp;
        const aCsv = a.id.startsWith('csv_task_') ? Number(a.id.replace('csv_task_', '')) : 0;
        const bCsv = b.id.startsWith('csv_task_') ? Number(b.id.replace('csv_task_', '')) : 0;
        if (aCsv && bCsv) return bCsv - aCsv;
        return b.created_at.localeCompare(a.created_at);
      },
      'tasks'
    );

    subscribeCol<TaskActivity>(
      'taskActivity',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        task_id: String(r.task_id || ''),
        action: String(r.action || ''),
        details: String(r.details || ''),
        created_at: toISO(r.created_at),
      }),
      (a, b) => b.created_at.localeCompare(a.created_at),
      'taskActivity'
    );

    subscribeCol<Invoice>(
      'invoices',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        invoice_number: String(r.invoice_number || ''),
        project_id: r.project_id ? String(r.project_id) : null,
        client_name: String(r.client_name || ''),
        client_email: String(r.client_email || ''),
        issue_date: String(r.issue_date || ''),
        due_date: String(r.due_date || ''),
        status: (r.status as Invoice['status']) || 'draft',
        discount_amount: Number(r.discount_amount || 0),
        tax_amount: Number(r.tax_amount || 0),
        subtotal: Number(r.subtotal || 0),
        total_amount: Number(r.total_amount || 0),
        notes: String(r.notes || ''),
        created_at: toISO(r.created_at),
        updated_at: toISO(r.updated_at),
      }),
      (a, b) => b.created_at.localeCompare(a.created_at),
      'invoices'
    );

    subscribeCol<InvoiceItem>(
      'invoiceItems',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        invoice_id: String(r.invoice_id || ''),
        task_id: r.task_id ? String(r.task_id) : null,
        description: String(r.description || ''),
        quantity: Number(r.quantity || 1),
        unit_price: Number(r.unit_price || 0),
        line_total: Number(r.line_total || 0),
        sort_order: Number(r.sort_order || 0),
      }),
      (a, b) => a.sort_order - b.sort_order,
      'invoiceItems'
    );

    subscribeCol<Payment>(
      'payments',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        invoice_id: String(r.invoice_id || ''),
        amount: Number(r.amount || 0),
        payment_date: String(r.payment_date || ''),
        method: String(r.method || 'Bank Transfer'),
        reference: String(r.reference || ''),
        notes: String(r.notes || ''),
        created_at: toISO(r.created_at),
      }),
      (a, b) => b.payment_date.localeCompare(a.payment_date),
      'payments'
    );

    subscribeCol<Advance>(
      'advances',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        client_name: String(r.client_name || ''),
        project_id: r.project_id ? String(r.project_id) : null,
        total_amount: Number(r.total_amount || 0),
        received_date: String(r.received_date || ''),
        reference: String(r.reference || ''),
        notes: String(r.notes || ''),
        created_at: toISO(r.created_at),
      }),
      (a, b) => b.received_date.localeCompare(a.received_date),
      'advances'
    );

    subscribeCol<AdvanceAllocation>(
      'advanceAllocations',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        advance_id: String(r.advance_id || ''),
        invoice_id: String(r.invoice_id || ''),
        amount: Number(r.amount || 0),
        allocated_at: toISO(r.allocated_at),
      }),
      (a, b) => b.allocated_at.localeCompare(a.allocated_at),
      'advanceAllocations'
    );

    subscribeCol<Expense>(
      'expenses',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        description: String(r.description || ''),
        category: String(r.category || 'Operations'),
        amount: Number(r.amount || 0),
        expense_date: String(r.expense_date || ''),
        project_id: r.project_id ? String(r.project_id) : null,
        notes: String(r.notes || ''),
        created_at: toISO(r.created_at),
      }),
      (a, b) => b.expense_date.localeCompare(a.expense_date),
      'expenses'
    );

    subscribeCol<AuditLogEntry>(
      'auditLog',
      (r, id) => ({
        id,
        user_id: String(r.user_id || uid),
        entity_type: String(r.entity_type || ''),
        entity_id: String(r.entity_id || ''),
        action: String(r.action || ''),
        summary: String(r.summary || ''),
        metadata: (r.metadata as Record<string, unknown>) || {},
        created_at: toISO(r.created_at),
      }),
      (a, b) => {
        const aTime = String(a.metadata?.original_created_at || a.created_at);
        const bTime = String(b.metadata?.original_created_at || b.created_at);
        const cmp = bTime.localeCompare(aTime);
        if (cmp !== 0) return cmp;
        return Number(b.metadata?.csv_id || 0) - Number(a.metadata?.csv_id || 0);
      },
      'auditLog'
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid]);

  const writeAudit = useCallback(
    async (
      entityType: string,
      entityId: string,
      action: string,
      summary: string,
      metadata: Record<string, unknown> = {}
    ) => {
      if (!uid) return;
      const id = makeId();
      try {
        await setDoc(doc(db, 'auditLog', id), {
          id,
          user_id: uid,
          entity_type: entityType.slice(0, 64),
          entity_id: entityId.slice(0, 128),
          action: action.slice(0, 64),
          summary: summary.slice(0, 500),
          metadata,
          created_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `auditLog/${id}`);
      }
    },
    [uid]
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
    if (!uid) return;
    const id = makeId();
    try {
      await setDoc(doc(db, 'projects', id), {
        id,
        user_id: uid,
        name: input.name.trim().slice(0, 160),
        client_name: input.client_name.trim().slice(0, 160),
        description: input.description.trim().slice(0, 2000),
        color: input.color.slice(0, 32),
        status: 'active',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      await writeAudit('project', id, 'created', `Created project "${input.name}"`);
      notify('success', `Project "${input.name}" created`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create project');
      handleFirestoreError(err, OperationType.CREATE, `projects/${id}`);
    }
  };

  const updateProject = async (
    id: string,
    patch: Partial<Pick<Project, 'name' | 'client_name' | 'description' | 'color' | 'status'>>
  ) => {
    if (!uid) return;
    try {
      await updateDoc(doc(db, 'projects', id), {
        ...patch,
        updated_at: serverTimestamp(),
      });
      await writeAudit('project', id, 'updated', `Updated project ${patch.name || ''}`.trim());
      notify('success', 'Project updated');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update project');
      handleFirestoreError(err, OperationType.UPDATE, `projects/${id}`);
    }
  };

  // Task mutations
  const createTask = async (input: TaskInput) => {
    if (!uid) return;
    const id = makeId();
    const actId = makeId();
    const nextOcc =
      input.recurrence_frequency !== 'none'
        ? computeNextOccurrenceDate(input.due_date || todayISO(), input.recurrence_frequency)
        : null;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'tasks', id), {
        id,
        user_id: uid,
        project_id: input.project_id || null,
        title: input.title.trim().slice(0, 200),
        description: input.description.trim().slice(0, 4000),
        priority: input.priority,
        status: input.status,
        start_date: input.start_date || null,
        due_date: input.due_date || null,
        notes: input.notes.trim().slice(0, 2000),
        assigned_by: (input.assigned_by || '').trim().slice(0, 120),
        agreed_amount: Math.max(0, Number(input.agreed_amount || 0)),
        is_archived: false,
        recurrence_frequency: input.recurrence_frequency,
        recurrence_end_date: input.recurrence_end_date || null,
        next_occurrence_date: nextOcc,
        parent_task_id: null,
        completed_at: input.status === 'completed' ? new Date().toISOString() : null,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      batch.set(doc(db, 'taskActivity', actId), {
        id: actId,
        user_id: uid,
        task_id: id,
        action: 'Task created',
        details: `Priority: ${input.priority} · Status: ${input.status.replace('_', ' ')}`,
        created_at: serverTimestamp(),
      });
      await batch.commit();

      await writeAudit('task', id, 'created', `Created task "${input.title}"`);
      notify('success', `Task "${input.title}" saved`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save task');
      handleFirestoreError(err, OperationType.CREATE, `tasks/${id}`);
    }
  };

  const updateTask = async (id: string, patch: Partial<TaskInput>) => {
    if (!uid) return;
    const existing = data.tasks.find((t) => t.id === id);
    const nextFreq = patch.recurrence_frequency ?? existing?.recurrence_frequency ?? 'none';
    const nextDue = patch.due_date !== undefined ? patch.due_date : existing?.due_date ?? null;
    const nextOcc =
      nextFreq !== 'none' ? computeNextOccurrenceDate(nextDue || todayISO(), nextFreq) : null;

    const sanitizedPatch: Record<string, unknown> = {
      ...(patch.project_id !== undefined ? { project_id: patch.project_id || null } : {}),
      ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 200) } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description.trim().slice(0, 4000) }
        : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.start_date !== undefined ? { start_date: patch.start_date || null } : {}),
      ...(patch.due_date !== undefined ? { due_date: patch.due_date || null } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes.trim().slice(0, 2000) } : {}),
      ...(patch.assigned_by !== undefined
        ? { assigned_by: patch.assigned_by.trim().slice(0, 120) }
        : {}),
      ...(patch.agreed_amount !== undefined
        ? { agreed_amount: Math.max(0, Number(patch.agreed_amount || 0)) }
        : {}),
      ...(patch.recurrence_frequency !== undefined
        ? { recurrence_frequency: patch.recurrence_frequency }
        : {}),
      ...(patch.recurrence_end_date !== undefined
        ? { recurrence_end_date: patch.recurrence_end_date || null }
        : {}),
      next_occurrence_date: nextOcc,
      updated_at: serverTimestamp(),
    };

    if (patch.status !== undefined && patch.status !== existing?.status) {
      sanitizedPatch.completed_at =
        patch.status === 'completed' ? new Date().toISOString() : null;
    }

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tasks', id), sanitizedPatch);
      const actId = makeId();
      batch.set(doc(db, 'taskActivity', actId), {
        id: actId,
        user_id: uid,
        task_id: id,
        action: 'Task updated',
        details: `Updated fields: ${Object.keys(patch).join(', ')}`.slice(0, 1000),
        created_at: serverTimestamp(),
      });
      await batch.commit();

      await writeAudit('task', id, 'updated', `Updated task "${patch.title || existing?.title || id}"`);
      notify('success', 'Task updated');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update task');
      handleFirestoreError(err, OperationType.UPDATE, `tasks/${id}`);
    }
  };

  const changeTaskStatus = async (task: Task, newStatus: TaskStatus) => {
    if (!uid || task.status === newStatus) return;
    const completedAt = newStatus === 'completed' ? new Date().toISOString() : null;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tasks', task.id), {
        status: newStatus,
        completed_at: completedAt,
        updated_at: serverTimestamp(),
      });
      const actId = makeId();
      batch.set(doc(db, 'taskActivity', actId), {
        id: actId,
        user_id: uid,
        task_id: task.id,
        action: 'Status changed',
        details: `${task.status.replace('_', ' ')} -> ${newStatus.replace('_', ' ')}`,
        created_at: serverTimestamp(),
      });

      // Recurring task auto-generation when completed (preserves completed record)
      let createdNextDue: string | null = null;
      let nextTaskId: string | null = null;
      if (newStatus === 'completed' && task.recurrence_frequency !== 'none') {
        const nextDue = computeNextOccurrenceDate(
          task.due_date || todayISO(),
          task.recurrence_frequency
        );
        const withinEndDate =
          !task.recurrence_end_date || (nextDue && nextDue <= task.recurrence_end_date);

        if (nextDue && withinEndDate) {
          createdNextDue = nextDue;
          nextTaskId = makeId();
          const followingOcc = computeNextOccurrenceDate(nextDue, task.recurrence_frequency);
          batch.set(doc(db, 'tasks', nextTaskId), {
            id: nextTaskId,
            user_id: uid,
            project_id: task.project_id,
            title: task.title,
            description: task.description,
            priority: task.priority,
            status: 'pending',
            start_date: nextDue,
            due_date: nextDue,
            notes: task.notes,
            assigned_by: task.assigned_by || '',
            agreed_amount: Number(task.agreed_amount || 0),
            is_archived: false,
            recurrence_frequency: task.recurrence_frequency,
            recurrence_end_date: task.recurrence_end_date,
            next_occurrence_date: followingOcc,
            parent_task_id: task.id,
            completed_at: null,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
          const nextActId = makeId();
          batch.set(doc(db, 'taskActivity', nextActId), {
            id: nextActId,
            user_id: uid,
            task_id: nextTaskId,
            action: 'Recurring occurrence generated',
            details: `Scheduled from completed task (${task.recurrence_frequency}) for ${nextDue}`,
            created_at: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      await writeAudit(
        'task',
        task.id,
        'status_changed',
        `Task "${task.title}" marked ${newStatus.replace('_', ' ')}`
      );
      if (nextTaskId && createdNextDue) {
        await writeAudit(
          'task',
          nextTaskId,
          'recurrence_created',
          `Generated next ${task.recurrence_frequency} occurrence for "${task.title}" (${createdNextDue})`
        );
        notify('success', `Completed! Next occurrence scheduled for ${createdNextDue}`);
      } else {
        notify('success', `Task marked ${newStatus.replace('_', ' ')}`);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to change task status');
      handleFirestoreError(err, OperationType.UPDATE, `tasks/${task.id}`);
    }
  };

  const toggleArchiveTask = async (task: Task) => {
    if (!uid) return;
    const nextArchived = !task.is_archived;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tasks', task.id), {
        is_archived: nextArchived,
        updated_at: serverTimestamp(),
      });
      const actId = makeId();
      batch.set(doc(db, 'taskActivity', actId), {
        id: actId,
        user_id: uid,
        task_id: task.id,
        action: nextArchived ? 'Archived' : 'Restored from archive',
        details: nextArchived ? 'Moved out of active list' : 'Restored to active task list',
        created_at: serverTimestamp(),
      });
      await batch.commit();

      await writeAudit(
        'task',
        task.id,
        nextArchived ? 'archived' : 'unarchived',
        `${nextArchived ? 'Archived' : 'Unarchived'} task "${task.title}"`
      );
      notify('success', nextArchived ? 'Task archived' : 'Task restored');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update archive status');
      handleFirestoreError(err, OperationType.UPDATE, `tasks/${task.id}`);
    }
  };

  // Invoice mutations
  const createInvoice = async (input: InvoiceInput) => {
    if (!uid) return;
    const invId = makeId();
    const subtotal = input.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0
    );
    const total = Math.max(0, subtotal - Number(input.discount_amount) + Number(input.tax_amount));
    const invoiceNumber = generateInvoiceNumber(data.invoices.length);

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'invoices', invId), {
        id: invId,
        user_id: uid,
        invoice_number: invoiceNumber,
        project_id: input.project_id || null,
        client_name: input.client_name.trim().slice(0, 160),
        client_email: input.client_email.trim().slice(0, 160),
        issue_date: input.issue_date,
        due_date: input.due_date,
        status: input.status,
        discount_amount: Number(input.discount_amount),
        tax_amount: Number(input.tax_amount),
        subtotal,
        total_amount: total,
        notes: input.notes.trim().slice(0, 2000),
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      input.items.forEach((item, idx) => {
        const itemId = makeId();
        batch.set(doc(db, 'invoiceItems', itemId), {
          id: itemId,
          user_id: uid,
          invoice_id: invId,
          task_id: item.task_id || null,
          description: item.description.trim().slice(0, 400),
          quantity: Number(item.quantity),
          unit_price: Number(item.unit_price),
          line_total: Number(item.quantity) * Number(item.unit_price),
          sort_order: idx,
        });
      });

      await batch.commit();
      await writeAudit(
        'invoice',
        invId,
        input.status === 'issued' ? 'issued' : 'draft_created',
        `${input.status === 'issued' ? 'Issued' : 'Created draft'} invoice ${invoiceNumber} (${total.toFixed(2)} LKR)`
      );
      notify('success', `Invoice ${invoiceNumber} saved`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create invoice');
      handleFirestoreError(err, OperationType.CREATE, `invoices/${invId}`);
    }
  };

  const updateDraftInvoice = async (invoice: Invoice, input: InvoiceInput) => {
    if (!uid) return;
    if (invoice.status !== 'draft') {
      notify('error', 'Issued invoices are locked and cannot be edited.');
      return;
    }
    const subtotal = input.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0
    );
    const total = Math.max(0, subtotal - Number(input.discount_amount) + Number(input.tax_amount));

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'invoices', invoice.id), {
        project_id: input.project_id || null,
        client_name: input.client_name.trim().slice(0, 160),
        client_email: input.client_email.trim().slice(0, 160),
        issue_date: input.issue_date,
        due_date: input.due_date,
        status: input.status,
        discount_amount: Number(input.discount_amount),
        tax_amount: Number(input.tax_amount),
        subtotal,
        total_amount: total,
        notes: input.notes.trim().slice(0, 2000),
        updated_at: serverTimestamp(),
      });

      const oldItems = data.invoiceItems.filter((it) => it.invoice_id === invoice.id);
      oldItems.forEach((old) => {
        batch.delete(doc(db, 'invoiceItems', old.id));
      });

      input.items.forEach((item, idx) => {
        const itemId = makeId();
        batch.set(doc(db, 'invoiceItems', itemId), {
          id: itemId,
          user_id: uid,
          invoice_id: invoice.id,
          task_id: item.task_id || null,
          description: item.description.trim().slice(0, 400),
          quantity: Number(item.quantity),
          unit_price: Number(item.unit_price),
          line_total: Number(item.quantity) * Number(item.unit_price),
          sort_order: idx,
        });
      });

      await batch.commit();
      await writeAudit(
        'invoice',
        invoice.id,
        input.status === 'issued' ? 'issued' : 'draft_updated',
        `${input.status === 'issued' ? 'Issued' : 'Updated draft'} invoice ${invoice.invoice_number}`
      );
      notify('success', `Invoice ${invoice.invoice_number} updated`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update draft invoice');
      handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
    }
  };

  const issueInvoice = async (invoice: Invoice) => {
    if (!uid || invoice.status !== 'draft') return;
    try {
      await updateDoc(doc(db, 'invoices', invoice.id), {
        status: 'issued',
        updated_at: serverTimestamp(),
      });
      await writeAudit('invoice', invoice.id, 'issued', `Issued invoice ${invoice.invoice_number}`);
      notify('success', `Invoice ${invoice.invoice_number} issued`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to issue invoice');
      handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
    }
  };

  const voidInvoice = async (invoice: Invoice) => {
    if (!uid) return;
    try {
      await updateDoc(doc(db, 'invoices', invoice.id), {
        status: 'void',
        updated_at: serverTimestamp(),
      });
      await writeAudit('invoice', invoice.id, 'voided', `Voided invoice ${invoice.invoice_number}`);
      notify('success', `Invoice ${invoice.invoice_number} voided`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to void invoice');
      handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
    }
  };

  const recordPayment = async (input: {
    invoice_id: string;
    amount: number;
    payment_date: string;
    method: string;
    reference: string;
    notes: string;
  }) => {
    if (!uid) return;
    const inv = data.invoices.find((i) => i.id === input.invoice_id);
    if (!inv) return;

    const payId = makeId();
    const currentPaid = invoicePaidMap.get(inv.id) || 0;
    const newPaid = currentPaid + Number(input.amount);
    const nextStatus =
      newPaid >= inv.total_amount ? 'paid' : newPaid > 0 ? 'partially_paid' : 'issued';

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'payments', payId), {
        id: payId,
        user_id: uid,
        invoice_id: input.invoice_id,
        amount: Number(input.amount),
        payment_date: input.payment_date,
        method: input.method.slice(0, 64),
        reference: input.reference.trim().slice(0, 160),
        notes: input.notes.trim().slice(0, 1000),
        created_at: serverTimestamp(),
      });
      if (inv.status !== 'void' && inv.status !== 'draft') {
        batch.update(doc(db, 'invoices', inv.id), {
          status: nextStatus,
          updated_at: serverTimestamp(),
        });
      }
      await batch.commit();

      await writeAudit(
        'payment',
        payId,
        'received',
        `Received LKR ${Number(input.amount).toLocaleString()} against ${inv.invoice_number}`
      );
      notify('success', 'Payment recorded');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to record payment');
      handleFirestoreError(err, OperationType.CREATE, `payments/${payId}`);
    }
  };

  const recordAdvance = async (input: {
    client_name: string;
    project_id: string | null;
    total_amount: number;
    received_date: string;
    reference: string;
    notes: string;
  }) => {
    if (!uid) return;
    const advId = makeId();
    try {
      await setDoc(doc(db, 'advances', advId), {
        id: advId,
        user_id: uid,
        client_name: input.client_name.trim().slice(0, 160),
        project_id: input.project_id || null,
        total_amount: Number(input.total_amount),
        received_date: input.received_date,
        reference: input.reference.trim().slice(0, 160),
        notes: input.notes.trim().slice(0, 1000),
        created_at: serverTimestamp(),
      });
      await writeAudit(
        'advance',
        advId,
        'received',
        `Recorded advance of LKR ${Number(input.total_amount).toLocaleString()} from ${input.client_name}`
      );
      notify('success', 'Advance receipt recorded');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to record advance');
      handleFirestoreError(err, OperationType.CREATE, `advances/${advId}`);
    }
  };

  const allocateAdvance = async (
    advance: Advance,
    allocations: { invoice_id: string; amount: number }[]
  ) => {
    if (!uid) return;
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

    try {
      const batch = writeBatch(db);
      for (const alloc of validAllocations) {
        const allocId = makeId();
        batch.set(doc(db, 'advanceAllocations', allocId), {
          id: allocId,
          user_id: uid,
          advance_id: advance.id,
          invoice_id: alloc.invoice_id,
          amount: Number(alloc.amount),
          allocated_at: serverTimestamp(),
        });
        const inv = data.invoices.find((i) => i.id === alloc.invoice_id);
        if (inv && inv.status !== 'void' && inv.status !== 'draft') {
          const newPaid = (invoicePaidMap.get(inv.id) || 0) + Number(alloc.amount);
          const nextStatus =
            newPaid >= inv.total_amount ? 'paid' : newPaid > 0 ? 'partially_paid' : 'issued';
          batch.update(doc(db, 'invoices', inv.id), {
            status: nextStatus,
            updated_at: serverTimestamp(),
          });
        }
      }
      await batch.commit();

      for (const alloc of validAllocations) {
        const inv = data.invoices.find((i) => i.id === alloc.invoice_id);
        await writeAudit(
          'advance_allocation',
          advance.id,
          'allocated',
          `Allocated LKR ${alloc.amount.toLocaleString()} from ${advance.client_name} advance to ${inv?.invoice_number || alloc.invoice_id}`
        );
      }

      notify('success', 'Advance allocated across selected invoices');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to allocate advance');
      handleFirestoreError(err, OperationType.WRITE, `advanceAllocations`);
    }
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
    if (!uid) return;
    const expId = makeId();
    try {
      await setDoc(doc(db, 'expenses', expId), {
        id: expId,
        user_id: uid,
        description: input.description.trim().slice(0, 200),
        category: input.category.slice(0, 80),
        amount: Number(input.amount),
        expense_date: input.expense_date,
        project_id: input.project_id || null,
        notes: input.notes.trim().slice(0, 1000),
        created_at: serverTimestamp(),
      });
      await writeAudit(
        'expense',
        expId,
        'created',
        `Recorded expense "${input.description}" (${Number(input.amount).toLocaleString()} LKR)`
      );
      notify('success', 'Expense recorded');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to record expense');
      handleFirestoreError(err, OperationType.CREATE, `expenses/${expId}`);
    }
  };

  const deleteExpense = async (expense: Expense) => {
    if (!uid) return;
    try {
      await deleteDoc(doc(db, 'expenses', expense.id));
      await writeAudit('expense', expense.id, 'deleted', `Removed expense "${expense.description}"`);
      notify('success', 'Expense deleted');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete expense');
      handleFirestoreError(err, OperationType.DELETE, `expenses/${expense.id}`);
    }
  };

  // JSON Backup Export & Restore
  const exportBackup = async () => {
    const snapshot = {
      app: 'Dragon DevDesk',
      version: '0.4',
      exportedAt: new Date().toISOString(),
      userEmail: user?.email || null,
      tables: {
        projects: data.projects,
        tasks: data.tasks,
        taskActivity: data.taskActivity,
        invoices: data.invoices,
        invoiceItems: data.invoiceItems,
        payments: data.payments,
        advances: data.advances,
        advanceAllocations: data.advanceAllocations,
        expenses: data.expenses,
        auditLog: data.auditLog,
      },
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dragon-devdesk-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('success', 'Database backup downloaded');
  };

  const restoreBackup = async (file: File) => {
    if (!uid) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { tables?: Record<string, Record<string, unknown>[]> };
      if (!parsed?.tables || typeof parsed.tables !== 'object') {
        notify('error', 'Invalid backup JSON format.');
        return;
      }

      const validId = (val: unknown) =>
        typeof val === 'string' && val.length >= 1 && val.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(val);

      const getRows = (colName: string) =>
        parsed.tables?.[colName] ||
        parsed.tables?.[`dw_${colName.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}`] ||
        [];

      const knownProjects = new Set(data.projects.map((p) => p.id));
      const knownTasks = new Set(data.tasks.map((t) => t.id));
      const knownInvoices = new Set(data.invoices.map((i) => i.id));
      const knownAdvances = new Set(data.advances.map((a) => a.id));

      const existingIdsByCol: Record<string, Set<string>> = {
        projects: new Set(data.projects.map((x) => x.id)),
        tasks: new Set(data.tasks.map((x) => x.id)),
        taskActivity: new Set(data.taskActivity.map((x) => x.id)),
        invoices: new Set(data.invoices.map((x) => x.id)),
        invoiceItems: new Set(data.invoiceItems.map((x) => x.id)),
        payments: new Set(data.payments.map((x) => x.id)),
        advances: new Set(data.advances.map((x) => x.id)),
        advanceAllocations: new Set(data.advanceAllocations.map((x) => x.id)),
        expenses: new Set(data.expenses.map((x) => x.id)),
      };

      const commitDocs = async (colName: string, docs: Record<string, unknown>[]) => {
        const chunkSize =
          colName === 'tasks' || colName === 'invoiceItems' || colName === 'advanceAllocations'
            ? 5
            : 100;
        for (let i = 0; i < docs.length; i += chunkSize) {
          const chunk = docs.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          for (const d of chunk) {
            batch.set(doc(db, colName, String(d.id)), d);
          }
          await batch.commit();
        }
      };

      const projectDocs: Record<string, unknown>[] = [];
      for (const r of getRows('projects')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.projects.has(id)) continue;
        knownProjects.add(id);
        projectDocs.push({
          id,
          user_id: uid,
          name: String(r.name || 'Untitled Project').slice(0, 160),
          client_name: String(r.client_name || '').slice(0, 160),
          description: String(r.description || '').slice(0, 2000),
          color: String(r.color || '#D97706').slice(0, 32),
          status: ['active', 'completed', 'archived'].includes(String(r.status))
            ? String(r.status)
            : 'active',
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }
      await commitDocs('projects', projectDocs);

      const taskDocs: Record<string, unknown>[] = [];
      for (const r of getRows('tasks')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.tasks.has(id)) continue;
        knownTasks.add(id);
        const projId = validId(r.project_id) && knownProjects.has(String(r.project_id)) ? String(r.project_id) : null;
        taskDocs.push({
          id,
          user_id: uid,
          project_id: projId,
          title: String(r.title || 'Untitled Task').slice(0, 200),
          description: String(r.description || '').slice(0, 4000),
          priority: ['low', 'medium', 'high', 'urgent'].includes(String(r.priority))
            ? String(r.priority)
            : 'medium',
          status: ['pending', 'in_progress', 'completed'].includes(String(r.status))
            ? String(r.status)
            : 'pending',
          start_date: r.start_date ? String(r.start_date).slice(0, 32) : null,
          due_date: r.due_date ? String(r.due_date).slice(0, 32) : null,
          notes: String(r.notes || '').slice(0, 2000),
          assigned_by: String(r.assigned_by || '').slice(0, 120),
          agreed_amount: Math.max(0, Number(r.agreed_amount || 0)),
          is_archived: Boolean(r.is_archived),
          recurrence_frequency: ['none', 'daily', 'weekly', 'monthly'].includes(String(r.recurrence_frequency))
            ? String(r.recurrence_frequency)
            : 'none',
          recurrence_end_date: r.recurrence_end_date ? String(r.recurrence_end_date).slice(0, 32) : null,
          next_occurrence_date: r.next_occurrence_date ? String(r.next_occurrence_date).slice(0, 32) : null,
          parent_task_id:
            validId(r.parent_task_id) && knownTasks.has(String(r.parent_task_id))
              ? String(r.parent_task_id)
              : null,
          completed_at: r.completed_at ? String(r.completed_at).slice(0, 64) : null,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }
      await commitDocs('tasks', taskDocs);

      const actDocs: Record<string, unknown>[] = [];
      for (const r of getRows('taskActivity')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.taskActivity.has(id)) continue;
        if (!validId(r.task_id) || !knownTasks.has(String(r.task_id))) continue;
        actDocs.push({
          id,
          user_id: uid,
          task_id: String(r.task_id),
          action: String(r.action || 'Activity').slice(0, 120),
          details: String(r.details || '').slice(0, 1000),
          created_at: serverTimestamp(),
        });
      }
      await commitDocs('taskActivity', actDocs);

      const invDocs: Record<string, unknown>[] = [];
      for (const r of getRows('invoices')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.invoices.has(id)) continue;
        knownInvoices.add(id);
        const projId = validId(r.project_id) && knownProjects.has(String(r.project_id)) ? String(r.project_id) : null;
        invDocs.push({
          id,
          user_id: uid,
          invoice_number: String(r.invoice_number || `INV-${id.slice(0, 6)}`).slice(0, 64),
          project_id: projId,
          client_name: String(r.client_name || 'Client').slice(0, 160),
          client_email: String(r.client_email || '').slice(0, 160),
          issue_date: String(r.issue_date || todayISO()).slice(0, 32),
          due_date: String(r.due_date || todayISO()).slice(0, 32),
          status: ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'void'].includes(String(r.status))
            ? String(r.status)
            : 'draft',
          discount_amount: Math.max(0, Number(r.discount_amount || 0)),
          tax_amount: Math.max(0, Number(r.tax_amount || 0)),
          subtotal: Math.max(0, Number(r.subtotal || 0)),
          total_amount: Math.max(0, Number(r.total_amount || 0)),
          notes: String(r.notes || '').slice(0, 2000),
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }
      await commitDocs('invoices', invDocs);

      const itemDocs: Record<string, unknown>[] = [];
      for (const r of getRows('invoiceItems')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.invoiceItems.has(id)) continue;
        if (!validId(r.invoice_id) || !knownInvoices.has(String(r.invoice_id))) continue;
        const qty = Math.max(0.01, Number(r.quantity || 1));
        const unit = Math.max(0, Number(r.unit_price || 0));
        itemDocs.push({
          id,
          user_id: uid,
          invoice_id: String(r.invoice_id),
          task_id: validId(r.task_id) && knownTasks.has(String(r.task_id)) ? String(r.task_id) : null,
          description: String(r.description || 'Item').slice(0, 400),
          quantity: qty,
          unit_price: unit,
          line_total: Math.max(0, Number(r.line_total ?? qty * unit)),
          sort_order: Math.max(0, Math.floor(Number(r.sort_order || 0))),
        });
      }
      await commitDocs('invoiceItems', itemDocs);

      const payDocs: Record<string, unknown>[] = [];
      for (const r of getRows('payments')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.payments.has(id)) continue;
        if (!validId(r.invoice_id) || !knownInvoices.has(String(r.invoice_id))) continue;
        const amt = Number(r.amount || 0);
        if (amt <= 0) continue;
        payDocs.push({
          id,
          user_id: uid,
          invoice_id: String(r.invoice_id),
          amount: amt,
          payment_date: String(r.payment_date || todayISO()).slice(0, 32),
          method: String(r.method || 'Bank Transfer').slice(0, 64),
          reference: String(r.reference || '').slice(0, 160),
          notes: String(r.notes || '').slice(0, 1000),
          created_at: serverTimestamp(),
        });
      }
      await commitDocs('payments', payDocs);

      const advDocs: Record<string, unknown>[] = [];
      for (const r of getRows('advances')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.advances.has(id)) continue;
        const amt = Number(r.total_amount || 0);
        if (amt <= 0) continue;
        knownAdvances.add(id);
        const projId = validId(r.project_id) && knownProjects.has(String(r.project_id)) ? String(r.project_id) : null;
        advDocs.push({
          id,
          user_id: uid,
          client_name: String(r.client_name || 'Client').slice(0, 160),
          project_id: projId,
          total_amount: amt,
          received_date: String(r.received_date || todayISO()).slice(0, 32),
          reference: String(r.reference || '').slice(0, 160),
          notes: String(r.notes || '').slice(0, 1000),
          created_at: serverTimestamp(),
        });
      }
      await commitDocs('advances', advDocs);

      const allocDocs: Record<string, unknown>[] = [];
      for (const r of getRows('advanceAllocations')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.advanceAllocations.has(id)) continue;
        if (!validId(r.advance_id) || !knownAdvances.has(String(r.advance_id))) continue;
        if (!validId(r.invoice_id) || !knownInvoices.has(String(r.invoice_id))) continue;
        const amt = Number(r.amount || 0);
        if (amt <= 0) continue;
        allocDocs.push({
          id,
          user_id: uid,
          advance_id: String(r.advance_id),
          invoice_id: String(r.invoice_id),
          amount: amt,
          allocated_at: serverTimestamp(),
        });
      }
      await commitDocs('advanceAllocations', allocDocs);

      const expDocs: Record<string, unknown>[] = [];
      for (const r of getRows('expenses')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.expenses.has(id)) continue;
        const projId = validId(r.project_id) && knownProjects.has(String(r.project_id)) ? String(r.project_id) : null;
        expDocs.push({
          id,
          user_id: uid,
          description: String(r.description || 'Expense').slice(0, 200),
          category: String(r.category || 'Operations').slice(0, 80),
          amount: Math.max(0, Number(r.amount || 0)),
          expense_date: String(r.expense_date || todayISO()).slice(0, 32),
          project_id: projId,
          notes: String(r.notes || '').slice(0, 1000),
          created_at: serverTimestamp(),
        });
      }
      await commitDocs('expenses', expDocs);

      await writeAudit('database', 'restore', 'restore', 'Restored workspace database snapshot');
      notify('success', 'Database backup restored');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Restore failed');
    }
  };

  const importAttachedCSVData = useCallback(
    async (silent = false) => {
      if (!uid) return;
      try {
        const existingProjects = new Set(data.projects.map((p) => p.id));
        const existingTasks = new Set(data.tasks.map((t) => t.id));
        const existingInvoices = new Set(data.invoices.map((i) => i.id));
        const existingItems = new Set(data.invoiceItems.map((it) => it.id));
        const existingAudit = new Set(data.auditLog.map((a) => a.id));

        const commitChunked = async (
          colName: string,
          docs: Record<string, unknown>[],
          chunkSize: number
        ) => {
          for (let i = 0; i < docs.length; i += chunkSize) {
            const batch = writeBatch(db);
            for (const d of docs.slice(i, i + chunkSize)) {
              batch.set(doc(db, colName, String(d.id)), d);
            }
            await batch.commit();
          }
        };

        const projDocs = IMPORTED_PROJECTS.filter((p) => !existingProjects.has(p.id)).map((p) => ({
          id: p.id,
          user_id: uid,
          name: p.name,
          client_name: p.client_name,
          description: p.description,
          color: p.color,
          status: p.status,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        }));
        await commitChunked('projects', projDocs, 20);

        const taskDocs = IMPORTED_TASKS.filter((t) => !existingTasks.has(t.id)).map((t) => ({
          id: t.id,
          user_id: uid,
          project_id: t.project_id,
          title: t.title,
          description: t.description,
          priority: t.priority,
          status: t.status,
          start_date: t.start_date,
          due_date: t.due_date,
          notes: t.notes,
          assigned_by: t.assigned_by,
          agreed_amount: t.agreed_amount,
          is_archived: t.is_archived,
          recurrence_frequency: t.recurrence_frequency,
          recurrence_end_date: t.recurrence_end_date,
          next_occurrence_date: t.next_occurrence_date,
          parent_task_id: t.parent_task_id,
          completed_at: t.completed_at,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        }));
        await commitChunked('tasks', taskDocs, 5);

        const invDocs = IMPORTED_INVOICES.filter((inv) => !existingInvoices.has(inv.id)).map(
          (inv) => ({
            id: inv.id,
            user_id: uid,
            invoice_number: inv.invoice_number,
            project_id: inv.project_id,
            client_name: inv.client_name,
            client_email: inv.client_email,
            issue_date: inv.issue_date,
            due_date: inv.due_date,
            status: inv.status,
            discount_amount: inv.discount_amount,
            tax_amount: inv.tax_amount,
            subtotal: inv.subtotal,
            total_amount: inv.total_amount,
            notes: inv.notes,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          })
        );
        await commitChunked('invoices', invDocs, 20);

        const itemDocs = IMPORTED_INVOICE_ITEMS.filter((it) => !existingItems.has(it.id)).map(
          (it) => ({
            id: it.id,
            user_id: uid,
            invoice_id: it.invoice_id,
            task_id: it.task_id,
            description: it.description,
            quantity: it.quantity,
            unit_price: it.unit_price,
            line_total: it.line_total,
            sort_order: it.sort_order,
          })
        );
        await commitChunked('invoiceItems', itemDocs, 5);

        const auditDocs = IMPORTED_AUDIT_LOGS.filter((a) => !existingAudit.has(a.id)).map((a) => ({
          id: a.id,
          user_id: uid,
          entity_type: a.entity_type,
          entity_id: a.entity_id,
          action: a.action,
          summary: a.summary,
          metadata: a.metadata,
          created_at: serverTimestamp(),
        }));
        await commitChunked('auditLog', auditDocs, 50);

        if (!silent) {
          const importedTotal =
            projDocs.length + taskDocs.length + invDocs.length + itemDocs.length + auditDocs.length;
          notify(
            'success',
            importedTotal > 0
              ? `Loaded ${taskDocs.length} tasks, ${projDocs.length} projects & invoice history into Firebase`
              : 'All CSV records are already loaded in Firebase'
          );
        }
      } catch (err) {
        if (!silent) {
          notify('error', err instanceof Error ? err.message : 'Failed to import CSV data');
        }
        handleFirestoreError(err, OperationType.WRITE, 'tasks');
      }
    },
    [
      uid,
      data.projects,
      data.tasks,
      data.invoices,
      data.invoiceItems,
      data.auditLog,
      notify,
    ]
  );

  // One-time automatic preload of attached CSV history when the Firebase workspace is brand new
  useEffect(() => {
    if (!authReady || !uid || loading || !isOnline) return;
    const flagKey = `dd_csv_imported_${uid}`;
    if (window.localStorage.getItem(flagKey)) return;

    const isEmpty =
      data.projects.length === 0 &&
      data.tasks.length === 0 &&
      data.invoices.length === 0 &&
      data.auditLog.length === 0;

    if (isEmpty) {
      window.localStorage.setItem(flagKey, '1');
      void importAttachedCSVData(false);
    } else {
      window.localStorage.setItem(flagKey, '1');
    }
  }, [
    authReady,
    uid,
    loading,
    isOnline,
    data.projects.length,
    data.tasks.length,
    data.invoices.length,
    data.auditLog.length,
    importAttachedCSVData,
  ]);

  const seedSampleWorkspace = async () => {
    await importAttachedCSVData(false);
  };

  return {
    data,
    loading,
    error,
    toast,
    dismissToast: () => setToast(null),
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
    importAttachedCSVData,
    seedSampleWorkspace,
  };
}
