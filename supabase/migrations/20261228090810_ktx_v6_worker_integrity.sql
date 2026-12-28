set local lock_timeout = '2s';
set local statement_timeout = '15s';

create unique index ktx_v6_active_employee on public.workers (lower(btrim(ma_nv)))
where deleted_at is null and coalesce(btrim(ngay_ra_ktx),'')=''
and lower(btrim(ma_nv)) not in ('','-','chờ mã','n/a','chưa có');

create index ktx_v6_worker_slot on public.workers (public._norm_ktx_compact(ktx),public._norm_day_key(day),
  lower(public._canonical_room(phong_so)),lower(public._canonical_bed(giuong)))
where deleted_at is null and coalesce(btrim(ngay_ra_ktx),'')='';

create function ktx_internal.v6_worker_guard() returns trigger
language plpgsql security definer set search_path='' as $guard$
declare
  arrival date;
  departure date;
  today_vn date := (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date;
  w public.workers%rowtype;
begin
  if new.deleted_at is not null then return null; end if;
  if tg_op='INSERT' or coalesce(btrim(new.ngay_vao_ktx),'') <> coalesce(btrim(old.ngay_vao_ktx),'')
    or coalesce(btrim(new.ngay_ra_ktx),'') <> coalesce(btrim(old.ngay_ra_ktx),'') or old.deleted_at is not null then
    arrival := public.parse_vn_date(new.ngay_vao_ktx);
    if (tg_op='INSERT' or coalesce(btrim(new.ngay_vao_ktx),'') <> coalesce(btrim(old.ngay_vao_ktx),'')
       or old.deleted_at is not null or coalesce(btrim(new.ngay_ra_ktx),'')='')
       and (arrival is null or arrival > today_vn) then
      raise exception 'Cần ngày vào KTX hợp lệ, không sau hôm nay.' using errcode='23514';
    end if;
    if coalesce(btrim(new.ngay_ra_ktx),'')<>'' then
      departure := public.parse_vn_date(new.ngay_ra_ktx);
      if departure is null or departure > today_vn or departure < arrival then
        raise exception 'Ngày rời KTX không hợp lệ.' using errcode='23514';
      end if;
    end if;
  end if;
  if tg_op='UPDATE' and (new.ktx,new.day,new.phong_so,new.giuong,new.ngay_ra_ktx,new.deleted_at)
    is not distinct from (old.ktx,old.day,old.phong_so,old.giuong,old.ngay_ra_ktx,old.deleted_at) then
    return null;
  end if;
  -- Read the final allocation after all updates in a swap or bulk operation.
  select * into w from public.workers where id=new.id;
  if not found or w.deleted_at is not null or coalesce(btrim(w.ngay_ra_ktx),'')<>'' then return null; end if;
  if coalesce(btrim(w.giuong),'')='' then
    if exists(select 1 from public.beds b where b.worker_id=w.id::text and b.status='occupied') then
      raise exception 'Hồ sơ chưa nhả giường cũ.' using errcode='23514';
    end if;
    return null;
  end if;
  if coalesce(btrim(w.ktx),'')='' or coalesce(btrim(w.day),'')='' or coalesce(btrim(w.phong_so),'')=''
    or not exists(select 1 from public.beds b where b.worker_id=w.id::text and b.status='occupied'
      and public._norm_ktx_compact(b.ktx)=public._norm_ktx_compact(w.ktx)
      and public._norm_day_key(b.day)=public._norm_day_key(w.day)
      and lower(public._canonical_room(b.phong_so))=lower(public._canonical_room(w.phong_so))
      and lower(public._canonical_bed(b.giuong))=lower(public._canonical_bed(w.giuong)))
    or exists(select 1 from public.workers x where x.id<>w.id and x.deleted_at is null
      and coalesce(btrim(x.ngay_ra_ktx),'')=''
      and public._norm_ktx_compact(x.ktx)=public._norm_ktx_compact(w.ktx)
      and public._norm_day_key(x.day)=public._norm_day_key(w.day)
      and lower(public._canonical_room(x.phong_so))=lower(public._canonical_room(w.phong_so))
      and lower(public._canonical_bed(x.giuong))=lower(public._canonical_bed(w.giuong))) then
    raise exception 'Giường đã có người hoặc chưa đồng bộ. Vui lòng tải lại.' using errcode='23514';
  end if;
  return null;
end;
$guard$;
revoke all on function ktx_internal.v6_worker_guard() from public,anon,authenticated;
create constraint trigger ktx_v6_worker_guard after insert or update on public.workers
deferrable initially deferred for each row execute function ktx_internal.v6_worker_guard();
