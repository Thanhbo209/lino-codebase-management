create table if not exists public.ai_cache (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  cache_kind text not null check (cache_kind in ('file_explanation', 'folder_explanation', 'role_classification')),
  content_hash text not null,
  model text not null,
  target_path text not null,
  result_text text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, cache_kind, content_hash, model)
);

create index if not exists ai_cache_lookup_idx
  on public.ai_cache(workspace_id, cache_kind, content_hash, model);

alter table public.ai_cache enable row level security;

drop policy if exists ai_cache_owner_select on public.ai_cache;
drop policy if exists ai_cache_owner_insert on public.ai_cache;
drop policy if exists ai_cache_owner_update on public.ai_cache;
drop policy if exists ai_cache_owner_delete on public.ai_cache;

create policy ai_cache_owner_select on public.ai_cache
  for select to authenticated
  using (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
  );

create policy ai_cache_owner_insert on public.ai_cache
  for insert to authenticated
  with check (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
  );

create policy ai_cache_owner_update on public.ai_cache
  for update to authenticated
  using (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
  );

create policy ai_cache_owner_delete on public.ai_cache
  for delete to authenticated
  using (
    exists (
      select 1 from public.workspaces w
      where w.id = workspace_id and w.owner_id = (select auth.uid())
    )
  );
