-- E02-T1 · 四个邀请码 RPC 接入失败计数 / 限流（签名与返回字段/错误码不回归）
-- 说明：本文件含 4 条 CREATE OR REPLACE，云数据库工具单次仅执行一条，逐条应用。
-- 公共口径：
--   1) 四个 RPC 均先校验 uid（保持 S1 的 UNAUTHENTICATED），故 user_id 实际非空。
--   2) 限流闸门置于「目标存在性查询」之前：命中（同一 user+scope+target 在 5 分钟窗内失败 >=20）时
--      统一回 INVITE_INVALID（四个 RPC 一律 jsonb 返回，不新增专属错误码），并用 RAISE NOTICE 记
--      rate_limited=true；因为闸门不依赖目标是否存在，故不存在「家庭/聚餐是否存在」的可探测差异。
--   3) 邀请码不匹配（含目标不存在）分支统一 upsert invite_attempts，只记次数/时间窗，不存明文邀请码。
--   4) 成功加入（含 alreadyMember 幂等路径）DELETE 该 user+scope+target 计数器（成功后清零）。
--   5) 不新增 public helper；preview_* 去掉 STABLE 改为 VOLATILE 以便写入（签名/ACL 不变）。
--   6) 【偏差，需主控复核】原 join_* 在「邀请码不匹配」时 RAISE EXCEPTION 'INVITE_INVALID'；
--      plpgsql 中函数 RAISE 后其内所有写库操作随事务回滚（实测 PROBE_RESULT_ROWS=0），若保持 RAISE，
--      join 路径的失败计数永远无法累加，限流失效。故将 join_* 的 INVITE_INVALID 路径（闸门+不匹配）
--      改为返回 jsonb {ok:false, code:'INVITE_INVALID'}：
--       - 错误码字符串不变（仍是 INVITE_INVALID）；函数签名/成功返回字段不变；
--       - 客户端 join.js 的 unwrapOk（join.js:6-14）与 rpc.js 对「返回 ok:false」和「RAISE 抛错」处理完全一致，
--         用户可见文案/埋点不变；其余错误码（REMOVED/FAMILY_FULL/MEAL_CLOSED/MEAL_DELETED/FAMILY_MISMATCH）仍照旧 RAISE。

-- ===== 1/4 preview_family_invite =====
CREATE OR REPLACE FUNCTION public.preview_family_invite(p_family_id bigint, p_invite_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_key text;
  v_fail integer;
  v_ws timestamptz;
  v_fam families%ROWTYPE;
  v_owner_name text;
  v_members int;
  v_row family_members%ROWTYPE;
  v_is_member boolean := false;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  v_key := coalesce(uid, '__anon__');

  -- 限流闸门（先于目标存在性查询，避免泄露存在性）
  SELECT fail_count, window_start INTO v_fail, v_ws
    FROM invite_attempts
   WHERE user_key = v_key AND scope = 'family' AND target_id = p_family_id;
  IF FOUND AND v_fail >= 20 AND v_ws >= now() - interval '5 minutes' THEN
    RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'family', uid, p_family_id, v_fail;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;

  SELECT * INTO v_fam FROM families WHERE id = p_family_id AND deleted_at IS NULL;
  IF NOT FOUND OR upper(btrim(COALESCE(p_invite_code, ''))) <> upper(v_fam.invite_code) THEN
    INSERT INTO invite_attempts (user_id, user_key, scope, target_id, fail_count, window_start, last_at)
    VALUES (uid, v_key, 'family', p_family_id, 1, now(), now())
    ON CONFLICT (user_key, scope, target_id) DO UPDATE
       SET fail_count = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN 1 ELSE invite_attempts.fail_count + 1 END,
           window_start = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN now() ELSE invite_attempts.window_start END,
           last_at = now()
    RETURNING fail_count INTO v_fail;
    IF v_fail >= 20 THEN
      RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'family', uid, p_family_id, v_fail;
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;
  SELECT nickname INTO v_owner_name FROM users WHERE id = v_fam.owner_id;
  SELECT count(*) INTO v_members FROM family_members WHERE family_id = v_fam.id AND removed_at IS NULL;
  SELECT * INTO v_row FROM family_members WHERE family_id = v_fam.id AND user_id = uid;
  IF FOUND THEN
    IF v_row.removed_at IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'REMOVED', 'familyName', v_fam.name);
    END IF;
    v_is_member := true;
  END IF;
  RETURN jsonb_build_object('ok', true, 'familyId', v_fam.id, 'name', v_fam.name, 'ownerName', COALESCE(btrim(v_owner_name), ''), 'memberCount', v_members, 'alreadyMember', v_is_member, 'full', v_members >= 30, 'canJoin', NOT v_is_member AND v_members < 30);
END
$function$;

-- ===== 2/4 join_family =====
CREATE OR REPLACE FUNCTION public.join_family(p_family_id bigint, p_invite_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_key text;
  v_fail integer;
  v_ws timestamptz;
  v_fam families%ROWTYPE;
  v_row family_members%ROWTYPE;
  v_members int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  v_key := coalesce(uid, '__anon__');

  SELECT fail_count, window_start INTO v_fail, v_ws
    FROM invite_attempts
   WHERE user_key = v_key AND scope = 'family' AND target_id = p_family_id;
  IF FOUND AND v_fail >= 20 AND v_ws >= now() - interval '5 minutes' THEN
    RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'family', uid, p_family_id, v_fail;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;

  SELECT * INTO v_fam FROM families WHERE id = p_family_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR upper(v_fam.invite_code) <> upper(btrim(COALESCE(p_invite_code, ''))) THEN
    INSERT INTO invite_attempts (user_id, user_key, scope, target_id, fail_count, window_start, last_at)
    VALUES (uid, v_key, 'family', p_family_id, 1, now(), now())
    ON CONFLICT (user_key, scope, target_id) DO UPDATE
       SET fail_count = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN 1 ELSE invite_attempts.fail_count + 1 END,
           window_start = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN now() ELSE invite_attempts.window_start END,
           last_at = now()
    RETURNING fail_count INTO v_fail;
    IF v_fail >= 20 THEN
      RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'family', uid, p_family_id, v_fail;
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;
  INSERT INTO users (id) VALUES (uid) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_row FROM family_members WHERE family_id = v_fam.id AND user_id = uid;
  IF FOUND THEN
    IF v_row.removed_at IS NULL THEN
      DELETE FROM invite_attempts WHERE user_key = v_key AND scope = 'family' AND target_id = p_family_id;
      RETURN jsonb_build_object('ok', true, 'familyId', v_fam.id, 'joined', false, 'alreadyMember', true, 'role', v_row.role);
    END IF;
    RAISE EXCEPTION 'REMOVED';
  END IF;
  SELECT count(*) INTO v_members FROM family_members WHERE family_id = v_fam.id AND removed_at IS NULL;
  IF v_members >= 30 THEN RAISE EXCEPTION 'FAMILY_FULL'; END IF;
  INSERT INTO family_members (family_id, user_id, role, invited_by) VALUES (v_fam.id, uid, 'member', v_fam.owner_id);
  DELETE FROM invite_attempts WHERE user_key = v_key AND scope = 'family' AND target_id = p_family_id;
  RETURN jsonb_build_object('ok', true, 'familyId', v_fam.id, 'joined', true, 'alreadyMember', false, 'role', 'member');
END
$function$;

-- ===== 3/4 preview_meal_invite =====
CREATE OR REPLACE FUNCTION public.preview_meal_invite(p_meal_id bigint, p_invite_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_key text;
  v_fail integer;
  v_ws timestamptz;
  v_meal meals%ROWTYPE;
  v_fam families%ROWTYPE;
  v_owner_name text;
  v_member_count int;
  v_already boolean := false;
  v_removed boolean := false;
  v_is_family_owner boolean := false;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  v_key := coalesce(uid, '__anon__');

  SELECT fail_count, window_start INTO v_fail, v_ws
    FROM invite_attempts
   WHERE user_key = v_key AND scope = 'meal' AND target_id = p_meal_id;
  IF FOUND AND v_fail >= 20 AND v_ws >= now() - interval '5 minutes' THEN
    RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'meal', uid, p_meal_id, v_fail;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;

  SELECT * INTO v_meal FROM meals WHERE id = p_meal_id;
  IF NOT FOUND OR upper(btrim(COALESCE(p_invite_code, ''))) <> upper(v_meal.invite_code) THEN
    INSERT INTO invite_attempts (user_id, user_key, scope, target_id, fail_count, window_start, last_at)
    VALUES (uid, v_key, 'meal', p_meal_id, 1, now(), now())
    ON CONFLICT (user_key, scope, target_id) DO UPDATE
       SET fail_count = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN 1 ELSE invite_attempts.fail_count + 1 END,
           window_start = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN now() ELSE invite_attempts.window_start END,
           last_at = now()
    RETURNING fail_count INTO v_fail;
    IF v_fail >= 20 THEN
      RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'meal', uid, p_meal_id, v_fail;
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;
  IF v_meal.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'MEAL_DELETED'); END IF;
  SELECT * INTO v_fam FROM families WHERE id = v_meal.family_id;
  IF NOT is_family_member(v_fam.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'FAMILY_MISMATCH', 'familyName', v_fam.name, 'mealTitle', v_meal.title); END IF;
  SELECT EXISTS (SELECT 1 FROM meal_members WHERE meal_id = v_meal.id AND user_id = uid AND removed_at IS NULL) INTO v_already;
  SELECT EXISTS (SELECT 1 FROM meal_members WHERE meal_id = v_meal.id AND user_id = uid AND removed_at IS NOT NULL) INTO v_removed;
  IF v_removed AND NOT v_already THEN RETURN jsonb_build_object('ok', false, 'code', 'REMOVED'); END IF;
  SELECT count(*) INTO v_member_count FROM meal_members WHERE meal_id = v_meal.id AND removed_at IS NULL;
  SELECT COALESCE(btrim(nickname), '') INTO v_owner_name FROM users WHERE id = v_meal.owner_id;
  v_is_family_owner := is_family_owner(v_fam.id);
  RETURN jsonb_build_object('ok', true, 'mealId', v_meal.id, 'familyId', v_fam.id, 'title', v_meal.title, 'mealTime', v_meal.meal_time, 'peopleCount', v_meal.people_count, 'status', v_meal.status, 'ownerName', COALESCE(v_owner_name, ''), 'familyName', v_fam.name, 'memberCount', v_member_count, 'alreadyMember', v_already OR v_meal.owner_id = uid, 'full', v_member_count >= 30, 'canJoin', (v_meal.status = 'open' AND NOT v_already AND v_member_count < 30), 'canView', (v_already OR v_meal.owner_id = uid OR v_is_family_owner OR v_meal.status IN ('closed', 'archived')));
END
$function$;

-- ===== 4/4 join_meal =====
CREATE OR REPLACE FUNCTION public.join_meal(p_meal_id bigint, p_invite_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_key text;
  v_fail integer;
  v_ws timestamptz;
  v_meal meals%ROWTYPE;
  v_row meal_members%ROWTYPE;
  v_count int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  v_key := coalesce(uid, '__anon__');

  SELECT fail_count, window_start INTO v_fail, v_ws
    FROM invite_attempts
   WHERE user_key = v_key AND scope = 'meal' AND target_id = p_meal_id;
  IF FOUND AND v_fail >= 20 AND v_ws >= now() - interval '5 minutes' THEN
    RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'meal', uid, p_meal_id, v_fail;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;

  SELECT * INTO v_meal FROM meals WHERE id = p_meal_id FOR UPDATE;
  IF NOT FOUND OR upper(btrim(COALESCE(p_invite_code, ''))) <> upper(v_meal.invite_code) THEN
    INSERT INTO invite_attempts (user_id, user_key, scope, target_id, fail_count, window_start, last_at)
    VALUES (uid, v_key, 'meal', p_meal_id, 1, now(), now())
    ON CONFLICT (user_key, scope, target_id) DO UPDATE
       SET fail_count = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN 1 ELSE invite_attempts.fail_count + 1 END,
           window_start = CASE WHEN invite_attempts.window_start < now() - interval '5 minutes' THEN now() ELSE invite_attempts.window_start END,
           last_at = now()
    RETURNING fail_count INTO v_fail;
    IF v_fail >= 20 THEN
      RAISE NOTICE 'invite_rate_limited rate_limited=true scope=% uid=% target=% fail_count=%', 'meal', uid, p_meal_id, v_fail;
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  END IF;
  IF v_meal.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'MEAL_DELETED'; END IF;
  IF NOT is_family_member(v_meal.family_id) THEN RAISE EXCEPTION 'FAMILY_MISMATCH'; END IF;
  SELECT * INTO v_row FROM meal_members WHERE meal_id = v_meal.id AND user_id = uid;
  IF FOUND THEN
    IF v_row.removed_at IS NOT NULL THEN RAISE EXCEPTION 'REMOVED'; END IF;
    DELETE FROM invite_attempts WHERE user_key = v_key AND scope = 'meal' AND target_id = p_meal_id;
    RETURN jsonb_build_object('ok', true, 'mealId', v_meal.id, 'familyId', v_meal.family_id, 'joined', false, 'alreadyMember', true, 'role', v_row.role);
  END IF;
  IF v_meal.status <> 'open' THEN RAISE EXCEPTION 'MEAL_CLOSED'; END IF;
  SELECT count(*) INTO v_count FROM meal_members WHERE meal_id = v_meal.id AND removed_at IS NULL;
  IF v_count >= 30 THEN RAISE EXCEPTION 'MEAL_FULL'; END IF;
  INSERT INTO meal_members (meal_id, user_id, role) VALUES (v_meal.id, uid, 'member');
  DELETE FROM invite_attempts WHERE user_key = v_key AND scope = 'meal' AND target_id = p_meal_id;
  RETURN jsonb_build_object('ok', true, 'mealId', v_meal.id, 'familyId', v_meal.family_id, 'joined', true, 'alreadyMember', false, 'role', 'member');
END
$function$;
