export const DRAGON_WORKDESK_SQL = `-- Dragon WorkDesk v0.4 — Supabase PostgreSQL Schema & Row Level Security
-- Run this once in your Supabase SQL Editor (https://supabase.com/dashboard)

create extension if not exists pgcrypto;

create table if not exists public.dw_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  name text not null,
  client_name text not null default '',
  description text not null default '',
  color text not null default '#D97706',
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dw_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  project_id uuid references public.dw_projects(id) on delete set null,
  title text not null,
  description text not null default '',
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed')),
  start_date date,
  due_date date,
  notes text not null default '',
  is_archived boolean not null default false,
  recurrence_frequency text not null default 'none' check (recurrence_frequency in ('none', 'daily', 'weekly', 'monthly')),
  recurrence_end_date date,
  next_occurrence_date date,
  parent_task_id uuid references public.dw_tasks(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dw_task_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  task_id uuid not null references public.dw_tasks(id) on delete cascade,
  action text not null,
  details text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.dw_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  invoice_number text not null,
  project_id uuid references public.dw_projects(id) on delete set null,
  client_name text not null default '',
  client_email text not null default '',
  issue_date date not null default current_date,
  due_date date not null default current_date,
  status text not null default 'draft' check (status in ('draft', 'issued', 'partially_paid', 'paid', 'overdue', 'void')),
  discount_amount numeric(14,2) not null default 0,
  tax_amount numeric(14,2) not null default 0,
  subtotal numeric(14,2) not null default 0,
  total_amount numeric(14,2) not null default 0,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dw_invoice_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  invoice_id uuid not null references public.dw_invoices(id) on delete cascade,
  task_id uuid references public.dw_tasks(id) on delete set null,
  description text not null,
  quantity numeric(12,2) not null default 1,
  unit_price numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0,
  sort_order integer not null default 0
);

create table if not exists public.dw_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  invoice_id uuid not null references public.dw_invoices(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  payment_date date not null default current_date,
  method text not null default 'Bank Transfer',
  reference text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.dw_advances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  client_name text not null,
  project_id uuid references public.dw_projects(id) on delete set null,
  total_amount numeric(14,2) not null check (total_amount > 0),
  received_date date not null default current_date,
  reference text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.dw_advance_allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  advance_id uuid not null references public.dw_advances(id) on delete cascade,
  invoice_id uuid not null references public.dw_invoices(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  allocated_at timestamptz not null default now()
);

create table if not exists public.dw_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  description text not null,
  category text not null default 'Operations',
  amount numeric(14,2) not null check (amount >= 0),
  expense_date date not null default current_date,
  project_id uuid references public.dw_projects(id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.dw_audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  entity_type text not null,
  entity_id text not null,
  action text not null,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Indexes for fast PC & Android queries
create index if not exists idx_dw_tasks_user_due on public.dw_tasks (user_id, due_date, is_archived);
create index if not exists idx_dw_tasks_project on public.dw_tasks (project_id);
create index if not exists idx_dw_invoices_user_status on public.dw_invoices (user_id, status);
create index if not exists idx_dw_audit_user_created on public.dw_audit_log (user_id, created_at desc);

-- Enable Row Level Security (RLS)
alter table public.dw_projects enable row level security;
alter table public.dw_tasks enable row level security;
alter table public.dw_task_activity enable row level security;
alter table public.dw_invoices enable row level security;
alter table public.dw_invoice_items enable row level security;
alter table public.dw_payments enable row level security;
alter table public.dw_advances enable row level security;
alter table public.dw_advance_allocations enable row level security;
alter table public.dw_expenses enable row level security;
alter table public.dw_audit_log enable row level security;

-- Drop & recreate strict owner policies
do $$
declare
  t text;
begin
  foreach t in array array[
    'dw_projects',
    'dw_tasks',
    'dw_task_activity',
    'dw_invoices',
    'dw_invoice_items',
    'dw_payments',
    'dw_advances',
    'dw_advance_allocations',
    'dw_expenses',
    'dw_audit_log'
  ]
  loop
    execute format('drop policy if exists "owner_all_%s" on public.%I', t, t);
    execute format(
      'create policy "owner_all_%s" on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id)',
      t, t
    );
  end loop;
end $$;
`;
