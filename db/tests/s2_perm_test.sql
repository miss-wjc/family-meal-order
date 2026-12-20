-- S2 权限与软删可见性 SQL 事务级测试（S2_PERM_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；块内建临时用户/家庭（甲家 Owner/Member、乙家 Owner、Outsider），
--       SET LOCAL ROLE authenticated + request.jwt.claims 切换身份；结尾 RAISE EXCEPTION 'S2_PERM_PASS' 回滚（库净增 0）。
-- 覆盖：未登录 5 函数（含查无行/非成员家庭）→ UNAUTHENTICATED；outsider 读/写 → FORBIDDEN 且库不变；
--       普通成员可读列表/详情（viewer.isOwner=false / canEdit=false），但 save_dish 新建/更新、save_dish_steps、delete_dish → FORBIDDEN 且库不变；
--       成员跨家庭访问乙家 → FORBIDDEN；Owner 误用 p_family_id / 越家庭更新 → FAMILY_MISMATCH，越权操作乙家 → FORBIDDEN；
--       Owner 软删后：行保留（deleted_at/updated_at 同步、version+1、steps 不动）、列表/分类/搜索隐藏、详情/更新/存步骤/重复删除 → DISH_DELETED；
--       family_members.removed_at 置位后成员读写全部 FORBIDDEN。
DO $$
DECLARE
  v_owner text := 'wx:s2-perm-owner';
  v_member text := 'wx:s2-perm-member';
  v_outsider text := 'wx:s2-perm-outsider';
  v_owner2 text := 'wx:s2-perm-owner2';
  v_fam_a bigint;
  v_fam_b bigint;
  v_a1 bigint;
  v_a2 bigint;
  v_b1 bigint;
  v_res jsonb;
  v_det jsonb;
  v_list jsonb;
  v_row public.dishes%ROWTYPE;
  v_row2 public.dishes%ROWTYPE;
  v_arr text[];
  v_sql text;
  v_cnt bigint;
  v_ts_re text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$';
BEGIN
  -- ===== 0. 预置：临时用户 + 甲家（owner/member）、乙家（owner2）（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES
    (v_owner, 'S2权限Owner'), (v_member, 'S2权限成员'), (v_outsider, 'S2权限路人'), (v_owner2, 'S2权限乙Owner');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S2权限测试甲', v_owner, 'S2PERM01') RETURNING id INTO v_fam_a;
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S2权限测试乙', v_owner2, 'S2PERM02') RETURNING id INTO v_fam_b;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES
    (v_fam_a, v_owner, 'owner'), (v_fam_a, v_member, 'member'), (v_fam_b, v_owner2, 'owner');

  -- ===== 1. 甲家 Owner：新建甲菜一（含合法存储 path）、甲菜二 + 存 2 步 =====
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_res := public.save_dish(
    p_family_id => v_fam_a, p_name => '甲菜一', p_category => '荤菜',
    p_ingredients => '[{"name":"五花肉","amount":500,"unit":"g"}]'::jsonb, p_standard_servings => 2,
    p_cookware => '砂锅', p_difficulty => 'easy', p_image_url => 'shared/wx:s2-perm-owner/dishes/perm0001.png'
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Owner 新建甲菜一失败 res=%', v_res;
  END IF;
  v_a1 := (v_res->>'dishId')::bigint;

  v_res := public.save_dish(p_family_id => v_fam_a, p_name => '甲菜二', p_category => '素菜');
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Owner 新建甲菜二失败 res=%', v_res;
  END IF;
  v_a2 := (v_res->>'dishId')::bigint;

  v_res := public.save_dish_steps(
    p_dish_id => v_a2, p_version => 1,
    p_steps => '[{"order":1,"text":"择菜洗净"},{"order":2,"text":"清炒出锅","durationMin":3}]'::jsonb
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 2 OR COALESCE((v_res->>'stepCount')::integer, -1) <> 2 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Owner 存甲菜二步骤失败 res=%', v_res;
  END IF;

  -- Owner 正向读：列表 / 详情（viewer.isOwner=true, canEdit=true）
  v_list := public.list_dishes(v_fam_a);
  IF COALESCE(v_list->>'ok', '') <> 'true' OR v_list->>'familyName' <> 'S2权限测试甲'
     OR v_list->'viewer'->>'isOwner' IS DISTINCT FROM 'true'
     OR (v_list->>'total')::integer <> 2 OR jsonb_array_length(v_list->'items') <> 2
     OR jsonb_array_length(v_list->'categories') <> 2 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Owner 读列表异常 list=%', v_list;
  END IF;
  v_det := public.get_dish_detail(v_a2);
  IF COALESCE(v_det->>'ok', '') <> 'true' OR v_det->'viewer'->>'isOwner' IS DISTINCT FROM 'true'
     OR v_det->'viewer'->>'canEdit' IS DISTINCT FROM 'true' OR v_det->'dish'->>'name' <> '甲菜二'
     OR (v_det->'dish'->>'version')::integer <> 2 OR jsonb_array_length(v_det->'dish'->'steps') <> 2 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Owner 读详情异常 det=%', v_det;
  END IF;

  -- ===== 2. 乙家 Owner：新建乙菜一 =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner2, 'role', 'authenticated')::text, true);
  v_res := public.save_dish(p_family_id => v_fam_b, p_name => '乙菜一');
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 乙家 Owner 新建乙菜一失败 res=%', v_res;
  END IF;
  v_b1 := (v_res->>'dishId')::bigint;

  -- ===== 3. 未登录（清空 claims）→ 5 个函数全部 UNAUTHENTICATED =====
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '{}', true);
  v_arr := ARRAY[
    format('SELECT public.list_dishes(%s)', v_fam_a),
    format('SELECT public.list_dishes(%s)', v_fam_b),
    format('SELECT public.list_dishes(%s, %L, %L)', v_fam_a, '荤菜', '甲'),
    format('SELECT public.get_dish_detail(%s)', v_a1),
    'SELECT public.get_dish_detail(900000000)',
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fam_a, '未登录菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_a, v_a1, '未登录改'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 2)', v_fam_a, v_a2, '未登录改'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_a1, '[]'),
    'SELECT public.save_dish_steps(p_dish_id => 900000000, p_version => 1, p_steps => ''[]''::jsonb)',
    format('SELECT public.delete_dish(%s)', v_a1),
    format('SELECT public.delete_dish(%s)', v_a2),
    'SELECT public.delete_dish(900000000)'
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 未登录调用竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'UNAUTHENTICATED' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 未登录应 UNAUTHENTICATED got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;

  -- ===== 4. Outsider（非任何家庭在册成员）：读写一律 FORBIDDEN =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  v_arr := ARRAY[
    format('SELECT public.list_dishes(%s)', v_fam_a),
    format('SELECT public.list_dishes(%s, %L, %L, %s)', v_fam_a, '荤菜', '甲', 1),
    format('SELECT public.list_dishes(%s)', v_fam_b),
    format('SELECT public.get_dish_detail(%s)', v_a1),
    format('SELECT public.get_dish_detail(%s)', v_a2),
    format('SELECT public.get_dish_detail(%s)', v_b1),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fam_a, '路人菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fam_b, '路人乙菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_a, v_a1, '路人改'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 2)', v_fam_a, v_a2, '路人改'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_b, v_b1, '路人改乙'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_a1, '[]'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 2, p_steps => %L::jsonb)', v_a2, '[]'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_b1, '[]'),
    format('SELECT public.delete_dish(%s)', v_a1),
    format('SELECT public.delete_dish(%s)', v_a2),
    format('SELECT public.delete_dish(%s)', v_b1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: Outsider 调用竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FORBIDDEN' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: Outsider 应 FORBIDDEN got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;

  -- Outsider 尝试后数据未变（管理员核对）
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_a1;
  SELECT * INTO v_row2 FROM public.dishes WHERE id = v_a2;
  IF v_row.name <> '甲菜一' OR v_row.category <> '荤菜' OR v_row.version <> 1 OR v_row.steps <> '[]'::jsonb
     OR v_row.deleted_at IS NOT NULL OR v_row.image_url IS DISTINCT FROM 'shared/wx:s2-perm-owner/dishes/perm0001.png' THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Outsider 越权后甲菜一被改动 row=%', to_jsonb(v_row);
  END IF;
  IF v_row2.name <> '甲菜二' OR v_row2.version <> 2 OR jsonb_array_length(v_row2.steps) <> 2 OR v_row2.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Outsider 越权后甲菜二被改动 row=%', to_jsonb(v_row2);
  END IF;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_b1;
  IF v_row.name <> '乙菜一' OR v_row.version <> 1 OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Outsider 越权后乙菜一被改动 row=%', to_jsonb(v_row);
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id IN (v_fam_a, v_fam_b);
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Outsider 越权后菜品行数=%（应 3）', v_cnt;
  END IF;
  SET LOCAL ROLE authenticated;

  -- ===== 5. 普通成员（甲家 role=member）：可读列表/详情（isOwner=false, canEdit=false）=====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  v_list := public.list_dishes(v_fam_a);
  IF COALESCE(v_list->>'ok', '') <> 'true' OR v_list->>'familyName' <> 'S2权限测试甲'
     OR v_list->'viewer'->>'isOwner' IS DISTINCT FROM 'false'
     OR (SELECT count(*) FROM jsonb_object_keys(v_list->'viewer')) <> 1
     OR (v_list->>'total')::integer <> 2 OR (v_list->>'page')::integer <> 1 OR (v_list->>'pageSize')::integer <> 20
     OR v_list->>'hasMore' IS DISTINCT FROM 'false'
     OR jsonb_array_length(v_list->'items') <> 2 OR jsonb_array_length(v_list->'categories') <> 2 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员读列表异常 list=%', v_list;
  END IF;
  v_det := public.get_dish_detail(v_a2);
  IF COALESCE(v_det->>'ok', '') <> 'true'
     OR v_det->'viewer'->>'isOwner' IS DISTINCT FROM 'false' OR v_det->'viewer'->>'canEdit' IS DISTINCT FROM 'false'
     OR v_det->'dish'->>'name' <> '甲菜二' OR (v_det->'dish'->>'version')::integer <> 2
     OR jsonb_array_length(v_det->'dish'->'steps') <> 2 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员读详情异常 det=%', v_det;
  END IF;
  v_det := public.get_dish_detail(v_a1);
  IF COALESCE(v_det->>'ok', '') <> 'true' OR v_det->'viewer'->>'canEdit' IS DISTINCT FROM 'false' OR v_det->'dish'->>'name' <> '甲菜一' THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员读甲菜一详情异常 det=%', v_det;
  END IF;

  -- 成员写操作 / 跨家庭访问 → FORBIDDEN
  v_arr := ARRAY[
    format('SELECT public.list_dishes(%s)', v_fam_b),
    format('SELECT public.get_dish_detail(%s)', v_b1),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fam_a, '成员菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fam_b, '成员乙菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_a, v_a1, '成员改一'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 2)', v_fam_a, v_a2, '成员改二'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => 900000000, p_name => %L, p_version => 1)', v_fam_a, '成员改无'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_a, v_b1, '成员改乙'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_b, v_b1, '成员在乙改乙'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_a1, '[{"order":1,"text":"成员篡改"}]'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 2, p_steps => %L::jsonb)', v_a2, '[]'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_b1, '[]'),
    format('SELECT public.delete_dish(%s)', v_a1),
    format('SELECT public.delete_dish(%s)', v_a2),
    format('SELECT public.delete_dish(%s)', v_b1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 成员越权调用竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FORBIDDEN' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 成员越权应 FORBIDDEN got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;

  -- 成员越权尝试后数据未变（管理员核对）
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_a1;
  SELECT * INTO v_row2 FROM public.dishes WHERE id = v_a2;
  IF v_row.name <> '甲菜一' OR v_row.version <> 1 OR v_row.steps <> '[]'::jsonb OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员越权后甲菜一被改动 row=%', to_jsonb(v_row);
  END IF;
  IF v_row2.name <> '甲菜二' OR v_row2.version <> 2 OR jsonb_array_length(v_row2.steps) <> 2 OR v_row2.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员越权后甲菜二被改动 row=%', to_jsonb(v_row2);
  END IF;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_b1;
  IF v_row.name <> '乙菜一' OR v_row.version <> 1 OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员越权后乙菜一被改动 row=%', to_jsonb(v_row);
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id IN (v_fam_a, v_fam_b);
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员越权后菜品行数=%（应 3）', v_cnt;
  END IF;
  SET LOCAL ROLE authenticated;

  -- ===== 6. Owner 用错 p_family_id / 越家庭更新 → FAMILY_MISMATCH；越权操作乙家 → FORBIDDEN =====
  -- 乙家 Owner 传 p_family_id=乙家 去改甲家菜品（is_family_owner 为真，进入行锁后发现归属不符）
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner2, 'role', 'authenticated')::text, true);
  v_arr := ARRAY[
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_b, v_a1, '乙改甲一'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 2)', v_fam_b, v_a2, '乙改甲二')
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 乙家 Owner 误用 p_family_id 竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FAMILY_MISMATCH' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 乙家 Owner 用错 p_family_id 应 FAMILY_MISMATCH got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;
  -- 甲家 Owner：拿 p_family_id=甲家 去改乙家菜品 → FAMILY_MISMATCH；以甲家身份操作乙家（非乙家 Owner）→ FORBIDDEN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_arr := ARRAY[
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_a, v_b1, '甲改乙菜')
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 甲家 Owner 越家庭更新竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FAMILY_MISMATCH' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 甲家 Owner 用错 p_family_id 应 FAMILY_MISMATCH got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;
  v_arr := ARRAY[
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fam_b, '甲在乙家新建'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_b, v_b1, '甲在乙家改'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_b1, '[]'),
    format('SELECT public.delete_dish(%s)', v_b1),
    format('SELECT public.list_dishes(%s)', v_fam_b),
    format('SELECT public.get_dish_detail(%s)', v_b1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 甲家 Owner 越权操作乙家竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FORBIDDEN' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 甲家 Owner 越权操作乙家应 FORBIDDEN got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;
  -- 管理员核对：三菜均未被跨家庭操作改动
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_a1;
  SELECT * INTO v_row2 FROM public.dishes WHERE id = v_a2;
  IF v_row.name <> '甲菜一' OR v_row.version <> 1 OR v_row.steps <> '[]'::jsonb OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 跨家庭操作后甲菜一被改动 row=%', to_jsonb(v_row);
  END IF;
  IF v_row2.name <> '甲菜二' OR v_row2.version <> 2 OR jsonb_array_length(v_row2.steps) <> 2 OR v_row2.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 跨家庭操作后甲菜二被改动 row=%', to_jsonb(v_row2);
  END IF;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_b1;
  IF v_row.family_id <> v_fam_b OR v_row.name <> '乙菜一' OR v_row.version <> 1 OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 跨家庭操作后乙菜一被改动 row=%', to_jsonb(v_row);
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id IN (v_fam_a, v_fam_b);
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 跨家庭操作后菜品行数=%（应 3）', v_cnt;
  END IF;
  SET LOCAL ROLE authenticated;

  -- ===== 7. Owner 软删甲菜二：行保留、列表/分类/搜索隐藏、后续操作 DISH_DELETED =====
  v_res := public.delete_dish(v_a2);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR (v_res->>'dishId')::bigint <> v_a2
     OR (v_res->>'deletedAt') !~ v_ts_re
     OR (SELECT count(*) FROM jsonb_object_keys(v_res)) <> 3 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: Owner 软删甲菜二返回异常 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT * INTO v_row2 FROM public.dishes WHERE id = v_a2;
  IF v_row2.deleted_at IS NULL OR v_row2.updated_at <> v_row2.deleted_at OR v_row2.version <> 3
     OR jsonb_array_length(v_row2.steps) <> 2 OR v_row2.name <> '甲菜二' OR v_row2.steps->0->>'text' <> '择菜洗净' THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 软删后行状态异常（应保留行/步骤、version=3、updated_at=deleted_at） row=%', to_jsonb(v_row2);
  END IF;
  SET LOCAL ROLE authenticated;

  v_list := public.list_dishes(v_fam_a);
  IF COALESCE(v_list->>'ok', '') <> 'true' OR (v_list->>'total')::integer <> 1
     OR jsonb_array_length(v_list->'items') <> 1 OR (v_list->'items'->0->>'dishId')::bigint <> v_a1
     OR jsonb_array_length(v_list->'categories') <> 1 OR v_list->'categories'->0->>'name' <> '荤菜'
     OR (v_list->'categories'->0->>'count')::integer <> 1 OR v_list->>'hasMore' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 软删后列表/分类未隐藏 list=%', v_list;
  END IF;
  v_list := public.list_dishes(v_fam_a, '素菜');
  IF (v_list->>'total')::integer <> 0 OR v_list->'items' <> '[]'::jsonb OR jsonb_array_length(v_list->'categories') <> 1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 软删后按分类仍命中 list=%', v_list;
  END IF;
  v_list := public.list_dishes(v_fam_a, NULL, '甲菜二');
  IF (v_list->>'total')::integer <> 0 OR v_list->'items' <> '[]'::jsonb THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 软删后搜索仍命中 list=%', v_list;
  END IF;

  -- Owner 对已软删菜品：详情 / 更新（版本正确/NULL/过期）/ 存步骤（版本正确/过期）/ 再删 → 一律 DISH_DELETED
  v_arr := ARRAY[
    format('SELECT public.get_dish_detail(%s)', v_a2),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 3)', v_fam_a, v_a2, '改已删菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => NULL)', v_fam_a, v_a2, '改已删菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_a, v_a2, '改已删菜'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 3, p_steps => %L::jsonb)', v_a2, '[]'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_a2, '[]'),
    format('SELECT public.delete_dish(%s)', v_a2)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: Owner 操作已软删菜品竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'DISH_DELETED' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: Owner 操作已软删菜品应 DISH_DELETED got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;
  RESET ROLE;
  SELECT * INTO v_row2 FROM public.dishes WHERE id = v_a2;
  IF v_row2.name <> '甲菜二' OR v_row2.version <> 3 OR jsonb_array_length(v_row2.steps) <> 2 OR v_row2.deleted_at IS NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 已软删菜品被后续拒绝操作改动 row=%', to_jsonb(v_row2);
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id IN (v_fam_a, v_fam_b);
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 软删后物理行数=%（应 3，软删不物理删除）', v_cnt;
  END IF;
  SET LOCAL ROLE authenticated;

  -- 成员对已软删菜品：详情 DISH_DELETED；写操作仍先 FORBIDDEN（权限先于已删/版本判断）
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  v_list := public.list_dishes(v_fam_a);
  IF (v_list->>'total')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 1 OR (v_list->'items'->0->>'dishId')::bigint <> v_a1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员视角软删菜品未隐藏 list=%', v_list;
  END IF;
  v_arr := ARRAY[format('SELECT public.get_dish_detail(%s)', v_a2)];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 成员读已软删菜品详情竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'DISH_DELETED' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 成员读已软删菜品应 DISH_DELETED got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;
  v_arr := ARRAY[
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 3)', v_fam_a, v_a2, '成员改已删'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 3, p_steps => %L::jsonb)', v_a2, '[]'),
    format('SELECT public.delete_dish(%s)', v_a2)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 成员操作已软删菜品竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FORBIDDEN' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 成员操作已软删菜品应 FORBIDDEN got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;

  -- ===== 8. 成员被移除（family_members.removed_at 置位）后：读/写一律 FORBIDDEN =====
  RESET ROLE;
  UPDATE public.family_members SET removed_at = now()
  WHERE family_id = v_fam_a AND user_id = v_member AND removed_at IS NULL;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 置成员 removed_at 影响行数=%（应 1）', v_cnt;
  END IF;
  SET LOCAL ROLE authenticated;
  v_arr := ARRAY[
    format('SELECT public.list_dishes(%s)', v_fam_a),
    format('SELECT public.get_dish_detail(%s)', v_a1),
    format('SELECT public.get_dish_detail(%s)', v_a2),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fam_a, '移除后成员新建'),
    format('SELECT public.save_dish(p_family_id => %s, p_dish_id => %s, p_name => %L, p_version => 1)', v_fam_a, v_a1, '移除后成员改'),
    format('SELECT public.save_dish_steps(p_dish_id => %s, p_version => 1, p_steps => %L::jsonb)', v_a1, '[]'),
    format('SELECT public.delete_dish(%s)', v_a1)
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_PERM_FAIL: 被移除成员调用竟成功 sql=%', left(v_sql, 120);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_PERM_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FORBIDDEN' THEN
        RAISE EXCEPTION 'S2_PERM_FAIL: 被移除成员应 FORBIDDEN got=% sql=%', SQLERRM, left(v_sql, 120);
      END IF;
    END;
  END LOOP;

  -- 成员被移除后 Owner 仍可正常读列表
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_list := public.list_dishes(v_fam_a);
  IF COALESCE(v_list->>'ok', '') <> 'true' OR v_list->'viewer'->>'isOwner' IS DISTINCT FROM 'true'
     OR (v_list->>'total')::integer <> 1 OR (v_list->'items'->0->>'dishId')::bigint <> v_a1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 成员移除后 Owner 读列表异常 list=%', v_list;
  END IF;

  -- ===== 9. 收尾核对（管理员）：甲菜一未变；甲菜二保持软删态；乙菜一未变；成员关系仅 Owner 在册 =====
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_a1;
  IF v_row.family_id <> v_fam_a OR v_row.name <> '甲菜一' OR v_row.category <> '荤菜' OR v_row.version <> 1
     OR v_row.steps <> '[]'::jsonb OR v_row.deleted_at IS NOT NULL
     OR v_row.image_url IS DISTINCT FROM 'shared/wx:s2-perm-owner/dishes/perm0001.png'
     OR v_row.ingredients <> '[{"name":"五花肉","amount":500,"unit":"g"}]'::jsonb
     OR v_row.standard_servings <> 2 OR v_row.cookware <> '砂锅' OR v_row.difficulty <> 'easy' THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 收尾甲菜一状态异常 row=%', to_jsonb(v_row);
  END IF;
  SELECT * INTO v_row2 FROM public.dishes WHERE id = v_a2;
  IF v_row2.family_id <> v_fam_a OR v_row2.name <> '甲菜二' OR v_row2.version <> 3
     OR jsonb_array_length(v_row2.steps) <> 2 OR v_row2.deleted_at IS NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 收尾甲菜二状态异常 row=%', to_jsonb(v_row2);
  END IF;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_b1;
  IF v_row.family_id <> v_fam_b OR v_row.name <> '乙菜一' OR v_row.version <> 1
     OR v_row.steps <> '[]'::jsonb OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 收尾乙菜一状态异常 row=%', to_jsonb(v_row);
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id IN (v_fam_a, v_fam_b);
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 收尾菜品物理行数=%（应 3）', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.family_members WHERE family_id = v_fam_a AND removed_at IS NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 收尾甲家在册成员数=%（应 1，仅 Owner）', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.family_members WHERE family_id = v_fam_a AND user_id = v_member AND removed_at IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'S2_PERM_FAIL: 收尾成员移除记录异常 cnt=%（应 1）', v_cnt;
  END IF;

  RAISE EXCEPTION 'S2_PERM_PASS';
END $$;
