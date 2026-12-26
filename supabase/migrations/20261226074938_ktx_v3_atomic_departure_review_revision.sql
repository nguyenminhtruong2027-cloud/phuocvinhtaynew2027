-- KTX V3. Apply transactionally. No historical backfill.
set local lock_timeout='4s';
create table public.ktx_departure_review (
 stay_id uuid primary key references public.worker_stay_history(id) on delete cascade,
 reason text not null check(reason in ('nghi_viec','dieu_chuyen','ra_ngoai_o','khac')),
 reviewer uuid not null default auth.uid(), reviewed_at timestamptz not null default now()
);
alter table public.ktx_departure_review enable row level security;
revoke all on public.ktx_departure_review from anon,authenticated,public;
grant select(stay_id,reason),insert(stay_id,reason) on public.ktx_departure_review to authenticated;
create policy review_read on public.ktx_departure_review for select to authenticated using (
 public.is_internal_staff_user() and exists(select 1 from public.worker_stay_history h where h.id=stay_id and (public.is_admin_user() or public.can_access_block(h.ktx,h.day))));
create policy review_insert on public.ktx_departure_review for insert to authenticated with check (
 public.is_admin_user() and reviewer=auth.uid() and exists(select 1 from public.worker_stay_history h where h.id=stay_id and h.archived_at >= now()-interval '60 days'));
-- Signal only. Never publish worker rows or old/new personal information.
create table public.ktx_sync_revision (id boolean primary key check(id), revision bigint not null default 0);
insert into public.ktx_sync_revision(id) values(true);
alter table public.ktx_sync_revision enable row level security;
revoke all on public.ktx_sync_revision from public,anon,authenticated;
grant select on public.ktx_sync_revision to authenticated;
create policy sync_read on public.ktx_sync_revision for select to authenticated using (public.is_internal_staff_user());
create function public.ktx_notify_revision() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.ktx_sync_revision set revision=revision+1 where id;
 return null;
end $$;
revoke all on function public.ktx_notify_revision() from public,anon,authenticated;
create trigger ktx_notify_revision after insert or update or delete on public.workers for each statement execute function public.ktx_notify_revision();
create trigger ktx_notify_revision after insert or update or delete on public.worker_stay_history for each statement execute function public.ktx_notify_revision();
create trigger ktx_notify_revision after insert or update or delete on public.worker_deletion_log for each statement execute function public.ktx_notify_revision();
create trigger ktx_notify_revision after insert or update or delete on public.ktx_departure_review for each statement execute function public.ktx_notify_revision();
alter publication supabase_realtime add table public.ktx_sync_revision;

create function public.ktx_depart_atomic(p_rows jsonb,p_reason text,p_day date,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 w public.workers%rowtype;
 ids uuid[] := '{}';
 result jsonb;
 identity_value text;
 keys text[] := '{}';
 entry_day date;
 entry_days date[] := '{}';
begin
 if auth.uid() is null or public.is_internal_staff_user() is not true then raise exception 'Không đủ quyền'; end if;
 if p_reason is null or p_reason not in ('nghi_viec','dieu_chuyen','ra_ngoai_o','khac') or p_day is null or p_day>(now() at time zone 'Asia/Ho_Chi_Minh')::date or coalesce(jsonb_array_length(p_rows),0)=0 then raise exception 'Kiểm tra lý do và ngày'; end if;
 for w in select a.* from public.workers a join jsonb_to_recordset(p_rows) as j(id uuid,stamp timestamptz)
 on a.id=j.id and a.updated_at=j.stamp where a.deleted_at is null and coalesce(trim(a.ngay_ra_ktx),'')=''
 order by a.id for update of a loop
   if public.is_admin_user() is not true and public.can_access_block(w.ktx,w.day) is not true then raise exception 'Ngoài phạm vi'; end if;
   entry_day := case
     when trim(w.ngay_vao_ktx) ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' then to_date(trim(w.ngay_vao_ktx),'DD/MM/YYYY')
     when trim(w.ngay_vao_ktx) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then left(trim(w.ngay_vao_ktx),10)::date
     else null end;
   if p_day < entry_day then raise exception 'Ngày rời KTX trước ngày vào'; end if;
   entry_days:=array_append(entry_days,entry_day);
   identity_value := regexp_replace(coalesce(w.cccd,''),'[^0-9]','','g');
   if length(identity_value)<9 then raise exception 'Cần đối chiếu định danh trước khi chuyển ra'; end if;
   identity_value := 'cccd:'||identity_value;
   if identity_value=any(keys) then raise exception 'Trùng định danh'; end if;
   keys:=array_append(keys,identity_value);
   ids:=array_append(ids,w.id);
   insert into public.departed_workers(id,identity_key,worker_id,ho_va_ten,ma_nv,ktx,day,phong_so,giuong,don_vi,tieu_doan,gioi_tinh,ngay_sinh,cccd,so_dien_thoai,ho_khau_tinh,to_truong,sdt_to_truong,ngay_vao_ktx,cccd_ngay_cap,cccd_ngay_het_han,cccd_noi_cap,cmnd_cu,dan_toc,quoc_tich,que_quan,nghe_nghiep,ho_khau_moi,que_quan_moi,dia_chi_status,reason,note,departed_date,departed_by,departed_at)
   values(gen_random_uuid()::text,identity_value,w.id::text,w.ho_va_ten,w.ma_nv,w.ktx,w.day,w.phong_so,w.giuong,w.don_vi,w.tieu_doan,w.gioi_tinh,w.ngay_sinh,w.cccd,w.so_dien_thoai,w.ho_khau_tinh,w.to_truong,w.sdt_to_truong,w.ngay_vao_ktx,w.cccd_ngay_cap,w.cccd_ngay_het_han,w.cccd_noi_cap,w.cmnd_cu,w.dan_toc,w.quoc_tich,w.que_quan,w.nghe_nghiep,w.ho_khau_moi,w.que_quan_moi,w.dia_chi_status,p_reason,p_note,to_char(p_day,'YYYY-MM-DD'),auth.uid()::text,now())
   on conflict(identity_key) do update set worker_id=excluded.worker_id,ho_va_ten=excluded.ho_va_ten,ma_nv=excluded.ma_nv,ktx=excluded.ktx,day=excluded.day,phong_so=excluded.phong_so,giuong=excluded.giuong,don_vi=excluded.don_vi,tieu_doan=excluded.tieu_doan,gioi_tinh=excluded.gioi_tinh,ngay_sinh=excluded.ngay_sinh,cccd=excluded.cccd,so_dien_thoai=excluded.so_dien_thoai,ho_khau_tinh=excluded.ho_khau_tinh,to_truong=excluded.to_truong,sdt_to_truong=excluded.sdt_to_truong,ngay_vao_ktx=excluded.ngay_vao_ktx,cccd_ngay_cap=excluded.cccd_ngay_cap,cccd_ngay_het_han=excluded.cccd_ngay_het_han,cccd_noi_cap=excluded.cccd_noi_cap,cmnd_cu=excluded.cmnd_cu,dan_toc=excluded.dan_toc,quoc_tich=excluded.quoc_tich,que_quan=excluded.que_quan,nghe_nghiep=excluded.nghe_nghiep,ho_khau_moi=excluded.ho_khau_moi,que_quan_moi=excluded.que_quan_moi,dia_chi_status=excluded.dia_chi_status,
   reason=excluded.reason,note=excluded.note,departed_date=excluded.departed_date,departed_by=excluded.departed_by,departed_at=now(),updated_at=now(),restored_at=null
   where public.departed_workers.restored_at is not null;
   if not found then raise exception 'Hồ sơ rời KTX đã tồn tại'; end if;
 end loop;
 if cardinality(ids)<>jsonb_array_length(p_rows) then raise exception 'Dữ liệu đã đổi, hãy tải lại'; end if;
 result:=public.delete_workers_atomic(ids,auth.uid()::text);
 if (result->>'ok')::boolean is not true or (result->>'deleted_count')::integer is distinct from cardinality(ids)
 or exists(select from public.beds b where b.worker_id=any(ids::text[]))
 or exists(select from unnest(ids) as x(id) where not exists(select from public.worker_stay_history h where h.worker_id=x.id::text and h.archived_at>=transaction_timestamp()))
 then raise exception 'Chưa thể hoàn tất bàn giao. Đã hoàn tác.'; end if;
 if p_day <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then
   update public.worker_stay_history h
   set ngay_ra_ktx=to_char(p_day,'YYYY-MM-DD'),stay_days=p_day-entry_days[i.idx]
   from generate_subscripts(ids,1) as i(idx)
   where h.worker_id=ids[i.idx]::text and h.archived_at=transaction_timestamp();
 end if;
 return result;
end $$;
revoke all on function public.ktx_depart_atomic(jsonb,text,date,text) from public,anon,authenticated;
grant execute on function public.ktx_depart_atomic(jsonb,text,date,text) to authenticated;
