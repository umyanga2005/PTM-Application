import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  GitCommitHorizontal,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  checkLatestGithubBranchBuild,
  clearSavedGithubToken,
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_REPO,
  formatBytes,
  getInstalledAppInfo,
  installPlatformRelease,
  isBranchUpdateAvailable,
  isValidGithubBranch,
  isValidGithubRepo,
  loadUpdateSettings,
  saveUpdateSettings,
  testGithubRepoConnection,
} from '../lib/appUpdater';
import { ALLOWED_GOOGLE_EMAIL, getRuntimePlatform } from '../lib/firebase';
import type {
  AppReleaseInfo,
  FirestoreSyncStatus,
  GitHubUpdateSettingsState,
  UpdateInstallProgress,
} from '../types/workdesk';

interface SettingsViewProps {
  syncStatus: FirestoreSyncStatus;
  refreshing: boolean;
  lastSyncedAt: string | null;
  onRefreshDatabase: () => Promise<void>;
  userEmail: string | null;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  syncStatus,
  refreshing,
  lastSyncedAt,
  onRefreshDatabase,
  userEmail,
}) => {
  const runtime = getRuntimePlatform();

  const [installedVersion, setInstalledVersion] = useState('1.0.0');
  const [installedCommitSha, setInstalledCommitSha] = useState('');
  const [settings, setSettings] = useState<GitHubUpdateSettingsState>({
    repo: DEFAULT_GITHUB_REPO,
    branch: DEFAULT_GITHUB_BRANCH,
    hasToken: false,
    maskedToken: '',
    storageKind: 'local-storage',
    installedCommitSha: '',
  });
  const [repoInput, setRepoInput] = useState(DEFAULT_GITHUB_REPO);
  const [branchInput, setBranchInput] = useState(DEFAULT_GITHUB_BRANCH);
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);

  const [savingCreds, setSavingCreds] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [credsFeedback, setCredsFeedback] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [latestRelease, setLatestRelease] = useState<AppReleaseInfo | null>(null);
  const [updateCheckError, setUpdateCheckError] = useState<string | null>(null);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [progress, setProgress] = useState<UpdateInstallProgress>({
    stage: 'idle',
    percent: 0,
    bytesDownloaded: 0,
    totalBytes: 0,
    message: '',
  });
  const [installNotice, setInstallNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    void (async () => {
      const [info, saved] = await Promise.all([getInstalledAppInfo(), loadUpdateSettings()]);
      setInstalledVersion(info.version);
      setInstalledCommitSha(info.commitSha || saved.installedCommitSha || '');
      setSettings(saved);
      setRepoInput(saved.repo);
      setBranchInput(saved.branch || DEFAULT_GITHUB_BRANCH);
    })();
  }, []);

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredsFeedback(null);
    if (!isValidGithubRepo(repoInput)) {
      setCredsFeedback({
        type: 'error',
        text: 'Enter a valid repository in owner/repo format (for example: umyanga2005/PTM-Application).',
      });
      return;
    }
    const cleanBranch = branchInput.trim() || DEFAULT_GITHUB_BRANCH;
    if (!isValidGithubBranch(cleanBranch)) {
      setCredsFeedback({
        type: 'error',
        text: 'Enter a valid Git branch name (for example: main).',
      });
      return;
    }

    setSavingCreds(true);
    try {
      const updated = await saveUpdateSettings({
        repo: repoInput.trim(),
        branch: cleanBranch,
        ...(tokenInput.trim() ? { token: tokenInput.trim() } : {}),
      });
      setSettings(updated);
      setBranchInput(updated.branch);
      setTokenInput('');
      setShowToken(false);
      setCredsFeedback({
        type: 'success',
        text:
          updated.storageKind === 'keychain'
            ? 'Saved locally in this device’s encrypted OS keychain.'
            : 'Saved locally on this device only (never synced to Firebase).',
      });
    } catch (err) {
      setCredsFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save GitHub settings locally.',
      });
    } finally {
      setSavingCreds(false);
    }
  };

  const handleTestConnection = async () => {
    setCredsFeedback(null);
    if (!isValidGithubRepo(repoInput)) {
      setCredsFeedback({
        type: 'error',
        text: 'Enter a valid repository in owner/repo format before testing.',
      });
      return;
    }
    const cleanBranch = branchInput.trim() || DEFAULT_GITHUB_BRANCH;
    if (!isValidGithubBranch(cleanBranch)) {
      setCredsFeedback({
        type: 'error',
        text: 'Enter a valid Git branch name before testing.',
      });
      return;
    }

    setTestingConn(true);
    try {
      const res = await testGithubRepoConnection({
        repo: repoInput.trim(),
        branch: cleanBranch,
        token: tokenInput.trim() || undefined,
      });
      if (res.ok) {
        const shaSuffix = res.headCommitShort ? ` · HEAD ${res.headCommitShort}` : '';
        if (res.warning) {
          setCredsFeedback({
            type: 'warning',
            text: `Connected to ${res.repoFullName} (${res.branch || cleanBranch}${shaSuffix}). ${res.warning}`,
          });
        } else {
          setCredsFeedback({
            type: 'success',
            text: `Connected to ${res.repoFullName} @ ${res.branch || cleanBranch}${shaSuffix} (${res.private ? 'Private' : 'Public'} · Actions ready).`,
          });
        }
      } else {
        setCredsFeedback({
          type: 'error',
          text: res.error || 'Could not reach GitHub repository.',
        });
      }
    } finally {
      setTestingConn(false);
    }
  };

  const handleClearToken = async () => {
    setCredsFeedback(null);
    const updated = await clearSavedGithubToken();
    setSettings(updated);
    setTokenInput('');
    setCredsFeedback({
      type: 'success',
      text: 'Removed saved GitHub token from this device.',
    });
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateCheckError(null);
    setInstallNotice(null);
    try {
      const res = await checkLatestGithubBranchBuild();
      if (!res.ok || !res.release) {
        setLatestRelease(null);
        setUpdateCheckError(res.error || 'Could not inspect Git branch builds.');
      } else {
        setLatestRelease(res.release);
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!latestRelease?.matchedAsset) return;
    setUpdatingApp(true);
    setInstallNotice(null);
    setProgress({
      stage: 'downloading',
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: latestRelease.matchedAsset.size,
      message: `Downloading ${latestRelease.matchedAsset.name}...`,
    });

    const targetCommit = latestRelease.buildCommitShort || latestRelease.headCommitShort;

    try {
      const res = await installPlatformRelease(latestRelease.matchedAsset, targetCommit, (p) =>
        setProgress(p)
      );
      if (res.ok) {
        setInstallNotice({
          type: 'success',
          text: res.message || 'Update installer started.',
        });
        const refreshed = await getInstalledAppInfo();
        setInstalledVersion(refreshed.version);
        if (refreshed.commitSha) setInstalledCommitSha(refreshed.commitSha);
      } else {
        setInstallNotice({
          type: 'error',
          text: res.error || 'Update failed.',
        });
      }
    } finally {
      setUpdatingApp(false);
    }
  };

  const updateEval = latestRelease
    ? isBranchUpdateAvailable(installedVersion, installedCommitSha, latestRelease)
    : null;
  const isNewerAvailable = Boolean(updateEval?.hasNewerBuild);

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const platformLabel =
    runtime === 'electron'
      ? ua.includes('win')
        ? 'Windows Desktop (localhost:9999)'
        : ua.includes('mac')
          ? 'macOS Desktop (localhost:9999)'
          : 'Linux Desktop (localhost:9999)'
      : runtime === 'android'
        ? 'Android App (Capacitor APK)'
        : 'Web Browser Session';

  const syncTimeFormatted = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Waiting for snapshot';

  const stageLabel =
    progress.stage === 'extracting'
      ? 'Extracting'
      : progress.stage === 'installing'
        ? 'Installing'
        : 'Downloading';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            System Settings & Updates
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            <span>{platformLabel}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">
              v{installedVersion}
              {installedCommitSha ? ` (${installedCommitSha})` : ''}
            </span>
            <span aria-hidden="true"> · </span>
            <span>{userEmail || ALLOWED_GOOGLE_EMAIL}</span>
          </p>
        </div>
      </div>

      {/* 1. Real-Time Firebase Firestore Sync */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Real-Time Firebase Firestore Database
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Changes sync automatically via live Firestore listeners. Use Refresh to verify server
              reachability and pull fresh snapshots across all 14 collections.
            </p>
            <p className="pt-1 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Status:{' '}
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  {syncStatus === 'live'
                    ? 'Live Connected'
                    : syncStatus === 'syncing'
                      ? 'Syncing...'
                      : syncStatus === 'offline'
                        ? 'Offline (Cached)'
                        : 'Sync Error'}
                </strong>
              </span>
              <span aria-hidden="true"> · </span>
              <span>
                Last synced:{' '}
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {syncTimeFormatted}
                </span>
              </span>
            </p>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void onRefreshDatabase()}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Database'}</span>
          </button>
        </div>
      </section>

      {/* 2. Private GitHub Repository, Branch & Local Token Settings */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 space-y-1">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Private GitHub Repository & Branch Credentials
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Add your GitHub Personal Access Token (fine-grained with{' '}
            <strong className="font-semibold text-slate-800 dark:text-slate-200">
              Contents: Read-only
            </strong>{' '}
            and{' '}
            <strong className="font-semibold text-slate-800 dark:text-slate-200">
              Actions: Read-only
            </strong>
            , or classic <span className="font-mono">repo</span> scope) to pull branch builds
            directly from your private repository. Credentials stay strictly on this device and are
            never uploaded to Firebase.
          </p>
        </div>

        <form onSubmit={(e) => void handleSaveCredentials(e)} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-12">
            <div className="md:col-span-5">
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                GitHub Repository (owner/repo)
              </label>
              <div className="relative">
                <GitBranch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="umyanga2005/PTM-Application"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Git Branch
              </label>
              <div className="relative">
                <GitCommitHorizontal className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  value={branchInput}
                  onChange={(e) => setBranchInput(e.target.value)}
                  placeholder="main"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 font-mono text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="md:col-span-4">
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                GitHub Personal Access Token{' '}
                {settings.hasToken && (
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    ({settings.maskedToken})
                  </span>
                )}
              </label>
              <div className="relative">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder={
                    settings.hasToken
                      ? 'Token saved — enter new token to replace'
                      : 'github_pat_... or ghp_...'
                  }
                  autoComplete="off"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3 pr-10 font-mono text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Hide token' : 'Show token'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {credsFeedback && (
            <div
              className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                credsFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
                  : credsFeedback.type === 'warning'
                    ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300'
                    : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300'
              }`}
            >
              {credsFeedback.type === 'warning' ? (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              ) : (
                <ShieldCheck className="h-4 w-4 shrink-0" />
              )}
              <span>{credsFeedback.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="submit"
              disabled={savingCreds}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-600 dark:hover:bg-amber-700 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{savingCreds ? 'Saving...' : 'Save Locally'}</span>
            </button>

            <button
              type="button"
              disabled={testingConn}
              onClick={() => void handleTestConnection()}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${testingConn ? 'animate-spin' : ''}`} />
              <span>{testingConn ? 'Testing...' : 'Test Connection'}</span>
            </button>

            {settings.hasToken && (
              <button
                type="button"
                onClick={() => void handleClearToken()}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-4 w-4" />
                <span>Clear Token</span>
              </button>
            )}
          </div>
        </form>
      </section>

      {/* 3. Complete Application Updater (Git Branch -> Actions Artifacts) */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Download className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Complete Application Update
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Checks branch <span className="font-mono">{settings.branch}</span> on{' '}
              <span className="font-mono">{settings.repo}</span> and installs the latest Linux (
              <span className="font-mono">.AppImage</span> / <span className="font-mono">.deb</span>
              ), Windows (<span className="font-mono">.exe</span>), macOS (
              <span className="font-mono">.dmg</span> / <span className="font-mono">.zip</span>), or
              Android (<span className="font-mono">.apk</span>) build directly from GitHub Actions
              without needing Releases.
            </p>
            <p className="pt-1 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Installed:{' '}
                <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  v{installedVersion} ({installedCommitSha || 'local'})
                </strong>
              </span>
              {latestRelease && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>
                    Branch HEAD:{' '}
                    <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      v{latestRelease.remoteVersion}{' '}
                      {latestRelease.headCommitShort ? `(${latestRelease.headCommitShort})` : ''}
                    </strong>
                  </span>
                  {latestRelease.buildRunNumber !== null && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>
                        Build{' '}
                        <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          #{latestRelease.buildRunNumber} ({latestRelease.buildCommitShort})
                        </strong>
                      </span>
                    </>
                  )}
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={checkingUpdate || updatingApp}
              onClick={() => void handleCheckUpdates()}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${checkingUpdate ? 'animate-spin' : ''}`} />
              <span>{checkingUpdate ? 'Checking...' : 'Check Branch Updates'}</span>
            </button>

            {latestRelease?.matchedAsset && runtime !== 'web' && (
              <button
                type="button"
                disabled={updatingApp}
                onClick={() => void handleInstallUpdate()}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                <span>
                  {updatingApp
                    ? `${stageLabel} (${progress.percent}%)`
                    : isNewerAvailable
                      ? `Update (${latestRelease.buildCommitShort || `v${latestRelease.remoteVersion}`})`
                      : `Reinstall (${latestRelease.buildCommitShort || `v${latestRelease.remoteVersion}`})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {updateCheckError && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {updateCheckError}
          </div>
        )}

        {(updatingApp ||
          progress.stage === 'downloading' ||
          progress.stage === 'extracting' ||
          progress.stage === 'installing') && (
          <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
              <span>{progress.message}</span>
              <span className="font-mono tabular-nums">
                {progress.percent}%
                {progress.totalBytes > 0 && progress.stage === 'downloading'
                  ? ` · ${formatBytes(progress.bytesDownloaded)} / ${formatBytes(progress.totalBytes)}`
                  : ''}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full bg-amber-600 transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {installNotice && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
              installNotice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300'
                : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{installNotice.text}</span>
          </div>
        )}

        {latestRelease && (
          <div className="mt-5 space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {latestRelease.headCommitMessage || `Branch ${latestRelease.branch}`}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  <span>{isNewerAvailable ? 'Newer branch build available' : 'Up to date'}</span>
                  {latestRelease.headCommitDate && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>
                        Commit {new Date(latestRelease.headCommitDate).toLocaleDateString()}
                      </span>
                    </>
                  )}
                  {latestRelease.matchedAsset && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums">
                        {latestRelease.matchedAsset.name} (
                        {formatBytes(latestRelease.matchedAsset.size)})
                      </span>
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                {latestRelease.headCommitUrl &&
                  latestRelease.headCommitUrl.startsWith('https://github.com/') && (
                    <a
                      href={latestRelease.headCommitUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 hover:underline dark:text-amber-400 whitespace-nowrap shrink-0"
                    >
                      <span>Commit ({latestRelease.headCommitShort})</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                {latestRelease.buildUrl &&
                  latestRelease.buildUrl.startsWith('https://github.com/') && (
                    <a
                      href={latestRelease.buildUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:underline dark:text-slate-300 whitespace-nowrap shrink-0"
                    >
                      <span>Build #{latestRelease.buildRunNumber}</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
              </div>
            </div>

            {!latestRelease.buildMatchesHead && latestRelease.headCommitShort && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {latestRelease.buildRunNumber
                    ? `Latest commit (${latestRelease.headCommitShort}) is ahead of the newest completed build (#${latestRelease.buildRunNumber} on ${latestRelease.buildCommitShort}). GitHub Actions may still be building.`
                    : `No completed GitHub Actions build with packaged artifacts was found yet on branch "${latestRelease.branch}".`}
                </span>
              </div>
            )}

            {latestRelease.allAssets.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Branch Build Artifacts ({latestRelease.allAssets.length})
                </p>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {latestRelease.allAssets.map((asset) => {
                    const isMatched = latestRelease.matchedAsset?.id === asset.id;
                    const canSelect =
                      runtime !== 'web' &&
                      (runtime === 'android'
                        ? asset.platform === 'android'
                        : asset.platform === 'linux' ||
                          asset.platform === 'windows' ||
                          asset.platform === 'macos');

                    return (
                      <div
                        key={asset.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                            {asset.name}.zip
                          </span>
                          <span className="ml-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {formatBytes(asset.size)}
                          </span>
                          {isMatched && (
                            <span className="ml-2 font-medium text-amber-700 dark:text-amber-400">
                              · Matched for this device
                            </span>
                          )}
                        </div>
                        {canSelect && (
                          <button
                            type="button"
                            disabled={updatingApp}
                            onClick={() => {
                              setLatestRelease((prev) =>
                                prev ? { ...prev, matchedAsset: asset } : prev
                              );
                            }}
                            className="text-xs font-semibold text-slate-700 hover:text-amber-600 disabled:opacity-50 dark:text-slate-300 dark:hover:text-amber-400"
                          >
                            {isMatched ? 'Selected' : 'Select'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};

