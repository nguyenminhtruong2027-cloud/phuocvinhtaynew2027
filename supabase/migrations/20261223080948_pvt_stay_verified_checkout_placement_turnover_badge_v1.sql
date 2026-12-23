do $verify$ begin
if not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='approve_checkout_remove_worker' and md5(pg_get_functiondef(p.oid))='f78a4ae6f10def43a48c6fdded3d39f7') then raise exception 'Định nghĩa hàm đã thay đổi.';end if;
if not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='batch_assign_workers_atomic' and md5(pg_get_functiondef(p.oid))='cfbdf8d4444121d3640622a094e395af') then raise exception 'Định nghĩa hàm đã thay đổi.';end if;
if not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='delete_workers_atomic' and md5(pg_get_functiondef(p.oid))='f58cc8cae7c73762ba403fb0bb07e0cf') then raise exception 'Định nghĩa hàm đã thay đổi.';end if;
if not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='save_worker_atomic' and md5(pg_get_functiondef(p.oid))='c08fd39b553c218c2a16b5fea7f4d74b') then raise exception 'Định nghĩa hàm đã thay đổi.';end if;
if not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='swap_worker_beds_atomic' and md5(pg_get_functiondef(p.oid))='99fb197dfa793dd594bb4889d52dbc5f') then raise exception 'Định nghĩa hàm đã thay đổi.';end if;
end $verify$;
-- Additive stay operations. No backfill, scheduled job or changes to existing RPCs.
set local lock_timeout = '2s';
create schema pvt_stay;
revoke all on schema pvt_stay from public, anon, authenticated;
create table pvt_stay.turnover(
 bed_id uuid primary key references public.beds(id) on delete restrict,
 stage text not null check(stage in ('handover','cleaning','repair')),
 changed_at timestamptz not null default now(), actor uuid not null);
create table pvt_stay.badge(
 worker_id uuid primary key references public.workers(id) on delete cascade,
 token uuid not null unique default gen_random_uuid(), deadline timestamptz not null,actor uuid not null);
create table pvt_stay.events(
 id bigint generated always as identity primary key, bed_id uuid not null, event_type text not null,
 event_at timestamptz not null default now(), actor uuid not null);
create index stay_events_bed on pvt_stay.events(bed_id,event_at desc);
alter table pvt_stay.turnover enable row level security;
alter table pvt_stay.badge enable row level security;
alter table pvt_stay.events enable row level security;
revoke all on all tables in schema pvt_stay from public,anon,authenticated;
create function pvt_stay.slot(k text,d text,r text,g text) returns text
language sql stable set search_path='' as $$
 select public._norm_ktx_compact(k)||'|'||public._norm_day_key(d)||'|'||
 lower(public._canonical_room(r))||'|'||lower(public._canonical_bed(g))
$$;
create function pvt_stay.action(a text,j jsonb) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
 u uuid:=auth.uid(); wid uuid; bid uuid; rid uuid; n int; stamp timestamptz;
 b public.beds%rowtype; w public.workers%rowtype; r public.worker_registrations%rowtype;
 st text; dest text; result jsonb; place text; t uuid; until_at timestamptz;
begin
 if u is null or public.is_internal_staff_user() is not true or not exists(select 1 from public.profiles where id=u and role in ('super_admin','admin','staff')) then
  raise exception 'Không có quyền vận hành lưu trú.';
 end if;
 if a='expire' then
  if public.is_admin_user() is not true or (j->>'count')::int is null then raise exception 'Chỉ dành cho quản trị viên.';end if;
  update public.bed_reservations x set status='expired',updated_at=now()
  where x.status='active' and x.expected_date<(now() at time zone 'Asia/Ho_Chi_Minh')::date-1
   and x.id in(select value::uuid from jsonb_array_elements_text(j->'ids'))
   and public.can_access_block(x.ktx,x.day)
   and not exists(select from public.beds z where z.worker_id is not null and pvt_stay.slot(z.ktx,z.day,z.phong_so,z.giuong)=pvt_stay.slot(x.ktx,x.day,x.phong_so,x.giuong));
  get diagnostics n=row_count;
  if n<>(j->>'count')::int then raise exception 'Danh sách đã thay đổi. Chưa hủy chỗ nào.';end if;
  return jsonb_build_object('count',n);
 end if;
 if a='queue' then
  select coalesce(jsonb_agg(jsonb_build_object('id',b1.id,'stage',x.stage,'at',x.changed_at)),'[]'::jsonb) into result
  from pvt_stay.turnover x join public.beds b1 on b1.id=x.bed_id where public.can_access_block(b1.ktx,b1.day);
  return result;
 end if;
 if a='scan' then
  select worker_id into wid from pvt_stay.badge where token=(j->>'token')::uuid and deadline>clock_timestamp();
 elsif a in ('issue','revoke','checkout') then wid:=(j->>'worker')::uuid;
 end if;
 if a in ('scan','issue','revoke','checkout') then
  select * into w from public.workers where id=wid for update;
  if not found or public.can_access_block(w.ktx,w.day) is not true or coalesce(w.ngay_ra_ktx,'')<>'' or w.deleted_at is not null then
   raise exception 'Không xác minh được hồ sơ trong phạm vi quản lý.';
  end if;
  if a in ('issue','revoke') and public.is_admin_user() is not true then raise exception 'Chỉ quản trị viên được cấp mã.';end if;
  if a='scan' then
   if not exists(select 1 from pvt_stay.badge where worker_id=wid and token=(j->>'token')::uuid and deadline>clock_timestamp()) then raise exception 'QR hết hạn.'; end if;
   return jsonb_build_object('id',wid);
  elsif a='issue' then
   t:=gen_random_uuid(); until_at:=clock_timestamp()+interval '10 minutes';
   insert into pvt_stay.badge(worker_id,token,deadline,actor) values(wid,t,until_at,u)
    on conflict(worker_id) do update set token=excluded.token,deadline=excluded.deadline,actor=excluded.actor;
   return jsonb_build_object('token',t,'until',until_at);
  elsif a='revoke' then
   delete from pvt_stay.badge where worker_id=wid;
   return jsonb_build_object('ok',true);
  end if;
 end if;
 bid:=(j->>'bed')::uuid;
 if a='checkout' then
  stamp:=(j->>'version')::timestamptz;
  if stamp is null or stamp is distinct from w.updated_at then raise exception 'Hồ sơ vừa thay đổi. Vui lòng tải lại.'; end if;
  place:=pvt_stay.slot(w.ktx,w.day,w.phong_so,w.giuong);
  if bid is null then
   select id into strict bid from public.beds where worker_id=wid::text;
  end if;
 end if;
 select * into b from public.beds where id=bid for update;
 if not found or public.can_access_block(b.ktx,b.day) is not true then raise exception 'Không xác minh được giường.'; end if;
 select stage into st from pvt_stay.turnover where bed_id=bid for update;
 if a='history' then
  select coalesce(jsonb_agg(e order by e.event_at desc),'[]'::jsonb) into result from (
   select event_type,event_at from pvt_stay.events where bed_id=bid
   union all select event_type,event_at from public.bed_history where bed_id=bid and public.can_access_block(ktx,day)
   order by event_at desc limit 25) e;
  return result;
 elsif a='inspect' then
  if j->>'event' not in ('absent','mismatch','vacant','unknown','damage') or j->>'event' is null then raise exception 'Loại kiểm kê không hợp lệ.'; end if;
  insert into pvt_stay.events(bed_id,event_type,actor) values(bid,j->>'event',u);
  return jsonb_build_object('ok',true);
 elsif a='checkout' then
  if b.worker_id is distinct from wid::text or b.status<>'occupied' or st is not null or nullif(trim(w.giuong),'') is null
   or place is null or pvt_stay.slot(b.ktx,b.day,b.phong_so,b.giuong) is distinct from place then raise exception 'Vị trí đã thay đổi.'; end if;
  select count(*) into n from public.beds h where h.worker_id=wid::text or pvt_stay.slot(h.ktx,h.day,h.phong_so,h.giuong)=place;
  if n<>1 or exists(select 1 from public.workers h where h.id<>wid and coalesce(h.ngay_ra_ktx,'')='' and pvt_stay.slot(h.ktx,h.day,h.phong_so,h.giuong)=place)
    then raise exception 'Cần đối soát vị trí trùng.';end if;
  rid:=(j->>'registration')::uuid;
  if rid is not null then
   select * into strict r from public.worker_registrations where id=rid for update;
   if r.status is distinct from 'pending' or coalesce(r.ghi_chu,'') not like '[CHECKOUT]%'
    or (nullif(r.worker_id,'') is not null and r.worker_id<>wid::text)
    or (nullif(r.worker_id,'') is null and not (coalesce(nullif(trim(r.so_cccd),'')=trim(w.cccd),false) or coalesce(nullif(trim(r.ma_nv),'')=trim(w.ma_nv),false)))
    or lower(trim(r.ho_va_ten)) is distinct from lower(trim(w.ho_va_ten))
    or pvt_stay.slot(r.ktx,r.day,r.phong_so,w.giuong) is distinct from place
    or (nullif(trim(r.giuong),'') is not null and pvt_stay.slot(r.ktx,r.day,r.phong_so,r.giuong) is distinct from place)
    then raise exception 'Đơn không khớp người hoặc giường.';end if;
   if (nullif(trim(r.so_cccd),'') is not null and trim(r.so_cccd) is distinct from trim(w.cccd) and trim(r.so_cccd) is distinct from trim(w.ma_nv))
   or (nullif(trim(r.ma_nv),'') is not null and trim(r.ma_nv) is distinct from trim(w.ma_nv) and trim(r.ma_nv) is distinct from trim(w.cccd)) then raise exception 'Mã trên đơn không khớp.';end if;
   update public.worker_registrations set status='approved',reviewed_by=u,reviewed_at=now() where id=rid;
  end if;
  result:=public.delete_workers_atomic(array[wid],u::text);
  if (result->>'ok') is distinct from 'true' or result->'deleted_ids' is distinct from jsonb_build_array(wid)
    or not exists(select from public.beds where id=bid and status='empty' and worker_id is null)
    or exists(select from public.workers where id=wid) then raise exception 'Chưa trả đúng giường. Đã hủy giao dịch.';end if;
  insert into pvt_stay.events(bed_id,event_type,actor)values(bid,'checkout',u);
  if j->>'handover'='true' then
    update public.beds set status='maintenance',updated_at=now() where id=bid;
    insert into pvt_stay.turnover(bed_id,stage,actor)values(bid,'handover',u);
    insert into pvt_stay.events(bed_id,event_type,actor)values(bid,'handover',u);
  end if;
  return jsonb_build_object('ok',true,'status','approved','deleted_worker_ids',jsonb_build_array(wid),'released_bed_ids',jsonb_build_array(bid));
 elsif a='stage' then
  dest:=j->>'to';
  if st is null or st is distinct from j->>'from' or b.worker_id is not null or b.status<>'maintenance'
    or dest is null or not ((st='handover' and dest in ('cleaning','repair','ready')) or (st='cleaning' and dest in ('repair','ready')) or (st='repair' and dest='cleaning'))
    then raise exception 'Trạng thái đã thay đổi. Kiểm tra lại.';end if;
  if dest='ready' then
   delete from pvt_stay.turnover where bed_id=bid;
   update public.beds set status='empty',updated_at=now() where id=bid;
  else
   update pvt_stay.turnover set stage=dest,changed_at=now(),actor=u where bed_id=bid;
  end if;
  insert into pvt_stay.events(bed_id,event_type,actor)values(bid,dest,u);
  return jsonb_build_object('ok',true);
 else raise exception 'Thao tác không hợp lệ.';
 end if;
end
$$;
create function pvt_stay.protect_turnover() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from pvt_stay.turnover where bed_id=old.id)
  and (new.status is distinct from 'maintenance' or new.worker_id is not null or (old.ktx,old.day,old.phong_so,old.giuong) is distinct from (new.ktx,new.day,new.phong_so,new.giuong))
 then raise exception 'Hoàn thành bàn giao giường trước khi thay đổi.'; end if;
 return new;
end $$;
create trigger zzz_pvt_turnover before update on public.beds for each row when(old.status='maintenance') execute function pvt_stay.protect_turnover();

create function pvt_stay.assign(plan jsonb,hold_id uuid,hold_version timestamptz) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
 p jsonb; w public.workers%rowtype; b public.beds%rowtype; h public.bed_reservations%rowtype;
 place text; result jsonb; targets uuid[]:='{}'; people uuid[]:='{}'; i int; u uuid:=auth.uid();
begin
 if u is null or public.is_internal_staff_user() is not true or not exists(select 1 from public.profiles where id=u and role in ('super_admin','admin','staff'))
 or jsonb_typeof(plan) is distinct from 'array' or jsonb_array_length(plan) not between 1 and 2000
 or (hold_id is not null and jsonb_array_length(plan)<>1) then raise exception 'Không thể xếp danh sách này.';end if;
 perform pg_advisory_xact_lock_shared(392761,42);
 lock table public.room_locks in share mode nowait;
 lock table public.bed_reservations in share row exclusive mode nowait;
 for p in select value from jsonb_array_elements(plan) order by value->>'worker_id' loop
  select * into strict w from public.workers where id=(p->>'worker_id')::uuid for update;
  if w.id=any(people) or public.can_access_block(w.ktx,w.day) is not true or coalesce(w.ngay_ra_ktx,'')<>'' or w.deleted_at is not null then raise exception 'Hồ sơ không hợp lệ hoặc ngoài phạm vi.';end if;
  if p?'version' and (p->>'version')::timestamptz is distinct from w.updated_at then raise exception 'Hồ sơ vừa thay đổi.';end if;
  if (p->>'unassigned')='true' and (nullif(trim(w.giuong),'') is not null or exists(select 1 from public.beds where worker_id=w.id::text)) then raise exception 'Người này vừa được xếp ở.';end if;
  place:=pvt_stay.slot(p->>'ktx',p->>'day',p->>'phong_so',p->>'giuong');
  select * into strict b from public.beds z where z.ktx=p->>'ktx' and z.day=p->>'day' and pvt_stay.slot(z.ktx,z.day,z.phong_so,z.giuong)=place for update;
  if b.id=any(targets) or public.can_access_block(b.ktx,b.day) is not true or b.status is distinct from 'empty' or b.worker_id is not null
   or nullif(trim(b.ma_nv),'') is not null or nullif(trim(b.ho_va_ten),'') is not null
   or exists(select 1 from public.beds z where z.id<>b.id and public._norm_ktx_compact(z.ktx)=public._norm_ktx_compact(b.ktx) and public._norm_day_key(z.day)=public._norm_day_key(b.day) and pvt_stay.slot(z.ktx,z.day,z.phong_so,z.giuong)=place)
   or exists(select 1 from public.workers z where z.id<>w.id and coalesce(z.ngay_ra_ktx,'')='' and pvt_stay.slot(z.ktx,z.day,z.phong_so,z.giuong)=place)
   or exists(select 1 from public.beds z where z.worker_id is distinct from w.id::text and z.worker_id is not null and pvt_stay.slot(z.ktx,z.day,z.phong_so,z.giuong)=pvt_stay.slot(w.ktx,w.day,w.phong_so,w.giuong))
   or exists(select 1 from public.room_locks l where l.locked and pvt_stay.slot(l.ktx,l.day,l.phong_so,b.giuong)=place)
   or not exists(select from public.ktx_zones k,lateral unnest(array[k.name]||k.aliases) z where k.status='active' and ktx_internal.zone_key(z)=ktx_internal.zone_key(b.ktx))
  then raise exception 'Giường chưa sẵn sàng hoặc khu, phòng đang khóa.';end if;
  if exists(select 1 from public.bed_reservations x where x.status='active' and pvt_stay.slot(x.ktx,x.day,x.phong_so,x.giuong)=place and x.id is distinct from hold_id) then raise exception 'Giường đang giữ chỗ.';end if;
  if hold_id is not null then
   select * into strict h from public.bed_reservations where id=hold_id and status='active' and updated_at=hold_version for update;
   if pvt_stay.slot(h.ktx,h.day,h.phong_so,h.giuong) is distinct from place then raise exception 'Lượt giữ chỗ đã thay đổi.';end if;
   update public.bed_reservations set status='fulfilled',fulfilled_worker_id=w.id::text,updated_at=now() where id=h.id;
  end if;
  targets:=array_append(targets,b.id);people:=array_append(people,w.id);
 end loop;
 result:=public.batch_assign_workers_atomic(plan);
 if result->>'ok' is distinct from 'true' or (result->>'assigned_count')::int is distinct from cardinality(targets) then raise exception 'Xếp không đủ người. Đã hủy giao dịch.';end if;
 for i in 1..cardinality(targets) loop
  if not exists(select 1 from public.beds z join public.workers x on x.id::text=z.worker_id where z.id=targets[i] and x.id=people[i] and z.status='occupied' and pvt_stay.slot(x.ktx,x.day,x.phong_so,x.giuong)=pvt_stay.slot(z.ktx,z.day,z.phong_so,z.giuong))
   or exists(select from public.beds z where z.id<>targets[i] and z.worker_id=people[i]::text) then raise exception 'Vị trí không khớp. Đã hủy giao dịch.';end if;
  insert into pvt_stay.events(bed_id,event_type,actor) values(targets[i],'assigned',u);
 end loop;
 return result;
end $$;
create function public.pvt_stay_action(a text,j jsonb) returns jsonb language sql security invoker set search_path='' as $$select pvt_stay.action(a,j)$$;
create function public.pvt_stay_assign(plan jsonb,hold_id uuid,hold_version timestamptz) returns jsonb language sql security invoker set search_path='' as $$select pvt_stay.assign(plan,hold_id,hold_version)$$;
revoke all on all functions in schema pvt_stay from public,anon,authenticated;
revoke all on function public.pvt_stay_action(text,jsonb), public.pvt_stay_assign(jsonb,uuid,timestamptz) from public,anon,authenticated;
grant usage on schema pvt_stay to authenticated;
grant execute on function pvt_stay.action(text,jsonb),pvt_stay.assign(jsonb,uuid,timestamptz),public.pvt_stay_action(text,jsonb),public.pvt_stay_assign(jsonb,uuid,timestamptz) to authenticated;
notify pgrst, 'reload schema';
