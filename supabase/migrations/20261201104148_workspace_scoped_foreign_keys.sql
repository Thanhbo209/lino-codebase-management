do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.projects'::regclass
      and conname = 'projects_workspace_id_id_key'
  ) then
    alter table public.projects
      add constraint projects_workspace_id_id_key unique (workspace_id, id);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.analyses'::regclass
      and conname = 'analyses_workspace_id_id_key'
  ) then
    alter table public.analyses
      add constraint analyses_workspace_id_id_key unique (workspace_id, id);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.files'::regclass
      and conname = 'files_workspace_id_id_key'
  ) then
    alter table public.files
      add constraint files_workspace_id_id_key unique (workspace_id, id);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.files'::regclass
      and conname = 'files_workspace_analysis_id_id_key'
  ) then
    alter table public.files
      add constraint files_workspace_analysis_id_id_key
      unique (workspace_id, analysis_id, id);
  end if;
end
$$;

create index if not exists analyses_workspace_project_idx
  on public.analyses(workspace_id, project_id);
create index if not exists files_workspace_analysis_idx
  on public.files(workspace_id, analysis_id);
create index if not exists edges_workspace_analysis_source_file_idx
  on public.edges(workspace_id, analysis_id, source_file_id);
create index if not exists edges_workspace_analysis_target_file_idx
  on public.edges(workspace_id, analysis_id, target_file_id);
create index if not exists routes_workspace_analysis_file_idx
  on public.routes(workspace_id, analysis_id, file_id);
create index if not exists explanations_workspace_analysis_file_idx
  on public.explanations(workspace_id, analysis_id, file_id);
create index if not exists file_roles_workspace_analysis_file_idx
  on public.file_roles(workspace_id, analysis_id, file_id);
create index if not exists insights_workspace_analysis_idx
  on public.insights(workspace_id, analysis_id);

alter table public.analyses
  drop constraint if exists analyses_project_id_fkey,
  add constraint analyses_workspace_project_fkey
    foreign key (workspace_id, project_id)
    references public.projects(workspace_id, id)
    on delete cascade;

alter table public.files
  drop constraint if exists files_analysis_id_fkey,
  add constraint files_workspace_analysis_fkey
    foreign key (workspace_id, analysis_id)
    references public.analyses(workspace_id, id)
    on delete cascade;

alter table public.edges
  drop constraint if exists edges_analysis_id_fkey,
  drop constraint if exists edges_source_file_id_fkey,
  drop constraint if exists edges_target_file_id_fkey,
  add constraint edges_workspace_analysis_fkey
    foreign key (workspace_id, analysis_id)
    references public.analyses(workspace_id, id)
    on delete cascade,
  add constraint edges_workspace_analysis_source_file_fkey
    foreign key (workspace_id, analysis_id, source_file_id)
    references public.files(workspace_id, analysis_id, id)
    on delete cascade,
  add constraint edges_workspace_analysis_target_file_fkey
    foreign key (workspace_id, analysis_id, target_file_id)
    references public.files(workspace_id, analysis_id, id)
    on delete cascade;

alter table public.routes
  drop constraint if exists routes_analysis_id_fkey,
  drop constraint if exists routes_file_id_fkey,
  add constraint routes_workspace_analysis_fkey
    foreign key (workspace_id, analysis_id)
    references public.analyses(workspace_id, id)
    on delete cascade,
  add constraint routes_workspace_analysis_file_fkey
    foreign key (workspace_id, analysis_id, file_id)
    references public.files(workspace_id, analysis_id, id)
    on delete set null (file_id);

alter table public.explanations
  drop constraint if exists explanations_analysis_id_fkey,
  drop constraint if exists explanations_file_id_fkey,
  add constraint explanations_workspace_analysis_fkey
    foreign key (workspace_id, analysis_id)
    references public.analyses(workspace_id, id)
    on delete cascade,
  add constraint explanations_workspace_analysis_file_fkey
    foreign key (workspace_id, analysis_id, file_id)
    references public.files(workspace_id, analysis_id, id)
    on delete cascade;

alter table public.file_roles
  drop constraint if exists file_roles_analysis_id_fkey,
  drop constraint if exists file_roles_file_id_fkey,
  add constraint file_roles_workspace_analysis_fkey
    foreign key (workspace_id, analysis_id)
    references public.analyses(workspace_id, id)
    on delete cascade,
  add constraint file_roles_workspace_analysis_file_fkey
    foreign key (workspace_id, analysis_id, file_id)
    references public.files(workspace_id, analysis_id, id)
    on delete cascade;

alter table public.insights
  drop constraint if exists insights_analysis_id_fkey,
  add constraint insights_workspace_analysis_fkey
    foreign key (workspace_id, analysis_id)
    references public.analyses(workspace_id, id)
    on delete cascade;