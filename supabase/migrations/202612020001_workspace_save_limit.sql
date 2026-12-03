-- Preserve existing AI evidence while allowing larger workspace documents.
create or replace function public.daylight_save_workspace(document jsonb, expected_revision bigint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare new_revision bigint;
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if document->>'schemaVersion' is distinct from '1' then
  raise exception 'invalid_document';
 end if;
 if octet_length(document::text) > 10000000 then
  raise exception 'workspace_too_large';
 end if;
 if expected_revision = 0 then
  insert into public.daylight_workspaces(user_id,document,revision) values(auth.uid(),document,1)
  on conflict do nothing returning revision into new_revision;
 else
  update public.daylight_workspaces w set document=daylight_save_workspace.document, revision=w.revision+1, updated_at=now()
  where w.user_id=auth.uid() and w.revision=expected_revision returning revision into new_revision;
 end if;
 if new_revision is null then raise exception 'revision_conflict'; end if;
 return new_revision;
end; $$;
revoke all on function public.daylight_save_workspace(jsonb,bigint) from public,anon;
grant execute on function public.daylight_save_workspace(jsonb,bigint) to authenticated;
