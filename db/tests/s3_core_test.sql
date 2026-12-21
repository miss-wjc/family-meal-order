-- S3 核心链路 SQL 事务级测试（S3_CORE_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；块内建临时用户/家庭/聚餐/菜品（管理员），
--       SET LOCAL ROLE authenticated + request.jwt.claims 切换身份；结尾 RAISE EXCEPTION 'S3_CORE_PASS' 回滚（库净增 0）。
-- 覆盖：owner 新增菜 → 菜单聚合读含快照（字段/排序/orderedQty）→ 同步最新刷新快照/版本 → 移出 → 重新加入（保留 sort_order）。
DO $$
DECLARE
  v_owner text := 'wx:s3-core-owner';
  v_fam bigint;
  v_mid bigint;
  v_d1 bigint;
  v_d2 bigint;
  v_res jsonb;
  v_menu jsonb;
  v_md_mealdish bigint;
  v_md_sort int;
  v_snap_before jsonb;
BEGIN
  -- ===== 0. 预置临时用户 / 家庭 / 聚餐 / 菜品（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES (v_owner, 'S3核心Owner');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S3核心家庭', v_owner, 'S3CORE01') RETURNING id INTO v_fam;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fam, v_owner, 'owner');
  INSERT INTO public.meals (family_id, title, meal_time, people_count, status, owner_id, invite_code)
  VALUES (v_fam, 'S3核心聚餐', now() + interval '1 day', 4, 'open', v_owner, 'S3CORE0M') RETURNING id INTO v_mid;
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES (v_mid, v_owner, 'owner');

  -- 菜品库：d1 全字段 + 步骤；d2 极简
  INSERT INTO public.dishes (family_id, name, category, image_url, ingredients, tags, dietary_tags, standard_servings, cookware, difficulty, steps, version, created_by)
  VALUES (v_fam, '红烧肉', '荤菜', 'shared/wx:s3-core-owner/dishes/d1.png',
          '[{"name":"五花肉","amount":500,"unit":"g"}]'::jsonb,
          '["费时"]'::jsonb, '[]'::jsonb, 4, '炒锅', 'medium',
          '[{"order":1,"text":"焯水","durationMin":5,"tip":"","imageUrl":""}]'::jsonb, 3, v_owner)
  RETURNING id INTO v_d1;
  INSERT INTO public.dishes (family_id, name, category, standard_servings, version, created_by)
  VALUES (v_fam, '拍黄瓜', '素菜', 2, 1, v_owner) RETURNING id INTO v_d2;

  -- ===== 1. owner 新增菜 d1 / d2 =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'enabled', '') <> 'true'
     OR (v_res->>'dishId')::bigint <> v_d1 OR (v_res->>'sortOrder')::integer <> 0
     OR COALESCE(v_res->>'menuLocked', '') <> 'false' THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 新增 d1 返回异常 res=%', v_res;
  END IF;
  IF COALESCE(v_res->'snapshot'->>'name', '') <> '红烧肉'
     OR COALESCE(v_res->'snapshot'->>'imageUrl', '') <> 'shared/wx:s3-core-owner/dishes/d1.png'
     OR (v_res->'snapshot'->>'dishVersion')::integer <> 3
     OR COALESCE(v_res->'snapshot'->>'cookware', '') <> '炒锅'
     OR jsonb_array_length(v_res->'snapshot'->'ingredients') <> 1
     OR jsonb_array_length(v_res->'snapshot'->'steps') <> 1 THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: d1 快照字段异常 snap=%', v_res->'snapshot';
  END IF;

  v_res := public.add_meal_dish(v_mid, v_d2);
  IF (v_res->>'sortOrder')::integer <> 1 THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 新增 d2 sortOrder 应 1 res=%', v_res;
  END IF;
  -- 极简菜空值归一化为 ""
  IF COALESCE(v_res->'snapshot'->>'imageUrl', '<null>') <> '' OR COALESCE(v_res->'snapshot'->>'cookware', '<null>') <> ''
     OR COALESCE(v_res->'snapshot'->>'difficulty', '<null>') <> '' THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: d2 空值归一化异常 snap=%', v_res->'snapshot';
  END IF;

  -- ===== 2. 菜单聚合读：含快照、排序、orderedQty、canManage =====
  v_menu := public.list_meal_menu(v_mid);
  IF COALESCE(v_menu->>'ok', '') <> 'true' OR COALESCE(v_menu->>'menuLocked', '') <> 'false'
     OR COALESCE(v_menu->>'status', '') <> 'open' OR COALESCE(v_menu->>'canManage', '') <> 'true'
     OR jsonb_array_length(v_menu->'items') <> 2 THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 菜单聚合顶层异常 menu=%', v_menu;
  END IF;
  IF (v_menu->'items'->0->>'dishId')::bigint <> v_d1 OR (v_menu->'items'->0->>'sortOrder')::integer <> 0
     OR (v_menu->'items'->1->>'dishId')::bigint <> v_d2 OR (v_menu->'items'->1->>'sortOrder')::integer <> 1
     OR COALESCE(v_menu->'items'->0->>'name', '') <> '红烧肉'
     OR (v_menu->'items'->0->>'orderedQty')::integer <> 0
     OR COALESCE(v_menu->'items'->0->>'snapshotAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 菜单条目异常 items=%', v_menu->'items';
  END IF;

  -- ===== 3. 同步最新：菜品库改字段/步骤后，快照与版本刷新 =====
  RESET ROLE;
  UPDATE public.dishes SET name = '红烧肉(新)', standard_servings = 6, version = 4 WHERE id = v_d1;
  UPDATE public.dishes SET steps = '[{"order":1,"text":"重新焯水","durationMin":8,"tip":"新","imageUrl":""}]'::jsonb WHERE id = v_d1;
  SET LOCAL ROLE authenticated;

  RESET ROLE;
  SELECT md.snapshot INTO v_snap_before FROM public.meal_dishes md WHERE md.meal_id = v_mid AND md.dish_id = v_d1;
  IF COALESCE(v_snap_before->>'name', '') <> '红烧肉' THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 同步前快照应仍为旧值 snap=%', v_snap_before;
  END IF;
  SET LOCAL ROLE authenticated;

  v_res := public.sync_meal_dish_snapshot(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR (v_res->>'dishVersion')::integer <> 4
     OR COALESCE(v_res->'snapshot'->>'name', '') <> '红烧肉(新)'
     OR (v_res->'snapshot'->>'standardServings')::integer <> 6
     OR COALESCE(v_res->'snapshot'->'steps'->0->>'text', '') <> '重新焯水'
     OR COALESCE(v_res->>'snapshotAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 同步返回异常 res=%', v_res;
  END IF;

  v_menu := public.list_meal_menu(v_mid);
  IF COALESCE(v_menu->'items'->0->>'name', '') <> '红烧肉(新)' OR (v_menu->'items'->0->>'dishVersion')::integer <> 4 THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 同步后菜单未刷新 items=%', v_menu->'items';
  END IF;
  v_md_mealdish := (v_menu->'items'->0->>'mealDishId')::bigint;
  v_md_sort := (v_menu->'items'->0->>'sortOrder')::integer;

  -- ===== 4. 移出 d1（软移除）→ 菜单仅剩 d2 =====
  v_res := public.remove_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'enabled', '') <> 'false'
     OR COALESCE(v_res->>'menuLocked', '') <> 'false' THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 移出 d1 返回异常 res=%', v_res;
  END IF;
  v_menu := public.list_meal_menu(v_mid);
  IF jsonb_array_length(v_menu->'items') <> 1 OR (v_menu->'items'->0->>'dishId')::bigint <> v_d2 THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 移出后菜单异常 items=%', v_menu->'items';
  END IF;
  -- 软移除：行仍保留、enabled=false、快照仍在
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.meal_dishes md WHERE md.id = v_md_mealdish AND NOT md.enabled AND md.snapshot IS NOT NULL) THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 移出后应保留软移除行 mealdish=%', v_md_mealdish;
  END IF;
  SET LOCAL ROLE authenticated;

  -- ===== 5. 重新加入 d1 → 刷新快照、保留原 sort_order、enabled=true =====
  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'enabled', '') <> 'true'
     OR (v_res->>'sortOrder')::integer <> v_md_sort
     OR COALESCE(v_res->'snapshot'->>'name', '') <> '红烧肉(新)' THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 重新加入 d1 返回异常 res=%', v_res;
  END IF;
  v_menu := public.list_meal_menu(v_mid);
  IF jsonb_array_length(v_menu->'items') <> 2 OR (v_menu->'items'->0->>'mealDishId')::bigint <> v_md_mealdish THEN
    RAISE EXCEPTION 'S3_CORE_FAIL: 重新加入后菜单异常 items=%', v_menu->'items';
  END IF;

  RAISE EXCEPTION 'S3_CORE_PASS';
END $$;
