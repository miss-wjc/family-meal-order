-- S3 快照隔离 SQL 事务级测试（S3_SNAPSHOT_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；结尾 RAISE EXCEPTION 'S3_SNAPSHOT_PASS' 回滚（库净增 0）。
-- 覆盖：菜品库改字段/改步骤后旧菜单快照不变；同步后字段全量刷新且 dish_version 更新；软删菜品不影响已快照菜单读。
DO $$
DECLARE
  v_owner text := 'wx:s3-snap-owner';
  v_fam bigint;
  v_mid bigint;
  v_d1 bigint;
  v_res jsonb;
  v_menu jsonb;
  v_snap jsonb;
BEGIN
  -- ===== 0. 预置（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES (v_owner, 'S3快照Owner');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S3快照家庭', v_owner, 'S3SNAP01') RETURNING id INTO v_fam;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fam, v_owner, 'owner');
  INSERT INTO public.meals (family_id, title, meal_time, people_count, status, owner_id, invite_code)
  VALUES (v_fam, 'S3快照聚餐', now() + interval '1 day', 4, 'open', v_owner, 'S3SNAP0M') RETURNING id INTO v_mid;
  INSERT INTO public.meal_members (meal_id, user_id, role) VALUES (v_mid, v_owner, 'owner');
  INSERT INTO public.dishes (family_id, name, category, image_url, ingredients, tags, dietary_tags, standard_servings, cookware, difficulty, steps, version, created_by)
  VALUES (v_fam, '原始菜', '荤菜', 'shared/wx:s3-snap-owner/dishes/orig.png',
          '[{"name":"原料A","amount":100,"unit":"g"}]'::jsonb, '["旧标签"]'::jsonb, '[]'::jsonb,
          2, '旧锅', 'easy', '[{"order":1,"text":"旧步骤","durationMin":3,"tip":"","imageUrl":""}]'::jsonb, 2, v_owner)
  RETURNING id INTO v_d1;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- ===== 1. 加入菜单，记录快照 =====
  v_res := public.add_meal_dish(v_mid, v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 加菜失败 res=%', v_res; END IF;
  v_snap := v_res->'snapshot';
  IF COALESCE(v_snap->>'name', '') <> '原始菜' OR (v_snap->>'dishVersion')::integer <> 2
     OR COALESCE(v_snap->'steps'->0->>'text', '') <> '旧步骤' THEN
    RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 初始快照异常 snap=%', v_snap;
  END IF;

  -- ===== 2. 菜品库全字段 + 步骤改动（管理员）=====
  RESET ROLE;
  UPDATE public.dishes
     SET name = '改后菜', category = '素菜', image_url = 'shared/wx:s3-snap-owner/dishes/new.png',
         ingredients = '[{"name":"原料B","amount":200,"unit":"g"}]'::jsonb,
         tags = '["新标签"]'::jsonb, dietary_tags = '["辣"]'::jsonb,
         standard_servings = 5, cookware = '新锅', difficulty = 'hard', version = 3
   WHERE id = v_d1;
  UPDATE public.dishes
     SET steps = '[{"order":1,"text":"新步骤一","durationMin":6,"tip":"t","imageUrl":""},
                   {"order":2,"text":"新步骤二","durationMin":0,"tip":"","imageUrl":""}]'::jsonb
   WHERE id = v_d1;
  SET LOCAL ROLE authenticated;

  -- ===== 3. 未同步前：菜单读快照不变（不读 dishes 实时值）=====
  v_menu := public.list_meal_menu(v_mid);
  IF COALESCE(v_menu->'items'->0->>'name', '') <> '原始菜'
     OR (v_menu->'items'->0->>'dishVersion')::integer <> 2
     OR COALESCE(v_menu->'items'->0->>'cookware', '') <> '旧锅'
     OR jsonb_array_length(v_menu->'items'->0->'steps') <> 1
     OR COALESCE(v_menu->'items'->0->>'imageUrl', '') <> 'shared/wx:s3-snap-owner/dishes/orig.png' THEN
    RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 未同步菜单快照被菜品库漂移 items=%', v_menu->'items';
  END IF;

  -- ===== 4. 同步后：字段全量刷新 + dish_version 更新 =====
  v_res := public.sync_meal_dish_snapshot(v_mid, v_d1);
  IF (v_res->>'dishVersion')::integer <> 3 OR COALESCE(v_res->'snapshot'->>'name', '') <> '改后菜'
     OR COALESCE(v_res->'snapshot'->>'category', '') <> '素菜'
     OR COALESCE(v_res->'snapshot'->>'imageUrl', '') <> 'shared/wx:s3-snap-owner/dishes/new.png'
     OR (v_res->'snapshot'->>'standardServings')::integer <> 5
     OR COALESCE(v_res->'snapshot'->>'cookware', '') <> '新锅'
     OR COALESCE(v_res->'snapshot'->>'difficulty', '') <> 'hard'
     OR jsonb_array_length(v_res->'snapshot'->'ingredients') <> 1
     OR COALESCE(v_res->'snapshot'->'ingredients'->0->>'name', '') <> '原料B'
     OR COALESCE(v_res->'snapshot'->'tags'->>0, '') <> '新标签'
     OR jsonb_array_length(v_res->'snapshot'->'tags') <> 1
     OR jsonb_array_length(v_res->'snapshot'->'dietaryTags') <> 1
     OR jsonb_array_length(v_res->'snapshot'->'steps') <> 2
     OR COALESCE(v_res->'snapshot'->'steps'->0->>'text', '') <> '新步骤一' THEN
    RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 同步后快照刷新不全 res=%', v_res;
  END IF;
  v_menu := public.list_meal_menu(v_mid);
  IF COALESCE(v_menu->'items'->0->>'name', '') <> '改后菜' OR (v_menu->'items'->0->>'dishVersion')::integer <> 3
     OR jsonb_array_length(v_menu->'items'->0->'steps') <> 2 THEN
    RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 同步后菜单未刷新 items=%', v_menu->'items';
  END IF;

  -- ===== 5. 软删菜品不影响已快照菜单读 =====
  RESET ROLE;
  UPDATE public.dishes SET deleted_at = now() WHERE id = v_d1;
  SET LOCAL ROLE authenticated;
  v_menu := public.list_meal_menu(v_mid);
  IF jsonb_array_length(v_menu->'items') <> 1
     OR COALESCE(v_menu->'items'->0->>'name', '') <> '改后菜'
     OR (v_menu->'items'->0->>'dishVersion')::integer <> 3 THEN
    RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 软删菜品后菜单快照异常 items=%', v_menu->'items';
  END IF;
  -- 软删后同步应被拒 DISH_DELETED
  BEGIN
    PERFORM public.sync_meal_dish_snapshot(v_mid, v_d1);
    RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 软删后同步竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S3_SNAPSHOT_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_DELETED' THEN RAISE EXCEPTION 'S3_SNAPSHOT_FAIL: 软删后同步应 DISH_DELETED got=%', SQLERRM; END IF;
  END;

  RAISE EXCEPTION 'S3_SNAPSHOT_PASS';
END $$;
