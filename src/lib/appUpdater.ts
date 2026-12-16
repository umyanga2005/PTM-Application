import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { getRuntimePlatform } from './firebase';
import type {
  AppReleaseInfo,
  GitHubUpdateSettingsState,
  ReleaseAssetInfo,
  UpdateInstallProgress,
} from '../types/workdesk';

declare const __APP_VERSION__: string;

export const DEFAULT_GITHUB_REPO = 'umyanga2005/PTM-Application';
const LOCAL_SETTINGS_STORAGE_KEY = 'dd_local_github_updater_v1';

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
  includePrereleases: boolean;
  token: string;
}

export function isValidGithubRepo(repo: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim());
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

function readLocalStoredConfig(): LocalStoredUpdaterConfig {
  if (typeof window === 'undefined') {
    return { repo: DEFAULT_GITHUB_REPO, includePrereleases: false, token: '' };
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_SETTINGS_STORAGE_KEY);
    if (!raw) return { repo: DEFAULT_GITHUB_REPO, includePrereleases: false, token: '' };
    const parsed = JSON.parse(raw) as Partial<LocalStoredUpdaterConfig>;
    return {
      repo: parsed.repo && isValidGithubRepo(parsed.repo) ? parsed.repo.trim() : DEFAULT_GITHUB_REPO,
      includePrereleases: Boolean(parsed.includePrereleases),
      token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
    };
  } catch {
    return { repo: DEFAULT_GITHUB_REPO, includePrereleases: false, token: '' };
  }
}

function writeLocalStoredConfig(next: LocalStoredUpdaterConfig): GitHubUpdateSettingsState {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(LOCAL_SETTINGS_STORAGE_KEY, JSON.stringify(next));
  }
  return {
    repo: next.repo,
    includePrereleases: next.includePrereleases,
    hasToken: Boolean(next.token),
    maskedToken: maskGithubToken(next.token),
    storageKind: 'local-storage',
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

function pickClientPlatformAsset(assets: ReleaseAssetInfo[]): ReleaseAssetInfo | null {
  if (assets.length === 0) return null;
  const runtime = getRuntimePlatform();
  const lower = (a: ReleaseAssetInfo) => a.name.toLowerCase();

  if (runtime === 'android') {
    return (
      assets.find((a) => lower(a).endsWith('.apk') && lower(a).includes('dragon')) ||
      assets.find((a) => lower(a).endsWith('.apk')) ||
      null
    );
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  if (ua.includes('windows')) {
    return assets.find((a) => lower(a).endsWith('.exe')) || null;
  }
  if (ua.includes('android')) {
    return assets.find((a) => lower(a).endsWith('.apk')) || null;
  }
  if (ua.includes('linux')) {
    return (
      assets.find((a) => lower(a).endsWith('.appimage')) ||
      assets.find((a) => lower(a).endsWith('.deb')) ||
      null
    );
  }
  return assets[0] || null;
}

export async function getInstalledAppVersion(): Promise<string> {
  const runtime = getRuntimePlatform();
  if (runtime === 'electron' && window.dragonDesktop?.appVersion) {
    return window.dragonDesktop.appVersion;
  }
  if (runtime === 'android') {
    try {
      const info = await AppUpdaterNative.getAppVersion();
      if (info?.versionName) return info.versionName;
    } catch {
      // fall back to bundled version
    }
  }
  return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.4.0';
}

export async function loadUpdateSettings(): Promise<GitHubUpdateSettingsState> {
  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.getUpdateSettings) {
    return window.dragonDesktop.getUpdateSettings();
  }
  const cfg = readLocalStoredConfig();
  return {
    repo: cfg.repo,
    includePrereleases: cfg.includePrereleases,
    hasToken: Boolean(cfg.token),
    maskedToken: maskGithubToken(cfg.token),
    storageKind: 'local-storage',
  };
}

export async function saveUpdateSettings(payload: {
  repo: string;
  includePrereleases: boolean;
  token?: string;
}): Promise<GitHubUpdateSettingsState> {
  const repo = payload.repo.trim();
  if (!isValidGithubRepo(repo)) {
    throw new Error('Repository must use owner/repo format (example: umyanga2005/PTM-Application).');
  }

  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.saveUpdateSettings) {
    return window.dragonDesktop.saveUpdateSettings({
      repo,
      includePrereleases: payload.includePrereleases,
      token: payload.token,
    });
  }

  const current = readLocalStoredConfig();
  const nextToken = typeof payload.token === 'string' ? payload.token.trim() : current.token;
  return writeLocalStoredConfig({
    repo,
    includePrereleases: payload.includePrereleases,
    token: nextToken,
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
  token?: string;
}): Promise<{ ok: boolean; repoFullName?: string; private?: boolean; error?: string }> {
  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.testGithubConnection) {
    return window.dragonDesktop.testGithubConnection(overrides);
  }

  const current = readLocalStoredConfig();
  const repo = overrides?.repo?.trim() || current.repo;
  if (!isValidGithubRepo(repo)) {
    return { ok: false, error: 'Repository must use owner/repo format.' };
  }
  const token = overrides?.token?.trim() || current.token;

  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: buildGithubHeaders(token),
    });
    if (!resp.ok) {
      return {
        ok: false,
        error:
          resp.status === 404 || resp.status === 401
            ? 'Repository not found or GitHub token lacks read access.'
            : `GitHub API returned HTTP ${resp.status}.`,
      };
    }
    const body = (await resp.json()) as { full_name?: string; private?: boolean };
    return {
      ok: true,
      repoFullName: body.full_name || repo,
      private: Boolean(body.private),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error connecting to GitHub.',
    };
  }
}

export async function checkLatestGithubRelease(): Promise<{
  ok: boolean;
  release?: AppReleaseInfo;
  error?: string;
}> {
  if (getRuntimePlatform() === 'electron' && window.dragonDesktop?.checkForUpdates) {
    return window.dragonDesktop.checkForUpdates();
  }

  const cfg = readLocalStoredConfig();
  if (!isValidGithubRepo(cfg.repo)) {
    return { ok: false, error: 'Invalid GitHub repository setting.' };
  }

  try {
    const endpoint = cfg.includePrereleases
      ? `https://api.github.com/repos/${cfg.repo}/releases?per_page=10`
      : `https://api.github.com/repos/${cfg.repo}/releases/latest`;
    const resp = await fetch(endpoint, { headers: buildGithubHeaders(cfg.token) });
    if (!resp.ok) {
      if (resp.status === 404) {
        return {
          ok: false,
          error: cfg.token
            ? 'No published GitHub Releases found yet in this repository (or token lacks read access).'
            : 'Repository is private or has no Releases. Add your GitHub Personal Access Token above.',
        };
      }
      return { ok: false, error: `GitHub API returned HTTP ${resp.status}.` };
    }

    const raw = (await resp.json()) as
      | {
          draft?: boolean;
          tag_name?: string;
          name?: string;
          body?: string;
          published_at?: string;
          created_at?: string;
          html_url?: string;
          prerelease?: boolean;
          assets?: {
            id: number;
            name: string;
            size: number;
            url: string;
            browser_download_url: string;
            content_type: string;
          }[];
        }
      | {
          draft?: boolean;
          tag_name?: string;
          name?: string;
          body?: string;
          published_at?: string;
          created_at?: string;
          html_url?: string;
          prerelease?: boolean;
          assets?: {
            id: number;
            name: string;
            size: number;
            url: string;
            browser_download_url: string;
            content_type: string;
          }[];
        }[];

    const rel = Array.isArray(raw) ? raw.find((r) => !r.draft) : raw;
    if (!rel || !rel.tag_name) {
      return { ok: false, error: 'No published GitHub Release was found.' };
    }

    const allAssets: ReleaseAssetInfo[] = (rel.assets || []).map((a) => ({
      id: a.id,
      name: a.name,
      size: a.size,
      apiUrl: a.url,
      browserDownloadUrl: a.browser_download_url,
      contentType: a.content_type,
    }));

    return {
      ok: true,
      release: {
        tagName: rel.tag_name,
        version: rel.tag_name.replace(/^v/i, ''),
        name: rel.name || rel.tag_name,
        body: rel.body || '',
        publishedAt: rel.published_at || rel.created_at || '',
        htmlUrl: rel.html_url || '',
        prerelease: Boolean(rel.prerelease),
        matchedAsset: pickClientPlatformAsset(allAssets),
        allAssets,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to check GitHub Releases.',
    };
  }
}

export async function installPlatformRelease(
  asset: ReleaseAssetInfo,
  onProgress: (progress: UpdateInstallProgress) => void
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const runtime = getRuntimePlatform();

  if (runtime === 'electron' && window.dragonDesktop?.downloadAndInstallUpdate) {
    const unsub = window.dragonDesktop.onUpdateProgress?.(onProgress);
    try {
      return await window.dragonDesktop.downloadAndInstallUpdate(asset);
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
        apiUrl: asset.apiUrl,
        fileName: asset.name,
        token: cfg.token,
        expectedSize: asset.size,
      });
      if (result.needsUnknownSourcesPermission) {
        return {
          ok: true,
          message:
            'APK downloaded. Enable "Allow from this source" in Android Settings, then tap Update Now again to install.',
        };
      }
      return {
        ok: true,
        message: 'Android Package Installer opened. Confirm "Update" to complete installation.',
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
      'Direct in-app installation runs inside the installed Linux, Windows, or Android app. Use the GitHub Release link below on web preview.',
  };
}
