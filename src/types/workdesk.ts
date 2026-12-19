export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'pending' | 'in_progress' | 'completed';
export type RecurrenceFrequency = 'none' | 'daily' | 'weekly' | 'monthly';
export type ProjectStatus = 'active' | 'completed' | 'archived';
export type InvoiceStatus = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'overdue' | 'void';
export type QuotationStatus = 'draft' | 'sent' | 'accepted' | 'declined' | 'expired' | 'converted';
export type ThemePreference = 'system' | 'light' | 'dark';
export type TaskBillingState = 'unbilled' | 'draft' | 'invoiced' | 'paid';
export type EncryptedBackupCadence = 'off' | 'daily' | 'weekly';

export interface TaskBillingInfo {
  state: TaskBillingState;
  invoiceId: string | null;
  invoiceNumber: string | null;
}

export type NavSection =
  | 'dashboard'
  | 'tasks'
  | 'timelog'
  | 'calendar'
  | 'projects'
  | 'quotes'
  | 'invoices'
  | 'finance'
  | 'audit'
  | 'settings'
  | 'help';

export type FirestoreSyncStatus = 'live' | 'syncing' | 'offline' | 'error';

export interface GitHubUpdateSettingsState {
  repo: string;
  branch: string;
  hasToken: boolean;
  maskedToken: string;
  storageKind: 'keychain' | 'local-file' | 'local-storage';
  installedCommitSha?: string;
}

export interface ReleaseAssetInfo {
  id: number;
  name: string;
  size: number;
  archiveDownloadUrl: string;
  platform: 'linux' | 'windows' | 'macos' | 'android' | 'other';
  expectedInstallerPattern: string;
  expiresAt: string;
}

export interface AppReleaseInfo {
  repo: string;
  branch: string;
  remoteVersion: string;
  headCommitSha: string;
  headCommitShort: string;
  headCommitMessage: string;
  headCommitDate: string;
  headCommitUrl: string;
  buildRunId: number | null;
  buildRunNumber: number | null;
  buildCommitSha: string;
  buildCommitShort: string;
  buildCreatedAt: string;
  buildUrl: string;
  buildMatchesHead: boolean;
  matchedAsset: ReleaseAssetInfo | null;
  allAssets: ReleaseAssetInfo[];
}

export interface UpdateInstallProgress {
  stage: 'idle' | 'checking' | 'downloading' | 'extracting' | 'ready' | 'installing' | 'error';
  percent: number;
  bytesDownloaded: number;
  totalBytes: number;
  message: string;
  downloadedPath?: string;
}

export interface Project {
  id: string;
  user_id: string;
  name: string;
  client_name: string;
  description: string;
  color: string;
  status: ProjectStatus;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  user_id: string;
  project_id: string | null;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  start_date: string | null;
  due_date: string | null;
  notes: string;
  assigned_by: string;
  agreed_amount: number;
  is_archived: boolean;
  recurrence_frequency: RecurrenceFrequency;
  recurrence_end_date: string | null;
  next_occurrence_date: string | null;
  parent_task_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskActivity {
  id: string;
  user_id: string;
  task_id: string;
  action: string;
  details: string;
  created_at: string;
}

export interface TimeEntry {
  id: string;
  user_id: string;
  project_id: string | null;
  task_id: string | null;
  description: string;
  entry_date: string;
  duration_seconds: number;
  hourly_rate: number;
  billable: boolean;
  billed_invoice_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ActiveTimerState {
  running: boolean;
  startedAtMs: number | null;
  accumulatedSeconds: number;
  project_id: string | null;
  task_id: string | null;
  description: string;
  hourly_rate: number;
  billable: boolean;
}

export interface Quotation {
  id: string;
  user_id: string;
  quote_number: string;
  project_id: string | null;
  client_name: string;
  client_email: string;
  issue_date: string;
  valid_until: string;
  status: QuotationStatus;
  converted_invoice_id: string | null;
  discount_amount: number;
  tax_amount: number;
  subtotal: number;
  total_amount: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface QuotationItem {
  id: string;
  user_id: string;
  quotation_id: string;
  task_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  sort_order: number;
}

export interface Invoice {
  id: string;
  user_id: string;
  invoice_number: string;
  project_id: string | null;
  client_name: string;
  client_email: string;
  issue_date: string;
  due_date: string;
  status: InvoiceStatus;
  discount_amount: number;
  tax_amount: number;
  subtotal: number;
  total_amount: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface InvoiceItem {
  id: string;
  user_id: string;
  invoice_id: string;
  task_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  sort_order: number;
}

export interface Payment {
  id: string;
  user_id: string;
  invoice_id: string;
  amount: number;
  payment_date: string;
  method: string;
  reference: string;
  notes: string;
  created_at: string;
}

export interface Advance {
  id: string;
  user_id: string;
  client_name: string;
  project_id: string | null;
  total_amount: number;
  received_date: string;
  reference: string;
  notes: string;
  created_at: string;
}

export interface AdvanceAllocation {
  id: string;
  user_id: string;
  advance_id: string;
  invoice_id: string;
  amount: number;
  allocated_at: string;
}

export interface Expense {
  id: string;
  user_id: string;
  description: string;
  category: string;
  amount: number;
  expense_date: string;
  project_id: string | null;
  notes: string;
  created_at: string;
}

export interface EncryptedBackup {
  id: string;
  user_id: string;
  label: string;
  backup_type: 'auto' | 'manual';
  algorithm: 'AES-256-GCM';
  salt_b64: string;
  iv_b64: string;
  ciphertext: string;
  record_count: number;
  checksum: string;
  created_at: string;
}

export interface EncryptedBackupScheduleConfig {
  cadence: EncryptedBackupCadence;
  localPassphrase: string;
  lastAutoBackupAt: string | null;
}

export interface OverdueInvoiceReminder {
  invoice: Invoice;
  paidAmount: number;
  balanceDue: number;
  daysOverdue: number;
  snoozedUntil: string | null;
  projectName: string | null;
}

export interface AuditLogEntry {
  id: string;
  user_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface WorkDeskData {
  projects: Project[];
  tasks: Task[];
  taskActivity: TaskActivity[];
  timeEntries: TimeEntry[];
  quotations: Quotation[];
  quotationItems: QuotationItem[];
  invoices: Invoice[];
  invoiceItems: InvoiceItem[];
  payments: Payment[];
  advances: Advance[];
  advanceAllocations: AdvanceAllocation[];
  expenses: Expense[];
  encryptedBackups: EncryptedBackup[];
  auditLog: AuditLogEntry[];
}

export interface AppConfigResponse {
  app: string;
  allowedEmail: string;
  firebaseProjectId: string;
}
