import React, { useState } from 'react';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import {
  ALLOWED_GOOGLE_EMAIL,
  auth,
  isAllowedFirebaseUser,
  signOutFirebase,
} from '../lib/firebase';

export const DesktopAuthBridge: React.FC = () => {
  const [status, setStatus] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const stateParam =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('state') || ''
      : '';

  const handleBrowserSignIn = async () => {
    if (!stateParam) {
      setStatus('error');
      setMessage('Missing desktop authentication session state. Please launch sign-in from the Dragon DevDesk desktop app.');
      return;
    }

    setStatus('busy');
    setMessage(null);

    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({
        prompt: 'select_account',
        login_hint: ALLOWED_GOOGLE_EMAIL,
      });

      const result = await signInWithPopup(auth, provider);
      if (!isAllowedFirebaseUser(result.user)) {
        const deniedEmail = result.user.email || 'this account';
        await signOutFirebase();
        throw new Error(
          `Access denied for ${deniedEmail}. Only ${ALLOWED_GOOGLE_EMAIL} is authorized.`
        );
      }

      const oauthCred = GoogleAuthProvider.credentialFromResult(result);
      if (!oauthCred?.idToken && !oauthCred?.accessToken) {
        throw new Error('Google did not return an OAuth credential for desktop handoff.');
      }

      const resp = await fetch('/api/desktop-auth/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: stateParam,
          idToken: oauthCred.idToken || null,
          accessToken: oauthCred.accessToken || null,
        }),
      });

      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Failed to deliver sign-in token back to Dragon DevDesk.');
      }

      setStatus('done');
      setMessage('Sign-in verified! You can close this browser tab and return to Dragon DevDesk.');
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-[#0B1120]">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png"
            alt="Dragon DevDesk"
            className="h-10 w-10 rounded-lg object-contain"
          />
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Dragon DevDesk Desktop Sign-In
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Localhost Bridge · Port 9999
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          Complete Google authentication in your system browser to unlock your local Dragon DevDesk desktop window.
        </p>

        {status === 'done' && message && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}

        {status === 'error' && message && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}

        {status !== 'done' && (
          <button
            type="button"
            disabled={status === 'busy'}
            onClick={() => void handleBrowserSignIn()}
            className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-900 shadow-xs transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <span>{status === 'busy' ? 'Waiting for Google...' : 'Continue with Google'}</span>
          </button>
        )}
      </div>
    </div>
  );
};
