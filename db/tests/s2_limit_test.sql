-- S2 家庭菜品上限（单家庭在册未删 ≤200）SQL 事务级测试（S2_LIMIT_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；块内建临时用户/临时家庭，Owner 先 RPC 建 1 道，再由管理员（事务内）补插 199 道凑满 200；
--       SET LOCAL ROLE authenticated + request.jwt.claims 模拟 Owner；结尾 RAISE EXCEPTION 'S2_LIMIT_PASS' 回滚（库净增 0）。
-- 覆盖：满 200 时新建第 201 道 → FAMILY_DISH_LIMIT（且先于字段校验）；满额时更新已有菜品仍允许（上限只约束新建）；
--       软删 1 道（在册 199）后可再建 1 道补回 200，再建被拒；再软删 2 道可连续补建 2 道，第 3 道被拒；
--       重复软删已删菜品 DISH_DELETED 不改变在册数、不会释放名额；最终在册 200 / 软删 3 / 物理行 203（原 200 + 补位 3）；列表 total=200、分页与分类聚合（未分类 197 / 素菜 2 / 家常菜 1）一致。
DO $$
DECLARE
  v_owner text := 'wx:s2-limit-owner';
  v_fid bigint;
  v_seed bigint;
  v_f1 bigint;
  v_f2 bigint;
  v_f3 bigint;
  v_new1 bigint;
  v_new2 bigint;
  v_new3 bigint;
  v_res jsonb;
  v_list jsonb;
  v_cnt bigint;
  v_active bigint;
  v_phys bigint;
  v_sql text;
  v_arr text[];
BEGIN
  -- ===== 0. 预置：临时用户 + 临时家庭（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES (v_owner, 'S2上限Owner');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S2上限测试家', v_owner, 'S2LIMIT1') RETURNING id INTO v_fid;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fid, v_owner, 'owner');

  -- ===== 1. Owner 经 RPC 建种子菜，管理员补插 199 道 → 在册 200 =====
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.save_dish(p_family_id => v_fid, p_name => '上限种子菜');
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 种子菜新建失败 res=%', v_res;
  END IF;
  v_seed := (v_res->>'dishId')::bigint;

  RESET ROLE;
  INSERT INTO public.dishes (family_id, name)
  SELECT v_fid, '上限填充菜' || g FROM generate_series(1, 199) AS g;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 199 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 管理员补插行数=%（应 199）', v_cnt;
  END IF;
  SELECT count(*) FILTER (WHERE deleted_at IS NULL), count(*) INTO v_active, v_phys
  FROM public.dishes WHERE family_id = v_fid;
  IF v_active <> 200 OR v_phys <> 200 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 凑满后在册/物理行数=%/%（应 200/200）', v_active, v_phys;
  END IF;
  SELECT id INTO v_f1 FROM public.dishes WHERE family_id = v_fid AND name = '上限填充菜1';
  SELECT id INTO v_f2 FROM public.dishes WHERE family_id = v_fid AND name = '上限填充菜2';
  SELECT id INTO v_f3 FROM public.dishes WHERE family_id = v_fid AND name = '上限填充菜3';
  IF v_f1 IS NULL OR v_f2 IS NULL OR v_f3 IS NULL THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 未定位到填充菜 id f1=% f2=% f3=%', v_f1, v_f2, v_f3;
  END IF;
  SET LOCAL ROLE authenticated;

  -- 满 200 列表分页：total=200；第 10 页 20 条 hasMore=false；第 11 页空
  v_list := public.list_dishes(v_fid, NULL, NULL, 10);
  IF COALESCE(v_list->>'ok', '') <> 'true' OR (v_list->>'total')::integer <> 200
     OR v_list->>'pageSize' IS DISTINCT FROM '20' OR v_list->>'hasMore' IS DISTINCT FROM 'false'
     OR jsonb_array_length(v_list->'items') <> 20
     OR jsonb_array_length(v_list->'categories') <> 1 OR v_list->'categories'->0->>'name' <> '未分类'
     OR (v_list->'categories'->0->>'count')::integer <> 200 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 满 200 时列表第 10 页异常 list=%', v_list;
  END IF;
  v_list := public.list_dishes(v_fid, NULL, NULL, 11);
  IF (v_list->>'total')::integer <> 200 OR v_list->>'hasMore' IS DISTINCT FROM 'false' OR v_list->'items' <> '[]'::jsonb THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 满 200 时列表第 11 页应空 list=%', v_list;
  END IF;

  -- ===== 2. 在册 200 时新建第 201 道 → FAMILY_DISH_LIMIT（先于字段校验）=====
  v_arr := ARRAY[
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fid, '第201道菜'),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L, p_category => %L, p_ingredients => %L::jsonb, p_tags => %L::jsonb, p_dietary_tags => %L::jsonb, p_standard_servings => 2, p_cookware => %L, p_difficulty => %L, p_image_url => %L)', v_fid, '第201道全字段', '荤菜', '[{"name":"盐","amount":"适量","unit":"适量"}]', '["费时"]', '["花生"]', '砂锅', 'easy', 'shared/wx:s2-limit-owner/dishes/limit0001.png'),
    -- 非法字段（空名 / 超长分类 / 非法图片 / 非法步骤无关）仍先报 FAMILY_DISH_LIMIT，证明上限校验先于字段校验
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L)', v_fid, ''),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L, p_standard_servings => 0)', v_fid, '第201道坏份数'),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L, p_image_url => %L)', v_fid, '第201道坏图', 'https://example.com/a.png'),
    format('SELECT public.save_dish(p_family_id => %s, p_name => %L, p_tags => %L::jsonb)', v_fid, '第201道坏标签', '["12345678901"]')
  ];
  FOREACH v_sql IN ARRAY v_arr LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'S2_LIMIT_FAIL: 满 200 时新建竟成功 sql=%', left(v_sql, 140);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_LIMIT_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'FAMILY_DISH_LIMIT' THEN
        RAISE EXCEPTION 'S2_LIMIT_FAIL: 满 200 时新建应 FAMILY_DISH_LIMIT got=% sql=%', SQLERRM, left(v_sql, 140);
      END IF;
    END;
  END LOOP;
  RESET ROLE;
  SELECT count(*) FILTER (WHERE deleted_at IS NULL), count(*) INTO v_active, v_phys
  FROM public.dishes WHERE family_id = v_fid;
  IF v_active <> 200 OR v_phys <> 200 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 第 201 道被拒后在册/物理行数=%/%（应 200/200）', v_active, v_phys;
  END IF;
  SET LOCAL ROLE authenticated;

  -- ===== 3. 满额时更新已有菜品仍允许（上限只约束新建；version 1 → 2）=====
  v_res := public.save_dish(p_family_id => v_fid, p_dish_id => v_seed, p_name => '上限种子菜改', p_category => '家常菜', p_version => 1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'false'
     OR COALESCE((v_res->>'version')::integer, 0) <> 2 OR (v_res->>'dishId')::bigint <> v_seed THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 满 200 时更新已有菜品应成功 res=%', v_res;
  END IF;

  -- ===== 4. 软删 1 道（在册 199）→ 可再建 1 道补回 200 → 再建被拒 =====
  v_res := public.delete_dish(v_f1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR (v_res->>'dishId')::bigint <> v_f1 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 软删上限填充菜1失败 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT count(*) FILTER (WHERE deleted_at IS NULL), count(*) INTO v_active, v_phys
  FROM public.dishes WHERE family_id = v_fid;
  IF v_active <> 199 OR v_phys <> 200 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 软删 1 道后在册/物理行数=%/%（应 199/200）', v_active, v_phys;
  END IF;
  SET LOCAL ROLE authenticated;

  v_res := public.save_dish(p_family_id => v_fid, p_name => '上限补位菜甲');
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 软删 1 道后补建甲应成功 res=%', v_res;
  END IF;
  v_new1 := (v_res->>'dishId')::bigint;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_name => '上限补位菜乙');
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 补回 200 后再建乙竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_LIMIT_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FAMILY_DISH_LIMIT' THEN
      RAISE EXCEPTION 'S2_LIMIT_FAIL: 补回 200 后再建应 FAMILY_DISH_LIMIT got=%', SQLERRM;
    END IF;
  END;

  -- ===== 5. 再软删 2 道（在册 198）→ 可连续补建 2 道（198→199→200）→ 第 3 道被拒 =====
  v_res := public.delete_dish(v_f2);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR (v_res->>'dishId')::bigint <> v_f2 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 软删上限填充菜2失败 res=%', v_res;
  END IF;
  v_res := public.delete_dish(v_f3);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR (v_res->>'dishId')::bigint <> v_f3 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 软删上限填充菜3失败 res=%', v_res;
  END IF;
  RESET ROLE;
  SELECT count(*) FILTER (WHERE deleted_at IS NULL), count(*) INTO v_active, v_phys
  FROM public.dishes WHERE family_id = v_fid;
  IF v_active <> 198 OR v_phys <> 201 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 再软删 2 道后在册/物理行数=%/%（应 198/201：原 200 + 补位菜甲 1）', v_active, v_phys;
  END IF;
  SET LOCAL ROLE authenticated;

  v_res := public.save_dish(p_family_id => v_fid, p_name => '上限补位菜丙', p_category => '素菜');
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 软删 2 道后补建丙应成功 res=%', v_res;
  END IF;
  v_new2 := (v_res->>'dishId')::bigint;
  v_res := public.save_dish(p_family_id => v_fid, p_name => '上限补位菜丁', p_category => '素菜');
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 软删 2 道后补建丁应成功 res=%', v_res;
  END IF;
  v_new3 := (v_res->>'dishId')::bigint;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_name => '上限补位菜戊');
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 连续补建 2 道回到 200 后再建戊竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_LIMIT_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FAMILY_DISH_LIMIT' THEN
      RAISE EXCEPTION 'S2_LIMIT_FAIL: 回到 200 后再建应 FAMILY_DISH_LIMIT got=%', SQLERRM;
    END IF;
  END;

  -- ===== 6. 重复软删已删菜品 DISH_DELETED：不改变在册数、不释放名额 =====
  BEGIN
    PERFORM public.delete_dish(v_f1);
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 重复软删上限填充菜1竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_LIMIT_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_DELETED' THEN
      RAISE EXCEPTION 'S2_LIMIT_FAIL: 重复软删应 DISH_DELETED got=%', SQLERRM;
    END IF;
  END;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_name => '上限补位菜己');
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 重复软删后在册仍 200，再建己竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_LIMIT_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'FAMILY_DISH_LIMIT' THEN
      RAISE EXCEPTION 'S2_LIMIT_FAIL: 重复软删后再建应 FAMILY_DISH_LIMIT got=%', SQLERRM;
    END IF;
  END;

  -- ===== 7. 收尾核对：列表 total=200 / 分类聚合（未分类 197 + 素菜 2 + 家常菜 1，按 count DESC）；在册 200 / 软删 3 / 物理 203 =====
  v_list := public.list_dishes(v_fid);
  IF COALESCE(v_list->>'ok', '') <> 'true' OR (v_list->>'total')::integer <> 200
     OR (v_list->>'page')::integer <> 1 OR v_list->>'pageSize' IS DISTINCT FROM '20' OR v_list->>'hasMore' IS DISTINCT FROM 'true'
     OR jsonb_array_length(v_list->'items') <> 20
     OR jsonb_array_length(v_list->'categories') <> 3
     OR v_list->'categories'->0->>'name' <> '未分类' OR (v_list->'categories'->0->>'count')::integer <> 197
     OR v_list->'categories'->1->>'name' <> '素菜' OR (v_list->'categories'->1->>'count')::integer <> 2
     OR v_list->'categories'->2->>'name' <> '家常菜' OR (v_list->'categories'->2->>'count')::integer <> 1 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾列表/分类聚合异常 list=%', v_list;
  END IF;
  v_list := public.list_dishes(v_fid, '素菜');
  IF (v_list->>'total')::integer <> 2 OR jsonb_array_length(v_list->'items') <> 2 OR v_list->>'hasMore' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾按分类素菜筛选异常 list=%', v_list;
  END IF;
  v_list := public.list_dishes(v_fid, NULL, NULL, 10);
  IF (v_list->>'total')::integer <> 200 OR jsonb_array_length(v_list->'items') <> 20 OR v_list->>'hasMore' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾第 10 页异常 list=%', v_list;
  END IF;

  RESET ROLE;
  SELECT count(*) FILTER (WHERE deleted_at IS NULL), count(*) INTO v_active, v_phys
  FROM public.dishes WHERE family_id = v_fid;
  IF v_active <> 200 OR v_phys <> 203 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾在册/物理行数=%/%（应 200/203）', v_active, v_phys;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NOT NULL AND id IN (v_f1, v_f2, v_f3);
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾软删行数=%（应 3：f1/f2/f3 保留行）', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NULL AND id IN (v_seed, v_new1, v_new2, v_new3);
  IF v_cnt <> 4 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾种子/补位菜在册数=%（应 4）', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NULL AND id IN (v_f1, v_f2, v_f3);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾已软删菜仍出现在册计数 cnt=%', v_cnt;
  END IF;
  SELECT name INTO v_sql FROM public.dishes WHERE id = v_seed;
  IF v_sql <> '上限种子菜改' THEN
    RAISE EXCEPTION 'S2_LIMIT_FAIL: 收尾种子菜名称=%（应 上限种子菜改）', v_sql;
  END IF;

  RAISE EXCEPTION 'S2_LIMIT_PASS';
END $$;
