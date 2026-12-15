import React, { useState } from 'react';
import { Check, Copy, Database, RefreshCw } from 'lucide-react';
import { DRAGON_WORKDESK_SQL } from '../lib/supabaseSchema';

interface SchemaSetupBannerProps {
  onRetry: () => void;
  loading: boolean;
}

export const SchemaSetupBanner: React.FC<SchemaSetupBannerProps> = ({ onRetry, loading }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(DRAGON_WORKDESK_SQL);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="mx-auto max-w-4xl rounded-xl border border-amber-500/40 bg-white p-6 dark:border-amber-400/30 dark:bg-slate-900">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              Initialize Supabase Database Tables
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              Your account is signed in, and Supabase is connected. Copy and run this SQL script
              once inside your <strong>Supabase Dashboard → SQL Editor</strong> to create your
              Dragon WorkDesk tables and Row Level Security policies.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 min-h-[40px]"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
            <span>{copied ? 'SQL Copied' : 'Copy SQL'}</span>
          </button>
          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60 min-h-[40px]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Verify Tables</span>
          </button>
        </div>
      </div>

      <pre className="mt-5 max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
        {DRAGON_WORKDESK_SQL}
      </pre>
    </div>
  );
};
