alter table public.projects
  add column repository_key text;

create unique index projects_workspace_repository_key_idx
  on public.projects(workspace_id, repository_key)
  where repository_key is not null;

alter table public.analyses
  add column stage text not null default 'queued'
    check (stage in ('queued', 'fetching', 'selecting', 'parsing', 'storing', 'completed', 'failed')),
  add column stage_message text not null default 'Waiting to start.',
  add column failure_stage text,
  add column error_message text,
  add column heartbeat_at timestamptz,
  add column parser_format_version smallint,
  add column parse_result jsonb;

create unique index analyses_one_active_per_project_idx
  on public.analyses(project_id)
  where status in ('queued', 'running');

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.broadcast_analysis_progress()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    payload => jsonb_build_object(
      'stage', new.stage,
      'message', new.stage_message
    ),
    event => 'stage_changed',
    topic => 'analysis:' || new.id::text,
    private => true
  );

  return new;
end;
$$;

revoke all on function private.broadcast_analysis_progress() from public, anon, authenticated;

create trigger analyses_broadcast_progress
after update of stage, stage_message, heartbeat_at on public.analyses
for each row
when (
  old.stage is distinct from new.stage
  or old.stage_message is distinct from new.stage_message
  or old.heartbeat_at is distinct from new.heartbeat_at
)
execute function private.broadcast_analysis_progress();

drop policy if exists analysis_progress_read on realtime.messages;
create policy analysis_progress_read on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and exists (
      select 1
      from public.analyses a
      join public.workspaces w on w.id = a.workspace_id
      where a.id::text = substring(
        (select realtime.topic())
        from '^analysis:([0-9a-fA-F-]{36})$'
      )
        and w.owner_id = (select auth.uid())
    )
  );