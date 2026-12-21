-- S3 校验与聚合 SQL 事务级测试（S3_VALIDATE_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；结尾 RAISE EXCEPTION 'S3_VALIDATE_PASS' 回滚（库净增 0）。
-- 覆盖：不存在/软删/跨家庭菜品被拒；重复加入幂等；list_meal_menu 的 orderedQty 多用户点单聚合正确。
DO $$
DECLARE
  v_owner text := 'wx:s3-val-owner';
  v_m1 text := 'wx:s3-val-m1';
  v_m2 text := 'wx:s3-val-m2';
  v_owner2 text := 'wx:s3-val-owner2';
  v_fam bigint;
  v_fam2 bigint;
  v_mid bigint;
  v_d1 bigint;
  v_d_deleted bigint;
  v_d_b bigint;
  v_res jsonb;
  v_menu jsonb;
  v_snap jsonb;
  v_cnt bigint;
BEGIN
  -- ===== 0. 预置（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES
    (v_owner, 'S3校验Owner'), (v_m1, 'S3校验成员1'), (v_m2, 'S3校验成员2'), (v_owner2, 'S3校验乙Owner');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S3校验家庭甲', v_owner, 'S3VAL001') RETURNING id INTO v_fam;
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S3校验家庭乙', v_owner2, 'S3VAL002') RETURNING id INTO v_fam2;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES
    (v_fam, v_owner, 'owner'), (v_fam, v_m1, 'member'), (v_fam, v_m2, 'member'), (v_fam2, v_owner2, 'owner');
  INSERT INTO public.meals (family_id, title, meal_time, people_count, status, owner_id, invite_code)
  VALUES (v_fam, 'S3校验聚餐', now() + interval '1 day', 4, 'open', v_owner, 'S3VAL00M') RETURNING id INTO v_mid;
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES
    (v_mid, v_owner, 'owner'), (v_mid, v_m1, 'member'), (v_mid, v_m2, 'member');
  -- 甲家正常菜 d1、软删菜 d_del、乙家菜 d_b
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by)
  VALUES (v_fam, '正常菜', '荤菜', 2, 1, v_owner) RETURNING id INTO v_d1;
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by, deleted_at)
  VALUES (v_fam, '软删菜', '素菜', 2, 2, v_owner, now()) RETURNING id INTO v_d_deleted;
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by)
  VALUES (v_fam2, '乙家菜', '荤菜', 2, 1, v_owner2) RETURNING id INTO v_d_b;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- ===== 1. 不存在菜品 → DISH_NOT_FOUND =====
  BEGIN
    PERFORM public.add_meal_dish(v_mid, 900000000);
    RAISE EXCEPTION 'S3_VALIDATE_FAIL: 不存在菜竟加入成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S3_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_NOT_FOUND' THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 不存在菜应 DISH_NOT_FOUND got=%', SQLERRM; END IF;
  END;
  -- ===== 2. 软删菜品 → DISH_DELETED =====
  BEGIN
    PERFORM public.add_meal_dish(v_mid, v_d_deleted);
    RAISE EXCEPTION 'S3_VALIDATE_FAIL: 软删菜竟加入成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S3_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_DELETED' THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 软删菜应 DISH_DELETED got=%', SQLERRM; END IF;
  END;
  -- ===== 3. 跨家庭菜品 → FAMILY_MISMATCH =====
  BEGIN
    PERFORM public.add_meal_dish(v_mid, v_d_b);
    RAISE EXCEPTION 'S3_VALIDATE_FAIL: 跨家庭菜竟加入成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S3_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FAMILY_MISMATCH' THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 跨家庭菜应 FAMILY_MISMATCH got=%', SQLERRM; END IF;
  END;

  -- ===== 4. 正常加入 + 重复加入幂等（不重写快照）=====
  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 正常加菜失败 res=%', v_res; END IF;
  v_snap := v_res->'snapshot';
  RESET ROLE;
  UPDATE public.dishes SET name = '正常菜(库改)', version = 8 WHERE id = v_d1;  -- 改库，验证幂等不重写
  SET LOCAL ROLE authenticated;
  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'enabled', '') <> 'true' THEN
    RAISE EXCEPTION 'S3_VALIDATE_FAIL: 重复加入幂等失败 res=%', v_res;
  END IF;
  IF COALESCE(v_res->'snapshot'->>'name', '') <> '正常菜' THEN
    RAISE EXCEPTION 'S3_VALIDATE_FAIL: 幂等加入不应重写快照 snap=%', v_res->'snapshot';
  END IF;
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.meal_dishes md WHERE md.meal_id = v_mid AND md.dish_id = v_d1;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 重复加入后行数=%（应 1）', v_cnt; END IF;
  SET LOCAL ROLE authenticated;

  -- ===== 5. orderedQty 多用户点单聚合 =====
  -- 成员1 点 2 份
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  v_res := public.submit_order(v_mid, v_d1, 2, NULL, NULL);
  IF (v_res->>'quantity')::integer <> 2 THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 成员1点单失败 res=%', v_res; END IF;
  -- 成员2 点 3 份
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_m2, 'role', 'authenticated')::text, true);
  v_res := public.submit_order(v_mid, v_d1, 3, NULL, NULL);
  IF (v_res->>'quantity')::integer <> 3 THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 成员2点单失败 res=%', v_res; END IF;
  -- 成员1 改单 2→1（upsert，同人同菜唯一），期望总量 1+3=4
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  v_res := public.submit_order(v_mid, v_d1, 1, NULL, NULL);
  IF (v_res->>'quantity')::integer <> 1 THEN RAISE EXCEPTION 'S3_VALIDATE_FAIL: 成员1改单失败 res=%', v_res; END IF;

  v_menu := public.list_meal_menu(v_mid);
  IF jsonb_array_length(v_menu->'items') <> 1 OR (v_menu->'items'->0->>'orderedQty')::integer <> 4 THEN
    RAISE EXCEPTION 'S3_VALIDATE_FAIL: orderedQty 聚合错误（应 4）menu=%', v_menu->'items';
  END IF;
  -- 快照 name 仍为加入时值（未同步，不受库改影响）
  IF COALESCE(v_menu->'items'->0->>'name', '') <> '正常菜' THEN
    RAISE EXCEPTION 'S3_VALIDATE_FAIL: 菜单快照被库改污染 items=%', v_menu->'items';
  END IF;

  RAISE EXCEPTION 'S3_VALIDATE_PASS';
END $$;
