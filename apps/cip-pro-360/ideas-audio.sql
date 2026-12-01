update storage.buckets set allowed_mime_types = array(
 select distinct mime from unnest(allowed_mime_types || array['audio/mpeg','audio/mp4','audio/x-m4a','audio/ogg','audio/wav','audio/x-wav','audio/webm']) as t(mime)
) where id='cip-idea-files' and public=false;
alter policy cip_idea_file_insert on storage.objects
with check(bucket_id='cip-idea-files' and name ~ '^[0-9a-f-]{36}/(jpg|png|webp|pdf|docx|mp3|m4a|ogg|wav|webm)$' and exists(
 select 1 from public.cip_team_ideas i where i.id::text=split_part(name,'/',1) and i.author=auth.uid()
));