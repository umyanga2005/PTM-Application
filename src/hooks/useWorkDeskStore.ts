import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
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
import {
  computeDaysBetweenISO,
  computeNextOccurrenceDate,
  generateInvoiceNumber,
  generateQuotationNumber,
  saveOrShareBlob,
  todayISO,
} from '../lib/formatters';
import {
  decryptWorkspaceSnapshot,
  encryptWorkspaceSnapshot,
  loadBackupScheduleConfig,
  saveBackupScheduleConfig,
  type EncryptedBackupEnvelope,
} from '../lib/cryptoBackup';
import { db, handleFirestoreError, isAllowedFirebaseUser, OperationType } from '../lib/firebase';
import {
  IMPORTED_AUDIT_LOGS,
  IMPORTED_INVOICE_ITEMS,
  IMPORTED_INVOICES,
  IMPORTED_PROJECTS,
  IMPORTED_TASKS,
} from '../data/importedWorkData';
import type {
  ActiveTimerState,
  Advance,
  AdvanceAllocation,
  AuditLogEntry,
  EncryptedBackup,
  EncryptedBackupScheduleConfig,
  Expense,
  FirestoreSyncStatus,
  Invoice,
  InvoiceItem,
  OverdueInvoiceReminder,
  Payment,
  Project,
  Quotation,
  QuotationItem,
  QuotationStatus,
  RecurrenceFrequency,
  Task,
  TaskActivity,
  TaskBillingInfo,
  TaskBillingState,
  TaskPriority,
  TaskStatus,
  TimeEntry,
  WorkDeskData,
} from '../types/workdesk';

const EMPTY_DATA: WorkDeskData = {
  projects: [],
  tasks: [],
  taskActivity: [],
  timeEntries: [],
  quotations: [],
  quotationItems: [],
  invoices: [],
  invoiceItems: [],
  payments: [],
  advances: [],
  advanceAllocations: [],
  expenses: [],
  encryptedBackups: [],
  auditLog: [],
};

const DEFAULT_ACTIVE_TIMER: ActiveTimerState = {
  running: false,
  startedAtMs: null,
  accumulatedSeconds: 0,
  project_id: null,
  task_id: null,
  description: '',
  hourly_rate: 0,
  billable: true,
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
  time_entry_ids?: string[];
}

export interface QuotationInput {
  project_id: string | null;
  client_name: string;
  client_email: string;
  issue_date: string;
  valid_until: string;
  discount_amount: number;
  tax_amount: number;
  notes: string;
  status: Exclude<QuotationStatus, 'converted'>;
  items: InvoiceLineInput[];
}

export interface TimeEntryInput {
  project_id: string | null;
  task_id: string | null;
  description: string;
  entry_date: string;
  duration_seconds: number;
  hourly_rate: number;
  billable: boolean;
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

function createCollectionSpecs(uid: string) {
  return [
    {
      colName: 'projects',
      assignKey: 'projects' as const,
      mapDoc: (r: Record<string, unknown>, id: string): Project => ({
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
      sortFn: (a: Project, b: Project) => b.created_at.localeCompare(a.created_at),
    },
    {
      colName: 'tasks',
      assignKey: 'tasks' as const,
      mapDoc: (r: Record<string, unknown>, id: string): Task => ({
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
      sortFn: (a: Task, b: Task) => {
        const cmp = (b.start_date || b.created_at).localeCompare(a.start_date || a.created_at);
        if (cmp !== 0) return cmp;
        const aCsv = a.id.startsWith('csv_task_') ? Number(a.id.replace('csv_task_', '')) : 0;
        const bCsv = b.id.startsWith('csv_task_') ? Number(b.id.replace('csv_task_', '')) : 0;
        if (aCsv && bCsv) return bCsv - aCsv;
        return b.created_at.localeCompare(a.created_at);
      },
    },
    {
      colName: 'taskActivity',
      assignKey: 'taskActivity' as const,
      mapDoc: (r: Record<string, unknown>, id: string): TaskActivity => ({
        id,
        user_id: String(r.user_id || uid),
        task_id: String(r.task_id || ''),
        action: String(r.action || ''),
        details: String(r.details || ''),
        created_at: toISO(r.created_at),
      }),
      sortFn: (a: TaskActivity, b: TaskActivity) => b.created_at.localeCompare(a.created_at),
    },
    {
      colName: 'timeEntries',
      assignKey: 'timeEntries' as const,
      mapDoc: (r: Record<string, unknown>, id: string): TimeEntry => ({
        id,
        user_id: String(r.user_id || uid),
        project_id: r.project_id ? String(r.project_id) : null,
        task_id: r.task_id ? String(r.task_id) : null,
        description: String(r.description || ''),
        entry_date: String(r.entry_date || ''),
        duration_seconds: Math.max(1, Math.floor(Number(r.duration_seconds || 1))),
        hourly_rate: Math.max(0, Number(r.hourly_rate || 0)),
        billable: Boolean(r.billable),
        billed_invoice_id: r.billed_invoice_id ? String(r.billed_invoice_id) : null,
        created_at: toISO(r.created_at),
        updated_at: toISO(r.updated_at),
      }),
      sortFn: (a: TimeEntry, b: TimeEntry) => {
        const cmp = b.entry_date.localeCompare(a.entry_date);
        return cmp !== 0 ? cmp : b.created_at.localeCompare(a.created_at);
      },
    },
    {
      colName: 'quotations',
      assignKey: 'quotations' as const,
      mapDoc: (r: Record<string, unknown>, id: string): Quotation => ({
        id,
        user_id: String(r.user_id || uid),
        quote_number: String(r.quote_number || ''),
        project_id: r.project_id ? String(r.project_id) : null,
        client_name: String(r.client_name || ''),
        client_email: String(r.client_email || ''),
        issue_date: String(r.issue_date || ''),
        valid_until: String(r.valid_until || ''),
        status: (r.status as QuotationStatus) || 'draft',
        converted_invoice_id: r.converted_invoice_id ? String(r.converted_invoice_id) : null,
        discount_amount: Number(r.discount_amount || 0),
        tax_amount: Number(r.tax_amount || 0),
        subtotal: Number(r.subtotal || 0),
        total_amount: Number(r.total_amount || 0),
        notes: String(r.notes || ''),
        created_at: toISO(r.created_at),
        updated_at: toISO(r.updated_at),
      }),
      sortFn: (a: Quotation, b: Quotation) => b.created_at.localeCompare(a.created_at),
    },
    {
      colName: 'quotationItems',
      assignKey: 'quotationItems' as const,
      mapDoc: (r: Record<string, unknown>, id: string): QuotationItem => ({
        id,
        user_id: String(r.user_id || uid),
        quotation_id: String(r.quotation_id || ''),
        task_id: r.task_id ? String(r.task_id) : null,
        description: String(r.description || ''),
        quantity: Number(r.quantity || 1),
        unit_price: Number(r.unit_price || 0),
        line_total: Number(r.line_total || 0),
        sort_order: Number(r.sort_order || 0),
      }),
      sortFn: (a: QuotationItem, b: QuotationItem) => a.sort_order - b.sort_order,
    },
    {
      colName: 'invoices',
      assignKey: 'invoices' as const,
      mapDoc: (r: Record<string, unknown>, id: string): Invoice => ({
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
      sortFn: (a: Invoice, b: Invoice) => b.created_at.localeCompare(a.created_at),
    },
    {
      colName: 'invoiceItems',
      assignKey: 'invoiceItems' as const,
      mapDoc: (r: Record<string, unknown>, id: string): InvoiceItem => ({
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
      sortFn: (a: InvoiceItem, b: InvoiceItem) => a.sort_order - b.sort_order,
    },
    {
      colName: 'payments',
      assignKey: 'payments' as const,
      mapDoc: (r: Record<string, unknown>, id: string): Payment => ({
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
      sortFn: (a: Payment, b: Payment) => b.payment_date.localeCompare(a.payment_date),
    },
    {
      colName: 'advances',
      assignKey: 'advances' as const,
      mapDoc: (r: Record<string, unknown>, id: string): Advance => ({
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
      sortFn: (a: Advance, b: Advance) => b.received_date.localeCompare(a.received_date),
    },
    {
      colName: 'advanceAllocations',
      assignKey: 'advanceAllocations' as const,
      mapDoc: (r: Record<string, unknown>, id: string): AdvanceAllocation => ({
        id,
        user_id: String(r.user_id || uid),
        advance_id: String(r.advance_id || ''),
        invoice_id: String(r.invoice_id || ''),
        amount: Number(r.amount || 0),
        allocated_at: toISO(r.allocated_at),
      }),
      sortFn: (a: AdvanceAllocation, b: AdvanceAllocation) =>
        b.allocated_at.localeCompare(a.allocated_at),
    },
    {
      colName: 'expenses',
      assignKey: 'expenses' as const,
      mapDoc: (r: Record<string, unknown>, id: string): Expense => ({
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
      sortFn: (a: Expense, b: Expense) => b.expense_date.localeCompare(a.expense_date),
    },
    {
      colName: 'encryptedBackups',
      assignKey: 'encryptedBackups' as const,
      mapDoc: (r: Record<string, unknown>, id: string): EncryptedBackup => ({
        id,
        user_id: String(r.user_id || uid),
        label: String(r.label || 'Backup Snapshot'),
        backup_type: r.backup_type === 'auto' ? 'auto' : 'manual',
        algorithm: 'AES-256-GCM',
        salt_b64: String(r.salt_b64 || ''),
        iv_b64: String(r.iv_b64 || ''),
        ciphertext: String(r.ciphertext || ''),
        record_count: Number(r.record_count || 0),
        checksum: String(r.checksum || ''),
        created_at: toISO(r.created_at),
      }),
      sortFn: (a: EncryptedBackup, b: EncryptedBackup) =>
        b.created_at.localeCompare(a.created_at),
    },
    {
      colName: 'auditLog',
      assignKey: 'auditLog' as const,
      mapDoc: (r: Record<string, unknown>, id: string): AuditLogEntry => ({
        id,
        user_id: String(r.user_id || uid),
        entity_type: String(r.entity_type || ''),
        entity_id: String(r.entity_id || ''),
        action: String(r.action || ''),
        summary: String(r.summary || ''),
        metadata: (r.metadata as Record<string, unknown>) || {},
        created_at: toISO(r.created_at),
      }),
      sortFn: (a: AuditLogEntry, b: AuditLogEntry) => {
        const aTime = String(a.metadata?.original_created_at || a.created_at);
        const bTime = String(b.metadata?.original_created_at || b.created_at);
        const cmp = bTime.localeCompare(aTime);
        if (cmp !== 0) return cmp;
        return Number(b.metadata?.csv_id || 0) - Number(a.metadata?.csv_id || 0);
      },
    },
  ] as const;
}

export function useWorkDeskStore(params: {
  user: User | null;
  authReady: boolean;
  isOnline: boolean;
}) {
  const { user, authReady, isOnline } = params;
  const [data, setData] = useState<WorkDeskData>(EMPTY_DATA);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [listenerGeneration, setListenerGeneration] = useState(0);
  const [snapshotsReady, setSnapshotsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const csvSyncInFlightRef = useRef(false);
  const autoBackupInFlightRef = useRef(false);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  const uid = user && isAllowedFirebaseUser(user) ? user.uid : null;
  const cacheKey = uid ? `dw_cache_${uid}` : null;

  // Persistent local stopwatch timer (never writes per-second to Firestore)
  const [activeTimer, setActiveTimer] = useState<ActiveTimerState>(() => {
    if (typeof window === 'undefined') return DEFAULT_ACTIVE_TIMER;
    try {
      const raw = window.localStorage.getItem('dd_active_timer_v1');
      if (!raw) return DEFAULT_ACTIVE_TIMER;
      return { ...DEFAULT_ACTIVE_TIMER, ...(JSON.parse(raw) as Partial<ActiveTimerState>) };
    } catch {
      return DEFAULT_ACTIVE_TIMER;
    }
  });
  const [timerTickMs, setTimerTickMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem('dd_active_timer_v1', JSON.stringify(activeTimer));
    } catch {
      // ignore storage errors
    }
  }, [activeTimer]);

  useEffect(() => {
    if (!activeTimer.running) return;
    setTimerTickMs(Date.now());
    const id = window.setInterval(() => setTimerTickMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeTimer.running]);

  const activeTimerSeconds = useMemo(() => {
    if (!activeTimer.running || !activeTimer.startedAtMs) {
      return Math.max(0, Math.floor(activeTimer.accumulatedSeconds));
    }
    const deltaSec = Math.max(0, Math.floor((timerTickMs - activeTimer.startedAtMs) / 1000));
    return Math.max(0, Math.floor(activeTimer.accumulatedSeconds) + deltaSec);
  }, [activeTimer, timerTickMs]);

  // Reminder snoozes & Encrypted Backup schedule config (local per device)
  const [snoozeMap, setSnoozeMap] = useState<Record<string, string>>({});
  const [backupScheduleConfig, setBackupScheduleConfig] =
    useState<EncryptedBackupScheduleConfig>(() => loadBackupScheduleConfig(null));

  useEffect(() => {
    setBackupScheduleConfig(loadBackupScheduleConfig(uid));
    if (!uid || typeof window === 'undefined') {
      setSnoozeMap({});
      return;
    }
    try {
      const raw = window.localStorage.getItem(`dd_reminder_snooze_v1_${uid}`);
      setSnoozeMap(raw ? (JSON.parse(raw) as Record<string, string>) : {});
    } catch {
      setSnoozeMap({});
    }
  }, [uid]);

  const updateBackupScheduleConfig = useCallback(
    (patch: Partial<EncryptedBackupScheduleConfig>) => {
      setBackupScheduleConfig((prev) => {
        const next = { ...prev, ...patch };
        saveBackupScheduleConfig(uid, next);
        return next;
      });
    },
    [uid]
  );

  const snoozeInvoiceReminder = useCallback(
    (invoiceId: string, days: number) => {
      if (!uid || typeof window === 'undefined') return;
      const d = new Date();
      d.setDate(d.getDate() + days);
      const until = d.toISOString().slice(0, 10);
      setSnoozeMap((prev) => {
        const next = { ...prev, [invoiceId]: until };
        try {
          window.localStorage.setItem(`dd_reminder_snooze_v1_${uid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      notify('success', `Reminder snoozed for ${days} day${days === 1 ? '' : 's'}`);
    },
    [uid, notify]
  );

  const clearReminderSnooze = useCallback(
    (invoiceId: string) => {
      if (!uid || typeof window === 'undefined') return;
      setSnoozeMap((prev) => {
        const next = { ...prev };
        delete next[invoiceId];
        try {
          window.localStorage.setItem(`dd_reminder_snooze_v1_${uid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [uid]
  );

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
          setData({ ...EMPTY_DATA, ...(JSON.parse(cached) as Partial<WorkDeskData>) });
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

  // Real-time Firestore listeners scoped strictly to the authorized user (all 14 collections)
  useEffect(() => {
    if (!authReady || !uid) {
      setSnapshotsReady(false);
      return;
    }

    setLoading(true);
    setSnapshotsReady(false);
    setError(null);

    const readySet = new Set<string>();
    const specs = createCollectionSpecs(uid);
    const totalSpecs = specs.length;

    const markReady = (name: string) => {
      readySet.add(name);
      if (readySet.size >= totalSpecs) {
        setLoading(false);
        setSnapshotsReady(true);
        setLastSyncedAt(new Date().toISOString());
      }
    };

    const unsubs: (() => void)[] = [];

    for (const spec of specs) {
      const q = query(collection(db, spec.colName), where('user_id', '==', uid), limit(500));
      const unsub = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs.map((d) =>
            (spec.mapDoc as (r: Record<string, unknown>, id: string) => unknown)(
              d.data() as Record<string, unknown>,
              d.id
            )
          );
          rows.sort(spec.sortFn as (a: unknown, b: unknown) => number);
          setData((prev) => ({ ...prev, [spec.assignKey]: rows }));
          markReady(spec.colName);
          if (readySet.size >= totalSpecs) {
            setLastSyncedAt(new Date().toISOString());
          }
        },
        (err) => {
          setLoading(false);
          setError(err.message);
          handleFirestoreError(err, OperationType.LIST, spec.colName);
        }
      );
      unsubs.push(unsub);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid, listenerGeneration]);

  const refreshDatabase = useCallback(async () => {
    if (!authReady || !uid || refreshing) return;
    if (!isOnline) {
      notify('error', 'Device is offline. Showing cached data until connection returns.');
      return;
    }

    setRefreshing(true);
    setError(null);

    try {
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (connErr) {
        if (connErr instanceof Error && connErr.message.includes('the client is offline')) {
          throw new Error('Firebase Firestore is unreachable right now. Please check your network.');
        }
        if (connErr instanceof Error && connErr.message.toLowerCase().includes('permission')) {
          handleFirestoreError(connErr, OperationType.GET, 'test/connection');
        }
      }

      const specs = createCollectionSpecs(uid);
      const nextData: WorkDeskData = { ...EMPTY_DATA };

      await Promise.all(
        specs.map(async (spec) => {
          const q = query(collection(db, spec.colName), where('user_id', '==', uid), limit(500));
          try {
            const snap = await getDocsFromServer(q);
            const rows = snap.docs.map((d) =>
              (spec.mapDoc as (r: Record<string, unknown>, id: string) => unknown)(
                d.data() as Record<string, unknown>,
                d.id
              )
            );
            rows.sort(spec.sortFn as (a: unknown, b: unknown) => number);
            (nextData as unknown as Record<string, unknown>)[spec.assignKey] = rows;
          } catch (colErr) {
            handleFirestoreError(colErr, OperationType.LIST, spec.colName);
          }
        })
      );

      setData(nextData);
      setLastSyncedAt(new Date().toISOString());
      setListenerGeneration((g) => g + 1);
      notify('success', 'Refreshed live workspace from Firebase Firestore');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to refresh Firebase Firestore';
      setError(msg);
      notify('error', msg);
    } finally {
      setRefreshing(false);
    }
  }, [authReady, uid, refreshing, isOnline, notify]);

  const syncStatus: FirestoreSyncStatus = !isOnline
    ? 'offline'
    : error
      ? 'error'
      : loading || refreshing
        ? 'syncing'
        : 'live';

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

  const taskBillingMap = useMemo(() => {
    const map = new Map<string, TaskBillingInfo>();
    const invoiceById = new Map<string, Invoice>();
    for (const inv of data.invoices) {
      invoiceById.set(inv.id, inv);
    }

    const rank: Record<TaskBillingState, number> = {
      unbilled: 0,
      draft: 1,
      invoiced: 2,
      paid: 3,
    };

    for (const item of data.invoiceItems) {
      if (!item.task_id) continue;
      const inv = invoiceById.get(item.invoice_id);
      if (!inv || inv.status === 'void') continue;

      const paidAmt = invoicePaidMap.get(inv.id) || 0;
      const isFullyPaid =
        inv.status === 'paid' ||
        (inv.status !== 'draft' && inv.total_amount > 0 && paidAmt >= inv.total_amount - 0.01);

      const nextState: TaskBillingState = isFullyPaid
        ? 'paid'
        : inv.status === 'draft'
          ? 'draft'
          : 'invoiced';

      const prev = map.get(item.task_id);
      if (!prev || rank[nextState] >= rank[prev.state]) {
        map.set(item.task_id, {
          state: nextState,
          invoiceId: inv.id,
          invoiceNumber: inv.invoice_number,
        });
      }
    }

    return map;
  }, [data.invoices, data.invoiceItems, invoicePaidMap]);

  const overdueInvoices = useMemo<OverdueInvoiceReminder[]>(() => {
    const today = todayISO();
    const projectMap = new Map(data.projects.map((p) => [p.id, p.name]));
    return data.invoices
      .map((inv): OverdueInvoiceReminder | null => {
        if (inv.status === 'draft' || inv.status === 'paid' || inv.status === 'void') {
          return null;
        }
        if (!inv.due_date || inv.due_date >= today) return null;
        const paid = invoicePaidMap.get(inv.id) || 0;
        const balance = Math.max(0, Number(inv.total_amount || 0) - paid);
        if (balance <= 0.01) return null;
        const daysOverdue = Math.max(1, computeDaysBetweenISO(inv.due_date, today));
        return {
          invoice: inv,
          paidAmount: paid,
          balanceDue: balance,
          daysOverdue,
          snoozedUntil: snoozeMap[inv.id] || null,
          projectName: inv.project_id ? projectMap.get(inv.project_id) || null : null,
        };
      })
      .filter((x): x is OverdueInvoiceReminder => x !== null)
      .sort((a, b) => b.daysOverdue - a.daysOverdue);
  }, [data.invoices, data.projects, invoicePaidMap, snoozeMap]);

  const activeOverdueInvoices = useMemo(() => {
    const today = todayISO();
    return overdueInvoices.filter((item) => !item.snoozedUntil || item.snoozedUntil <= today);
  }, [overdueInvoices]);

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

  // Time Tracking mutations & Live Timer controls
  const createTimeEntry = async (input: TimeEntryInput) => {
    if (!uid) return;
    const id = makeId();
    const cleanSeconds = Math.min(864000, Math.max(1, Math.floor(Number(input.duration_seconds || 0))));
    const cleanRate = Math.max(0, Number(input.hourly_rate || 0));
    try {
      await setDoc(doc(db, 'timeEntries', id), {
        id,
        user_id: uid,
        project_id: input.project_id || null,
        task_id: input.task_id || null,
        description: (input.description.trim() || 'Tracked work session').slice(0, 400),
        entry_date: (input.entry_date || todayISO()).slice(0, 32),
        duration_seconds: cleanSeconds,
        hourly_rate: cleanRate,
        billable: Boolean(input.billable),
        billed_invoice_id: null,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      await writeAudit(
        'time_entry',
        id,
        'logged',
        `Logged ${(cleanSeconds / 3600).toFixed(2)} hrs (${input.description.trim() || 'Work session'})`
      );
      notify('success', 'Time entry logged');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to log time entry');
      handleFirestoreError(err, OperationType.CREATE, `timeEntries/${id}`);
    }
  };

  const updateTimeEntry = async (id: string, patch: Partial<TimeEntryInput>) => {
    if (!uid) return;
    const payload: Record<string, unknown> = {
      ...(patch.project_id !== undefined ? { project_id: patch.project_id || null } : {}),
      ...(patch.task_id !== undefined ? { task_id: patch.task_id || null } : {}),
      ...(patch.description !== undefined
        ? { description: (patch.description.trim() || 'Work session').slice(0, 400) }
        : {}),
      ...(patch.entry_date !== undefined ? { entry_date: patch.entry_date.slice(0, 32) } : {}),
      ...(patch.duration_seconds !== undefined
        ? {
            duration_seconds: Math.min(
              864000,
              Math.max(1, Math.floor(Number(patch.duration_seconds || 1)))
            ),
          }
        : {}),
      ...(patch.hourly_rate !== undefined
        ? { hourly_rate: Math.max(0, Number(patch.hourly_rate || 0)) }
        : {}),
      ...(patch.billable !== undefined ? { billable: Boolean(patch.billable) } : {}),
      updated_at: serverTimestamp(),
    };
    try {
      await updateDoc(doc(db, 'timeEntries', id), payload);
      await writeAudit('time_entry', id, 'updated', 'Updated tracked time entry');
      notify('success', 'Time entry updated');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update time entry');
      handleFirestoreError(err, OperationType.UPDATE, `timeEntries/${id}`);
    }
  };

  const deleteTimeEntry = async (entry: TimeEntry) => {
    if (!uid) return;
    try {
      await deleteDoc(doc(db, 'timeEntries', entry.id));
      await writeAudit(
        'time_entry',
        entry.id,
        'deleted',
        `Deleted time log "${entry.description}"`
      );
      notify('success', 'Time entry deleted');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete time entry');
      handleFirestoreError(err, OperationType.DELETE, `timeEntries/${entry.id}`);
    }
  };

  const startTimer = useCallback(
    (opts?: {
      project_id?: string | null;
      task_id?: string | null;
      description?: string;
      hourly_rate?: number;
      billable?: boolean;
    }) => {
      setActiveTimer({
        running: true,
        startedAtMs: Date.now(),
        accumulatedSeconds: 0,
        project_id: opts?.project_id ?? null,
        task_id: opts?.task_id ?? null,
        description: (opts?.description || '').trim(),
        hourly_rate: Math.max(0, Number(opts?.hourly_rate ?? 0)),
        billable: opts?.billable ?? true,
      });
    },
    []
  );

  const pauseTimer = useCallback(() => {
    setActiveTimer((prev) => {
      if (!prev.running || !prev.startedAtMs) return prev;
      const elapsed = Math.max(0, Math.floor((Date.now() - prev.startedAtMs) / 1000));
      return {
        ...prev,
        running: false,
        startedAtMs: null,
        accumulatedSeconds: prev.accumulatedSeconds + elapsed,
      };
    });
  }, []);

  const resumeTimer = useCallback(() => {
    setActiveTimer((prev) => {
      if (prev.running) return prev;
      return {
        ...prev,
        running: true,
        startedAtMs: Date.now(),
      };
    });
  }, []);

  const discardTimer = useCallback(() => {
    setActiveTimer(DEFAULT_ACTIVE_TIMER);
  }, []);

  const updateActiveTimerMeta = useCallback(
    (
      patch: Partial<
        Pick<ActiveTimerState, 'project_id' | 'task_id' | 'description' | 'hourly_rate' | 'billable'>
      >
    ) => {
      setActiveTimer((prev) => ({ ...prev, ...patch }));
    },
    []
  );

  const stopAndSaveTimer = async (overrideDescription?: string) => {
    const now = Date.now();
    const totalSeconds =
      activeTimer.running && activeTimer.startedAtMs
        ? activeTimer.accumulatedSeconds + Math.max(0, Math.floor((now - activeTimer.startedAtMs) / 1000))
        : activeTimer.accumulatedSeconds;

    if (totalSeconds < 1) {
      notify('error', 'Timer has 0 seconds recorded yet.');
      return;
    }

    const linkedTask = activeTimer.task_id
      ? data.tasks.find((t) => t.id === activeTimer.task_id) || null
      : null;

    const desc =
      (overrideDescription ?? activeTimer.description).trim() ||
      (linkedTask ? `Work on ${linkedTask.title}` : 'Tracked work session');

    await createTimeEntry({
      project_id: activeTimer.project_id ?? linkedTask?.project_id ?? null,
      task_id: activeTimer.task_id,
      description: desc,
      entry_date: todayISO(),
      duration_seconds: totalSeconds,
      hourly_rate: activeTimer.hourly_rate,
      billable: activeTimer.billable,
    });

    setActiveTimer(DEFAULT_ACTIVE_TIMER);
  };

  // Quotation mutations
  const createQuotation = async (input: QuotationInput) => {
    if (!uid) return;
    const quoteId = makeId();
    const subtotal = input.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0
    );
    const total = Math.max(0, subtotal - Number(input.discount_amount) + Number(input.tax_amount));
    const quoteNumber = generateQuotationNumber(data.quotations.length);

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'quotations', quoteId), {
        id: quoteId,
        user_id: uid,
        quote_number: quoteNumber,
        project_id: input.project_id || null,
        client_name: input.client_name.trim().slice(0, 160),
        client_email: input.client_email.trim().slice(0, 160),
        issue_date: input.issue_date,
        valid_until: input.valid_until,
        status: input.status,
        converted_invoice_id: null,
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
        batch.set(doc(db, 'quotationItems', itemId), {
          id: itemId,
          user_id: uid,
          quotation_id: quoteId,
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
        'quotation',
        quoteId,
        'created',
        `Created quotation ${quoteNumber} (${total.toFixed(2)} LKR)`
      );
      notify('success', `Quotation ${quoteNumber} saved`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create quotation');
      handleFirestoreError(err, OperationType.CREATE, `quotations/${quoteId}`);
    }
  };

  const updateQuotation = async (quotation: Quotation, input: QuotationInput) => {
    if (!uid) return;
    if (quotation.status === 'converted') {
      notify('error', 'Converted quotations are locked.');
      return;
    }
    const subtotal = input.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0
    );
    const total = Math.max(0, subtotal - Number(input.discount_amount) + Number(input.tax_amount));

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'quotations', quotation.id), {
        project_id: input.project_id || null,
        client_name: input.client_name.trim().slice(0, 160),
        client_email: input.client_email.trim().slice(0, 160),
        issue_date: input.issue_date,
        valid_until: input.valid_until,
        status: input.status,
        discount_amount: Number(input.discount_amount),
        tax_amount: Number(input.tax_amount),
        subtotal,
        total_amount: total,
        notes: input.notes.trim().slice(0, 2000),
        updated_at: serverTimestamp(),
      });

      const oldItems = data.quotationItems.filter((it) => it.quotation_id === quotation.id);
      oldItems.forEach((old) => {
        batch.delete(doc(db, 'quotationItems', old.id));
      });

      input.items.forEach((item, idx) => {
        const itemId = makeId();
        batch.set(doc(db, 'quotationItems', itemId), {
          id: itemId,
          user_id: uid,
          quotation_id: quotation.id,
          task_id: item.task_id || null,
          description: item.description.trim().slice(0, 400),
          quantity: Number(item.quantity),
          unit_price: Number(item.unit_price),
          line_total: Number(item.quantity) * Number(item.unit_price),
          sort_order: idx,
        });
      });

      await batch.commit();
      await writeAudit('quotation', quotation.id, 'updated', `Updated quotation ${quotation.quote_number}`);
      notify('success', `Quotation ${quotation.quote_number} updated`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update quotation');
      handleFirestoreError(err, OperationType.UPDATE, `quotations/${quotation.id}`);
    }
  };

  const updateQuotationStatus = async (
    quotation: Quotation,
    status: Exclude<QuotationStatus, 'converted'>
  ) => {
    if (!uid || quotation.status === 'converted') return;
    try {
      await updateDoc(doc(db, 'quotations', quotation.id), {
        status,
        updated_at: serverTimestamp(),
      });
      await writeAudit(
        'quotation',
        quotation.id,
        'status_changed',
        `Marked ${quotation.quote_number} as ${status}`
      );
      notify('success', `Quotation ${quotation.quote_number} marked ${status}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update quotation status');
      handleFirestoreError(err, OperationType.UPDATE, `quotations/${quotation.id}`);
    }
  };

  const deleteQuotation = async (quotation: Quotation) => {
    if (!uid || quotation.status === 'converted') return;
    try {
      const items = data.quotationItems.filter((it) => it.quotation_id === quotation.id);
      const batch = writeBatch(db);
      items.forEach((it) => batch.delete(doc(db, 'quotationItems', it.id)));
      batch.delete(doc(db, 'quotations', quotation.id));
      await batch.commit();
      await writeAudit(
        'quotation',
        quotation.id,
        'deleted',
        `Deleted quotation ${quotation.quote_number}`
      );
      notify('success', `Quotation ${quotation.quote_number} deleted`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete quotation');
      handleFirestoreError(err, OperationType.DELETE, `quotations/${quotation.id}`);
    }
  };

  const convertQuotationToInvoice = async (quotation: Quotation): Promise<string | null> => {
    if (!uid || quotation.status === 'converted') return null;
    const invId = makeId();
    const invNumber = generateInvoiceNumber(data.invoices.length);
    const items = data.quotationItems.filter((it) => it.quotation_id === quotation.id);
    const today = todayISO();
    const dueDt = new Date();
    dueDt.setDate(dueDt.getDate() + 14);
    const dueISO = dueDt.toISOString().slice(0, 10);

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'invoices', invId), {
        id: invId,
        user_id: uid,
        invoice_number: invNumber,
        project_id: quotation.project_id || null,
        client_name: quotation.client_name,
        client_email: quotation.client_email,
        issue_date: today,
        due_date: dueISO,
        status: 'draft',
        discount_amount: Number(quotation.discount_amount || 0),
        tax_amount: Number(quotation.tax_amount || 0),
        subtotal: Number(quotation.subtotal || 0),
        total_amount: Number(quotation.total_amount || 0),
        notes: quotation.notes
          ? `${quotation.notes}\nConverted from ${quotation.quote_number}`.slice(0, 2000)
          : `Converted from quotation ${quotation.quote_number}`,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      items.forEach((it, idx) => {
        const itemId = makeId();
        batch.set(doc(db, 'invoiceItems', itemId), {
          id: itemId,
          user_id: uid,
          invoice_id: invId,
          task_id: it.task_id || null,
          description: it.description,
          quantity: Number(it.quantity),
          unit_price: Number(it.unit_price),
          line_total: Number(it.line_total),
          sort_order: idx,
        });
      });

      batch.update(doc(db, 'quotations', quotation.id), {
        status: 'converted',
        converted_invoice_id: invId,
        updated_at: serverTimestamp(),
      });

      await batch.commit();
      await writeAudit(
        'quotation',
        quotation.id,
        'converted_to_invoice',
        `Converted ${quotation.quote_number} to draft invoice ${invNumber}`
      );
      notify('success', `Converted ${quotation.quote_number} -> Draft ${invNumber}`);
      return invId;
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to convert quotation');
      handleFirestoreError(err, OperationType.WRITE, `quotations/${quotation.id}`);
      return null;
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

      if (input.time_entry_ids && input.time_entry_ids.length > 0) {
        for (const entryId of input.time_entry_ids) {
          batch.update(doc(db, 'timeEntries', entryId), {
            billed_invoice_id: invId,
            updated_at: serverTimestamp(),
          });
        }
      }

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

  const buildFullSnapshotObject = useCallback(() => {
    const tables = {
      projects: data.projects,
      tasks: data.tasks,
      taskActivity: data.taskActivity,
      timeEntries: data.timeEntries,
      quotations: data.quotations,
      quotationItems: data.quotationItems,
      invoices: data.invoices,
      invoiceItems: data.invoiceItems,
      payments: data.payments,
      advances: data.advances,
      advanceAllocations: data.advanceAllocations,
      expenses: data.expenses,
      auditLog: data.auditLog,
    };
    const recordCount =
      data.projects.length +
      data.tasks.length +
      data.timeEntries.length +
      data.quotations.length +
      data.quotationItems.length +
      data.invoices.length +
      data.invoiceItems.length +
      data.payments.length +
      data.advances.length +
      data.advanceAllocations.length +
      data.expenses.length;

    return {
      recordCount,
      snapshot: {
        app: 'Dragon DevDesk',
        version: '1.0.0',
        exportedAt: new Date().toISOString(),
        userEmail: user?.email || null,
        tables,
      },
    };
  }, [data, user?.email]);

  const restoreSnapshotTables = useCallback(
    async (tables: Record<string, Record<string, unknown>[]>) => {
      if (!uid) return;
      const validId = (val: unknown) =>
        typeof val === 'string' &&
        val.length >= 1 &&
        val.length <= 128 &&
        /^[a-zA-Z0-9_\-]+$/.test(val);

      const getRows = (colName: string) =>
        tables?.[colName] ||
        tables?.[`dw_${colName.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}`] ||
        [];

      const knownProjects = new Set(data.projects.map((p) => p.id));
      const knownTasks = new Set(data.tasks.map((t) => t.id));
      const knownQuotations = new Set(data.quotations.map((q) => q.id));
      const knownInvoices = new Set(data.invoices.map((i) => i.id));
      const knownAdvances = new Set(data.advances.map((a) => a.id));

      const existingIdsByCol: Record<string, Set<string>> = {
        projects: new Set(data.projects.map((x) => x.id)),
        tasks: new Set(data.tasks.map((x) => x.id)),
        taskActivity: new Set(data.taskActivity.map((x) => x.id)),
        timeEntries: new Set(data.timeEntries.map((x) => x.id)),
        quotations: new Set(data.quotations.map((x) => x.id)),
        quotationItems: new Set(data.quotationItems.map((x) => x.id)),
        invoices: new Set(data.invoices.map((x) => x.id)),
        invoiceItems: new Set(data.invoiceItems.map((x) => x.id)),
        payments: new Set(data.payments.map((x) => x.id)),
        advances: new Set(data.advances.map((x) => x.id)),
        advanceAllocations: new Set(data.advanceAllocations.map((x) => x.id)),
        expenses: new Set(data.expenses.map((x) => x.id)),
      };

      const commitDocs = async (colName: string, docs: Record<string, unknown>[]) => {
        const chunkSize =
          colName === 'tasks' ||
          colName === 'timeEntries' ||
          colName === 'quotationItems' ||
          colName === 'invoiceItems' ||
          colName === 'advanceAllocations'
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
        const projId =
          validId(r.project_id) && knownProjects.has(String(r.project_id))
            ? String(r.project_id)
            : null;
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
          recurrence_frequency: ['none', 'daily', 'weekly', 'monthly'].includes(
            String(r.recurrence_frequency)
          )
            ? String(r.recurrence_frequency)
            : 'none',
          recurrence_end_date: r.recurrence_end_date
            ? String(r.recurrence_end_date).slice(0, 32)
            : null,
          next_occurrence_date: r.next_occurrence_date
            ? String(r.next_occurrence_date).slice(0, 32)
            : null,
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
        const projId =
          validId(r.project_id) && knownProjects.has(String(r.project_id))
            ? String(r.project_id)
            : null;
        invDocs.push({
          id,
          user_id: uid,
          invoice_number: String(r.invoice_number || `INV-${id.slice(0, 6)}`).slice(0, 64),
          project_id: projId,
          client_name: String(r.client_name || 'Client').slice(0, 160),
          client_email: String(r.client_email || '').slice(0, 160),
          issue_date: String(r.issue_date || todayISO()).slice(0, 32),
          due_date: String(r.due_date || todayISO()).slice(0, 32),
          status: ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'void'].includes(
            String(r.status)
          )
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
          task_id:
            validId(r.task_id) && knownTasks.has(String(r.task_id)) ? String(r.task_id) : null,
          description: String(r.description || 'Item').slice(0, 400),
          quantity: qty,
          unit_price: unit,
          line_total: Math.max(0, Number(r.line_total ?? qty * unit)),
          sort_order: Math.max(0, Math.floor(Number(r.sort_order || 0))),
        });
      }
      await commitDocs('invoiceItems', itemDocs);

      const quoteDocs: Record<string, unknown>[] = [];
      for (const r of getRows('quotations')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.quotations.has(id)) continue;
        knownQuotations.add(id);
        const projId =
          validId(r.project_id) && knownProjects.has(String(r.project_id))
            ? String(r.project_id)
            : null;
        quoteDocs.push({
          id,
          user_id: uid,
          quote_number: String(r.quote_number || `QT-${id.slice(0, 6)}`).slice(0, 64),
          project_id: projId,
          client_name: String(r.client_name || 'Client').slice(0, 160),
          client_email: String(r.client_email || '').slice(0, 160),
          issue_date: String(r.issue_date || todayISO()).slice(0, 32),
          valid_until: String(r.valid_until || todayISO()).slice(0, 32),
          status: ['draft', 'sent', 'accepted', 'declined', 'expired', 'converted'].includes(
            String(r.status)
          )
            ? String(r.status)
            : 'draft',
          converted_invoice_id:
            validId(r.converted_invoice_id) && knownInvoices.has(String(r.converted_invoice_id))
              ? String(r.converted_invoice_id)
              : null,
          discount_amount: Math.max(0, Number(r.discount_amount || 0)),
          tax_amount: Math.max(0, Number(r.tax_amount || 0)),
          subtotal: Math.max(0, Number(r.subtotal || 0)),
          total_amount: Math.max(0, Number(r.total_amount || 0)),
          notes: String(r.notes || '').slice(0, 2000),
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }
      await commitDocs('quotations', quoteDocs);

      const quoteItemDocs: Record<string, unknown>[] = [];
      for (const r of getRows('quotationItems')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.quotationItems.has(id)) continue;
        if (!validId(r.quotation_id) || !knownQuotations.has(String(r.quotation_id))) continue;
        const qty = Math.max(0.01, Number(r.quantity || 1));
        const unit = Math.max(0, Number(r.unit_price || 0));
        quoteItemDocs.push({
          id,
          user_id: uid,
          quotation_id: String(r.quotation_id),
          task_id:
            validId(r.task_id) && knownTasks.has(String(r.task_id)) ? String(r.task_id) : null,
          description: String(r.description || 'Quote Item').slice(0, 400),
          quantity: qty,
          unit_price: unit,
          line_total: Math.max(0, Number(r.line_total ?? qty * unit)),
          sort_order: Math.max(0, Math.floor(Number(r.sort_order || 0))),
        });
      }
      await commitDocs('quotationItems', quoteItemDocs);

      const timeDocs: Record<string, unknown>[] = [];
      for (const r of getRows('timeEntries')) {
        const id = validId(r.id) ? String(r.id) : makeId();
        if (existingIdsByCol.timeEntries.has(id)) continue;
        timeDocs.push({
          id,
          user_id: uid,
          project_id:
            validId(r.project_id) && knownProjects.has(String(r.project_id))
              ? String(r.project_id)
              : null,
          task_id:
            validId(r.task_id) && knownTasks.has(String(r.task_id)) ? String(r.task_id) : null,
          description: String(r.description || 'Work session').slice(0, 400),
          entry_date: String(r.entry_date || todayISO()).slice(0, 32),
          duration_seconds: Math.min(864000, Math.max(1, Math.floor(Number(r.duration_seconds || 1)))),
          hourly_rate: Math.max(0, Number(r.hourly_rate || 0)),
          billable: Boolean(r.billable),
          billed_invoice_id:
            validId(r.billed_invoice_id) && knownInvoices.has(String(r.billed_invoice_id))
              ? String(r.billed_invoice_id)
              : null,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      }
      await commitDocs('timeEntries', timeDocs);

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
        const projId =
          validId(r.project_id) && knownProjects.has(String(r.project_id))
            ? String(r.project_id)
            : null;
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
        const projId =
          validId(r.project_id) && knownProjects.has(String(r.project_id))
            ? String(r.project_id)
            : null;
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
    },
    [uid, data]
  );

  // JSON Backup Export & Restore
  const exportBackup = async () => {
    const { snapshot } = buildFullSnapshotObject();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    await saveOrShareBlob(blob, `dragon-devdesk-backup-${todayISO()}.json`, 'application/json');
    notify('success', 'JSON backup exported');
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
      await restoreSnapshotTables(parsed.tables);
      await writeAudit('database', 'restore', 'restore', 'Restored workspace JSON snapshot');
      notify('success', 'Database backup restored');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Restore failed');
    }
  };

  // Client-side PBKDF2 + AES-256-GCM Encrypted Restore Points
  const createEncryptedBackup = useCallback(
    async (opts: { passphrase: string; label?: string; backupType?: 'auto' | 'manual' }) => {
      if (!uid) return;
      const backupType = opts.backupType === 'auto' ? 'auto' : 'manual';
      const { snapshot, recordCount } = buildFullSnapshotObject();
      const encrypted = await encryptWorkspaceSnapshot(snapshot, opts.passphrase);
      if (encrypted.ciphertext.length > 900000) {
        throw new Error(
          'Encrypted snapshot exceeds 900 KB cloud document limit. Please export an offline .ddenc file instead.'
        );
      }

      const id = makeId();
      const label = (
        opts.label?.trim() ||
        `${backupType === 'auto' ? 'Scheduled' : 'Manual'} Restore Point (${todayISO()})`
      ).slice(0, 160);

      await setDoc(doc(db, 'encryptedBackups', id), {
        id,
        user_id: uid,
        label,
        backup_type: backupType,
        algorithm: 'AES-256-GCM',
        salt_b64: encrypted.salt_b64,
        iv_b64: encrypted.iv_b64,
        ciphertext: encrypted.ciphertext,
        record_count: recordCount,
        checksum: encrypted.checksum,
        created_at: serverTimestamp(),
      });

      if (backupType === 'auto') {
        updateBackupScheduleConfig({ lastAutoBackupAt: new Date().toISOString() });
        const existingAuto = data.encryptedBackups
          .filter((b) => b.backup_type === 'auto')
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        if (existingAuto.length >= 10) {
          const toPrune = existingAuto.slice(9);
          for (const stale of toPrune) {
            try {
              await deleteDoc(doc(db, 'encryptedBackups', stale.id));
            } catch {
              // ignore cleanup errors
            }
          }
        }
      }

      await writeAudit(
        'encrypted_backup',
        id,
        backupType === 'auto' ? 'auto_created' : 'created',
        `Created AES-256-GCM restore point "${label}" (${recordCount} records)`
      );
      if (backupType === 'manual') {
        notify('success', 'Encrypted restore point saved to cloud');
      }
    },
    [uid, buildFullSnapshotObject, data.encryptedBackups, updateBackupScheduleConfig, writeAudit, notify]
  );

  const exportEncryptedBackupFile = async (passphrase: string, label?: string) => {
    const { snapshot, recordCount } = buildFullSnapshotObject();
    const encrypted = await encryptWorkspaceSnapshot(snapshot, passphrase);
    const envelope: EncryptedBackupEnvelope = {
      format: 'dragon-devdesk-encrypted-backup',
      version: '1.0.0',
      algorithm: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256-150000',
      salt_b64: encrypted.salt_b64,
      iv_b64: encrypted.iv_b64,
      ciphertext: encrypted.ciphertext,
      checksum: encrypted.checksum,
      label: (label?.trim() || `Dragon DevDesk Backup (${todayISO()})`).slice(0, 160),
      record_count: recordCount,
      created_at: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    await saveOrShareBlob(blob, `dragon-devdesk-backup-${todayISO()}.ddenc`, 'application/json');
    notify('success', 'Encrypted .ddenc backup file exported');
  };

  const restoreFromEncryptedBackup = async (
    source: EncryptedBackup | EncryptedBackupEnvelope | File,
    passphrase: string
  ) => {
    if (!uid) return;
    let envelope: EncryptedBackupEnvelope;
    if (source instanceof File) {
      const text = await source.text();
      envelope = JSON.parse(text) as EncryptedBackupEnvelope;
    } else {
      envelope = source;
    }

    const decrypted = await decryptWorkspaceSnapshot<{
      tables?: Record<string, Record<string, unknown>[]>;
    }>(envelope, passphrase);

    if (!decrypted?.tables || typeof decrypted.tables !== 'object') {
      throw new Error('Decrypted payload is missing workspace tables.');
    }

    await restoreSnapshotTables(decrypted.tables);
    await writeAudit(
      'encrypted_backup',
      source instanceof File ? source.name : 'id' in source ? source.id : 'envelope',
      'restored',
      'Decrypted and restored workspace from AES-256-GCM snapshot'
    );
    notify('success', 'Encrypted restore point applied cleanly');
  };

  const deleteEncryptedBackup = async (backup: EncryptedBackup) => {
    if (!uid) return;
    try {
      await deleteDoc(doc(db, 'encryptedBackups', backup.id));
      await writeAudit(
        'encrypted_backup',
        backup.id,
        'deleted',
        `Deleted encrypted restore point "${backup.label}"`
      );
      notify('success', 'Encrypted restore point deleted');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete restore point');
      handleFirestoreError(err, OperationType.DELETE, `encryptedBackups/${backup.id}`);
    }
  };

  const importAttachedCSVData = useCallback(
    async (silent = false, syncVersionToSave?: string) => {
      if (!uid || csvSyncInFlightRef.current) return;
      csvSyncInFlightRef.current = true;
      try {
        const norm = (val: string | null | undefined) => String(val || '').trim().toLowerCase();

        const commitSetChunked = async (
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

        const commitUpdateChunked = async (
          colName: string,
          updates: { id: string; patch: Record<string, unknown> }[],
          chunkSize: number
        ) => {
          for (let i = 0; i < updates.length; i += chunkSize) {
            const batch = writeBatch(db);
            for (const u of updates.slice(i, i + chunkSize)) {
              batch.update(doc(db, colName, u.id), u.patch);
            }
            await batch.commit();
          }
        };

        // 1. Projects (match by ID or normalized name to avoid duplicates)
        const existingProjById = new Map(data.projects.map((p) => [p.id, p]));
        const existingProjByName = new Map(data.projects.map((p) => [norm(p.name), p]));
        const resolvedProjectIdMap = new Map<string, string>();
        const newProjDocs: Record<string, unknown>[] = [];
        const projUpdates: { id: string; patch: Record<string, unknown> }[] = [];

        for (const p of IMPORTED_PROJECTS) {
          const matched = existingProjById.get(p.id) || existingProjByName.get(norm(p.name));
          if (!matched) {
            resolvedProjectIdMap.set(p.id, p.id);
            newProjDocs.push({
              id: p.id,
              user_id: uid,
              name: p.name.slice(0, 160),
              client_name: p.client_name.slice(0, 160),
              description: p.description.slice(0, 2000),
              color: p.color.slice(0, 32),
              status: p.status,
              created_at: serverTimestamp(),
              updated_at: serverTimestamp(),
            });
          } else {
            resolvedProjectIdMap.set(p.id, matched.id);
            const patch: Record<string, unknown> = {};
            if (matched.name !== p.name) patch.name = p.name.slice(0, 160);
            if (matched.description !== p.description) patch.description = p.description.slice(0, 2000);
            if (matched.status !== p.status) patch.status = p.status;
            if (Object.keys(patch).length > 0) {
              patch.updated_at = serverTimestamp();
              projUpdates.push({ id: matched.id, patch });
            }
          }
        }
        await commitSetChunked('projects', newProjDocs, 20);
        await commitUpdateChunked('projects', projUpdates, 20);

        // 2. Tasks (match by ID or normalized (title + resolved project_id) to avoid duplicates and update changed statuses)
        const existingTaskById = new Map(data.tasks.map((t) => [t.id, t]));
        const existingTaskByKey = new Map<string, Task>();
        for (const t of data.tasks) {
          const key = `${norm(t.title)}::${t.project_id || ''}`;
          if (!existingTaskByKey.has(key)) {
            existingTaskByKey.set(key, t);
          }
        }

        const resolvedTaskIdMap = new Map<string, string>();
        const newTaskDocs: Record<string, unknown>[] = [];
        const taskUpdates: { id: string; patch: Record<string, unknown> }[] = [];
        const taskArchiveUpdates: { id: string; patch: Record<string, unknown> }[] = [];

        for (const t of IMPORTED_TASKS) {
          const resolvedProjId = t.project_id
            ? resolvedProjectIdMap.get(t.project_id) || t.project_id
            : null;
          const compositeKey = `${norm(t.title)}::${resolvedProjId || ''}`;
          const matched = existingTaskById.get(t.id) || existingTaskByKey.get(compositeKey);

          if (!matched) {
            resolvedTaskIdMap.set(t.id, t.id);
            newTaskDocs.push({
              id: t.id,
              user_id: uid,
              project_id: resolvedProjId,
              title: t.title.slice(0, 200),
              description: t.description.slice(0, 4000),
              priority: t.priority,
              status: t.status,
              start_date: t.start_date,
              due_date: t.due_date,
              notes: t.notes.slice(0, 2000),
              assigned_by: t.assigned_by.slice(0, 120),
              agreed_amount: t.agreed_amount,
              is_archived: t.is_archived,
              recurrence_frequency: t.recurrence_frequency,
              recurrence_end_date: t.recurrence_end_date,
              next_occurrence_date: t.next_occurrence_date,
              parent_task_id: t.parent_task_id,
              completed_at: t.completed_at,
              created_at: serverTimestamp(),
              updated_at: serverTimestamp(),
            });
          } else {
            resolvedTaskIdMap.set(t.id, matched.id);
            const patch: Record<string, unknown> = {};
            if ((matched.project_id || null) !== resolvedProjId) patch.project_id = resolvedProjId;
            if (matched.title !== t.title) patch.title = t.title.slice(0, 200);
            if (matched.description !== t.description) patch.description = t.description.slice(0, 4000);
            if (matched.priority !== t.priority) patch.priority = t.priority;
            if (matched.status !== t.status) patch.status = t.status;
            if ((matched.start_date || null) !== (t.start_date || null)) patch.start_date = t.start_date;
            if ((matched.due_date || null) !== (t.due_date || null)) patch.due_date = t.due_date;
            if (matched.notes !== t.notes) patch.notes = t.notes.slice(0, 2000);
            if (matched.assigned_by !== t.assigned_by) patch.assigned_by = t.assigned_by.slice(0, 120);
            if (Number(matched.agreed_amount) !== Number(t.agreed_amount)) {
              patch.agreed_amount = t.agreed_amount;
            }
            if ((matched.recurrence_end_date || null) !== (t.recurrence_end_date || null)) {
              patch.recurrence_end_date = t.recurrence_end_date;
            }
            if ((matched.completed_at || null) !== (t.completed_at || null)) {
              patch.completed_at = t.completed_at;
            }
            if (Object.keys(patch).length > 0) {
              patch.updated_at = serverTimestamp();
              taskUpdates.push({ id: matched.id, patch });
            }
            if (Boolean(matched.is_archived) !== Boolean(t.is_archived)) {
              taskArchiveUpdates.push({
                id: matched.id,
                patch: { is_archived: t.is_archived, updated_at: serverTimestamp() },
              });
            }
          }
        }
        await commitSetChunked('tasks', newTaskDocs, 5);
        await commitUpdateChunked('tasks', taskUpdates, 5);
        await commitUpdateChunked('tasks', taskArchiveUpdates, 5);

        // 3. Invoices (match by ID or invoice_number; issued invoices are immutable except status)
        const existingInvById = new Map(data.invoices.map((i) => [i.id, i]));
        const existingInvByNum = new Map(
          data.invoices.map((i) => [norm(i.invoice_number), i])
        );
        const resolvedInvIdMap = new Map<string, string>();
        const newInvDocs: Record<string, unknown>[] = [];

        for (const inv of IMPORTED_INVOICES) {
          const matched =
            existingInvById.get(inv.id) || existingInvByNum.get(norm(inv.invoice_number));
          if (!matched) {
            resolvedInvIdMap.set(inv.id, inv.id);
            const resolvedProjId = inv.project_id
              ? resolvedProjectIdMap.get(inv.project_id) || inv.project_id
              : null;
            newInvDocs.push({
              id: inv.id,
              user_id: uid,
              invoice_number: inv.invoice_number,
              project_id: resolvedProjId,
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
            });
          } else {
            resolvedInvIdMap.set(inv.id, matched.id);
          }
        }
        await commitSetChunked('invoices', newInvDocs, 20);

        // 4. Invoice Items (match by ID or (invoice_id + sort_order + description))
        const existingItemById = new Set(data.invoiceItems.map((it) => it.id));
        const existingItemByKey = new Set(
          data.invoiceItems.map(
            (it) => `${it.invoice_id}::${it.sort_order}::${norm(it.description)}`
          )
        );
        const newItemDocs: Record<string, unknown>[] = [];
        for (const it of IMPORTED_INVOICE_ITEMS) {
          const resolvedInvId = resolvedInvIdMap.get(it.invoice_id) || it.invoice_id;
          const resolvedTaskId = it.task_id
            ? resolvedTaskIdMap.get(it.task_id) || it.task_id
            : null;
          const itemKey = `${resolvedInvId}::${it.sort_order}::${norm(it.description)}`;
          if (existingItemById.has(it.id) || existingItemByKey.has(itemKey)) continue;
          newItemDocs.push({
            id: it.id,
            user_id: uid,
            invoice_id: resolvedInvId,
            task_id: resolvedTaskId,
            description: it.description,
            quantity: it.quantity,
            unit_price: it.unit_price,
            line_total: it.line_total,
            sort_order: it.sort_order,
          });
        }
        await commitSetChunked('invoiceItems', newItemDocs, 5);

        // 5. Audit Logs (immutable; match by ID or normalized (entity_type + entity_id + action + original_created_at))
        const existingAuditById = new Set(data.auditLog.map((a) => a.id));
        const existingAuditByKey = new Set(
          data.auditLog.map(
            (a) =>
              `${a.entity_type}::${a.entity_id}::${a.action}::${String(a.metadata?.original_created_at || '')}::${norm(a.summary)}`
          )
        );
        const newAuditDocs: Record<string, unknown>[] = [];
        for (const a of IMPORTED_AUDIT_LOGS) {
          const resolvedEntityId =
            a.entity_type === 'task'
              ? resolvedTaskIdMap.get(a.entity_id) || a.entity_id
              : a.entity_type === 'invoice'
                ? resolvedInvIdMap.get(a.entity_id) || a.entity_id
                : a.entity_type === 'project'
                  ? resolvedProjectIdMap.get(a.entity_id) || a.entity_id
                  : a.entity_id;
          const auditKey = `${a.entity_type}::${resolvedEntityId}::${a.action}::${String(a.metadata?.original_created_at || '')}::${norm(a.summary)}`;
          if (existingAuditById.has(a.id) || existingAuditByKey.has(auditKey)) continue;
          newAuditDocs.push({
            id: a.id,
            user_id: uid,
            entity_type: a.entity_type.slice(0, 64),
            entity_id: resolvedEntityId.slice(0, 128),
            action: a.action.slice(0, 64),
            summary: a.summary.slice(0, 500),
            metadata: a.metadata,
            created_at: serverTimestamp(),
          });
        }
        await commitSetChunked('auditLog', newAuditDocs, 50);

        const createdTasks = newTaskDocs.length;
        const updatedTasks = taskUpdates.length + taskArchiveUpdates.length;
        const createdProjects = newProjDocs.length;
        const updatedProjects = projUpdates.length;
        const createdAudits = newAuditDocs.length;
        const totalChanges =
          createdProjects +
          updatedProjects +
          createdTasks +
          updatedTasks +
          newInvDocs.length +
          newItemDocs.length +
          createdAudits;

        if (syncVersionToSave) {
          window.localStorage.setItem(`dd_csv_sync_ver_${uid}`, syncVersionToSave);
        }

        if (totalChanges > 0) {
          notify(
            'success',
            `Firebase synced: ${createdTasks} new tasks, ${updatedTasks} task updates, ${createdProjects} new projects & ${createdAudits} audit entries`
          );
        } else if (!silent) {
          notify('success', 'All CSV records and statuses are already up to date in Firebase');
        }
      } catch (err) {
        if (!silent) {
          notify('error', err instanceof Error ? err.message : 'Failed to sync CSV data');
        }
        handleFirestoreError(err, OperationType.WRITE, 'tasks');
      } finally {
        csvSyncInFlightRef.current = false;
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

  // Automatic versioned CSV sync once initial Firestore snapshots finish loading
  useEffect(() => {
    if (!authReady || !uid || !snapshotsReady || loading || !isOnline) return;
    const syncVersion = '2026-12-15-v2';
    const flagKey = `dd_csv_sync_ver_${uid}`;
    if (window.localStorage.getItem(flagKey) === syncVersion) return;

    void importAttachedCSVData(true, syncVersion);
  }, [authReady, uid, snapshotsReady, loading, isOnline, importAttachedCSVData]);

  // Automatic Scheduled Encrypted Backup trigger (Daily 24h / Weekly 7d)
  useEffect(() => {
    if (!authReady || !uid || !snapshotsReady || loading || !isOnline) return;
    if (backupScheduleConfig.cadence === 'off') return;
    if (backupScheduleConfig.localPassphrase.trim().length < 6) return;
    if (autoBackupInFlightRef.current) return;

    const intervalMs =
      backupScheduleConfig.cadence === 'daily' ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
    const lastMs = backupScheduleConfig.lastAutoBackupAt
      ? Date.parse(backupScheduleConfig.lastAutoBackupAt)
      : 0;
    if (lastMs && Date.now() - lastMs < intervalMs) return;

    autoBackupInFlightRef.current = true;
    void createEncryptedBackup({
      passphrase: backupScheduleConfig.localPassphrase,
      label: `Auto ${backupScheduleConfig.cadence === 'daily' ? 'Daily' : 'Weekly'} Snapshot (${todayISO()})`,
      backupType: 'auto',
    })
      .catch(() => {
        // Keep silent if scheduled backup fails (e.g. offline edge or size limit)
      })
      .finally(() => {
        autoBackupInFlightRef.current = false;
      });
  }, [
    authReady,
    uid,
    snapshotsReady,
    loading,
    isOnline,
    backupScheduleConfig.cadence,
    backupScheduleConfig.localPassphrase,
    backupScheduleConfig.lastAutoBackupAt,
    createEncryptedBackup,
  ]);

  const seedSampleWorkspace = async () => {
    await importAttachedCSVData(false);
  };

  return {
    data,
    loading,
    refreshing,
    lastSyncedAt,
    syncStatus,
    error,
    toast,
    notify,
    dismissToast: () => setToast(null),
    invoicePaidMap,
    advanceAllocatedMap,
    taskBillingMap,
    overdueInvoices,
    activeOverdueInvoices,
    snoozeInvoiceReminder,
    clearReminderSnooze,
    activeTimer,
    activeTimerSeconds,
    startTimer,
    pauseTimer,
    resumeTimer,
    discardTimer,
    updateActiveTimerMeta,
    stopAndSaveTimer,
    createTimeEntry,
    updateTimeEntry,
    deleteTimeEntry,
    createQuotation,
    updateQuotation,
    updateQuotationStatus,
    deleteQuotation,
    convertQuotationToInvoice,
    backupScheduleConfig,
    updateBackupScheduleConfig,
    createEncryptedBackup,
    exportEncryptedBackupFile,
    restoreFromEncryptedBackup,
    deleteEncryptedBackup,
    refreshDatabase,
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
