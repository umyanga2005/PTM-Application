import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppConfigResponse } from '../types/workdesk';

const OVERRIDE_URL_KEY = 'dw_supabase_url';
const OVERRIDE_PUB_KEY = 'dw_supabase_publishable_key';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

export function getSavedPublicSupabaseConfig(): { url: string; publishableKey: string } {
  if (typeof window === 'undefined') return { url: '', publishableKey: '' };
  return {
    url: window.localStorage.getItem(OVERRIDE_URL_KEY) || '',
    publishableKey: window.localStorage.getItem(OVERRIDE_PUB_KEY) || '',
  };
}

export function savePublicSupabaseConfig(url: string, publishableKey: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(OVERRIDE_URL_KEY, url.trim());
  window.localStorage.setItem(OVERRIDE_PUB_KEY, publishableKey.trim());
  cachedClient = null;
  cachedSignature = '';
}

export function clearSavedPublicSupabaseConfig(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(OVERRIDE_URL_KEY);
  window.localStorage.removeItem(OVERRIDE_PUB_KEY);
  cachedClient = null;
  cachedSignature = '';
}

export async function fetchServerConfig(): Promise<AppConfigResponse> {
  const res = await fetch('/api/config');
  if (!res.ok) {
    throw new Error('Failed to load workspace configuration.');
  }
  return (await res.json()) as AppConfigResponse;
}

export function getSupabaseClient(url: string, publishableKey: string): SupabaseClient {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = publishableKey.trim();
  const signature = `${cleanUrl}::${cleanKey}`;
  if (cachedClient && cachedSignature === signature) {
    return cachedClient;
  }
  cachedClient = createClient(cleanUrl, cleanKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedSignature = signature;
  return cachedClient;
}
