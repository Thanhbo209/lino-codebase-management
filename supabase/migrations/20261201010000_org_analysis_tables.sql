-- 1. Extensions
create extension if not exists "pgcrypto";

-- 2. Ensure workspaces table exists (safe if applied standalone; matches Task C/D)
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  slug text not null unique,
  owner_id uuid references auth.users(id) on delete cascade,
  is_personal boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Helper: extract active workspace UUID from auth token claims
create or replace function public.jwt_workspace_id()
returns uuid
language sql
stable
as $$
  select nullif(
    coalesce(
      auth.jwt() ->> 'workspace_id',
      auth.jwt() ->> 'ws_id',
      auth.jwt() -> 'app_metadata' ->> 'workspace_id',
      auth.jwt() -> 'app_metadata' ->> 'ws_id'
    ),
    ''
  )::uuid;
$$;

alter table public.workspaces enable row level security;

drop policy if exists workspaces_ws_select on public.workspaces;
drop policy if exists workspaces_ws_insert on public.workspaces;
drop policy if exists workspaces_ws_update on public.workspaces;
drop policy if exists workspaces_ws_delete on public.workspaces;

create policy workspaces_ws_select on public.workspaces
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    or id = (select public.jwt_workspace_id())
  );

create policy workspaces_ws_insert on public.workspaces
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy workspaces_ws_update on public.workspaces
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy workspaces_ws_delete on public.workspaces
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- 4. Eight workspace-owned tables (all cascade on workspace delete)
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  slug text not null,
  repo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, slug)
);

create table if not exists public.analyses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  commit_sha text,
  summary text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.files (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  path text not null,
  language text,
  line_count integer not null default 0 check (line_count >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.edges (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  source_file_id uuid references public.files(id) on delete cascade,
  target_file_id uuid references public.files(id) on delete cascade,
  edge_type text not null default 'import',
  created_at timestamptz not null default now()
);

create table if not exists public.routes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  file_id uuid references public.files(id) on delete set null,
  method text,
  path text not null,
  handler_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.explanations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  file_id uuid references public.files(id) on delete cascade,
  title text not null,
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.file_roles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  file_id uuid not null references public.files(id) on delete cascade,
  role text not null,
  confidence numeric(4, 3) check (confidence >= 0 and confidence <= 1),
  created_at timestamptz not null default now()
);

create table if not exists public.insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  severity text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  category text not null,
  message text not null,
  created_at timestamptz not null default now()
);

-- Indexes on workspace_id and parent foreign keys
create index if not exists projects_workspace_idx on public.projects(workspace_id);
create index if not exists analyses_workspace_created_idx on public.analyses(workspace_id, created_at desc);
create index if not exists analyses_project_idx on public.analyses(project_id);
create index if not exists files_workspace_idx on public.files(workspace_id);
create index if not exists files_analysis_idx on public.files(analysis_id);
create index if not exists edges_workspace_idx on public.edges(workspace_id);
create index if not exists edges_analysis_idx on public.edges(analysis_id);
create index if not exists routes_workspace_idx on public.routes(workspace_id);
create index if not exists routes_analysis_idx on public.routes(analysis_id);
create index if not exists explanations_workspace_idx on public.explanations(workspace_id);
create index if not exists explanations_analysis_idx on public.explanations(analysis_id);
create index if not exists file_roles_workspace_idx on public.file_roles(workspace_id);
create index if not exists file_roles_analysis_idx on public.file_roles(analysis_id);
create index if not exists insights_workspace_idx on public.insights(workspace_id);
create index if not exists insights_analysis_idx on public.insights(analysis_id);

-- 5. Enable RLS and add token-claim policies on all eight tables
do $$
declare
  tbl text;
  tables text[] := array[
    'projects',
    'analyses',
    'files',
    'edges',
    'routes',
    'explanations',
    'file_roles',
    'insights'
  ];
begin
  foreach tbl in array tables loop
    execute format('alter table public.%I enable row level security', tbl);

    execute format('drop policy if exists %I on public.%I', tbl || '_ws_select', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_ws_insert', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_ws_update', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_ws_delete', tbl);

    execute format(
      'create policy %I on public.%I for select to authenticated using (workspace_id = (select public.jwt_workspace_id()))',
      tbl || '_ws_select',
      tbl
    );

    execute format(
      'create policy %I on public.%I for insert to authenticated with check (workspace_id = (select public.jwt_workspace_id()))',
      tbl || '_ws_insert',
      tbl
    );

    execute format(
      'create policy %I on public.%I for update to authenticated using (workspace_id = (select public.jwt_workspace_id())) with check (workspace_id = (select public.jwt_workspace_id()))',
      tbl || '_ws_update',
      tbl
    );

    execute format(
      'create policy %I on public.%I for delete to authenticated using (workspace_id = (select public.jwt_workspace_id()))',
      tbl || '_ws_delete',
      tbl
    );
  end loop;
end
$$;

revoke all on table
  public.workspaces,
  public.projects,
  public.analyses,
  public.files,
  public.edges,
  public.routes,
  public.explanations,
  public.file_roles,
  public.insights
from anon, authenticated;

grant select, insert, update, delete on table
  public.workspaces,
  public.projects,
  public.analyses,
  public.files,
  public.edges,
  public.routes,
  public.explanations,
  public.file_roles,
  public.insights
to authenticated;

revoke all on function public.jwt_workspace_id() from public, anon, authenticated;
grant execute on function public.jwt_workspace_id() to authenticated;

-- 6. Seed data (one workspace with seeded analyses, one empty workspace with zero analyses)
insert into public.workspaces (id, name, slug, is_personal)
values
  ('11111111-1111-4111-8111-111111111111', 'Seeded Workspace (With Analyses)', 'seeded-workspace', false),
  ('22222222-2222-4222-8222-222222222222', 'Empty Workspace (No Analyses)', 'empty-workspace', false)
on conflict (id) do nothing;

insert into public.projects (id, workspace_id, name, slug, repo_url)
values
  (
    '33333333-3333-4333-8333-333333333331',
    '11111111-1111-4111-8111-111111111111',
    'Core Platform',
    'core-platform',
    'https://github.com/example/core-platform'
  ),
  (
    '33333333-3333-4333-8333-333333333332',
    '22222222-2222-4222-8222-222222222222',
    'Fresh Team Project',
    'fresh-team-project',
    null
  )
on conflict (id) do nothing;

insert into public.analyses (id, workspace_id, project_id, status, commit_sha, summary, started_at, completed_at)
values
  (
    '44444444-4444-4444-8444-444444444441',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333331',
    'completed',
    '9f8e7d6',
    'Mapped auth middleware, route handlers, and dependency graph.',
    now() - interval '2 hours',
    now() - interval '1 hour 55 minutes'
  ),
  (
    '44444444-4444-4444-8444-444444444442',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333331',
    'running',
    'a1b2c3d',
    'Scanning route definitions and cross-file imports.',
    now() - interval '5 minutes',
    null
  ),
  (
    '44444444-4444-4444-8444-444444444443',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333331',
    'failed',
    'e4f5g6h',
    'Failed while parsing TypeScript AST on syntax error.',
    now() - interval '1 day',
    now() - interval '1 day' + interval '12 seconds'
  )
on conflict (id) do nothing;

insert into public.files (id, workspace_id, analysis_id, path, language, line_count)
values
  (
    '55555555-5555-4555-8555-555555555551',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444441',
    'app/(dashboard)/dashboard/page.tsx',
    'typescript',
    84
  ),
  (
    '55555555-5555-4555-8555-555555555552',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444441',
    'lib/supabase/server.ts',
    'typescript',
    42
  )
on conflict (id) do nothing;

insert into public.edges (id, workspace_id, analysis_id, source_file_id, target_file_id, edge_type)
values
  (
    '66666666-6666-4666-8666-666666666661',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444441',
    '55555555-5555-4555-8555-555555555551',
    '55555555-5555-4555-8555-555555555552',
    'import'
  )
on conflict (id) do nothing;

insert into public.routes (id, workspace_id, analysis_id, file_id, method, path, handler_name)
values
  (
    '77777777-7777-4777-8777-777777777771',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444441',
    '55555555-5555-4555-8555-555555555551',
    'GET',
    '/dashboard',
    'DashboardPage'
  )
on conflict (id) do nothing;

insert into public.explanations (id, workspace_id, analysis_id, file_id, title, content)
values
  (
    '88888888-8888-4888-8888-888888888881',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444441',
    '55555555-5555-4555-8555-555555555551',
    'Dashboard Entrypoint',
    'Renders the workspace-scoped analyses list inside a request-time Suspense boundary.'
  )
on conflict (id) do nothing;

insert into public.file_roles (id, workspace_id, analysis_id, file_id, role, confidence)
values
  (
    '99999999-9999-4999-8999-999999999991',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444441',
    '55555555-5555-4555-8555-555555555551',
    'page',
    0.990
  )
on conflict (id) do nothing;

insert into public.insights (id, workspace_id, analysis_id, severity, category, message)
values
  (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444441',
    'info',
    'architecture',
    'All queried tables enforce workspace-level row isolation via JWT claims.'
  )
on conflict (id) do nothing;