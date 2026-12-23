set local lock_timeout='3s';
do $$ begin
 if exists(select from public.bed_reservations where status='active') or md5(pg_get_functiondef('public.delete_workers_atomic(uuid[],text)'::regprocedure))<>'f58cc8cae7c73762ba403fb0bb07e0cf' then raise exception 'Recheck production state'; end if;
end $$;
-- Stay v2. Requires v1. Never backfill old batches.
create table pvt_stay.import_log(
 actor uuid not null, batch uuid not null, wid uuid not null,
 at_time timestamptz not null default now(), stamp timestamptz,
 prior jsonb, blocked boolean not null, reversed timestamptz,
 primary key(actor,batch,wid));
alter table pvt_stay.import_log enable row level security;
revoke all on pvt_stay.import_log from public, anon, authenticated;
create index import_expiry on pvt_stay.import_log(at_time);

create function pvt_stay.capture_import() returns trigger language plpgsql security definer set search_path='' as $$
declare
 tag text:=substring(nullif(current_setting('request.headers',true),'')::jsonb->>'x-client-info' from '^pvt-excel/([a-f0-9-]{36})$');
 patch jsonb;
 unsafe boolean:=false;
begin
 if tag is null then return new; end if;
 if public.is_admin_user() is not true then return new;end if;
 if auth.uid() is null or new.updated_at is null then raise exception 'Thiếu phiên bản nhập.';end if;
 if tg_op='UPDATE' then
  select coalesce(jsonb_object_agg(key,value),'{}'),coalesce(bool_or(key not in
  ('stt','tieu_doan','don_vi','so_dien_thoai','ho_khau_tinh','to_truong','sdt_to_truong','ghi_chu','dan_toc','quoc_tich','nghe_nghiep','que_quan','ho_khau_moi','que_quan_moi','dia_chi_status','ngay_du_kien_ra','cccd_ngay_cap','cccd_ngay_het_han','cccd_noi_cap','cmnd_cu','tam_tru_status','tam_tru_loai','tam_tru_ngay_dk','tam_tru_het_han','tam_tru_ma_ho_so')),false)
  into patch,unsafe from jsonb_each(to_jsonb(old)-'updated_at') where value is distinct from (to_jsonb(new)->key);
  if patch='{}' then return new; end if;
  if unsafe then patch:='{}'; end if;
 end if;
 insert into pvt_stay.import_log(actor,batch,wid,stamp,prior,blocked)
 values(auth.uid(),tag::uuid,new.id,new.updated_at,patch,unsafe);
 return new;
end $$;
revoke all on function pvt_stay.capture_import() from public,anon,authenticated;
create trigger pvt_excel_log after insert or update on public.workers for each row execute function pvt_stay.capture_import();

create function pvt_stay.review_batch(target uuid,expected uuid[]) returns jsonb language plpgsql security definer set search_path='' as $$
declare l pvt_stay.import_log; w public.workers; cols text; ids uuid[]:='{}'; skipped int:=0; created int:=0;
begin
 if auth.uid() is null or public.is_admin_user() is not true then raise exception 'Cần quyền quản trị.';end if;
 if expected is not null then
  lock table public.bed_reservations,public.worker_registrations,public.beds,public.ktx_zones in share mode nowait;
 end if;
 if target is null then
  return (select coalesce(jsonb_agg(x),'[]') from (select batch,max(at_time) as latest,count(*) as total
  from pvt_stay.import_log where actor=auth.uid() and reversed is null and at_time>now()-interval '7 days'
  group by batch order by latest desc limit 30)x);
 end if;
 for l in select * from pvt_stay.import_log where actor=auth.uid() and batch=target and reversed is null and at_time>now()-interval '7 days' order by wid for update loop
  select * into w from public.workers where id=l.wid for update;
  if not found or w.updated_at is distinct from l.stamp or l.blocked or w.deleted_at is not null or coalesce(w.ngay_ra_ktx,'')<>''
    or public.can_access_block(w.ktx,w.day) is not true
    or not exists(select from public.ktx_zones k,lateral unnest(array[k.name]||k.aliases) z where k.status='active' and ktx_internal.zone_key(z)=ktx_internal.zone_key(w.ktx))
    then skipped:=skipped+1;continue;end if;
  if l.prior is null then
   if coalesce(trim(w.giuong),'')<>'' or exists(select from public.beds where worker_id=w.id::text)
    or exists(select from public.bed_reservations where fulfilled_worker_id=w.id::text)
    or exists(select from public.worker_registrations where worker_id=w.id::text)
    then skipped:=skipped+1;continue;end if;
   created:=created+1;
  end if;
  ids:=array_append(ids,l.wid);
  if expected is null then continue; end if;
  if not (l.wid=any(expected)) then raise exception 'Danh sách đã thay đổi. Kiểm tra lại.';end if;
  if l.prior is null then
   perform public.delete_workers_atomic(array[l.wid],auth.uid()::text);
   if exists(select from public.workers where id=l.wid) then raise exception 'Không thể thu hồi hồ sơ mới.';end if;
  else
   select string_agg(format('%I = p.%I',k,k),',') into cols from jsonb_object_keys(l.prior) k;
   execute format('update public.workers w set %s from jsonb_populate_record(null::public.workers,$1) p where w.id=$2',cols) using l.prior,l.wid;
   if not exists(select from public.workers x where x.id=l.wid and to_jsonb(x) @> l.prior) then raise exception 'Không thể khôi phục.';end if;
  end if;
  update pvt_stay.import_log set reversed=now(),prior='{}' where actor=l.actor and batch=l.batch and wid=l.wid;
 end loop;
 if expected is not null and ids is distinct from expected then raise exception 'Danh sách đã thay đổi. Kiểm tra lại.';end if;
 return jsonb_build_object('ids',ids,'skipped',skipped,'created',created);
end $$;
create function public.pvt_excel_review(target uuid,expected uuid[]) returns jsonb language sql security invoker set search_path='' as $$ select pvt_stay.review_batch(target,expected) $$;
revoke all on function pvt_stay.review_batch(uuid,uuid[]),public.pvt_excel_review(uuid,uuid[]) from public,anon,authenticated;
grant execute on function pvt_stay.review_batch(uuid,uuid[]),public.pvt_excel_review(uuid,uuid[]) to authenticated;

create function public.pvt_stay_visits(wid uuid) returns table(ktx text,day text,phong_so text,ngay_vao_ktx text,ngay_ra_ktx text,linked boolean)
language sql stable security invoker set search_path='' as $$
 select h.ktx,h.day,h.phong_so,h.ngay_vao_ktx,h.ngay_ra_ktx,h.worker_id is distinct from w.id::text
 from public.workers w join public.worker_stay_history h on h.worker_id=w.id::text
 or (w.cccd ~ '^[0-9]{12}$' and h.cccd=w.cccd and nullif(trim(w.ngay_sinh),'')=trim(h.ngay_sinh)
 and nullif(lower(trim(w.ho_va_ten)),'')=lower(trim(h.ho_va_ten))
 and not exists(select from public.workers other where other.cccd=w.cccd and other.id<>w.id))
 where w.id=wid and public.can_access_block(w.ktx,w.day) and public.can_access_block(h.ktx,h.day)
 order by h.archived_at desc limit 50
$$;
revoke all on function public.pvt_stay_visits(uuid) from public,anon;
grant execute on function public.pvt_stay_visits(uuid) to authenticated;

create function pvt_stay.sweep() returns int language plpgsql security invoker set search_path='' as $$
declare n int;
begin
 if not pg_try_advisory_xact_lock(7902473) then return 0;end if;
 lock table public.bed_reservations in share row exclusive mode nowait;
 lock table public.room_locks,public.beds,public.ktx_zones in share mode nowait;
 update public.bed_reservations h set status='expired',updated_at=now()
 where h.status='active' and h.expected_date<(now() at time zone 'Asia/Ho_Chi_Minh')::date-1
 and h.updated_at<=now()-interval '24 hours'
 and h.fulfilled_worker_id is null and nullif(trim(h.giuong),'') is not null and nullif(trim(h.phong_so),'') is not null
 and not exists(select from public.room_locks l where l.locked and pvt_stay.slot(l.ktx,l.day,l.phong_so,h.giuong)=pvt_stay.slot(h.ktx,h.day,h.phong_so,h.giuong))
 and not exists(select from public.bed_reservations other where other.status='active' and other.id<>h.id and pvt_stay.slot(other.ktx,other.day,other.phong_so,other.giuong)=pvt_stay.slot(h.ktx,h.day,h.phong_so,h.giuong))
 and exists(select from public.ktx_zones k,lateral unnest(array[k.name]||k.aliases) z where k.status='active' and ktx_internal.zone_key(z)=ktx_internal.zone_key(h.ktx))
 and (select count(*)=1 and bool_and(b.worker_id is null and b.status is not distinct from 'empty') from public.beds b
 where pvt_stay.slot(h.ktx,h.day,h.phong_so,h.giuong)=pvt_stay.slot(b.ktx,b.day,b.phong_so,b.giuong));
 get diagnostics n=row_count;
 delete from pvt_stay.import_log where at_time<=now()-interval '7 days';
 return n;
end $$;
revoke all on function pvt_stay.sweep() from public,anon,authenticated;
notify pgrst,'reload schema';
create extension if not exists pg_cron;
do $$ begin
 if exists(select from cron.job where jobname='pvt-stay-expiry-v2' or command ilike '%bed_reservations%') then raise exception 'Review existing jobs';end if;
 perform cron.schedule('pvt-stay-expiry-v2','12 * * * *','select pvt_stay.sweep()');
end $$;