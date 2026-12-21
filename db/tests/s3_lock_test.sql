-- S3 首单锁定 SQL 事务级测试（S3_LOCK_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；结尾 RAISE EXCEPTION 'S3_LOCK_PASS' 回滚（库净增 0）。
-- 覆盖：owner 新增两菜 → 模拟首单（submit_order 置 menu_locked=true）→ 旧菜同步/移出被拒 MENU_LOCKED →
--       新菜仍可加入（即时快照）→ 幂等加入旧菜不重写快照。
DO $$
DECLARE
  v_owner text := 'wx:s3-lock-owner';
  v_fam bigint;
  v_mid bigint;
  v_d1 bigint;  -- 旧菜（首单前已关联）
  v_d2 bigint;  -- 旧菜（首单前已关联）
  v_d3 bigint;  -- 新菜（首单后加入）
  v_res jsonb;
  v_menu jsonb;
  v_snap_old jsonb;
  v_snap_after jsonb;
BEGIN
  -- ===== 0. 预置（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES (v_owner, 'S3锁定Owner');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S3锁定家庭', v_owner, 'S3LOCK01') RETURNING id INTO v_fam;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fam, v_owner, 'owner');
  INSERT INTO public.meals (family_id, title, meal_time, people_count, status, owner_id, invite_code)
  VALUES (v_fam, 'S3锁定聚餐', now() + interval '1 day', 4, 'open', v_owner, 'S3LOCK0M') RETURNING id INTO v_mid;
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES (v_mid, v_owner, 'owner');
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by)
  VALUES (v_fam, '旧菜A', '荤菜', 2, 1, v_owner) RETURNING id INTO v_d1;
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by)
  VALUES (v_fam, '旧菜B', '素菜', 2, 1, v_owner) RETURNING id INTO v_d2;
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by)
  VALUES (v_fam, '新菜C', '荤菜', 3, 1, v_owner) RETURNING id INTO v_d3;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- ===== 1. 首单前新增两菜 =====
  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S3_LOCK_FAIL: 新增旧菜A失败 res=%', v_res; END IF;
  v_res := public.add_meal_dish(v_mid, v_d2);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S3_LOCK_FAIL: 新增旧菜B失败 res=%', v_res; END IF;

  -- 记录旧菜A快照（首单前）
  RESET ROLE;
  SELECT md.snapshot INTO v_snap_old FROM public.meal_dishes md WHERE md.meal_id = v_mid AND md.dish_id = v_d1;
  SET LOCAL ROLE authenticated;

  -- ===== 2. 模拟首单：submit_order 置 menu_locked=true =====
  v_res := public.submit_order(v_mid, v_d1, 2, NULL, NULL);
  IF COALESCE(v_res->>'menuLocked', '') <> 'true' THEN RAISE EXCEPTION 'S3_LOCK_FAIL: 首单未锁菜单 res=%', v_res; END IF;
  v_menu := public.list_meal_menu(v_mid);
  IF COALESCE(v_menu->>'menuLocked', '') <> 'true' THEN RAISE EXCEPTION 'S3_LOCK_FAIL: 菜单未反映锁定 menu=%', v_menu; END IF;
  IF COALESCE(v_menu->>'canManage', '') <> 'true' THEN RAISE EXCEPTION 'S3_LOCK_FAIL: 锁定后 owner 仍可管理 canManage 应 true menu=%', v_menu; END IF;

  -- ===== 3. 旧菜同步被拒 MENU_LOCKED =====
  BEGIN
    PERFORM public.sync_meal_dish_snapshot(v_mid, v_d1);
    RAISE EXCEPTION 'S3_LOCK_FAIL: 锁定后同步旧菜A竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S3_LOCK_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'MENU_LOCKED' THEN RAISE EXCEPTION 'S3_LOCK_FAIL: 锁定后同步应 MENU_LOCKED got=%', SQLERRM; END IF;
  END;
  -- ===== 3b. 旧菜移出被拒 MENU_LOCKED =====
  BEGIN
    PERFORM public.remove_meal_dish(v_mid, v_d1);
    RAISE EXCEPTION 'S3_LOCK_FAIL: 锁定后移出旧菜A竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S3_LOCK_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'MENU_LOCKED' THEN RAISE EXCEPTION 'S3_LOCK_FAIL: 锁定后移出应 MENU_LOCKED got=%', SQLERRM; END IF;
  END;

  -- ===== 4. 新菜仍可加入（即时快照）=====
  v_res := public.add_meal_dish(v_mid, v_d3);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'enabled', '') <> 'true'
     OR COALESCE(v_res->'snapshot'->>'name', '') <> '新菜C' THEN
    RAISE EXCEPTION 'S3_LOCK_FAIL: 锁定后加入新菜失败 res=%', v_res;
  END IF;
  v_menu := public.list_meal_menu(v_mid);
  IF jsonb_array_length(v_menu->'items') <> 3 THEN
    RAISE EXCEPTION 'S3_LOCK_FAIL: 锁定后菜单应 3 项 items=%', v_menu->'items';
  END IF;

  -- ===== 5. 幂等加入旧菜不重写快照（菜品库已改字段）=====
  RESET ROLE;
  UPDATE public.dishes SET name = '旧菜A(库改)', version = 9 WHERE id = v_d1;
  SET LOCAL ROLE authenticated;
  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'enabled', '') <> 'true' THEN
    RAISE EXCEPTION 'S3_LOCK_FAIL: 幂等加入旧菜A失败 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT md.snapshot INTO v_snap_after FROM public.meal_dishes md WHERE md.meal_id = v_mid AND md.dish_id = v_d1;
  IF v_snap_after IS DISTINCT FROM v_snap_old THEN
    RAISE EXCEPTION 'S3_LOCK_FAIL: 幂等加入不应重写快照 before=% after=%', v_snap_old, v_snap_after;
  END IF;
  SET LOCAL ROLE authenticated;

  RAISE EXCEPTION 'S3_LOCK_PASS';
END $$;
