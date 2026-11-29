insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('cip-idea-files','cip-idea-files',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;
create policy cip_idea_file_insert on storage.objects for insert to authenticated
with check(bucket_id='cip-idea-files' and name ~ '^[0-9a-f-]{36}/(jpg|png|webp|pdf|docx)$' and exists(
 select 1 from public.cip_team_ideas i where i.id::text=split_part(name,'/',1) and i.author=auth.uid()
));
create policy cip_idea_file_read on storage.objects for select to authenticated
using(bucket_id='cip-idea-files' and exists(
 select 1 from public.cip_team_ideas i where i.id::text=split_part(name,'/',1)
 and public.cip_can_access(i.company)
));