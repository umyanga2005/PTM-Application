import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { ALLOWED_GOOGLE_EMAIL } from '../lib/firebase';
import { PWAInstallButton } from './PWAControls';

interface AuthGateProps {
  externalError?: string | null;
  onGoogleSignIn: () => Promise<void>;
}

export const AuthGate: React.FC<AuthGateProps> = ({ externalError, onGoogleSignIn }) => {
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const displayError = errorMsg || externalError || null;

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 px-4 py-8 dark:bg-[#0B1120]">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <div className="flex items-center gap-2.5">
          <img
            src="/assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png"
            alt="Dragon DevDesk"
            className="h-9 w-9 rounded-lg object-contain"
          />
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Dragon DevDesk
          </span>
        </div>
        <PWAInstallButton compact />
      </div>

      <div className="mx-auto my-8 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Sign in with Google
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Sync your tasks, time logs, quotes, calendar, projects, and LKR finances across Windows, macOS, Linux, and Android.
          </p>
        </div>

        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Single-Account Google Lock
            </p>
            <p className="mt-0.5 leading-relaxed text-slate-600 dark:text-slate-400">
              Only <span className="font-mono font-semibold">{ALLOWED_GOOGLE_EMAIL}</span> is
              authorized to access this workspace.
            </p>
          </div>
        </div>

        {displayError && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            {displayError}
          </div>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGoogleLogin()}
          className="flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-900 shadow-xs transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 min-h-[48px]"
        >
          <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          <span>{busy ? 'Signing in with Google...' : 'Continue with Google'}</span>
        </button>
      </div>

      <p className="text-center text-xs text-slate-500 dark:text-slate-500">
        Dragon DevDesk · Personal Task & LKR Finance Ledger
      </p>
    </div>
  );
};
