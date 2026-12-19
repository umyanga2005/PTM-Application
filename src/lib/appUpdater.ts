import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { getRuntimePlatform } from './firebase';
import type {
  AppReleaseInfo,
  GitHubUpdateSettingsState,
  ReleaseAssetInfo,
  UpdateInstallProgress,
} from '../types/workdesk';

declare const __APP_VERSION__: string;
declare const __APP_COMMIT_SHA__: string;

export const DEFAULT_GITHUB_REPO = 'umyanga2005/PTM-Application';
export const DEFAULT_GITHUB_BRANCH = 'main';
const LOCAL_SETTINGS_STORAGE_KEY = 'dd_local_github_updater_v2';

interface AppUpdaterPluginBridge {
  getAppVersion(): Promise<{ versionName: string; versionCode: number }>;
  downloadAndInstallApk(options: {
    apiUrl: string;
    fileName: string;
    token?: string;
    expectedSize?: number;
  }): Promise<{
    installedPromptOpened: boolean;
    needsUnknownSourcesPermission: boolean;
    filePath: string;
  }>;
  addListener(
    eventName: 'updateProgress',
    listenerFunc: (progress: UpdateInstallProgress) => void
  ): Promise<PluginListenerHandle>;
}

const AppUpdaterNative = registerPlugin<AppUpdaterPluginBridge>('AppUpdater');

interface LocalStoredUpdaterConfig {
  repo: string;
  branch: string;
  token: string;
  installedCommitSha: string;
}

export function isValidGithubRepo(repo: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim());
}

export function isValidGithubBranch(branch: string): boolean {
  const clean = branch.trim();
  if (!clean || clean.length > 120) return false;
  if (clean.includes('..') || clean.startsWith('/') || clean.endsWith('/')) return false;
  return /^[A-Za-z0-9._/-]+$/.test(clean);
}

export function maskGithubToken(token: string): string {
  if (!token) return '';
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 4)}••••${token.slice(-4)}`;
}

export function compareVersions(aRaw: string, bRaw: string): number {
  const clean = (v: string) => v.trim().replace(/^v/i, '').split('-')[0];
  const aParts = clean(aRaw).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const bParts = clean(bRaw).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(aParts.length, bParts.length, 3);
  for (let i = 0; i < len; i += 1) {
    const av = aParts[i] || 0;
    const bv = bParts[i] || 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }
  return 0;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getBundledCommitSha(): string {
  return typeof __APP_COMMIT_SHA__ === 'string' ? __APP_COMMIT_SHA__.trim().slice(0, 7) : '';
}

function readLocalStoredConfig(): LocalStoredUpdaterConfig {
  const bundledSha = getBundledCommitSha();
  if (typeof window === 'undefined') {
    return {
      repo: DEFAULT_GITHUB_REPO,
      branch: DEFAULT_GITHUB_BRANCH,
      token: '',
      installedCommitSha: bundledSha,
    };
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_SETTINGS_STORAGE_KEY);
    if (!raw) {
      // Migrate repo/token cleanly from v1 if present
      const legacyRaw = window.localStorage.getItem('dd_local_github_updater_v1');
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw) as { repo?: string; token?: string };
        return {
          repo: legacy.repo && isValidGithubRepo(legacy.repo) ? legacy.repo.trim() : DEFAULT_GITHUB_REPO,
          branch: DEFAULT_GITHUB_BRANCH,
          token: typeof legacy.token === 'string' ? legacy.token.trim() : '',
          installedCommitSha: bundledSha,
        };
      }
      return {
        repo: DEFAULT_GITHUB_REPO,
        branch: DEFAULT_GITHUB_BRANCH,
        token: '',
        installedCommitSha: bundledSha,
      };
    }
    const parsed = JSON.parse(raw) as Partial<LocalStoredUpdaterConfig>;
    return {
      repo: parsed.repo && isValidGithubRepo(parsed.repo) ? parsed.repo.trim() : DEFAULT_GITHUB_REPO,
      branch:
        parsed.branch && isValidGithubBranch(parsed.branch)
          ? parsed.branch.trim()
          : DEFAULT_GITHUB_BRANCH,
      token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
      installedCommitSha: bundledSha || (typeof parsed.installedCommitSha === 'string' ? parsed.installedCommitSha.trim().slice(0, 7) : ''),
    };
  } catch {
    return {
      repo: DEFAULT_GITHUB_REPO,
      branch: DEFAULT_GITHUB_BRANCH,
      token: '',
      installedCommitSha: bundledSha,
    };
  }
}

function writeLocalStoredConfig(next: LocalStoredUpdaterConfig): GitHubUpdateSettingsState {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(LOCAL_SETTINGS_STORAGE_KEY, JSON.stringify(next));
  }
  return {
    repo: next.repo,
    branch: next.branch,
    hasToken: Boolean(next.token),
    maskedToken: maskGithubToken(next.token),
    storageKind: 'local-storage',
    installedCommitSha: next.installedCommitSha || getBundledCommitSha(),
  };
}

function buildGithubHeaders(token: string, accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function classifyArtifactPlatform(name: string): {
  platform: ReleaseAssetInfo['platform'];
  expectedInstallerPattern: string;
} {
  const lower = name.toLowerCase();
  if (lower.includes('android') || lower.endsWith('.apk')) {
    return { platform: 'android', expectedInstallerPattern: 'apk' };
  }
  if (lower.includes('win') || lower.endsWith('.exe')) {
    return { platform: 'windows', expectedInstallerPattern: 'exe' };
  }
  if (lower.includes('mac') || lower.includes('darwin') || lower.endsWith('.dmg')) {
    return { platform: 'macos', expectedInstallerPattern: 'dmg|zip' };
  }
  if (lower.includes('linux') || lower.endsWith('.appimage') || lower.endsWith('.deb')) {
    return { platform: 'linux', expectedInstallerPattern: 'AppImage|deb' };
  }
  return { platform: 'other', expectedInstallerPattern: '' };
}

function pickClientPlatformAsset(assets: ReleaseAssetInfo[]): ReleaseAssetInfo | null {
  if (assets.length === 0) return null;
  const runtime = getRuntimePlatform();

  if (runtime === 'android') {
    return assets.find((a) => a.platform === 'android') || null;
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  if (ua.includes('windows')) {
    return assets.find((a) => a.platform === 'windows') || null;
  }
  if (!ua.includes('iphone') && !ua.includes('ipad') && (ua.includes('mac os') || ua.includes('macintosh'))) {
    return assets.find((a) => a.platform === 'macos') || null;
  }
  if (ua.includes('android')) {
    return assets.find((a) => a.platform === 'android') || null;
  }
  if (ua.includes('linux')) {
    return assets.find((a) => a.platform === 'linux') || null;
  }
  return assets[0] || null;
}

export function isBranchUpdateAvailable(
  installedVersion: string,
  installedCommitSha: string,
  info: AppReleaseInfo
): {
  hasNewerBuild: boolean;
  versionNewer: boolean;
  commitChanged: boolean;
  headAheadOfInstalled: boolean;
} {
  const targetBuildSha = (info.buildCommitShort || info.headCommitShort || '').toLowerCase();
  const localSha = (installedCommitSha || '').toLowerCase();
  const headSha = (info.headCommitShort || '').toLowerCase();

  const versionNewer = compareVersions(info.remoteVersion, installedVersion) > 0;
  const commitChanged = Boolean(localSha && targetBuildSha && localSha !== targetBuildSha);
  const headAheadOfInstalled = Boolean(localSha && headSha && localSha !== headSha);

  return {
    hasNewerBuild: versionNewer || commitChanged,
    versionNewer,
    commitChanged,
    headAheadOfInstalled,
  };
}

export async function getInstalledAppInfo(): Promise<{ version: string; commitSha: string }> {
  const runtime = getRuntimePlatform();
  if (runtime === 'electron' && window.dragonDesktop) {
    const version =
      window.dragonDesktop.appVersion ||
      (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0');
    const settings = await window.dragonDesktop.getUpdateSettings?.().catch(() => null);
    const commitSha = settings?.installedCommitSha || window.dragonDesktop.appCommitSha || getBundledCommitSha();
    return { version, commitSha };
  }

  let version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
  if (runtime === 'android') {
    try {
      const info = await AppUpdaterNative.getAppVersion();
      if (info?.versionName) version = info.versionName;
    } catch {
      // fall back to bundled version
    }
  }
  const cfg = readLocalStoredConfig();
  return {
    version,
    commitSha: getBundledCommitSha() || cfg.installedCommitSha,
  };
}

export async function loadUpdateSettings(): Promise<GitHubUpdateSettingsState> {
  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.getUpdateSettings) {
    return window.dragonDesktop.getUpdateSettings();
  }
  const cfg = readLocalStoredConfig();
  return {
    repo: cfg.repo,
    branch: cfg.branch,
    hasToken: Boolean(cfg.token),
    maskedToken: maskGithubToken(cfg.token),
    storageKind: 'local-storage',
    installedCommitSha: cfg.installedCommitSha,
  };
}

export async function saveUpdateSettings(payload: {
  repo: string;
  branch: string;
  token?: string;
}): Promise<GitHubUpdateSettingsState> {
  const repo = payload.repo.trim();
  const branch = payload.branch.trim() || DEFAULT_GITHUB_BRANCH;
  if (!isValidGithubRepo(repo)) {
    throw new Error('Repository must use owner/repo format (example: umyanga2005/PTM-Application).');
  }
  if (!isValidGithubBranch(branch)) {
    throw new Error('Enter a valid Git branch name (example: main).');
  }

  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.saveUpdateSettings) {
    return window.dragonDesktop.saveUpdateSettings({
      repo,
      branch,
      token: payload.token,
    });
  }

  const current = readLocalStoredConfig();
  const nextToken = typeof payload.token === 'string' ? payload.token.trim() : current.token;
  return writeLocalStoredConfig({
    repo,
    branch,
    token: nextToken,
    installedCommitSha: current.installedCommitSha,
  });
}

export async function clearSavedGithubToken(): Promise<GitHubUpdateSettingsState> {
  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.clearUpdateToken) {
    return window.dragonDesktop.clearUpdateToken();
  }
  const current = readLocalStoredConfig();
  return writeLocalStoredConfig({
    ...current,
    token: '',
  });
}

export async function testGithubRepoConnection(overrides?: {
  repo?: string;
  branch?: string;
  token?: string;
}): Promise<{
  ok: boolean;
  repoFullName?: string;
  branch?: string;
  headCommitShort?: string;
  actionsAccessible?: boolean;
  private?: boolean;
  warning?: string;
  error?: string;
}> {
  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.testGithubConnection) {
    return window.dragonDesktop.testGithubConnection(overrides);
  }

  const current = readLocalStoredConfig();
  const repo = overrides?.repo?.trim() || current.repo;
  const branch = overrides?.branch?.trim() || current.branch || DEFAULT_GITHUB_BRANCH;
  if (!isValidGithubRepo(repo)) {
    return { ok: false, error: 'Repository must use owner/repo format.' };
  }
  if (!isValidGithubBranch(branch)) {
    return { ok: false, error: 'Enter a valid Git branch name.' };
  }
  const token = overrides?.token?.trim() || current.token;

  try {
    const repoResp = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: buildGithubHeaders(token),
    });
    if (!repoResp.ok) {
      return {
        ok: false,
        error:
          repoResp.status === 404 || repoResp.status === 401
            ? 'Repository not found or GitHub token lacks Contents: Read access.'
            : `GitHub API returned HTTP ${repoResp.status}.`,
      };
    }
    const repoBody = (await repoResp.json()) as { full_name?: string; private?: boolean };

    const branchResp = await fetch(
      `https://api.github.com/repos/${repo}/branches/${encodeURIComponent(branch)}`,
      { headers: buildGithubHeaders(token) }
    );
    if (!branchResp.ok) {
      return {
        ok: false,
        error:
          branchResp.status === 404
            ? `Branch "${branch}" was not found in ${repo}.`
            : `Could not read branch "${branch}" (HTTP ${branchResp.status}).`,
      };
    }
    const branchBody = (await branchResp.json()) as { commit?: { sha?: string } };
    const headCommitShort = (branchBody.commit?.sha || '').slice(0, 7);

    const actionsResp = await fetch(
      `https://api.github.com/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=1`,
      { headers: buildGithubHeaders(token) }
    );
    const actionsAccessible = actionsResp.ok;

    return {
      ok: true,
      repoFullName: repoBody.full_name || repo,
      branch,
      headCommitShort,
      actionsAccessible,
      private: Boolean(repoBody.private),
      warning: actionsAccessible
        ? undefined
        : 'Branch connected, but token needs Actions: Read-only permission to download automated builds.',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error connecting to GitHub.',
    };
  }
}

export async function checkLatestGithubBranchBuild(): Promise<{
  ok: boolean;
  release?: AppReleaseInfo;
  error?: string;
}> {
  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.checkForUpdates) {
    return window.dragonDesktop.checkForUpdates();
  }

  const cfg = readLocalStoredConfig();
  const branch = cfg.branch || DEFAULT_GITHUB_BRANCH;
  if (!isValidGithubRepo(cfg.repo) || !isValidGithubBranch(branch)) {
    return { ok: false, error: 'Invalid GitHub repository or branch setting.' };
  }

  try {
    const branchResp = await fetch(
      `https://api.github.com/repos/${cfg.repo}/branches/${encodeURIComponent(branch)}`,
      { headers: buildGithubHeaders(cfg.token) }
    );
    if (!branchResp.ok) {
      if (branchResp.status === 404 || branchResp.status === 401) {
        return {
          ok: false,
          error: cfg.token
            ? `Branch "${branch}" not found or token lacks Contents: Read access.`
            : 'Repository is private. Add your GitHub Personal Access Token above.',
        };
      }
      return { ok: false, error: `GitHub API returned HTTP ${branchResp.status}.` };
    }

    const branchData = (await branchResp.json()) as {
      commit?: {
        sha?: string;
        html_url?: string;
        commit?: {
          message?: string;
          author?: { date?: string };
          committer?: { date?: string };
        };
      };
    };

    const headCommitSha = branchData.commit?.sha || '';
    const headCommitShort = headCommitSha.slice(0, 7);
    const headCommitMessage = (branchData.commit?.commit?.message || '').split('\n')[0];
    const headCommitDate =
      branchData.commit?.commit?.author?.date || branchData.commit?.commit?.committer?.date || '';
    const headCommitUrl = branchData.commit?.html_url || '';

    let remoteVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
    try {
      const pkgResp = await fetch(
        `https://api.github.com/repos/${cfg.repo}/contents/package.json?ref=${encodeURIComponent(branch)}`,
        { headers: buildGithubHeaders(cfg.token, 'application/vnd.github.raw+json') }
      );
      if (pkgResp.ok) {
        const pkgJson = (await pkgResp.json()) as { version?: string };
        if (pkgJson?.version) remoteVersion = pkgJson.version.trim();
      }
    } catch {
      // keep fallback version
    }

    const runsResp = await fetch(
      `https://api.github.com/repos/${cfg.repo}/actions/runs?branch=${encodeURIComponent(branch)}&status=completed&per_page=15`,
      { headers: buildGithubHeaders(cfg.token) }
    );
    if (!runsResp.ok) {
      if (runsResp.status === 403 || runsResp.status === 401 || runsResp.status === 404) {
        return {
          ok: false,
          error:
            'Could not list GitHub Actions builds. Ensure your PAT includes Actions: Read-only (or classic repo scope).',
        };
      }
      return { ok: false, error: `GitHub Actions API returned HTTP ${runsResp.status}.` };
    }

    const runsData = (await runsResp.json()) as {
      workflow_runs?: {
        id: number;
        run_number: number;
        conclusion: string | null;
        head_sha: string;
        created_at: string;
        html_url: string;
      }[];
    };

    const successfulRuns = (runsData.workflow_runs || []).filter((r) => r.conclusion === 'success');
    let chosenRun: (typeof successfulRuns)[number] | null = null;
    let allAssets: ReleaseAssetInfo[] = [];

    for (const run of successfulRuns) {
      const artResp = await fetch(
        `https://api.github.com/repos/${cfg.repo}/actions/runs/${run.id}/artifacts?per_page=20`,
        { headers: buildGithubHeaders(cfg.token) }
      );
      if (!artResp.ok) continue;
      const artData = (await artResp.json()) as {
        artifacts?: {
          id: number;
          name: string;
          size_in_bytes: number;
          archive_download_url: string;
          expired: boolean;
          expires_at: string;
        }[];
      };
      const mapped = (artData.artifacts || [])
        .filter((a) => !a.expired && a.archive_download_url)
        .map((a) => {
          const classified = classifyArtifactPlatform(a.name);
          return {
            id: a.id,
            name: a.name,
            size: a.size_in_bytes,
            archiveDownloadUrl: a.archive_download_url,
            platform: classified.platform,
            expectedInstallerPattern: classified.expectedInstallerPattern,
            expiresAt: a.expires_at || '',
          };
        })
        .filter((a) => a.platform !== 'other');

      if (mapped.length > 0) {
        chosenRun = run;
        allAssets = mapped;
        break;
      }
    }

    const buildCommitSha = chosenRun?.head_sha || '';
    const buildCommitShort = buildCommitSha.slice(0, 7);

    return {
      ok: true,
      release: {
        repo: cfg.repo,
        branch,
        remoteVersion,
        headCommitSha,
        headCommitShort,
        headCommitMessage,
        headCommitDate,
        headCommitUrl,
        buildRunId: chosenRun ? chosenRun.id : null,
        buildRunNumber: chosenRun ? chosenRun.run_number : null,
        buildCommitSha,
        buildCommitShort,
        buildCreatedAt: chosenRun ? chosenRun.created_at : '',
        buildUrl: chosenRun ? chosenRun.html_url : '',
        buildMatchesHead: Boolean(chosenRun && headCommitSha && buildCommitSha === headCommitSha),
        matchedAsset: pickClientPlatformAsset(allAssets),
        allAssets,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to check Git branch updates.',
    };
  }
}

export async function installPlatformRelease(
  asset: ReleaseAssetInfo,
  commitSha: string,
  onProgress: (progress: UpdateInstallProgress) => void
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const runtime = getRuntimePlatform();

  if (runtime === 'electron' && window.dragonDesktop?.downloadAndInstallUpdate) {
    const unsub = window.dragonDesktop.onUpdateProgress?.(onProgress);
    try {
      return await window.dragonDesktop.downloadAndInstallUpdate({ asset, commitSha });
    } finally {
      unsub?.();
    }
  }

  if (runtime === 'android') {
    const cfg = readLocalStoredConfig();
    let listener: PluginListenerHandle | null = null;
    try {
      listener = await AppUpdaterNative.addListener('updateProgress', onProgress);
      const result = await AppUpdaterNative.downloadAndInstallApk({
        apiUrl: asset.archiveDownloadUrl,
        fileName: 'Dragon-DevDesk-Android.apk',
        token: cfg.token,
        expectedSize: asset.size,
      });
      if (result.needsUnknownSourcesPermission) {
        return {
          ok: true,
          message:
            'APK extracted. Enable "Allow from this source" in Android Settings, then tap Update again to install.',
        };
      }
      if (commitSha) {
        writeLocalStoredConfig({
          ...cfg,
          installedCommitSha: commitSha.slice(0, 7),
        });
      }
      return {
        ok: true,
        message: 'Android Package Installer opened. Confirm "Update" to install the new APK.',
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Android APK update failed.',
      };
    } finally {
      await listener?.remove().catch(() => undefined);
    }
  }

  return {
    ok: false,
    error:
      'Direct in-app installation runs inside the installed Linux, Windows, macOS, or Android APK app.',
  };
}
