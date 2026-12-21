-- E02-T1 · 邀请码失败计数/限流 SQL 事务级测试（T1_RATE_LIMIT_PASS）
-- 执行：云数据库 migrate 模式，单条 DO 块；块内建临时用户/家庭/聚餐，SET LOCAL ROLE authenticated +
--       request.jwt.claims 模拟各调用者；结尾 RAISE EXCEPTION 'T1_RATE_LIMIT_PASS' 触发整体回滚（库净增 0；
--       演示家庭 #11 不动）。
-- 覆盖：
--   G1 同一 uid 对同一家庭预览 20 次错误 → 计数累加、限流生效（正确码也被拦）、错误码一致不泄露存在性；
--   G2 时间窗外（window_start 回拨 6 分钟）计数重置、可再次尝试；
--   G3 meal 预览 20 次错误限流 + 不存在聚餐不泄露；
--   G4 join_family 20 次错误限流（INVITE_INVALID 以 jsonb 返回，计数可持久）+ 正确码被拦；
--   G5 join_meal 20 次错误限流 + 正确码被拦；
--   G6 成功后清零（family + meal join）+ 幂等已加入；
--   G7 不同 uid / 不同目标互不影响；
--   G8 S1 回归：正确码加入、幂等、旧码失效、被移除者 REMOVED（family + meal）。
DO $$
DECLARE
  v_owner text := 'wx:t1-owner';
  v_a text := 'wx:t1-a';
  v_b text := 'wx:t1-b';
  v_c text := 'wx:t1-c';
  v_d text := 'wx:t1-d';
  v_e text := 'wx:t1-e';
  v_f text := 'wx:t1-f';
  v_fidA bigint;
  v_fidB bigint;
  v_mid bigint;
  v_res jsonb;
  v_fail int;
  v_ws timestamptz;
  v_cnt int;
  v_newcode text;
  v_i int;
BEGIN
  -- ===== 0. 预置临时用户/家庭/聚餐（管理员）=====
  INSERT INTO public.users (id, nickname)
  VALUES (v_owner,'T1Owner'),(v_a,'T1A'),(v_b,'T1B'),(v_c,'T1C'),(v_d,'T1D'),(v_e,'T1E'),(v_f,'T1F');

  INSERT INTO public.families (name, owner_id, invite_code)
  VALUES ('T1家庭A', v_owner, 'T1FAM001') RETURNING id INTO v_fidA;
  INSERT INTO public.families (name, owner_id, invite_code)
  VALUES ('T1家庭B', v_owner, 'T1FAM002') RETURNING id INTO v_fidB;
  INSERT INTO public.family_members (family_id, user_id, role)
  VALUES (v_fidA, v_owner, 'owner'), (v_fidB, v_owner, 'owner');

  INSERT INTO public.meals (family_id, title, meal_time, people_count, status, owner_id, invite_code)
  VALUES (v_fidA, 'T1聚餐', now() + interval '1 day', 5, 'open', v_owner, 'T1MEAL01')
  RETURNING id INTO v_mid;
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES (v_mid, v_owner, 'owner');

  -- ===== G1. family 预览 20 次错误 → 计数累加 + 限流 + 不泄露存在性（v_a / family A）=====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOR v_i IN 1 .. 19 LOOP
    v_res := public.preview_family_invite(v_fidA, 'WRONGCODE');
    IF v_res->>'ok' IS DISTINCT FROM 'false' OR v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
      RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G1 第%次错码响应异常 res=%', v_i, v_res;
    END IF;
  END LOOP;
  RESET ROLE;
  SELECT fail_count INTO v_fail FROM public.invite_attempts WHERE user_key = v_a AND scope = 'family' AND target_id = v_fidA;
  IF v_fail IS DISTINCT FROM 19 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G1 19 次后计数应为 19 got=%', v_fail;
  END IF;
  SET LOCAL ROLE authenticated;
  -- 第 20 次错码：返回 INVITE_INVALID，计数到 20（rate_limited=true 由 RAISE NOTICE 落日志）
  v_res := public.preview_family_invite(v_fidA, 'WRONGCODE');
  IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G1 第 20 次错码响应异常 res=%', v_res;
  END IF;
  -- 限流生效：即使给出正确邀请码也被闸门拦截（证明失败上限真实生效，而非仅计数）
  v_res := public.preview_family_invite(v_fidA, 'T1FAM001');
  IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G1 限流未生效，正确码未被拦截 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT fail_count INTO v_fail FROM public.invite_attempts WHERE user_key = v_a AND scope = 'family' AND target_id = v_fidA;
  IF v_fail IS DISTINCT FROM 20 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G1 20 次后计数应为 20 got=%', v_fail;
  END IF;
  -- 不泄露存在性：不存在的家庭无论码对错都回同样的 {ok:false,code:INVITE_INVALID}（2 键）
  SET LOCAL ROLE authenticated;
  v_res := public.preview_family_invite(999999, 'WRONGCODE');
  IF v_res <> '{"ok":false,"code":"INVITE_INVALID"}'::jsonb THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G1 不存在家庭(错码)响应不一致 res=%', v_res;
  END IF;
  v_res := public.preview_family_invite(999999, 'T1FAM001');
  IF v_res <> '{"ok":false,"code":"INVITE_INVALID"}'::jsonb THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G1 不存在家庭(对码)响应不一致 res=%', v_res;
  END IF;

  -- ===== G2. 时间窗外重置（v_a / family A）=====
  RESET ROLE;
  UPDATE public.invite_attempts SET window_start = now() - interval '6 minutes'
   WHERE user_key = v_a AND scope = 'family' AND target_id = v_fidA;
  SET LOCAL ROLE authenticated;
  v_res := public.preview_family_invite(v_fidA, 'WRONGCODE');
  IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G2 窗外错码响应异常 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT fail_count, window_start INTO v_fail, v_ws FROM public.invite_attempts
   WHERE user_key = v_a AND scope = 'family' AND target_id = v_fidA;
  IF v_fail IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G2 计数值应重置为 1 got=%', v_fail;
  END IF;
  IF v_ws < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G2 时间窗未刷新 ws=%', v_ws;
  END IF;
  SET LOCAL ROLE authenticated;
  v_res := public.preview_family_invite(v_fidA, 'T1FAM001');
  IF v_res->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G2 重置后正确码应可尝试 res=%', v_res;
  END IF;

  -- ===== G3. meal 预览 20 次错误限流 + 不存在聚餐不泄露（v_a / meal M）=====
  FOR v_i IN 1 .. 20 LOOP
    v_res := public.preview_meal_invite(v_mid, 'WRONGCODE');
    IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
      RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G3 第%次 meal 错码响应异常 res=%', v_i, v_res;
    END IF;
  END LOOP;
  v_res := public.preview_meal_invite(v_mid, 'T1MEAL01');
  IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G3 meal 限流未生效 res=%', v_res;
  END IF;
  v_res := public.preview_meal_invite(999999, 'T1MEAL01');
  IF v_res <> '{"ok":false,"code":"INVITE_INVALID"}'::jsonb THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G3 不存在聚餐响应不一致 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT fail_count INTO v_fail FROM public.invite_attempts WHERE user_key = v_a AND scope = 'meal' AND target_id = v_mid;
  IF v_fail IS DISTINCT FROM 20 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G3 meal 计数应为 20 got=%', v_fail;
  END IF;

  -- ===== G4. join_family 20 次错误限流（v_b / family A；v_b 非成员，错码路径无需成员资格）=====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_b, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOR v_i IN 1 .. 20 LOOP
    v_res := public.join_family(v_fidA, 'WRONGCODE');
    IF v_res->>'ok' IS DISTINCT FROM 'false' OR v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
      RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G4 第%次 join_family 错码应以 jsonb 回 INVITE_INVALID res=%', v_i, v_res;
    END IF;
  END LOOP;
  -- 正确码也被闸门拦截
  v_res := public.join_family(v_fidA, 'T1FAM001');
  IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G4 join_family 限流未生效 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT fail_count INTO v_fail FROM public.invite_attempts WHERE user_key = v_b AND scope = 'family' AND target_id = v_fidA;
  IF v_fail IS DISTINCT FROM 20 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G4 join_family 计数应为 20 got=%', v_fail;
  END IF;

  -- ===== G5. join_meal 20 次错误限流（v_b / meal M）=====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_b, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOR v_i IN 1 .. 20 LOOP
    v_res := public.join_meal(v_mid, 'WRONGCODE');
    IF v_res->>'ok' IS DISTINCT FROM 'false' OR v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
      RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G5 第%次 join_meal 错码应以 jsonb 回 INVITE_INVALID res=%', v_i, v_res;
    END IF;
  END LOOP;
  v_res := public.join_meal(v_mid, 'T1MEAL01');
  IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G5 join_meal 限流未生效 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT fail_count INTO v_fail FROM public.invite_attempts WHERE user_key = v_b AND scope = 'meal' AND target_id = v_mid;
  IF v_fail IS DISTINCT FROM 20 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G5 join_meal 计数应为 20 got=%', v_fail;
  END IF;

  -- ===== G6. 成功加入清零 + 幂等（v_c）=====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_c, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOR v_i IN 1 .. 3 LOOP
    v_res := public.preview_family_invite(v_fidA, 'WRONGCODE');
  END LOOP;
  v_res := public.join_family(v_fidA, 'T1FAM001');
  IF v_res->>'ok' IS DISTINCT FROM 'true' OR v_res->>'joined' IS DISTINCT FROM 'true' OR v_res->>'role' IS DISTINCT FROM 'member' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G6 正确码加入家庭失败 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.invite_attempts WHERE user_key = v_c AND scope = 'family' AND target_id = v_fidA;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G6 成功后 family 计数未清零 rows=%', v_cnt;
  END IF;
  SET LOCAL ROLE authenticated;
  v_res := public.join_family(v_fidA, 'T1FAM001');
  IF v_res->>'ok' IS DISTINCT FROM 'true' OR v_res->>'alreadyMember' IS DISTINCT FROM 'true' OR v_res->>'joined' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G6 重复加入应幂等 res=%', v_res;
  END IF;
  -- v_c 现为家庭成员，可加入 meal；先制造 meal 失败再成功清零
  FOR v_i IN 1 .. 3 LOOP
    v_res := public.preview_meal_invite(v_mid, 'WRONGCODE');
  END LOOP;
  v_res := public.join_meal(v_mid, 'T1MEAL01');
  IF v_res->>'ok' IS DISTINCT FROM 'true' OR v_res->>'joined' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G6 正确码加入聚餐失败 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.invite_attempts WHERE user_key = v_c AND scope = 'meal' AND target_id = v_mid;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G6 成功后 meal 计数未清零 rows=%', v_cnt;
  END IF;

  -- ===== G7. 不同 uid / 不同目标互不影响 =====
  SET LOCAL ROLE authenticated;
  -- v_b 在 (family A) 与 (meal M) 均已限流，但 v_c 不受影响
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_c, 'role','authenticated')::text, true);
  v_res := public.preview_family_invite(v_fidA, 'T1FAM001');
  IF v_res->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G7 不同 uid 被误限流 res=%', v_res;
  END IF;
  -- v_b 虽在 family A 被限流，但 family B 为不同目标，不受影响
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_b, 'role','authenticated')::text, true);
  v_res := public.preview_family_invite(v_fidB, 'T1FAM002');
  IF v_res->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G7 不同目标被误限流 res=%', v_res;
  END IF;

  -- ===== G8. S1 回归：正确码加入 / 幂等 / 旧码失效 / 被移除者 REMOVED =====
  -- 正确码加入（v_d，全新用户）+ 幂等
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_d, 'role','authenticated')::text, true);
  v_res := public.join_family(v_fidA, 'T1FAM001');
  IF v_res->>'ok' IS DISTINCT FROM 'true' OR v_res->>'joined' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 正确码加入失败 res=%', v_res;
  END IF;
  v_res := public.join_family(v_fidA, 'T1FAM001');
  IF v_res->>'alreadyMember' IS DISTINCT FROM 'true' OR v_res->>'joined' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 幂等失败 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.family_members WHERE family_id = v_fidA AND user_id = v_d AND removed_at IS NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 重复加入产生了重复成员行 cnt=%', v_cnt;
  END IF;
  -- 旧码失效：Owner 重置家庭邀请码
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.reset_family_invite_code(v_fidA);
  IF v_res->>'ok' IS DISTINCT FROM 'true' OR v_res->>'inviteCode' IS NULL THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 重置邀请码失败 res=%', v_res;
  END IF;
  v_newcode := v_res->>'inviteCode';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_d, 'role','authenticated')::text, true);
  v_res := public.preview_family_invite(v_fidA, 'T1FAM001');
  IF v_res->>'code' IS DISTINCT FROM 'INVITE_INVALID' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 旧家庭码应失效 res=%', v_res;
  END IF;
  v_res := public.preview_family_invite(v_fidA, v_newcode);
  IF v_res->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 新家庭码应可用 res=%', v_res;
  END IF;
  -- 被移除成员 REMOVED（meal：v_e 保持家庭成员，仅被移出聚餐）
  RESET ROLE;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fidA, v_e, 'member');
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES (v_mid, v_e, 'member');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.remove_meal_member(v_mid, v_e);
  IF v_res->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 移出聚餐成员失败 res=%', v_res;
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_e, 'role','authenticated')::text, true);
  v_res := public.preview_meal_invite(v_mid, 'T1MEAL01');
  IF v_res->>'code' IS DISTINCT FROM 'REMOVED' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 meal 被移除预览应 REMOVED res=%', v_res;
  END IF;
  BEGIN
    PERFORM public.join_meal(v_mid, 'T1MEAL01');
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 join_meal 被移除应 RAISE REMOVED';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'T1_RATE_LIMIT_FAIL: G8 join_meal 被移除应 RAISE REMOVED' THEN RAISE; END IF;
    IF SQLERRM <> 'REMOVED' THEN
      RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 join_meal 被移除错误码 got=%', SQLERRM;
    END IF;
  END;
  -- 被移除成员 REMOVED（family：v_f 被移出家庭）
  RESET ROLE;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fidA, v_f, 'member');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.remove_family_member(v_fidA, v_f);
  IF v_res->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 移出家庭成员失败 res=%', v_res;
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_f, 'role','authenticated')::text, true);
  v_res := public.preview_family_invite(v_fidA, v_newcode);
  IF v_res->>'code' IS DISTINCT FROM 'REMOVED' THEN
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 family 被移除预览应 REMOVED res=%', v_res;
  END IF;
  BEGIN
    PERFORM public.join_family(v_fidA, v_newcode);
    RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 join_family 被移除应 RAISE REMOVED';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'T1_RATE_LIMIT_FAIL: G8 join_family 被移除应 RAISE REMOVED' THEN RAISE; END IF;
    IF SQLERRM <> 'REMOVED' THEN
      RAISE EXCEPTION 'T1_RATE_LIMIT_FAIL: G8 join_family 被移除错误码 got=%', SQLERRM;
    END IF;
  END;

  RESET ROLE;
  RAISE EXCEPTION 'T1_RATE_LIMIT_PASS';
END $$;
