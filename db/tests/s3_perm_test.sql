-- S3 权限 SQL 事务级测试（S3_PERM_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；结尾 RAISE EXCEPTION 'S3_PERM_PASS' 回滚（库净增 0）。
-- 覆盖：未登录 UNAUTHENTICATED；非 owner/非家庭 owner 写 FORBIDDEN；非家庭成员读 FORBIDDEN；
--       被餐移除者 REMOVED；closed 状态写 MEAL_LOCKED；越权后库不变。
DO $$
DECLARE
  v_owner text := 'wx:s3-perm-owner';
  v_member text := 'wx:s3-perm-member';
  v_outsider text := 'wx:s3-perm-outsider';
  v_removed text := 'wx:s3-perm-removed';
  v_fam bigint;
  v_mid bigint;
  v_d1 bigint;
  v_res jsonb;
  v_menu jsonb;
  v_arr text[];
  v_sql text;
  v_cnt bigint;
BEGIN
  -- ===== 0. 预置（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES
    (v_owner, 'S3权限Owner'), (v_member, 'S3权限成员'), (v_outsider, 'S3权限路人'), (v_removed, 'S3权限被移除');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S3权限家庭', v_owner, 'S3PERM01') RETURNING id INTO v_fam;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES
    (v_fam, v_owner, 'owner'), (v_fam, v_member, 'member'), (v_fam, v_removed, 'member');
  INSERT INTO public.meals (family_id, title, meal_time, people_count, status, owner_id, invite_code)
  VALUES (v_fam, 'S3权限聚餐', now() + interval '1 day', 4, 'open', v_owner, 'S3PERM0M') RETURNING id INTO v_mid;
  -- owner / member 在册；removed 被本餐移除
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES
    (v_mid, v_owner, 'owner'), (v_mid, v_member, 'member');
  INSERT INTO public.meal_members (meal_id, user_id, role, removed_at) VALUES (v_mid, v_removed, 'member', now());
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by)
  VALUES (v_fam, '权限菜', '素菜', 2, 1, v_owner) RETURNING id INTO v_d1;

  -- owner 先加入菜单（管理员视角调用，先切 owner）
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S3_PERM_FAIL: owner 预置加菜失败 res=%', v_res; END IF;

  -- ===== 1. 未登录：4 个函数全部 UNAUTHENTICATED =====
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '{}', true);
  v_arr := ARRAY[
    format('SELECT public.add_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.remove_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.sync_meal_dish_snapshot(%s,%s)', v_mid, v_d1),
    format('SELECT public.list_meal_menu(%s)', v_mid)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S3_PERM_FAIL: 未登录竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S3_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'UNAUTHENTICATED' THEN RAISE EXCEPTION 'S3_PERM_FAIL: 未登录应 UNAUTHENTICATED got=% sql=%', SQLERRM, left(v_sql, 120); END IF;
    END;
  END LOOP;

  -- ===== 2. 普通成员（非 owner / 非家庭 owner）写 → FORBIDDEN =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  v_arr := ARRAY[
    format('SELECT public.add_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.remove_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.sync_meal_dish_snapshot(%s,%s)', v_mid, v_d1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S3_PERM_FAIL: 普通成员写竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S3_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'S3_PERM_FAIL: 普通成员写应 FORBIDDEN got=% sql=%', SQLERRM, left(v_sql, 120); END IF;
    END;
  END LOOP;
  -- 普通成员可读菜单（can_view_meal 为真，非 manager → canManage=false）
  v_menu := public.list_meal_menu(v_mid);
  IF COALESCE(v_menu->>'ok', '') <> 'true' OR COALESCE(v_menu->>'canManage', '') <> 'false' THEN
    RAISE EXCEPTION 'S3_PERM_FAIL: 普通成员读/canManage异常 menu=%', v_menu;
  END IF;

  -- ===== 3. 非家庭成员（路人）读 → FORBIDDEN；写 → FORBIDDEN =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.list_meal_menu(v_mid);
    RAISE EXCEPTION 'S3_PERM_FAIL: 路人读竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S3_PERM_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'S3_PERM_FAIL: 路人读应 FORBIDDEN got=%', SQLERRM; END IF;
  END;
  v_arr := ARRAY[
    format('SELECT public.add_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.remove_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.sync_meal_dish_snapshot(%s,%s)', v_mid, v_d1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S3_PERM_FAIL: 路人写竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S3_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FORBIDDEN' THEN RAISE EXCEPTION 'S3_PERM_FAIL: 路人写应 FORBIDDEN got=% sql=%', SQLERRM, left(v_sql, 120); END IF;
    END;
  END LOOP;

  -- ===== 4. 被本餐移除者写 → REMOVED =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_removed, 'role', 'authenticated')::text, true);
  v_arr := ARRAY[
    format('SELECT public.add_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.remove_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.sync_meal_dish_snapshot(%s,%s)', v_mid, v_d1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S3_PERM_FAIL: 被移除者写竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S3_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'REMOVED' THEN RAISE EXCEPTION 'S3_PERM_FAIL: 被移除者写应 REMOVED got=% sql=%', SQLERRM, left(v_sql, 120); END IF;
    END;
  END LOOP;

  -- 越权尝试后库不变（管理员核对：仍 1 项、enabled、快照未被改）
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.meal_dishes md WHERE md.meal_id = v_mid;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'S3_PERM_FAIL: 越权后菜单行数=%（应 1）', v_cnt; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.meal_dishes md WHERE md.meal_id = v_mid AND md.dish_id = v_d1 AND md.enabled) THEN
    RAISE EXCEPTION 'S3_PERM_FAIL: 越权后菜被改动';
  END IF;

  -- ===== 5. closed 状态：owner 写被拒 MEAL_LOCKED =====
  UPDATE public.meals SET status = 'closed' WHERE id = v_mid;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_arr := ARRAY[
    format('SELECT public.add_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.remove_meal_dish(%s,%s)', v_mid, v_d1),
    format('SELECT public.sync_meal_dish_snapshot(%s,%s)', v_mid, v_d1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S3_PERM_FAIL: closed 写竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S3_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'MEAL_LOCKED' THEN RAISE EXCEPTION 'S3_PERM_FAIL: closed 写应 MEAL_LOCKED got=% sql=%', SQLERRM, left(v_sql, 120); END IF;
    END;
  END LOOP;

  RAISE EXCEPTION 'S3_PERM_PASS';
END $$;
