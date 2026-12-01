create index if not exists workspaces_owner_id_idx
  on public.workspaces(owner_id);

drop policy if exists workspaces_ws_select on public.workspaces;
drop policy if exists workspaces_ws_insert on public.workspaces;
drop policy if exists workspaces_ws_update on public.workspaces;
drop policy if exists workspaces_ws_delete on public.workspaces;

drop policy if exists workspaces_owner_select on public.workspaces;
drop policy if exists workspaces_owner_insert on public.workspaces;
drop policy if exists workspaces_owner_update on public.workspaces;
drop policy if exists workspaces_owner_delete on public.workspaces;

create policy workspaces_owner_select on public.workspaces
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy workspaces_owner_insert on public.workspaces
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy workspaces_owner_update on public.workspaces
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy workspaces_owner_delete on public.workspaces
  for delete to authenticated
  using (owner_id = (select auth.uid()));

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
    execute format('drop policy if exists %I on public.%I', tbl || '_ws_select', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_ws_insert', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_ws_update', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_ws_delete', tbl);

    execute format(
      'create policy %I on public.%I for select to authenticated using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))',
      tbl || '_owner_select',
      tbl
    );

    execute format(
      'create policy %I on public.%I for insert to authenticated with check (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))',
      tbl || '_owner_insert',
      tbl
    );

    execute format(
      'create policy %I on public.%I for update to authenticated using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid()))) with check (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))',
      tbl || '_owner_update',
      tbl
    );

    execute format(
      'create policy %I on public.%I for delete to authenticated using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))',
      tbl || '_owner_delete',
      tbl
    );
  end loop;
end
$$;

delete from public.workspaces
where id in (
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222'
);