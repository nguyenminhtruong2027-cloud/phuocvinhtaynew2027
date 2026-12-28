SET LOCAL lock_timeout='3s';
DO $check$
BEGIN
IF to_regnamespace('ktx_v5') IS NOT NULL OR EXISTS(SELECT FROM public.profiles WHERE role NOT IN ('super_admin','staff')) OR NOT EXISTS(SELECT FROM public.profiles WHERE role='super_admin') THEN RAISE EXCEPTION 'Unexpected account state'; END IF;
IF EXISTS(SELECT FROM (VALUES ('_run_housekeeping_internal','5a3393fe0979186f596871bf2735cd3b'),
('approve_checkout_request_atomic','11ebe0a1ef2c4c00c1476b3f8bbadc4d'),
('approve_workflow_proposal_atomic','d898f9e58acc1aa76976c5d7e3474a37'),
('bulk_update_addresses_atomic','445540bfc1f3913be73d5138f3766697'),
('can_access_block','3dcca9603da11003ac314af306cd5448'),
('delete_empty_ktx_zone_atomic','d1a314d909ee043c942003ee1baa4a66'),
('delete_workers_atomic','a2b93aa080a3a07da3b7efebb8d83e00'),
('get_all_profiles','816419c2a1a931722c3b73492bd7a1fc'),
('get_dashboard_bootstrap','cb2a3fe6b5e975c0a5704e15631c19a8'),
('get_database_storage_telemetry','7fcc58733cd1b2ecc25fa3cbde5c8adf'),
('get_deleted_registration_tombstones','5656381e84a2232188df6fe71d7a6661'),
('get_deleted_worker_tombstones','972e928de266f1a7489ae5e68c73de84'),
('get_dormitory_kpi_summary','7c272610803e8ccec4209729103d960d'),
('get_multi_zone_analytics_summary','f59796e65fb1daa3b2bc3f44f57e8fac'),
('guard_profile_privilege_escalation','b60a7fbb98cb7a0635fa97256bcbf56b'),
('guard_profiles_hierarchy','ef4c2fc220da28717bcba548add83eb8'),
('handle_new_user','871f7d0dd74878ceaa77a84ac6f3283b'),
('has_capability','bd0228717f0b8d6732115b45cbd9630f'),
('is_internal_staff_user','123b4df57abbf581bd01a74222ccf9dd'),
('ktx_depart_atomic','3c323a7683476e4125654a83701d9c5c'),
('lookup_worker_qr','8f0b55b88bba8844839f1cc256d6d4a7'),
('merge_ktx_zones_atomic','664506ed1128e9f3b919e9657cf4219d'),
('normalize_all_data_canonical','1cf0b848c652c686dfb5ec5ff9b2db97'),
('purge_reentry_history_atomic','a844dd4e36480814194263579e9f4e94'),
('rename_ktx_zone_atomic','87e8ddea87789a1ab33290b917b861fc'),
('repair_database_bed_sync','bf3dbc189d4170b3884a07e861d1a9c1'),
('run_database_health_audit','f75ca7626c7b033975420515950737f6'),
('run_database_housekeeping','9fd6feca2f45162dfd59008a0baf5494'),
('run_database_retention_cleanup','d7033babede4d661be0e3c23130e31f7'),
('save_system_setting_versioned','abab9f18a3a44f28f0c0bfc71883379c'),
('save_worker_atomic','0aff558f34dec56139497c94b79d8b9b'),
('seed_beds_from_facilities','9a05f5b1fb30458f216fefd4094f81c4'),
('verify_worker_deletion_integrity','fcd7ec706231a59f7fe889dc5cc87294')) v(n,h) WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=v.n AND md5(pg_get_functiondef(p.oid))=v.h)) THEN RAISE EXCEPTION 'Function definition changed'; END IF;
END;$check$;

ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check,
 ADD CONSTRAINT profiles_role_check CHECK (role in ('super_admin','admin','staff','coordinator','medical'));
CREATE OR REPLACE FUNCTION public.is_internal_staff_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'staff','coordinator')
  );
$function$
;
CREATE OR REPLACE FUNCTION public.has_capability(p_capability text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role TEXT;
  v_perms JSONB;
  v_override TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT role, COALESCE(permissions, '{}'::jsonb)
  INTO v_role, v_perms
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_role IS NULL OR v_role='medical' THEN
    RETURN FALSE;
  END IF;

  -- Siêu quản trị luôn có toàn bộ quyền
  IF v_role = 'super_admin' THEN
    RETURN TRUE;
  END IF;

  -- Ưu tiên cấu hình ghi đè chi tiết theo từng tài khoản
  IF v_perms ? p_capability THEN
    v_override := v_perms ->> p_capability;
    IF v_override = 'true' THEN
      RETURN TRUE;
    ELSIF v_override = 'false' THEN
      RETURN FALSE;
    END IF;
  END IF;

  -- Quyền mặc định theo vai trò gốc (khớp chính xác 12 mã quyền trên giao diện)
  IF v_role = 'admin' THEN
    RETURN p_capability IN (
      'workers_write',
      'workers_bulk_ops',
      'rooms_assign',
      'qr_approve',
      'tam_tru_export',
      'maintenance_operate',
      'security_discipline',
      'blacklist_manage',
      'proposals_approve',
      'reports_export',
      'audit_view',
      'accounts_manage'
    );
  ELSIF v_role='coordinator' THEN
    RETURN p_capability IN ('workers_write','workers_bulk_ops','rooms_assign','qr_approve','tam_tru_export','maintenance_operate','security_discipline','proposals_approve','reports_export','accounts_manage','blacklist_manage');
  ELSIF v_role = 'staff' THEN
    RETURN p_capability IN ('maintenance_operate',
      'workers_write',
      'rooms_assign',
      'qr_approve',
      'tam_tru_export',
      'security_discipline',
      'reports_export'
    );
  END IF;

  RETURN FALSE;
END;
$function$
;
CREATE SCHEMA ktx_v5;
CREATE OR REPLACE FUNCTION ktx_v5.in_scope(p_ktx text, p_day text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role TEXT;
  v_blocks TEXT[];
  v_entry TEXT;
  v_entry_ktx TEXT;
  v_entry_day TEXT;
  v_entry_ktx_norm TEXT;
  v_entry_day_norm TEXT;
  v_target_ktx_norm TEXT := public._norm_ktx_compact(p_ktx);
  v_target_day_norm TEXT := public._norm_day_key(p_day);
  v_sep_pos INTEGER;
  v_sep_len INTEGER;
BEGIN
  SELECT role, assigned_blocks
    INTO v_role, v_blocks
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_role IS NULL THEN
    RETURN FALSE;
  END IF;

  IF v_role = 'super_admin' THEN
    RETURN TRUE;
  END IF;

  IF coalesce(v_target_day_norm,'')='' OR coalesce(v_target_ktx_norm,'')='' THEN RETURN FALSE; END IF;
  IF v_blocks IS NULL OR array_length(v_blocks, 1) IS NULL THEN
    RETURN FALSE;
  END IF;

  FOREACH v_entry IN ARRAY v_blocks LOOP
    v_entry := TRIM(COALESCE(v_entry, ''));
    IF v_entry = '' THEN
      CONTINUE;
    END IF;

    -- Prioritize safe delimiter '||' if present; otherwise fallback to ' - '
    v_sep_pos := position('||' IN v_entry);
    IF v_sep_pos > 0 THEN
      v_sep_len := 2;
    ELSE
      v_sep_pos := position(' - ' IN v_entry);
      v_sep_len := 3;
    END IF;

    IF v_sep_pos > 0 THEN
      v_entry_ktx := TRIM(substring(v_entry FROM 1 FOR v_sep_pos - 1));
      v_entry_day := TRIM(substring(v_entry FROM v_sep_pos + v_sep_len));
      v_entry_ktx_norm := public._norm_ktx_compact(v_entry_ktx);
      v_entry_day_norm := public._norm_day_key(v_entry_day);

      IF LOWER(v_entry_day) IN ('*', 'toàn khu', 'toan khu', 'all') THEN
        IF v_target_ktx_norm = '' OR v_entry_ktx_norm = v_target_ktx_norm THEN
          RETURN TRUE;
        END IF;
      ELSIF (v_target_ktx_norm = '' OR v_entry_ktx_norm = v_target_ktx_norm)
        AND (v_target_day_norm = '' OR v_entry_day_norm = v_target_day_norm) THEN
        RETURN TRUE;
      END IF;
    ELSE
      IF v_target_day_norm <> '' AND public._norm_day_key(v_entry) = v_target_day_norm THEN
        RETURN TRUE;
      END IF;
    END IF;
  END LOOP;

  RETURN FALSE;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.can_access_block(p_ktx text,p_day text) returns boolean language sql stable security definer set search_path=pg_catalog as $$select public.is_internal_staff_user() and ktx_v5.in_scope(p_ktx,p_day)$$;
CREATE FUNCTION public.v5_technical(zone_name text,block_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT public.is_super_admin_user() OR (
 public.has_capability('maintenance_operate') AND
 public.is_internal_staff_user() AND nullif(trim(zone_name),'') IS NOT NULL
 AND nullif(trim(block_name),'') IS NOT NULL AND public.can_access_block(zone_name,block_name))
$body$;
REVOKE ALL ON FUNCTION public.v5_technical(text,text) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.v5_technical(text,text) TO authenticated;
ALTER POLICY maintenance_tickets_insert_policy ON public.maintenance_tickets WITH CHECK(public.v5_technical(ktx,day));
ALTER POLICY maintenance_tickets_update_policy ON public.maintenance_tickets
 USING(public.v5_technical(ktx,day)) WITH CHECK(public.v5_technical(ktx,day));
ALTER POLICY maintenance_tickets_select_policy ON public.maintenance_tickets
 USING(public.v5_technical(ktx,day) OR (public.is_internal_staff_user() AND public.can_access_block(ktx,day)));
ALTER POLICY maintenance_tickets_delete_policy ON public.maintenance_tickets USING(false);
ALTER POLICY preventive_maint_write ON public.preventive_maintenance_schedules
 USING(public.v5_technical(ktx,day)) WITH CHECK(public.v5_technical(ktx,day));
ALTER POLICY preventive_maint_select ON public.preventive_maintenance_schedules USING(public.v5_technical(ktx,day));
CREATE POLICY v5_no_delete_schedule ON public.preventive_maintenance_schedules AS RESTRICTIVE FOR DELETE TO authenticated USING(false);
CREATE POLICY v5_hide_beds_medical ON public.beds AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.is_internal_staff_user());
REVOKE ALL ON SCHEMA ktx_v5 FROM public,anon,authenticated;
CREATE TABLE ktx_v5.visits(
 id bigint generated always as identity primary key,worker uuid not null,zone text not null,block text not null,
 actor uuid not null,at timestamptz not null default now(),state text not null check(state in ('Tiếp nhận','Theo dõi','Nghỉ đã xác nhận','Chuyển viện','Kết thúc')),
 note text not null check(length(trim(note)) between 1 and 2000),followup date);
CREATE INDEX visits_recent ON ktx_v5.visits(worker,at DESC);
CREATE TABLE ktx_v5.inventory(zone text not null,lot text not null check(length(lot) between 1 and 50),
 item text not null check(length(item) between 1 and 80),qty integer not null check(qty>=0),expiry date not null,primary key(zone,lot));
CREATE TABLE ktx_v5.journal(id bigint generated always as identity primary key,actor uuid not null,at timestamptz not null default now(),action text not null,worker uuid,zone text,lot text,delta integer);
ALTER TABLE ktx_v5.visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE ktx_v5.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE ktx_v5.journal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ktx_v5 FROM public,anon,authenticated;
CREATE FUNCTION public.ktx_medical_v5(action text,payload jsonb) returns jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE uid uuid:=auth.uid(); p record; v_zone text; v_lot text; v_item text; n integer; exp date;
 today date:=(now() at time zone 'Asia/Ho_Chi_Minh')::date; result jsonb;
BEGIN
 -- One explicit zone per medical account. No unscoped permissions.
 SELECT min(trim(split_part(b,'||',1))) INTO v_zone FROM public.profiles a CROSS JOIN LATERAL unnest(a.assigned_blocks) raw_block CROSS JOIN LATERAL (SELECT CASE WHEN position('||' in raw_block)>0 THEN raw_block ELSE regexp_replace(raw_block,' - ','||') END AS b) scope
 WHERE a.id=uid AND a.role='medical'
 HAVING count(distinct trim(split_part(b,'||',1)))=1 AND bool_and(position('||' in b)>1 AND trim(split_part(b,'||',2))<>'');
 IF nullif(v_zone,'') IS NULL THEN RAISE EXCEPTION 'Forbidden'; END IF;
 IF action in ('lookup','visit') THEN
 SELECT w.id,w.ho_va_ten,w.ktx,w.day INTO STRICT p FROM public.workers w
 WHERE w.ktx=v_zone AND w.deleted_at IS NULL AND ktx_v5.in_scope(w.ktx,w.day) AND coalesce(trim(w.ngay_ra_ktx),'')=''
 AND CASE WHEN action='lookup' THEN trim(w.ma_nv)=nullif(trim(payload->>'code'),'') ELSE w.id=(payload->>'worker')::uuid END FOR SHARE;
 IF action='visit' THEN
 INSERT INTO ktx_v5.visits(worker,zone,block,actor,state,note,followup)
 VALUES(p.id,p.ktx,p.day,uid,payload->>'state',payload->>'note',nullif(payload->>'followup','')::date);
 END IF;
 INSERT INTO ktx_v5.journal(actor,action,worker,zone) VALUES(uid,action,p.id,p.ktx);
 SELECT jsonb_build_object('id',p.id,'name',p.ho_va_ten,'location',p.ktx||' · '||p.day,'visits',
 coalesce(jsonb_agg(v order by v.at desc),'[]'::jsonb)) INTO result FROM
 (select at,state,note,followup from ktx_v5.visits where worker=p.id and zone=v_zone and ktx_v5.in_scope(zone,block) order by at desc,id desc limit 20) v;
 ELSIF action in ('inventory','move') THEN
 IF action='move' THEN
 v_lot:=upper(trim(payload->>'lot'));v_item:=trim(payload->>'item');exp:=(payload->>'expiry')::date;n:=(payload->>'qty')::integer;
 IF n IS NULL OR n NOT BETWEEN 1 AND 100000 OR exp IS NULL OR exp<today THEN RAISE EXCEPTION 'Invalid batch';END IF;
 IF payload->>'direction'='in' THEN
 INSERT INTO ktx_v5.inventory AS i VALUES(v_zone,v_lot,v_item,n,exp)
 ON CONFLICT(zone,lot) DO UPDATE SET qty=i.qty+excluded.qty WHERE i.item=excluded.item AND i.expiry=excluded.expiry;
 IF NOT FOUND THEN RAISE EXCEPTION 'Batch conflict';END IF;
 ELSIF payload->>'direction'='out' THEN
 n:=-n;UPDATE ktx_v5.inventory SET qty=qty+n WHERE zone=v_zone AND lot=v_lot AND item=v_item AND expiry=exp AND qty>=-n;
 IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient inventory';END IF;
 ELSE RAISE EXCEPTION 'Invalid movement'; END IF;
 INSERT INTO ktx_v5.journal(actor,action,zone,lot,delta) VALUES(uid,action,v_zone,v_lot,n);
 END IF;
 SELECT coalesce(jsonb_agg(i order by expiry,lot),'[]'::jsonb) INTO result FROM ktx_v5.inventory i WHERE zone=v_zone;
 ELSE RAISE EXCEPTION 'Invalid operation'; END IF;
 RETURN result;
END;$body$;
REVOKE ALL ON FUNCTION public.ktx_medical_v5(text,jsonb) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.ktx_medical_v5(text,jsonb) TO authenticated;
CREATE FUNCTION ktx_v5.manages(parent_role text,child_role text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT coalesce(CASE parent_role WHEN 'super_admin' THEN child_role IN ('admin','coordinator','staff','medical')
 WHEN 'admin' THEN child_role IN ('coordinator','staff','medical') WHEN 'coordinator' THEN child_role IN ('staff','medical') ELSE false END,false)
$$;
CREATE FUNCTION ktx_v5.contains_blocks(parent_blocks text[],child_blocks text[]) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 WITH children AS (SELECT string_to_array(lower(trim(replace(v,' - ','||'))),'||') c FROM unnest(child_blocks) v),
 parents AS (SELECT string_to_array(lower(trim(replace(v,' - ','||'))),'||') p FROM unnest(parent_blocks) v)
 SELECT coalesce(cardinality(child_blocks),0)>0 AND NOT EXISTS(
 SELECT FROM children WHERE NOT EXISTS(SELECT FROM parents WHERE cardinality(c)=2 AND cardinality(p)=2
 AND trim(c[1])<>'' AND trim(c[2])<>'' AND trim(p[1])=trim(c[1])
 AND (trim(p[2])=trim(c[2]) OR trim(p[2]) IN ('*','toàn khu','all'))))
$$;
CREATE FUNCTION public.ktx_v5_check_account(target uuid,new_role text,blocks text[],caps jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE me public.profiles; other public.profiles; k text; v jsonb;
BEGIN
 SELECT * INTO me FROM public.profiles WHERE id=auth.uid();
 IF NOT FOUND OR me.role NOT IN ('super_admin','admin','coordinator') OR NOT public.has_capability('accounts_manage') OR target=me.id THEN RETURN false; END IF;
 IF target IS NOT NULL THEN
 SELECT * INTO other FROM public.profiles WHERE id=target;
 IF NOT FOUND OR NOT ktx_v5.manages(me.role,other.role) OR (me.role<>'super_admin' AND NOT ktx_v5.contains_blocks(me.assigned_blocks,other.assigned_blocks)) THEN RETURN false;END IF;
 IF new_role IS NULL THEN RETURN true;END IF;
 END IF;
 IF NOT ktx_v5.manages(me.role,new_role) OR NOT ktx_v5.contains_blocks(blocks,blocks)
 OR (me.role<>'super_admin' AND NOT ktx_v5.contains_blocks(me.assigned_blocks,blocks)) OR jsonb_typeof(caps) IS DISTINCT FROM 'object' THEN RETURN false;END IF;
 IF new_role='medical' AND (caps<>'{}' OR (select count(distinct split_part(replace(b,' - ','||'),'||',1)) from unnest(blocks)b)<>1) THEN RETURN false;END IF;
 IF new_role<>'medical' THEN
 FOREACH k IN ARRAY ARRAY['workers_write','rooms_assign','qr_approve','tam_tru_export','maintenance_operate','security_discipline','reports_export','workers_bulk_ops','blacklist_manage','proposals_approve','accounts_manage','audit_view'] LOOP
 IF coalesce((caps->>k)::boolean,case when k='audit_view' then new_role='admin' when k in ('workers_bulk_ops','blacklist_manage','proposals_approve','accounts_manage') then new_role in ('admin','coordinator') else true end) AND NOT public.has_capability(k) THEN RETURN false;END IF;
 END LOOP;END IF;
 FOR k,v IN SELECT * FROM jsonb_each(caps) LOOP
 IF jsonb_typeof(v)<>'boolean' OR k NOT IN ('workers_write','workers_bulk_ops','rooms_assign','qr_approve','tam_tru_export','maintenance_operate','security_discipline','blacklist_manage','proposals_approve','reports_export','audit_view','accounts_manage')
 OR (v='true' AND (NOT public.has_capability(k) OR (k='accounts_manage' AND new_role NOT IN ('admin','coordinator')) OR (k='audit_view' AND new_role<>'admin'))) THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END;$$;
CREATE FUNCTION public.ktx_v5_accounts() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'email',p.email,'role',p.role,'full_name',p.full_name,'created_at',p.created_at,
 'assigned_blocks',p.assigned_blocks,'permissions',p.permissions,'locked',coalesce(u.banned_until>now(),false)) order by p.full_name),'[]')
 FROM public.profiles p JOIN auth.users u ON u.id=p.id WHERE p.id=auth.uid() OR public.ktx_v5_check_account(p.id,null,null,null)
$$;
CREATE FUNCTION public.ktx_v5_events() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(e),'[]') FROM (SELECT a.timestamp AS at,p.full_name AS actor,a.action FROM public.audit_logs a
 JOIN public.profiles p ON p.id::text=a.actor_id::text WHERE public.ktx_v5_check_account(p.id,null,null,null) ORDER BY a.timestamp DESC LIMIT 100)e
$$;
CREATE FUNCTION public.ktx_v5_edit_account(target uuid,new_role text,blocks text[],display_name text,caps jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM id FROM public.profiles WHERE id IN (target,auth.uid()) ORDER BY id FOR UPDATE;
 IF target IS NULL OR new_role IS NULL OR coalesce(length(trim(display_name)),0) NOT BETWEEN 1 AND 150 OR NOT public.ktx_v5_check_account(target,new_role,blocks,caps) THEN RAISE EXCEPTION 'Không đủ quyền quản lý tài khoản'; END IF;
 UPDATE public.profiles SET full_name=trim(display_name),role=new_role,assigned_blocks=blocks,permissions=caps WHERE id=target;
END;$$;
REVOKE ALL ON FUNCTION public.ktx_v5_check_account(uuid,text,text[],jsonb),public.ktx_v5_accounts(),public.ktx_v5_events(),public.ktx_v5_edit_account(uuid,text,text[],text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ktx_v5_check_account(uuid,text,text[],jsonb),public.ktx_v5_accounts(),public.ktx_v5_events(),public.ktx_v5_edit_account(uuid,text,text[],text,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.guard_profiles_hierarchy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_caller_role TEXT;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_uid IS NULL OR v_jwt_role = 'service_role' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT p.role INTO v_caller_role
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF TG_OP = 'INSERT' THEN
    IF v_uid = NEW.id AND NEW.role <> 'staff' THEN
      RAISE EXCEPTION 'Không được phép tự nâng quyền khi khởi tạo hồ sơ.';
    END IF;
    IF v_caller_role = 'admin' AND NEW.role <> 'staff' THEN
      RAISE EXCEPTION 'Chỉ Quản trị tối cao (Super Admin) mới có quyền tạo tài khoản Admin.';
    END IF;
    IF COALESCE(v_caller_role, 'staff') = 'staff' AND NEW.id <> v_uid THEN
      RAISE EXCEPTION 'Bạn không có quyền tạo hồ sơ cho người khác.';
    END IF;
    IF NEW.role = 'super_admin' THEN
      RAISE EXCEPTION 'Không thể tạo thêm tài khoản Super Admin từ giao diện.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP='UPDATE' AND v_uid<>OLD.id THEN
    IF NEW.id<>OLD.id OR NEW.email IS DISTINCT FROM OLD.email OR NOT public.ktx_v5_check_account(OLD.id,NEW.role,NEW.assigned_blocks,NEW.permissions) THEN RAISE EXCEPTION 'Ngoài phạm vi'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF v_uid = OLD.id THEN
      IF NEW.id IS DISTINCT FROM OLD.id OR NEW.email IS DISTINCT FROM OLD.email OR NEW.role IS DISTINCT FROM OLD.role OR NEW.permissions IS DISTINCT FROM OLD.permissions OR NEW.assigned_blocks IS DISTINCT FROM OLD.assigned_blocks THEN
        RAISE EXCEPTION 'Không thể tự thay đổi vai trò của chính mình.';
      END IF;
      RETURN NEW;
    END IF;

    IF OLD.role = 'super_admin' THEN
      RAISE EXCEPTION 'Tài khoản Quản trị tối cao (Super Admin) được bảo vệ tuyệt đối.';
    END IF;

    IF v_caller_role = 'admin' THEN
      IF OLD.role <> 'staff' OR NEW.role <> 'staff' THEN
        RAISE EXCEPTION 'Chỉ Quản trị tối cao (Super Admin) mới có quyền quản lý tài khoản Admin.';
      END IF;
    ELSIF v_caller_role = 'super_admin' THEN
      IF NEW.role = 'super_admin' THEN
        RAISE EXCEPTION 'Không thể gán vai trò Super Admin qua giao diện chỉnh sửa.';
      END IF;
    ELSE
      RAISE EXCEPTION 'Bạn không có quyền chỉnh sửa tài khoản này.';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'super_admin' THEN
      RAISE EXCEPTION 'Không thể xóa tài khoản Quản trị tối cao (Super Admin).';
    END IF;
    IF OLD.id = v_uid THEN
      RAISE EXCEPTION 'Không thể tự xóa tài khoản đang đăng nhập.';
    END IF;
    IF v_caller_role = 'admin' AND OLD.role <> 'staff' THEN
      RAISE EXCEPTION 'Chỉ Quản trị tối cao (Super Admin) mới có quyền xóa tài khoản Admin.';
    END IF;
    IF COALESCE(v_caller_role, 'staff') = 'staff' THEN
      RAISE EXCEPTION 'Bạn không có quyền xóa tài khoản.';
    END IF;
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$
;
CREATE POLICY v5_profiles_read ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated USING(id=auth.uid() OR public.ktx_v5_check_account(id,null,null,null));
CREATE POLICY v5_profiles_delete ON public.profiles AS RESTRICTIVE FOR DELETE TO authenticated USING(public.is_super_admin_user());
CREATE POLICY v5_profiles_insert ON public.profiles AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(false);
CREATE POLICY v5_profiles_update ON public.profiles AS RESTRICTIVE FOR UPDATE TO authenticated USING(id=auth.uid() OR public.ktx_v5_check_account(id,null,null,null)) WITH CHECK(id=auth.uid() OR public.ktx_v5_check_account(id,role,assigned_blocks,permissions));

CREATE POLICY v5_subordinate_read ON public.profiles FOR SELECT TO authenticated USING(public.ktx_v5_check_account(id,null,null,null));
CREATE OR REPLACE FUNCTION public.get_all_profiles()
 RETURNS TABLE(id uuid, email text, full_name text, role text, assigned_blocks text[], created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Access denied: Admin role required';
  END IF;

  RETURN QUERY
    SELECT
      p.id,
      p.email,
      p.full_name,
      p.role,
      COALESCE(p.assigned_blocks, '{}'::text[]) AS assigned_blocks,
      p.created_at
    FROM public.profiles p WHERE p.id=auth.uid() OR public.ktx_v5_check_account(p.id,null,null,null)
    ORDER BY
      CASE p.role
        WHEN 'super_admin' THEN 1
        WHEN 'admin' THEN 2
        ELSE 3
      END,
      p.created_at DESC;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_dashboard_bootstrap()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_today_iso TEXT := TO_CHAR(v_today, 'YYYY-MM-DD');
  v_is_staff BOOLEAN := public.is_internal_staff_user();
  v_settings JSONB := '{}'::jsonb;
  v_profiles JSONB := '[]'::jsonb;
  v_maint_beds JSONB := '[]'::jsonb;
  v_pending_reg INTEGER := 0;
  v_pending_chk INTEGER := 0;
  v_entered_today INTEGER := 0;
  v_left_today INTEGER := 0;
  v_open_tickets INTEGER := 0;
  v_baseline_raw TEXT := NULL;
  v_baseline_date DATE := NULL;
BEGIN
  IF NOT v_is_staff OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Yêu cầu đăng nhập để tải dữ liệu khởi động.';
  END IF;

  -- 1. All system_settings in 1 shot
  IF to_regclass('public.system_settings') IS NOT NULL THEN
    SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
      INTO v_settings
    FROM public.system_settings;
  END IF;

  -- Parse optional fluctuation_baseline_date so Dashboard matches ReportDashboard 100%
  BEGIN
    IF v_settings ? 'fluctuation_baseline_date' THEN
      v_baseline_raw := COALESCE(
        v_settings->'fluctuation_baseline_date'->>'baselineDate',
        TRIM(BOTH '"' FROM (v_settings->'fluctuation_baseline_date')::text)
      );
      IF v_baseline_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
        v_baseline_date := v_baseline_raw::date;
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    v_baseline_date := NULL;
  END;

  -- 2. Lightweight staff profiles
  IF to_regclass('public.profiles') IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'full_name', COALESCE(p.full_name, ''),
      'email', COALESCE(p.email, ''),
      'role', COALESCE(p.role, 'staff'),
      'assigned_blocks', COALESCE(p.assigned_blocks, ARRAY[]::text[])
    ) ORDER BY p.full_name ASC), '[]'::jsonb)
      INTO v_profiles
    FROM public.profiles p WHERE p.id=auth.uid() OR public.ktx_v5_check_account(p.id,null,null,null);
  END IF;

  -- 3. Maintenance beds
  IF to_regclass('public.beds') IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', b.id,
      'ktx', COALESCE(b.ktx, ''),
      'day', COALESCE(b.day, ''),
      'phong_so', COALESCE(b.phong_so, ''),
      'giuong', COALESCE(b.giuong, '')
    )), '[]'::jsonb)
      INTO v_maint_beds
    FROM public.beds b
    WHERE b.status = 'maintenance' AND public.can_access_block(b.ktx,b.day);
  END IF;

  -- 4. Open maintenance tickets count
  IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_open_tickets
    FROM public.maintenance_tickets
    WHERE status IN ('open', 'in_progress');
  END IF;

  -- 5. Staff-only metrics (Pending QR + Today Fluctuation aligned with workerFluctuation.ts)
  IF v_is_staff THEN
    IF to_regclass('public.worker_registrations') IS NOT NULL THEN
      SELECT
        COUNT(*) FILTER (WHERE COALESCE(ghi_chu, '') NOT LIKE '[CHECKOUT]%')::INT,
        COUNT(*) FILTER (WHERE COALESCE(ghi_chu, '') LIKE '[CHECKOUT]%')::INT
      INTO v_pending_reg, v_pending_chk
      FROM public.worker_registrations
      WHERE status = 'pending';
    END IF;

    IF v_baseline_date IS NULL OR v_today >= v_baseline_date THEN
      -- Unified deduplicated "Vào hôm nay" across workers.created_at + worker_entry_log.entered_at
      IF to_regclass('public.workers') IS NOT NULL AND to_regclass('public.worker_entry_log') IS NOT NULL THEN
        SELECT COUNT(DISTINCT wid)::INT INTO v_entered_today
        FROM (
          SELECT w.id::text AS wid
          FROM public.workers w
          WHERE w.created_at IS NOT NULL
            AND (w.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
          UNION
          SELECT COALESCE(NULLIF(el.worker_id::text, ''), el.id::text) AS wid
          FROM public.worker_entry_log el
          WHERE el.entered_at IS NOT NULL
            AND (el.entered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
        ) entries;
      ELSIF to_regclass('public.workers') IS NOT NULL THEN
        SELECT COUNT(*)::INT INTO v_entered_today
        FROM public.workers w
        WHERE w.created_at IS NOT NULL
          AND (w.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today;
      END IF;

      IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
        SELECT COUNT(DISTINCT COALESCE(NULLIF(worker_id::text, ''), id::text))::INT
          INTO v_left_today
        FROM public.worker_deletion_log
        WHERE (deleted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'server_time', NOW(),
    'today', v_today_iso,
    'settings', v_settings,
    'profiles', v_profiles,
    'maintenance_beds', v_maint_beds,
    'open_tickets_count', v_open_tickets,
    'pending_qr', jsonb_build_object(
      'registrations', v_pending_reg,
      'checkouts', v_pending_chk
    ),
    'today_fluctuation', jsonb_build_object(
      'date', v_today_iso,
      'entered', v_entered_today,
      'left', v_left_today
    )
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_profile_privilege_escalation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_role TEXT;
BEGIN
  IF auth.uid() IS NULL OR (NEW.id<>auth.uid() AND public.ktx_v5_check_account(OLD.id,NEW.role,NEW.assigned_blocks,NEW.permissions)) THEN RETURN NEW; END IF;

  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = auth.uid();

  IF COALESCE(v_caller_role, '') NOT IN ('admin', 'super_admin') THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.permissions IS DISTINCT FROM OLD.permissions
       OR NEW.assigned_blocks IS DISTINCT FROM OLD.assigned_blocks THEN
      RAISE EXCEPTION 'Không có quyền thay đổi vai trò, quyền chi tiết hoặc phạm vi dãy phụ trách.';
    END IF;
  END IF;

  IF v_caller_role = 'admin' THEN
    IF OLD.role = 'super_admin' OR NEW.role = 'super_admin' THEN
      RAISE EXCEPTION 'Chỉ Siêu Quản Trị (super_admin) mới được thay đổi tài khoản Siêu Quản Trị.';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_requested_role TEXT;
  v_safe_role TEXT;
BEGIN
  v_safe_role := 'staff';

  INSERT INTO public.profiles (id, email, full_name, role, assigned_blocks)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    v_safe_role,
    '{}'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$function$
;
CREATE POLICY v5_internal_only ON public.bed_reservations AS RESTRICTIVE FOR ALL TO authenticated USING(public.is_internal_staff_user()) WITH CHECK(public.is_internal_staff_user());
CREATE POLICY v5_internal_only ON public.daily_occupancy_snapshots AS RESTRICTIVE FOR ALL TO authenticated USING(public.is_internal_staff_user()) WITH CHECK(public.is_internal_staff_user());
CREATE POLICY v5_internal_only ON public.duty_roster AS RESTRICTIVE FOR ALL TO authenticated USING(public.is_internal_staff_user()) WITH CHECK(public.is_internal_staff_user());
CREATE POLICY v5_internal_only ON public.room_locks AS RESTRICTIVE FOR ALL TO authenticated USING(public.is_internal_staff_user()) WITH CHECK(public.is_internal_staff_user());
CREATE POLICY v5_internal_only ON public.room_units AS RESTRICTIVE FOR ALL TO authenticated USING(public.is_internal_staff_user()) WITH CHECK(public.is_internal_staff_user());
CREATE POLICY v5_internal_only ON public.shift_handover_logs AS RESTRICTIVE FOR ALL TO authenticated USING(public.is_internal_staff_user()) WITH CHECK(public.is_internal_staff_user());
CREATE POLICY v5_internal_only ON public.system_settings AS RESTRICTIVE FOR ALL TO authenticated USING(public.is_internal_staff_user()) WITH CHECK(public.is_internal_staff_user());
-- Restrict legacy privileged and reporting routines without rewriting business operations.
DO $secure$
DECLARE r record; ddl text; prev text; rule text;
BEGIN
 FOR r IN SELECT oid,proname FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('run_database_retention_cleanup','run_database_health_audit','repair_database_bed_sync','run_database_housekeeping','get_database_storage_telemetry','purge_reentry_history_atomic','normalize_all_data_canonical','rename_ktx_zone_atomic','merge_ktx_zones_atomic','delete_empty_ktx_zone_atomic','seed_beds_from_facilities','_run_housekeeping_internal','get_deleted_registration_tombstones','get_deleted_worker_tombstones','get_multi_zone_analytics_summary','get_dormitory_kpi_summary','verify_worker_deletion_integrity','save_worker_atomic','ktx_depart_atomic','delete_workers_atomic','approve_checkout_request_atomic','approve_workflow_proposal_atomic','bulk_update_addresses_atomic','lookup_worker_qr','save_system_setting_versioned') LOOP
   prev:=pg_get_functiondef(r.oid);ddl:=prev;
   IF r.proname IN ('run_database_retention_cleanup','run_database_health_audit','repair_database_bed_sync','run_database_housekeeping','get_database_storage_telemetry','purge_reentry_history_atomic','normalize_all_data_canonical','rename_ktx_zone_atomic','merge_ktx_zones_atomic','delete_empty_ktx_zone_atomic','seed_beds_from_facilities','_run_housekeeping_internal') THEN
     rule:='IF (auth.uid() IS NOT NULL OR current_setting(''role'',true) IN (''anon'',''authenticated'')) AND NOT public.is_super_admin_user() THEN RAISE EXCEPTION ''Requires super admin''; END IF;';
     ddl:=regexp_replace(ddl,'\mBEGIN\M','BEGIN '||rule,'i');
   ELSIF r.proname IN ('get_deleted_registration_tombstones','get_deleted_worker_tombstones','get_multi_zone_analytics_summary','get_dormitory_kpi_summary','verify_worker_deletion_integrity') THEN
     ddl:=regexp_replace(ddl,'\mBEGIN\M','BEGIN IF NOT public.is_internal_staff_user() THEN RAISE EXCEPTION ''Forbidden''; END IF;','i');
   ELSIF r.proname IN ('save_worker_atomic','ktx_depart_atomic','delete_workers_atomic') THEN
     ddl:=replace(ddl,'public.is_admin_user()','public.is_super_admin_user()');
   ELSIF r.proname='lookup_worker_qr' THEN
     ddl:=replace(ddl,'WHEN auth.uid() IS NOT NULL THEN w.cccd','WHEN public.is_internal_staff_user() AND public.can_access_block(w.ktx,w.day) THEN w.cccd');
   ELSIF r.proname='approve_checkout_request_atomic' THEN
     ddl:=replace(ddl,'IF v_worker.id IS NOT NULL THEN','IF v_worker.id IS NOT NULL THEN IF NOT public.can_access_block(v_worker.ktx,v_worker.day) THEN RAISE EXCEPTION ''Outside scope''; END IF;');
   ELSIF r.proname='approve_workflow_proposal_atomic' THEN
     ddl:=replace(ddl,'v_before := jsonb_build_object','IF NOT public.can_access_block(v_worker.ktx,v_worker.day) OR (v_prop.proposal_type=''cross_block_transfer'' AND NOT public.can_access_block(v_prop.target_ktx,v_prop.target_day)) THEN RAISE EXCEPTION ''Outside scope''; END IF; v_before := jsonb_build_object');
   ELSIF r.proname='bulk_update_addresses_atomic' THEN
     ddl:=replace(ddl,'WHERE id = v_item->>''id''','WHERE id = (v_item->>''id'')::uuid AND public.can_access_block(ktx,day)');
   ELSIF r.proname='save_system_setting_versioned' THEN
     ddl:=replace(ddl,'AND v_role NOT IN (''admin'', ''super_admin'')','AND v_role <> ''super_admin''');
   END IF;
   IF ddl=prev THEN RAISE EXCEPTION 'Unexpected function %',r.proname; END IF;
   EXECUTE ddl;
 END LOOP;
END;$secure$;
CREATE POLICY v5_blacklist ON public.worker_blacklist FOR ALL TO authenticated USING(public.is_internal_staff_user() AND public.has_capability('blacklist_manage')) WITH CHECK(public.is_internal_staff_user() AND public.has_capability('blacklist_manage'));
CREATE POLICY v5_gate ON public.gate_activity_logs FOR ALL TO authenticated USING(public.is_internal_staff_user() AND public.can_access_block(ktx,day)) WITH CHECK(public.is_internal_staff_user() AND public.can_access_block(ktx,day));
CREATE POLICY v5_discipline_read ON public.worker_disciplines FOR SELECT TO authenticated USING(public.can_access_block(ktx,day));
CREATE POLICY v5_discipline_add ON public.worker_disciplines FOR INSERT TO authenticated WITH CHECK(public.has_capability('security_discipline') AND public.can_access_block(ktx,day));
CREATE POLICY v5_discipline_change ON public.worker_disciplines FOR UPDATE TO authenticated USING(public.has_capability('security_discipline') AND public.can_access_block(ktx,day)) WITH CHECK(public.has_capability('security_discipline') AND public.can_access_block(ktx,day));
CREATE POLICY v5_proposal_read ON public.workflow_proposals FOR SELECT TO authenticated USING(public.can_access_block(source_ktx,source_day));
CREATE POLICY v5_proposal_add ON public.workflow_proposals FOR INSERT TO authenticated WITH CHECK(public.can_access_block(source_ktx,source_day) AND status='pending');
CREATE POLICY v5_audit_read ON public.audit_logs AS RESTRICTIVE FOR SELECT TO authenticated USING(public.is_super_admin_user());
CREATE POLICY v5_INSERT ON public.ktx_zones AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.is_super_admin_user());
CREATE POLICY v5_UPDATE ON public.ktx_zones AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.is_super_admin_user());
CREATE POLICY v5_DELETE ON public.ktx_zones AS RESTRICTIVE FOR DELETE TO authenticated USING (public.is_super_admin_user());
CREATE POLICY v5_INSERT ON public.system_settings AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.is_super_admin_user());
CREATE POLICY v5_UPDATE ON public.system_settings AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.is_super_admin_user());
CREATE POLICY v5_DELETE ON public.system_settings AS RESTRICTIVE FOR DELETE TO authenticated USING (public.is_super_admin_user());

DO $verify$
BEGIN
 IF EXISTS(SELECT FROM public.profiles WHERE role NOT IN ('super_admin','staff')) THEN RAISE EXCEPTION 'Changed profiles'; END IF;
 IF has_function_privilege('anon','public.ktx_v5_accounts()','execute') OR has_function_privilege('anon','public.ktx_medical_v5(text,jsonb)','execute') OR has_schema_privilege('authenticated','ktx_v5','usage') THEN RAISE EXCEPTION 'Unexpected grants'; END IF;
 IF NOT ktx_v5.manages('admin','coordinator') OR NOT ktx_v5.manages('coordinator','medical') OR ktx_v5.manages('coordinator','admin') OR ktx_v5.manages('staff','medical') OR ktx_v5.contains_blocks(array['A - *'],array['B - D1']) THEN RAISE EXCEPTION 'Permission checks failed';END IF;
END;$verify$;