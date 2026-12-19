import React, { useMemo, useState } from 'react';
import { Check, Command, Copy, Laptop, Monitor, Search, Smartphone } from 'lucide-react';

interface DocTopic {
  id: string;
  title: string;
  summary: string;
  points: string[];
}

type InstallPlatform = 'linux' | 'windows' | 'macos' | 'android';

interface ManualStep {
  heading: string;
  detail: string;
  command?: string;
}

const INSTALL_MANUALS: Record<
  InstallPlatform,
  {
    label: string;
    subtitle: string;
    steps: ManualStep[];
    troubleshooting: string[];
  }
> = {
  linux: {
    label: 'Linux Manual',
    subtitle:
      'Run Dragon DevDesk locally on http://localhost:9999 as a standalone desktop window with a clickable Linux Desktop icon.',
    steps: [
      {
        heading: 'Option A — Install Packaged .AppImage or .deb',
        detail:
          'Download the Linux release artifact from GitHub Actions (dragon-devdesk-linux) or build locally into release/. Install the .deb package or make the .AppImage executable.',
        command: 'npm install && npm run desktop:build:linux',
      },
      {
        heading: 'Install .deb (Ubuntu / Debian / Mint)',
        detail:
          'Installs Dragon DevDesk directly into your Applications menu with desktop integration.',
        command: 'sudo apt install ./release/dragon-devdesk_*.deb',
      },
      {
        heading: 'Option B — One-Click Local Desktop Icon (Port 9999)',
        detail:
          'Builds the app from source and creates ~/Desktop/Dragon DevDesk.desktop plus an Application Menu launcher pointing to localhost:9999.',
        command: 'npm install && bash scripts/install-desktop-linux.sh',
      },
      {
        heading: 'First Launch & Google Sign-In',
        detail:
          'On GNOME, right-click the Desktop icon and select "Allow Launching". Double-click Dragon DevDesk -> click Continue with Google -> sign in via your Linux browser on localhost:9999.',
      },
    ],
    troubleshooting: [
      'If Ubuntu 22.04+ reports a FUSE error with .AppImage, install libfuse2 or launch with --no-sandbox.',
      'Ensure port 9999 is free before launching (check with: ss -tulpn | grep 9999).',
      'Verify localhost is listed under Firebase Console -> Authentication -> Settings -> Authorized domains.',
    ],
  },
  windows: {
    label: 'Windows Manual',
    subtitle:
      'Install Dragon DevDesk on Windows 10/11 with a Desktop Icon and Start Menu shortcut running locally on http://localhost:9999.',
    steps: [
      {
        heading: 'Option A — Windows Setup Installer (.exe)',
        detail:
          'Download Dragon-DevDesk-Setup-*.exe from GitHub Actions (dragon-devdesk-windows) or build locally on Windows. If SmartScreen appears, click More info -> Run anyway. The wizard automatically creates a Desktop shortcut.',
        command: 'npm install && npm run desktop:build:win',
      },
      {
        heading: 'Option B — Local Desktop Shortcut Script (Port 9999)',
        detail:
          'With Node.js 22+ installed, run npm install and execute the Windows installer batch file to create a Desktop Icon launching Dragon DevDesk silently on port 9999.',
        command: 'npm install && scripts\\install-desktop-windows.bat',
      },
      {
        heading: 'First Launch & Google Sign-In',
        detail:
          'Double-click the Dragon DevDesk Desktop Icon -> click Continue with Google -> Chrome or Edge opens localhost:9999/desktop-auth -> complete login with isurukarunarathna2050@gmail.com and return to the app.',
      },
    ],
    troubleshooting: [
      'If Windows Defender Firewall asks about local network access, allow loopback on Private networks.',
      'Check if port 9999 is occupied in PowerShell: netstat -ano | findstr :9999.',
      'Ensure localhost remains in Firebase Authentication Authorized domains.',
    ],
  },
  macos: {
    label: 'macOS Manual (Apple Silicon & Intel)',
    subtitle:
      'Install Dragon DevDesk as a Universal macOS .app (.dmg / .zip) for both Apple Silicon (M1–M4) and Intel Macs running locally on http://localhost:9999.',
    steps: [
      {
        heading: 'Option A — Universal macOS Disk Image (.dmg)',
        detail:
          'Download Dragon-DevDesk-1.0.0-mac-universal.dmg from GitHub Actions (dragon-devdesk-macos) or build locally on macOS. Double-click the .dmg and drag Dragon DevDesk into Applications.',
        command: 'npm install && npm run desktop:build:mac',
      },
      {
        heading: 'Option B — Launch Directly from Source (Port 9999)',
        detail:
          'With Node.js 22+ installed on macOS, build the Vite bundle and launch the standalone Electron app directly.',
        command: 'npm install && npm run desktop:start',
      },
      {
        heading: 'First Launch & Google Sign-In',
        detail:
          'Open Dragon DevDesk from Applications -> click Continue with Google -> Safari or Chrome completes authentication on localhost:9999/desktop-auth and returns focus to the desktop window.',
      },
    ],
    troubleshooting: [
      'If macOS Gatekeeper warns on an unsigned build, Control-click Dragon DevDesk.app -> Open -> click Open in the confirmation dialog.',
      'Alternatively remove the quarantine attribute once: xattr -cr "/Applications/Dragon DevDesk.app".',
      'Ensure localhost is listed under Firebase Console -> Authentication -> Settings -> Authorized domains.',
    ],
  },
  android: {
    label: 'Android APK Manual',
    subtitle:
      'Package Dragon DevDesk as a standalone Android APK (com.dragon.devdesk) synced directly with Firebase without an online web URL.',
    steps: [
      {
        heading: '1. Register Android App & SHA-1 in Firebase Console',
        detail:
          'In Firebase Console -> Project Settings -> Add App -> Android, enter package name com.dragon.devdesk, add your SHA-1 fingerprint, download google-services.json, and place it in android/app/google-services.json (or set GitHub secret GOOGLE_SERVICES_JSON_BASE64).',
        command: 'cd android && ./gradlew signingReport',
      },
      {
        heading: '2. Build or Download the APK',
        detail:
          'Download Dragon-DevDesk-Android.apk from GitHub Actions (dragon-devdesk-android-apk) or build locally with Capacitor + Gradle into android/app/build/outputs/apk/debug/app-debug.apk.',
        command: 'npm run android:sync && cd android && ./gradlew assembleDebug',
      },
      {
        heading: '3. Install APK on Your Android Phone',
        detail:
          'Transfer the APK to your phone -> tap the file in Files -> enable "Allow from this source" (Install unknown apps) when prompted -> tap Install.',
      },
      {
        heading: '4. Launch & Native Google Sign-In',
        detail:
          'Open Dragon DevDesk on your phone -> tap Continue with Google -> choose isurukarunarathna2050@gmail.com in the native Google Account picker to sync live with Linux, Windows & macOS.',
      },
    ],
    troubleshooting: [
      'Error 10 / DEVELOPER_ERROR on sign-in means your APK keystore SHA-1 is missing or mismatched in Firebase Console.',
      'Make sure android/app/google-services.json is present before running Gradle assembleDebug.',
      'Offline cached workspace data remains accessible without internet and syncs once reconnected.',
    ],
  },
};

const TOPICS: DocTopic[] = [
  {
    id: 'install',
    title: '00. Installation Manuals (Linux, Windows, macOS, Android)',
    summary:
      'Step-by-step guides to install Dragon DevDesk v1.0.0 locally on Linux, Windows, and macOS (port 9999) and on Android phones via APK without any online web hosting server.',
    points: [
      'Cloud Preview stays on port 3000 while all local desktop installations (Windows, macOS, Linux) run on http://localhost:9999.',
      'Desktop apps delegate Google Sign-In through your system browser on localhost:9999 to avoid embedded WebView blocks.',
      'Android APK uses Capacitor + native Google Play Services authentication synced directly to your Firebase Firestore workspace.',
    ],
  },
  {
    id: 'overview',
    title: '01. Workspace Overview & 14-Collection Sync',
    summary:
      'Dragon DevDesk v1.0.0 unifies tasks, live time tracking, LKR quotations, deadline calendars, invoicing, payment reminders, monthly financial analytics, and encrypted backups across Windows, macOS, Linux, Android, and Web.',
    points: [
      'Every change across all 14 Firestore collections (including Time Entries, Quotations, and Encrypted Restore Points) syncs live across devices.',
      'Private Git-branch auto-updater lets Desktop and Android APK installations update straight from GitHub Actions builds without public Releases.',
      'Offline local persistence keeps your workspace readable and editable without internet and syncs automatically when back online.',
    ],
  },
  {
    id: 'tasks',
    title: '02. Tasks, Agreed Rates & Recurring Work',
    summary:
      'Track every assignment from Pending to In Progress to Completed with priorities, agreed LKR rates, quick timer launch buttons, column resizing, sorting, archiving, and activity history.',
    points: [
      'Click the Play icon on any task row, mobile card, or drawer to start the live stopwatch pre-linked to that project and task.',
      'Recurring tasks support Daily, Weekly, and Monthly schedules with optional end dates.',
      'Completing a recurring task automatically creates the next occurrence as a new Pending record while preserving history.',
    ],
  },
  {
    id: 'timelog',
    title: '03. Time Tracking & Hourly LKR Billing',
    summary:
      'Run a persistent live stopwatch or log manual hours per project and task, with optional hourly LKR rates and billable tracking.',
    points: [
      'The live timer runs locally in real time (zero per-second Firestore writes) and persists across page reloads until you click Stop & Save.',
      'Filter logs by project, task, date range, or billable state and inspect unbilled hours ready to invoice.',
      'Convert unbilled time entries or task deliverables straight into Quotations or Draft Invoices.',
    ],
  },
  {
    id: 'quotations',
    title: '04. Quotations, PDF Export & Invoice Conversion',
    summary:
      'Prepare numbered LKR quotations (QT-YYYY-NNN) with line items, discounts, taxes, validity dates, and A4 PDF export before issuing invoices.',
    points: [
      'Track quotation states cleanly: Draft, Sent, Accepted, Declined, Expired, or Converted.',
      'Pull completed tasks or custom deliverables directly into a quotation with automatic Subtotal and Total calculation.',
      'Click Convert to Invoice on any accepted quotation to generate a linked Draft Invoice in one atomic action.',
    ],
  },
  {
    id: 'invoicing',
    title: '05. Invoices, Overdue Reminders & PDF Export',
    summary:
      'Generate LKR invoices, track overdue balances, send polite client payment reminders, and download A4 PDF invoices on any platform.',
    points: [
      'Invoices past their due date with unpaid balances surface automatically in the Dashboard Payment Reminders banner and Invoices view.',
      'Use Copy Reminder Message to copy a client-ready LKR balance notice, trigger a Browser/Desktop alert, or snooze an invoice for 3 or 7 days.',
      'Draft invoices remain editable before issuance; once issued, totals are locked against accidental draft edits.',
    ],
  },
  {
    id: 'analytics',
    title: '06. Financial Analytics, Payments & Expenses',
    summary:
      'Monitor monthly Invoiced, Cash Received, Expenses, and Net Cash Profit charts alongside split advance allocations and category breakdowns.',
    points: [
      'Switch the Finance -> Monthly Analytics chart across 6 Months, 12 Months, or All Time to compare monthly revenue vs. expenses.',
      'Split client advances across multiple open invoices with automatic remaining balance validation.',
      'Net Cash Profit = Total Cash Received (Payments + Allocated Advances) - Recorded Expenses.',
    ],
  },
  {
    id: 'backup',
    title: '07. AES-256-GCM Encrypted Backups & Restore Points',
    summary:
      'Protect your workspace with zero-knowledge AES-256-GCM encrypted cloud restore points (in Firestore) and downloadable .ddenc backup files.',
    points: [
      'Configure an automatic schedule (Off, Daily, or Weekly) and local passphrase under Finance -> Backups & Export.',
      'Encryption runs locally using PBKDF2-HMAC-SHA256 (150,000 iterations) + AES-256-GCM; passphrases never leave your device.',
      'Restore from any cloud restore point or uploaded .ddenc file with checksum verification, alongside plain JSON and CSV exports.',
    ],
  },
];

export const HelpDocsView: React.FC = () => {
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState(TOPICS[0].id);
  const [manualTab, setManualTab] = useState<InstallPlatform>('linux');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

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
  const activeManual = INSTALL_MANUALS[manualTab];

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      setTimeout(() => {
        setCopiedCmd((curr) => (curr === cmd ? null : curr));
      }, 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Help & Documentation
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Installation manuals for Linux, Windows, macOS (localhost:9999), and Android APK, plus LKR billing & encrypted backup guides.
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

              {activeTopic.id === 'install' && (
                <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ['linux', 'Linux', Laptop],
                        ['windows', 'Windows', Monitor],
                        ['macos', 'macOS', Command],
                        ['android', 'Android APK', Smartphone],
                      ] as const
                    ).map(([id, label, Icon]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setManualTab(id)}
                        className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
                          manualTab === id
                            ? 'border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                      {activeManual.label}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {activeManual.subtitle}
                    </p>

                    <div className="mt-4 space-y-4">
                      {activeManual.steps.map((step, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
                        >
                          <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {step.heading}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {step.detail}
                          </p>
                          {step.command && (
                            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-3 py-2 font-mono text-[11px] text-amber-300 dark:bg-slate-950">
                              <code className="overflow-x-auto whitespace-nowrap">{step.command}</code>
                              <button
                                type="button"
                                onClick={() => void handleCopyCommand(step.command!)}
                                title="Copy command"
                                className="shrink-0 rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                              >
                                {copiedCmd === step.command ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Troubleshooting
                      </p>
                      <ul className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                        {activeManual.troubleshooting.map((tip, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-500" />
                            <span>{tip}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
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
