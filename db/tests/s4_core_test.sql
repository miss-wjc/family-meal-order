-- S4 核心 SQL 事务级测试（S4_CORE_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；结尾 RAISE EXCEPTION 'S4_CORE_PASS' 回滚（库净增 0）。
-- 覆盖：做过次数的 closed/archived+open 不计+enabled=false 不计+跨家庭隔离+空数组+>100；
--       汇总按菜/按人聚合与 left 标注；删自己单/删他人单/越权/ORDER_NOT_FOUND/closed 锁单/summary_version 递增；
--       ACL 未登录 UNAUTHENTICATED、anon 无 EXECUTE。
-- 注意：本文件需 4 个 S4 函数已部署（s4_01~s4_05）；提交 home 角色构造数据，SET LOCAL ROLE 测 RPC。
DO $$
DECLARE
  v_owner text := 'wx:s4-owner';
  v_member text := 'wx:s4-member';
  v_outsider text := 'wx:s4-outsider';      -- 另一家庭成员
  v_nofam text := 'wx:s4-nofam';            -- 无家庭
  v_fam bigint;
  v_fam2 bigint;
  v_m_open bigint;
  v_m_closed bigint;
  v_m_arch bigint;
  v_d1 bigint;
  v_d2 bigint;
  v_counts jsonb;
  v_summary jsonb;
  v_res jsonb;
  v_sv_before integer;
  v_sv_after integer;
  v_cnt bigint;
BEGIN
  -- ===== 0. 预置（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES
    (v_owner, 'S4发起'), (v_member, 'S4成员'), (v_outsider, 'S4路人'), (v_nofam, 'S4无家');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES
    ('S4家庭', v_owner, 'S4FAM001'), ('S4别家', v_outsider, 'S4FAM002');
  SELECT id INTO v_fam FROM public.families WHERE invite_code = 'S4FAM001';
  SELECT id INTO v_fam2 FROM public.families WHERE owner_id = v_outsider;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES
    (v_fam, v_owner, 'owner'), (v_fam, v_member, 'member'), (v_fam2, v_outsider, 'owner');

  INSERT INTO public.meals (family_id, title, meal_time, people_count, status, owner_id, invite_code) VALUES
    (v_fam, 'S4开单', now() + interval '1 day', 4, 'open', v_owner, 'S4OPEN01'),
    (v_fam, 'S4已结束', now() - interval '2 day', 4, 'closed', v_owner, 'S4CLOS01'),
    (v_fam, 'S4已归档', now() - interval '9 day', 8, 'archived', v_owner, 'S4ARCH01');
  SELECT id INTO v_m_open FROM public.meals WHERE invite_code = 'S4OPEN01';
  SELECT id INTO v_m_closed FROM public.meals WHERE invite_code = 'S4CLOS01';
  SELECT id INTO v_m_arch FROM public.meals WHERE invite_code = 'S4ARCH01';
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES
    (v_m_open, v_owner, 'owner'), (v_m_open, v_member, 'member'),
    (v_m_closed, v_owner, 'owner'), (v_m_arch, v_owner, 'owner');

  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by) VALUES
    (v_fam, 'S4甲菜', '家常菜', 4, 1, v_owner),
    (v_fam, 'S4乙菜', '汤羹', 3, 1, v_owner);
  SELECT id INTO v_d1 FROM public.dishes WHERE name = 'S4甲菜';
  SELECT id INTO v_d2 FROM public.dishes WHERE name = 'S4乙菜';

  -- 菜单快照：甲菜在 3 场都出现（其中 open 不计）；乙菜仅在 closed 场但 enabled=false（不计）
  INSERT INTO public.meal_dishes (meal_id, dish_id, enabled, sort_order, snapshot, snapshot_at, dish_version) VALUES
    (v_m_open, v_d1, true, 0, jsonb_build_object('name','S4甲菜','category','家常菜','standardServings',4,'dietaryTags',jsonb_build_array('花生'),'imageUrl',''), now(), 1),
    (v_m_open, v_d2, true, 1, jsonb_build_object('name','S4乙菜','category','汤羹','standardServings',3,'dietaryTags',jsonb_build_array(),'imageUrl',''), now(), 1),
    (v_m_closed, v_d1, true, 0, jsonb_build_object('name','S4甲菜','standardServings',4), now(), 1),
    (v_m_closed, v_d2, false, 1, jsonb_build_object('name','S4乙菜','standardServings',3), now(), 1),
    (v_m_arch, v_d1, true, 0, jsonb_build_object('name','S4甲菜','standardServings',4), now(), 1);

  -- open 场订单：owner 点甲菜 2、member 点甲菜 1 和乙菜 3
  INSERT INTO public.orders (meal_id, dish_id, user_id, quantity, remark, dietary_note) VALUES
    (v_m_open, v_d1, v_owner, 2, '少油', ''),
    (v_m_open, v_d1, v_member, 1, '', '不吃辣'),
    (v_m_open, v_d2, v_member, 3, '', '');

  -- ===== 1. get_dish_cook_counts：甲菜=2（closed+archived），乙菜 open 不计/disabled 不计 → 不返回键 =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_counts := public.get_dish_cook_counts(jsonb_build_array(v_d1::text, v_d2::text));
  IF COALESCE(v_counts->>(v_d1::text), '') <> '2' THEN
    RAISE EXCEPTION 'S4_CORE_FAIL: 做过次数甲菜应 2 got=%', v_counts; END IF;
  IF v_counts ? (v_d2::text) THEN
    RAISE EXCEPTION 'S4_CORE_FAIL: 乙菜不应有次数 got=%', v_counts; END IF;

  -- 空数组 → {}
  IF public.get_dish_cook_counts('[]'::jsonb) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'S4_CORE_FAIL: 空数组应 {}'; END IF;

  -- >100 → INVALID_DISH_IDS
  BEGIN
    PERFORM public.get_dish_cook_counts(
      (SELECT jsonb_agg(i) FROM generate_series(1, 101) AS i)
    );
    RAISE EXCEPTION 'S4_CORE_FAIL: >100 未报错';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_DISH_IDS' THEN RAISE EXCEPTION 'S4_CORE_FAIL: >100 应 INVALID_DISH_IDS got=%', SQLERRM; END IF;
  END;

  -- 跨家庭：另一家庭成员调用 → 取自己家庭（无 closed 菜单）→ {}；无家庭者 → FAMILY_MISMATCH
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  IF public.get_dish_cook_counts(jsonb_build_array(v_d1::text)) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'S4_CORE_FAIL: 跨家庭应 {}'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_nofam, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.get_dish_cook_counts(jsonb_build_array(v_d1::text));
    RAISE EXCEPTION 'S4_CORE_FAIL: 无家庭未报错';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FAMILY_MISMATCH' THEN RAISE EXCEPTION 'S4_CORE_FAIL: 无家庭应 FAMILY_MISMATCH got=%', SQLERRM; END IF;
  END;

  -- ===== 2. list_order_summary：按菜 2 道 / 总 6 份 / 2 人；按人 2 组；推荐 clamp(4*1.25)=5 =====
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_summary := public.list_order_summary(v_m_open);
  IF COALESCE(v_summary->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S4_CORE_FAIL: summary ok 异常 %', v_summary; END IF;
  IF COALESCE(v_summary->'stats'->>'dishCount', '') <> '2' THEN RAISE EXCEPTION 'S4_CORE_FAIL: dishCount 应 2 %', v_summary; END IF;
  IF COALESCE(v_summary->'stats'->>'totalQty', '') <> '6' THEN RAISE EXCEPTION 'S4_CORE_FAIL: totalQty 应 6 %', v_summary; END IF;
  IF COALESCE(v_summary->'stats'->>'personCount', '') <> '2' THEN RAISE EXCEPTION 'S4_CORE_FAIL: personCount 应 2 %', v_summary; END IF;
  IF COALESCE(v_summary->>'recommendDishCount', '') <> '5' THEN RAISE EXCEPTION 'S4_CORE_FAIL: recommend 应 5 %', v_summary; END IF;
  IF jsonb_array_length(v_summary->'byDish') <> 2 THEN RAISE EXCEPTION 'S4_CORE_FAIL: byDish 应 2 项'; END IF;
  IF jsonb_array_length(v_summary->'byPerson') <> 2 THEN RAISE EXCEPTION 'S4_CORE_FAIL: byPerson 应 2 组'; END IF;

  -- 非成员（别家）读 → FORBIDDEN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.list_order_summary(v_m_open);
    RAISE EXCEPTION 'S4_CORE_FAIL: 非成员读未报错';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'S4_CORE_FAIL: 非成员读应 FORBIDDEN got=%', SQLERRM; END IF;
  END;

  -- ===== 3. delete_my_order：member 删自己甲菜成功 + summary_version 递增 =====
  RESET ROLE;
  SELECT summary_version INTO v_sv_before FROM public.meals WHERE id = v_m_open;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.delete_my_order(v_m_open, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S4_CORE_FAIL: 删自己单失败 %', v_res; END IF;
  SELECT summary_version INTO v_sv_after FROM public.meals WHERE id = v_m_open;
  IF v_sv_after <> v_sv_before + 1 THEN RAISE EXCEPTION 'S4_CORE_FAIL: summary_version 未递增 %→%', v_sv_before, v_sv_after; END IF;

  -- 再删同菜 → ORDER_NOT_FOUND
  BEGIN
    PERFORM public.delete_my_order(v_m_open, v_d1);
    RAISE EXCEPTION 'S4_CORE_FAIL: 重复删未报错';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'ORDER_NOT_FOUND' THEN RAISE EXCEPTION 'S4_CORE_FAIL: 应 ORDER_NOT_FOUND got=%', SQLERRM; END IF;
  END;

  -- 成员不能删 owner 的单（uid 硬约束）：owner 的甲菜行仍在
  BEGIN
    PERFORM public.delete_my_order(v_m_open, v_d1);  -- member 已无甲菜单 → ORDER_NOT_FOUND，且不影响 owner
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
  END;
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.orders WHERE meal_id = v_m_open AND dish_id = v_d1 AND user_id = v_owner;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'S4_CORE_FAIL: owner 甲菜单被误删 cnt=%', v_cnt; END IF;

  -- ===== 4. remove_member_order：owner 删他人成功；普通成员 FORBIDDEN =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.remove_member_order(v_m_open, v_member, v_d2);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S4_CORE_FAIL: owner 删他人单失败 %', v_res; END IF;
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.orders WHERE meal_id = v_m_open AND dish_id = v_d2 AND user_id = v_member;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'S4_CORE_FAIL: 他人单未删净 cnt=%', v_cnt; END IF;

  -- member 尝试删 owner 的单 → FORBIDDEN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.remove_member_order(v_m_open, v_owner, v_d1);
    RAISE EXCEPTION 'S4_CORE_FAIL: 非 owner 删他人单未报错';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'S4_CORE_FAIL: 应 FORBIDDEN got=%', SQLERRM; END IF;
  END;

  -- ===== 5. closed 状态：写 RPC → MEAL_LOCKED =====
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.delete_my_order(v_m_closed, v_d1);
    RAISE EXCEPTION 'S4_CORE_FAIL: closed 写未报错';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'MEAL_LOCKED' THEN RAISE EXCEPTION 'S4_CORE_FAIL: closed 写应 MEAL_LOCKED got=%', SQLERRM; END IF;
  END;

  -- ===== 6. 未登录 / anon：全部 UNAUTHENTICATED 或权限拒绝 =====
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{}', true);
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.list_order_summary(v_m_open);
    RAISE EXCEPTION 'S4_CORE_FAIL: anon 读未拒绝';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'S4_CORE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'UNAUTHENTICATED' AND SQLERRM NOT LIKE 'permission denied%' THEN
      RAISE EXCEPTION 'S4_CORE_FAIL: anon 应拒绝 got=%', SQLERRM;
    END IF;
  END;

  RESET ROLE;
  RAISE EXCEPTION 'S4_CORE_PASS';
END $$;
