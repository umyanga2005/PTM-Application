import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BookOpen,
  Calendar,
  CheckSquare,
  Clock,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { ActiveTimerStrip } from './components/ActiveTimerStrip';
import { AuditLogView } from './components/AuditLogView';
import { AuthGate } from './components/AuthGate';
import { CalendarView } from './components/CalendarView';
import { DashboardView } from './components/DashboardView';
import { DesktopAuthBridge } from './components/DesktopAuthBridge';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceView } from './components/FinanceView';
import { HelpDocsView } from './components/HelpDocsView';
import { InvoicesView } from './components/InvoicesView';
import { ProjectsView } from './components/ProjectsView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { QuotationsView } from './components/QuotationsView';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import { TimeTrackingView } from './components/TimeTrackingView';
import { useOnlineStatus } from './hooks/usePWA';
import { useWorkDeskStore } from './hooks/useWorkDeskStore';
import {
  ALLOWED_GOOGLE_EMAIL,
  auth,
  getRuntimePlatform,
  isAllowedFirebaseUser,
  signInWithAllowedGoogle,
  signOutFirebase,
} from './lib/firebase';
import type { NavSection, Task, ThemePreference } from './types/workdesk';

const PRIMARY_EMBLEM_SRC = '/assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png';

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] =
  [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
    { id: 'timelog', label: 'Time Log', icon: Clock },
    { id: 'calendar', label: 'Calendar', icon: Calendar },
    { id: 'projects', label: 'Projects', icon: FolderKanban },
    { id: 'quotes', label: 'Quotes', icon: FileSpreadsheet },
    { id: 'invoices', label: 'Invoices', icon: FileText },
    { id: 'finance', label: 'Finance', icon: Wallet },
    { id: 'audit', label: 'Audit Log', icon: History },
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'help', label: 'Help & Docs', icon: BookOpen },
  ];

function WorkDeskShell() {
  const isOnline = useOnlineStatus();

  // Theme management (System-adaptive Light & Dark)
  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    if (typeof window === 'undefined') return 'system';
    const saved = window.localStorage.getItem('dw_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    return 'system';
  });

  useEffect(() => {
    window.localStorage.setItem('dw_theme', themePref);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const isDark = themePref === 'dark' || (themePref === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', isDark);
    };

    applyTheme();
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [themePref]);

  const cycleTheme = () => {
    setThemePref((curr) => (curr === 'system' ? 'light' : curr === 'light' ? 'dark' : 'system'));
  };

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authDeniedError, setAuthDeniedError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser && !isAllowedFirebaseUser(nextUser)) {
        const deniedEmail = nextUser.email || 'unknown account';
        await signOutFirebase();
        setUser(null);
        setAuthDeniedError(
          `Access denied for ${deniedEmail}. Only ${ALLOWED_GOOGLE_EMAIL} can sign in via Google.`
        );
        setAuthReady(true);
        return;
      }

      setUser(nextUser);
      setAuthReady(true);

      if (nextUser) {
        setAuthDeniedError(null);
        if (getRuntimePlatform() !== 'android') {
          try {
            const idToken = await nextUser.getIdToken();
            await fetch('/api/verify-session', {
              method: 'POST',
              headers: { Authorization: `Bearer ${idToken}` },
            });
          } catch {
            // Offline or transient check; Firestore Rules still enforce identity
          }
        }
      }
    });

    return () => unsub();
  }, []);

  const store = useWorkDeskStore({
    user,
    authReady,
    isOnline,
  });

  // Navigation & cross-module triggers
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [newTaskSignal, setNewTaskSignal] = useState(0);
  const [prefilledTaskDate, setPrefilledTaskDate] = useState<string | null>(null);
  const [newInvoiceSignal, setNewInvoiceSignal] = useState(0);
  const [newExpenseSignal, setNewExpenseSignal] = useState(0);

  const handleGoogleSignIn = async () => {
    setAuthDeniedError(null);
    await signInWithAllowedGoogle();
  };

  const handleSignOut = async () => {
    await signOutFirebase();
    setSelectedTask(null);
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-[#0B1120]">
        <div className="text-center">
          <img
            src={PRIMARY_EMBLEM_SRC}
            alt="Dragon DevDesk"
            className="mx-auto h-12 w-12 rounded-xl object-contain"
          />
          <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">
            Loading Dragon DevDesk...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthGate externalError={authDeniedError} onGoogleSignIn={handleGoogleSignIn} />
        <OfflineIndicator />
      </>
    );
  }

  const activeNavItem = NAV_ITEMS.find((n) => n.id === section) || NAV_ITEMS[0];

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-slate-200 bg-white p-4 md:flex dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2 pt-1">
            <img
              src={PRIMARY_EMBLEM_SRC}
              alt="Dragon DevDesk"
              className="h-9 w-9 rounded-lg object-contain"
            />
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Dragon DevDesk
            </span>
          </div>

          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition whitespace-nowrap ${
                    active
                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="px-2">
            <p className="truncate text-xs font-medium text-slate-700 dark:text-slate-300">
              {user.email}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {!isOnline || store.syncStatus === 'offline'
                ? 'Offline Cache'
                : store.syncStatus === 'syncing' || store.refreshing
                  ? 'Syncing Firestore...'
                  : store.syncStatus === 'error'
                    ? 'Sync Error'
                    : (
                      <>
                        <span>
                          {getRuntimePlatform() === 'electron'
                            ? 'Desktop :9999'
                            : getRuntimePlatform() === 'android'
                              ? 'Android · Live'
                              : 'Live Sync'}
                        </span>
                        {store.lastSyncedAt && (
                          <span className="font-mono tabular-nums">
                            {' '}
                            ·{' '}
                            {new Date(store.lastSyncedAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </>
                    )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md sm:px-6 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={PRIMARY_EMBLEM_SRC}
              alt="Dragon DevDesk"
              className="h-8 w-8 rounded-md object-contain md:hidden"
            />
            <span className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {activeNavItem.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={store.refreshing}
              onClick={() => void store.refreshDatabase()}
              title="Refresh data from Firebase Firestore"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${store.refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{store.refreshing ? 'Syncing' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={cycleTheme}
              title={`Theme: ${themePref} (click to switch)`}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {themePref === 'system' ? (
                <Monitor className="h-4 w-4" />
              ) : themePref === 'light' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
              <span className="hidden sm:inline capitalize">{themePref}</span>
            </button>

            <PWAInstallButton compact />
          </div>
        </header>

        {/* Scrollable Workspace Body */}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-24 sm:px-6 md:pb-10">
          {store.error && (
            <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {store.error}
            </div>
          )}

          <ActiveTimerStrip
            activeTimer={store.activeTimer}
            elapsedSeconds={store.activeTimerSeconds}
            projects={store.data.projects}
            tasks={store.data.tasks}
            onPause={store.pauseTimer}
            onResume={store.resumeTimer}
            onStopAndSave={() => store.stopAndSaveTimer()}
            onDiscard={store.discardTimer}
            onOpenTimeTracking={() => setSection('timelog')}
          />

          {section === 'dashboard' && (
            <DashboardView
              data={store.data}
              invoicePaidMap={store.invoicePaidMap}
              advanceAllocatedMap={store.advanceAllocatedMap}
              activeOverdueInvoices={store.activeOverdueInvoices}
              totalOverdueCount={store.overdueInvoices.length}
              onSnoozeReminder={store.snoozeInvoiceReminder}
              onNotify={store.notify}
              onNavigate={setSection}
              onQuickNewTask={() => {
                setPrefilledTaskDate(null);
                setSection('tasks');
                setNewTaskSignal((n) => n + 1);
              }}
              onQuickNewInvoice={() => {
                setSection('invoices');
                setNewInvoiceSignal((n) => n + 1);
              }}
              onQuickNewExpense={() => {
                setSection('finance');
                setNewExpenseSignal((n) => n + 1);
              }}
              onSelectTask={(task) => {
                setSelectedTask(task);
                setSection('tasks');
              }}
              onSeedSample={store.seedSampleWorkspace}
            />
          )}

          {section === 'tasks' && (
            <TasksView
              tasks={store.data.tasks}
              projects={store.data.projects}
              taskActivity={store.data.taskActivity}
              taskBillingMap={store.taskBillingMap}
              selectedTask={selectedTask}
              onSelectTask={setSelectedTask}
              openCreateModalSignal={newTaskSignal}
              prefilledDate={prefilledTaskDate}
              onCreateTask={store.createTask}
              onUpdateTask={store.updateTask}
              onChangeStatus={store.changeTaskStatus}
              onToggleArchive={store.toggleArchiveTask}
              onStartTaskTimer={(task) => {
                store.startTimer({
                  project_id: task.project_id,
                  task_id: task.id,
                  description: task.title,
                  billable: true,
                });
                setSelectedTask(null);
              }}
            />
          )}

          {section === 'timelog' && (
            <TimeTrackingView
              timeEntries={store.data.timeEntries}
              projects={store.data.projects}
              tasks={store.data.tasks}
              invoices={store.data.invoices}
              activeTimer={store.activeTimer}
              activeTimerSeconds={store.activeTimerSeconds}
              onStartTimer={store.startTimer}
              onPauseTimer={store.pauseTimer}
              onResumeTimer={store.resumeTimer}
              onDiscardTimer={store.discardTimer}
              onUpdateActiveTimerMeta={store.updateActiveTimerMeta}
              onStopAndSaveTimer={store.stopAndSaveTimer}
              onCreateTimeEntry={store.createTimeEntry}
              onUpdateTimeEntry={store.updateTimeEntry}
              onDeleteTimeEntry={store.deleteTimeEntry}
              onCreateInvoiceFromHours={store.createInvoice}
              onCreateQuotationFromHours={store.createQuotation}
              onNavigateToInvoices={() => setSection('invoices')}
              onNavigateToQuotes={() => setSection('quotes')}
            />
          )}

          {section === 'calendar' && (
            <CalendarView
              tasks={store.data.tasks}
              projects={store.data.projects}
              onSelectTask={(task) => {
                setSelectedTask(task);
                setSection('tasks');
              }}
              onQuickCreateOnDate={(iso) => {
                setPrefilledTaskDate(iso);
                setSection('tasks');
                setNewTaskSignal((n) => n + 1);
              }}
            />
          )}

          {section === 'projects' && (
            <ProjectsView
              projects={store.data.projects}
              tasks={store.data.tasks}
              invoices={store.data.invoices}
              expenses={store.data.expenses}
              onCreateProject={store.createProject}
              onUpdateProject={store.updateProject}
              onSelectTask={(task) => {
                setSelectedTask(task);
                setSection('tasks');
              }}
            />
          )}

          {section === 'quotes' && (
            <QuotationsView
              quotations={store.data.quotations}
              quotationItems={store.data.quotationItems}
              projects={store.data.projects}
              tasks={store.data.tasks}
              timeEntries={store.data.timeEntries}
              onCreateQuotation={store.createQuotation}
              onUpdateQuotation={store.updateQuotation}
              onUpdateQuotationStatus={store.updateQuotationStatus}
              onDeleteQuotation={store.deleteQuotation}
              onConvertToInvoice={store.convertQuotationToInvoice}
              onNavigateToInvoices={() => setSection('invoices')}
            />
          )}

          {section === 'invoices' && (
            <InvoicesView
              invoices={store.data.invoices}
              invoiceItems={store.data.invoiceItems}
              projects={store.data.projects}
              tasks={store.data.tasks}
              invoicePaidMap={store.invoicePaidMap}
              taskBillingMap={store.taskBillingMap}
              openCreateSignal={newInvoiceSignal}
              onCreateInvoice={store.createInvoice}
              onUpdateDraftInvoice={store.updateDraftInvoice}
              onIssueInvoice={store.issueInvoice}
              onVoidInvoice={store.voidInvoice}
              onRecordPayment={store.recordPayment}
              onSnoozeReminder={store.snoozeInvoiceReminder}
              onNotify={store.notify}
            />
          )}

          {section === 'finance' && (
            <FinanceView
              data={store.data}
              invoicePaidMap={store.invoicePaidMap}
              advanceAllocatedMap={store.advanceAllocatedMap}
              openExpenseSignal={newExpenseSignal}
              backupScheduleConfig={store.backupScheduleConfig}
              onUpdateBackupScheduleConfig={store.updateBackupScheduleConfig}
              onCreateEncryptedBackup={store.createEncryptedBackup}
              onExportEncryptedBackupFile={store.exportEncryptedBackupFile}
              onRestoreFromEncryptedBackup={store.restoreFromEncryptedBackup}
              onDeleteEncryptedBackup={store.deleteEncryptedBackup}
              onNotify={store.notify}
              onRecordPayment={store.recordPayment}
              onRecordAdvance={store.recordAdvance}
              onAllocateAdvance={store.allocateAdvance}
              onCreateExpense={store.createExpense}
              onDeleteExpense={store.deleteExpense}
              onExportBackup={store.exportBackup}
              onRestoreBackup={store.restoreBackup}
              onImportCSV={() => store.importAttachedCSVData(false)}
            />
          )}

          {section === 'audit' && <AuditLogView entries={store.data.auditLog} />}

          {section === 'settings' && (
            <SettingsView
              syncStatus={store.syncStatus}
              refreshing={store.refreshing}
              lastSyncedAt={store.lastSyncedAt}
              onRefreshDatabase={store.refreshDatabase}
              userEmail={user.email}
            />
          )}

          {section === 'help' && <HelpDocsView />}
        </main>
      </div>

      {/* Android Mobile Fixed Thumb Navigation Bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 items-center border-t border-slate-200 bg-white/95 pb-safe backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-slate-900/95">
        {(
          [
            ['dashboard', 'Home', LayoutDashboard],
            ['tasks', 'Tasks', CheckSquare],
            ['calendar', 'Calendar', Calendar],
            ['finance', 'Finance', Wallet],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = section === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSection(id);
                setMobileMoreOpen(false);
              }}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
                active
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMoreOpen((v) => !v)}
          className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
            mobileMoreOpen ||
            section === 'timelog' ||
            section === 'quotes' ||
            section === 'projects' ||
            section === 'invoices' ||
            section === 'audit' ||
            section === 'settings' ||
            section === 'help'
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Menu className="h-5 w-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile "More" Bottom Sheet */}
      {mobileMoreOpen && (
        <div
          onClick={() => setMobileMoreOpen(false)}
          className="fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-xs md:hidden"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-3xl border-t border-slate-200 bg-white p-5 pb-8 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
            <div className="mb-4 flex items-center justify-between">
              <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                All Modules
              </span>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="rounded-lg p-1.5 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  ['timelog', 'Time Log', Clock],
                  ['quotes', 'Quotations', FileSpreadsheet],
                  ['projects', 'Projects', FolderKanban],
                  ['invoices', 'Invoices', FileText],
                  ['audit', 'Audit Log', History],
                  ['settings', 'Settings', Settings],
                  ['help', 'Help & Docs', BookOpen],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setSection(id);
                    setMobileMoreOpen(false);
                  }}
                  className="flex min-h-[48px] items-center gap-2.5 rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-800 dark:border-slate-800 dark:text-slate-200"
                >
                  <Icon className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4 dark:border-slate-800">
              <span className="truncate text-xs text-slate-500">{user.email}</span>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Confirmation */}
      {store.toast && (
        <div
          className={`fixed right-4 bottom-20 z-50 flex items-center gap-3 rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg md:bottom-5 ${
            store.toast.type === 'error'
              ? 'border-red-300 bg-red-600 text-white'
              : 'border-slate-800 bg-slate-900 text-white dark:border-slate-700 dark:bg-slate-800'
          }`}
        >
          <span>{store.toast.message}</span>
          <button type="button" onClick={store.dismissToast} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  const isDesktopAuthBridge =
    typeof window !== 'undefined' && window.location.pathname === '/desktop-auth';

  return (
    <ErrorBoundary>
      {isDesktopAuthBridge ? <DesktopAuthBridge /> : <WorkDeskShell />}
    </ErrorBoundary>
  );
}
