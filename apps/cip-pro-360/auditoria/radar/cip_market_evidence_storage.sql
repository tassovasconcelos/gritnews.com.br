begin;
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('cip-market-evidence','cip-market-evidence',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf','text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);

create policy "cip market evidence read"
on storage.objects for select to authenticated
using (bucket_id='cip-market-evidence'
  and public.cip_can_access((storage.foldername(name))[1],false));

create policy "cip market evidence upload"
on storage.objects for insert to authenticated
with check (bucket_id='cip-market-evidence'
  and cardinality(storage.foldername(name))=2
  and (storage.foldername(name))[2]=auth.uid()::text
  and public.cip_can_access((storage.foldername(name))[1],true));
commit;
