-- S2 核心功能 SQL 事务级测试（S2_CORE_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；块内建临时用户/家庭，SET LOCAL ROLE authenticated + request.jwt.claims 模拟 Owner/成员，
-- 结尾 RAISE EXCEPTION 'S2_CORE_PASS' 触发回滚（库净增 0；演示家庭 #11 不动）。
-- 覆盖：新建全字段（含合法图片 path）、默认归一化、列表字段/排序/分类聚合/筛选/模糊搜索（% _ 转义）/分页/updated_at 排序、
--       更新（version 2、steps 不动、换图 path）、旧版本 VERSION_CONFLICT、save_dish_steps 3 步与上移+删除重排（1..n）、
--       旧版本保存步骤 VERSION_CONFLICT 不改库、空步骤数组、软删后隐藏且行保留/重复删除 DISH_DELETED、p_query 最长 30 字。
DO $$
DECLARE
  v_owner text := 'wx:s2-core-owner';
  v_member text := 'wx:s2-core-member';
  v_fid bigint;
  v_res jsonb;
  v_det jsonb;
  v_list jsonb;
  v_item jsonb;
  v_d1 bigint;
  v_d1_path text := 'shared/wx:owner/dishes/abc1234567890.png';
  v_d1_path2 text := 'users/wx:core-owner/dishes/newtoken1234567890.png';
  v_ts_re text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$';
  v_ts text;
  v_row public.dishes%ROWTYPE;
  v_max bigint;
  v_second_max bigint;
  v_cnt bigint;
  v_i integer;
  v_ings1 jsonb := '[{"name":"五花肉","amount":500,"unit":"g"},{"name":"盐","amount":"适量","unit":"适量"},{"name":"葱","amount":0,"unit":"根"}]'::jsonb;
  v_ings2 jsonb := '[{"name":"五花肉","amount":750,"unit":"g"},{"name":"冰糖","amount":30,"unit":"g"},{"name":"盐","amount":"适量","unit":"适量"}]'::jsonb;
  v_cats_full jsonb := '[{"name":"荤菜","count":6},{"name":"汤","count":5},{"name":"素菜","count":4},{"name":"主食","count":3},{"name":"凉菜","count":2},{"name":"家常菜","count":1}]'::jsonb;
  v_steps_a jsonb := '[{"order":1,"text":"五花肉切块焯水","durationMin":5,"tip":"加姜片和料酒","imageUrl":""},{"order":2,"text":"热锅下糖炒色","durationMin":0,"tip":"","imageUrl":"legacy/path.png"},{"order":3,"text":"加水炖煮40分钟","durationMin":600,"tip":"","imageUrl":""}]'::jsonb;
  v_steps_b jsonb := '[{"order":1,"text":"加水炖煮40分钟","durationMin":600,"tip":"","imageUrl":""},{"order":2,"text":"五花肉切块焯水","durationMin":5,"tip":"加姜片和料酒","imageUrl":""}]'::jsonb;
BEGIN
  -- ===== 0. 预置：临时用户 + 临时家庭（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES (v_owner, 'S2核心Owner'), (v_member, 'S2核心成员');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S2核心测试家', v_owner, 'S2CORE01') RETURNING id INTO v_fid;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fid, v_owner, 'owner'), (v_fid, v_member, 'member');

  -- ===== 1. Owner 新建全字段菜品（含合法存储 path；amount 数字 / "适量" / 0；标签/忌口去空去重）=====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.save_dish(
    p_family_id => v_fid,
    p_dish_id => NULL,
    p_name => '  S2红烧肉  ',
    p_category => ' 荤菜 ',
    p_ingredients => '[{"name":" 五花肉 ","amount":500,"unit":"g"},{"name":"盐","amount":"适量","unit":"g"},{"name":"葱","amount":0,"unit":"根","extra":"ignored"}]'::jsonb,
    p_tags => '["费时"," 辣 ","费时",""]'::jsonb,
    p_dietary_tags => '["花生","花生","海鲜"]'::jsonb,
    p_standard_servings => 4,
    p_cookware => ' 砂锅 ',
    p_difficulty => 'medium',
    p_version => NULL,
    p_image_url => v_d1_path
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true'
     OR COALESCE((v_res->>'version')::integer, 0) <> 1 OR (v_res->>'dishId') IS NULL THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 新建全字段菜品未成功 res=%', v_res;
  END IF;
  v_d1 := (v_res->>'dishId')::bigint;
  IF (v_res->>'updatedAt') !~ v_ts_re THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 新建 updatedAt 非 ISO UTC 毫秒Z 格式 got=%', v_res->>'updatedAt';
  END IF;

  -- 管理员核对落库值（默认 steps=[] / version=1 / created_by=uid，image_url 原样存 path）
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_d1;
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 新建后库中查无菜品 id=%', v_d1;
  END IF;
  IF v_row.family_id <> v_fid OR v_row.name <> 'S2红烧肉' OR v_row.category <> '荤菜' THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 新建基础列未按 trim 归一 name=[%] category=[%]', v_row.name, v_row.category;
  END IF;
  IF v_row.image_url IS DISTINCT FROM v_d1_path THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: image_url 应原样存 path got=%', v_row.image_url;
  END IF;
  IF v_row.steps <> '[]'::jsonb OR v_row.version <> 1 OR v_row.created_by <> v_owner OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 新建默认 steps/version/created_by/deleted_at 异常 %', to_jsonb(v_row);
  END IF;
  IF v_row.ingredients <> v_ings1 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: ingredients 归一（trim/仅三键/适量/0）异常 got=%', v_row.ingredients;
  END IF;
  IF v_row.tags <> '["费时","辣"]'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: tags 归一（trim/去空/去重保序）异常 got=%', v_row.tags;
  END IF;
  IF v_row.dietary_tags <> '["花生","海鲜"]'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: dietary_tags 归一异常 got=%', v_row.dietary_tags;
  END IF;
  IF v_row.standard_servings <> 4 OR v_row.cookware <> '砂锅' OR v_row.difficulty <> 'medium' THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: servings/cookware/difficulty 异常 %', to_jsonb(v_row);
  END IF;
  SET LOCAL ROLE authenticated;

  -- ===== 2. get_dish_detail 回显（Owner 视角）=====
  v_det := public.get_dish_detail(v_d1);
  IF v_det->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: get_dish_detail 未成功 det=%', v_det;
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_det)) <> 3
     OR (SELECT count(*) FROM jsonb_object_keys(v_det->'dish')) <> 15
     OR (SELECT count(*) FROM jsonb_object_keys(v_det->'viewer')) <> 2 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: get_dish_detail 键集合异常 det=%', v_det;
  END IF;
  IF (v_det->'dish'->>'dishId')::bigint <> v_d1 OR (v_det->'dish'->>'familyId')::bigint <> v_fid
     OR v_det->'dish'->>'name' <> 'S2红烧肉' OR v_det->'dish'->>'category' <> '荤菜'
     OR v_det->'dish'->>'imageUrl' <> v_d1_path THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 详情基础字段回显不一致 det=%', v_det->'dish';
  END IF;
  IF v_det->'dish'->'ingredients' <> v_ings1 OR v_det->'dish'->'tags' <> '["费时","辣"]'::jsonb
     OR v_det->'dish'->'dietaryTags' <> '["花生","海鲜"]'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 详情配料/标签回显不一致 det=%', v_det->'dish';
  END IF;
  IF (v_det->'dish'->>'standardServings')::integer <> 4 OR v_det->'dish'->>'cookware' <> '砂锅'
     OR v_det->'dish'->>'difficulty' <> 'medium' OR v_det->'dish'->'steps' <> '[]'::jsonb
     OR (v_det->'dish'->>'version')::integer <> 1 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 详情份数/厨具/难度/步骤/版本不一致 det=%', v_det->'dish';
  END IF;
  IF (v_det->'dish'->>'createdAt') !~ v_ts_re OR (v_det->'dish'->>'updatedAt') !~ v_ts_re THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 详情时间格式异常 createdAt=% updatedAt=%', v_det->'dish'->>'createdAt', v_det->'dish'->>'updatedAt';
  END IF;
  IF v_det->'viewer' <> '{"isOwner":true,"canEdit":true}'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: Owner 视角 viewer 异常 got=%', v_det->'viewer';
  END IF;
  v_ts := v_det->'dish'->>'updatedAt';

  -- ===== 3. 普通成员视角：可读，viewer.isOwner/canEdit=false =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  v_list := public.list_dishes(v_fid);
  IF v_list->'viewer' <> '{"isOwner":false}'::jsonb OR (v_list->>'total')::integer <> 1 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 成员列表视角/总数异常 list=%', v_list;
  END IF;
  v_det := public.get_dish_detail(v_d1);
  IF v_det->'viewer' <> '{"isOwner":false,"canEdit":false}'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 成员详情 viewer 异常 got=%', v_det->'viewer';
  END IF;

  -- 切回 Owner
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  -- ===== 4. 列表（单菜）字段 / 键集合 / 分类聚合 / familyName / viewer =====
  v_list := public.list_dishes(v_fid);
  IF v_list->>'ok' IS DISTINCT FROM 'true' OR (v_list->>'familyId')::bigint <> v_fid OR v_list->>'familyName' <> 'S2核心测试家' THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 列表头部异常 list=%', v_list;
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_list)) <> 10 OR (SELECT count(*) FROM jsonb_object_keys(v_list->'items'->0)) <> 12 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 列表键集合异常 list=%', v_list;
  END IF;
  IF (v_list->>'page')::integer <> 1 OR (v_list->>'pageSize')::integer <> 20 OR (v_list->>'total')::integer <> 1
     OR (v_list->>'hasMore')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 列表分页字段异常 list=%', v_list;
  END IF;
  v_item := jsonb_build_object(
    'dishId', v_d1, 'name', 'S2红烧肉', 'category', '荤菜', 'imageUrl', v_d1_path,
    'tags', '["费时","辣"]'::jsonb, 'dietaryTags', '["花生","海鲜"]'::jsonb,
    'standardServings', 4, 'cookware', '砂锅', 'difficulty', 'medium',
    'version', 1, 'stepCount', 0, 'updatedAt', v_ts
  );
  IF jsonb_array_length(v_list->'items') <> 1 OR v_list->'items'->0 <> v_item THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 列表条目字段异常 got=% expected=%', v_list->'items'->0, v_item;
  END IF;
  IF v_list->'categories' <> '[{"name":"荤菜","count":1}]'::jsonb OR v_list->'viewer' <> '{"isOwner":true}'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 单菜分类聚合/owner 视角异常 list=%', v_list;
  END IF;

  -- ===== 5. 造 20 道辅助菜（管理员直插；分类计数 6/5/4/3/2/1 互不相同 → 分类排序确定）=====
  RESET ROLE;
  INSERT INTO public.dishes (family_id, name, category, created_by)
  SELECT v_fid, x.n, x.c, v_owner
  FROM (VALUES
    ('红烧_排骨', '荤菜'), ('100%纯肉丸', '荤菜'), ('香辣%鸡_丁', '荤菜'), ('糖醋里脊', '荤菜'), ('可乐鸡翅', '荤菜'),
    ('番茄蛋汤', '汤'), ('冬瓜排骨汤', '汤'), ('紫菜蛋花汤', '汤'), ('玉米排骨汤', '汤'), ('丝瓜蛋汤', '汤'),
    ('清炒时蔬', '素菜'), ('凉拌黄瓜', '素菜'), ('蒜蓉西兰花', '素菜'), ('白灼菜心', '素菜'),
    ('蛋炒饭', '主食'), ('阳春面', '主食'), ('葱油拌面', '主食'),
    ('拍黄瓜', '凉菜'), ('凉拌木耳', '凉菜'),
    ('蒸蛋羹', '家常菜')
  ) AS x(n, c);
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NULL;
  IF v_cnt <> 21 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 辅助菜数量异常 cnt=%', v_cnt;
  END IF;
  SELECT max(id) INTO v_max FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NULL;
  SELECT id INTO v_second_max FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NULL ORDER BY id DESC OFFSET 1 LIMIT 1;
  SET LOCAL ROLE authenticated;

  -- ===== 6. 分页（21 道：page1=20/hasMore=true，page2=1/hasMore=false）+ 排序 updated_at DESC, id DESC =====
  v_list := public.list_dishes(v_fid);
  IF (v_list->>'total')::integer <> 21 OR (v_list->>'page')::integer <> 1 OR (v_list->>'pageSize')::integer <> 20
     OR (v_list->>'hasMore')::boolean IS DISTINCT FROM true OR jsonb_array_length(v_list->'items') <> 20 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: page1 分页异常 total=% page=% hasMore=% len=%',
      v_list->>'total', v_list->>'page', v_list->>'hasMore', jsonb_array_length(v_list->'items');
  END IF;
  IF v_list->'categories' <> v_cats_full THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 21 道菜分类聚合异常 got=%', v_list->'categories';
  END IF;
  IF (v_list->'items'->0->>'dishId')::bigint <> v_max THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: page1 首条应为最新 id=% got=%', v_max, v_list->'items'->0->>'dishId';
  END IF;
  FOR v_i IN 1 .. jsonb_array_length(v_list->'items') - 1 LOOP
    IF (v_list->'items'->v_i->>'dishId')::bigint >= (v_list->'items'->(v_i - 1)->>'dishId')::bigint THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: page1 未按 id DESC 排列 idx=%', v_i;
    END IF;
  END LOOP;

  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 2);
  IF (v_list->>'page')::integer <> 2 OR (v_list->>'total')::integer <> 21 OR (v_list->>'hasMore')::boolean IS DISTINCT FROM false
     OR jsonb_array_length(v_list->'items') <> 1 OR (v_list->'items'->0->>'dishId')::bigint <> v_d1 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: page2 分页异常 list=%', v_list;
  END IF;

  -- p_page 非法（0 / 负数 / null / 超大）归一为 1 或空页
  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 0);
  IF (v_list->>'page')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 20 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: p_page=0 未归一为 1 page=%', v_list->>'page';
  END IF;
  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, -3);
  IF (v_list->>'page')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 20 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: p_page=-3 未归一为 1 page=%', v_list->>'page';
  END IF;
  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, NULL::integer);
  IF (v_list->>'page')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 20 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: p_page=NULL 未归一为 1 page=%', v_list->>'page';
  END IF;
  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 3);
  IF (v_list->>'page')::integer <> 3 OR (v_list->>'hasMore')::boolean IS DISTINCT FROM false OR v_list->'items' <> '[]'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: page3 应空且 hasMore=false list=%', v_list;
  END IF;

  -- 排序主键 updated_at DESC：把最大 id 的菜回拨 1 小时（管理员），它应排到最后（page2）
  RESET ROLE;
  UPDATE public.dishes SET updated_at = now() - interval '1 hour' WHERE id = v_max;
  SET LOCAL ROLE authenticated;
  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 1);
  IF jsonb_array_length(v_list->'items') <> 20 OR (v_list->'items'->0->>'dishId')::bigint <> v_second_max
     OR (v_list->'items'->19->>'dishId')::bigint <> v_d1 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: updated_at DESC 排序异常 first=%', v_list->'items'->0->>'dishId';
  END IF;
  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 2);
  IF jsonb_array_length(v_list->'items') <> 1 OR (v_list->'items'->0->>'dishId')::bigint <> v_max THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 回拨 updated_at 的菜应排到 page2 末尾 got=%', v_list->'items';
  END IF;
  RESET ROLE;
  UPDATE public.dishes SET updated_at = now() WHERE id = v_max;
  SET LOCAL ROLE authenticated;

  -- ===== 7. 分类筛选（trim；categories 仍为全量聚合，不受 p_category / p_query 影响）=====
  v_list := public.list_dishes(v_fid, '荤菜', NULL::text, 1);
  IF (v_list->>'total')::integer <> 6 OR jsonb_array_length(v_list->'items') <> 6
     OR (v_list->>'hasMore')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 分类筛选 荤菜 应 6 道 total=%', v_list->>'total';
  END IF;
  FOR v_i IN 0 .. jsonb_array_length(v_list->'items') - 1 LOOP
    IF v_list->'items'->v_i->>'category' <> '荤菜' THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: 分类筛选混入非荤菜 idx=%', v_i;
    END IF;
  END LOOP;
  IF v_list->'categories' <> v_cats_full THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 分类筛选时 categories 不应被过滤 got=%', v_list->'categories';
  END IF;
  v_list := public.list_dishes(v_fid, ' 荤菜 ', NULL::text, 1);
  IF (v_list->>'total')::integer <> 6 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: p_category 未 trim total=%', v_list->>'total';
  END IF;
  v_list := public.list_dishes(v_fid, '', NULL::text, 1);
  IF (v_list->>'total')::integer <> 21 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 空分类应表示全部 total=%', v_list->>'total';
  END IF;
  v_list := public.list_dishes(v_fid, '   ', NULL::text, 1);
  IF (v_list->>'total')::integer <> 21 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 空白分类应表示全部 total=%', v_list->>'total';
  END IF;
  v_list := public.list_dishes(v_fid, '不存在的分类', NULL::text, 1);
  IF (v_list->>'total')::integer <> 0 OR v_list->'items' <> '[]'::jsonb
     OR (v_list->>'hasMore')::boolean IS DISTINCT FROM false OR v_list->'categories' <> v_cats_full THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 不存在分类应空列表且分类聚合不变 list=%', v_list;
  END IF;

  -- ===== 8. 名称模糊搜索（trim、% _ 字面量、大小写不敏感；categories 不受影响）=====
  v_list := public.list_dishes(v_fid, NULL::text, '红烧', 1);
  IF (v_list->>'total')::integer <> 2 OR jsonb_array_length(v_list->'items') <> 2 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索红烧应 2 道 total=%', v_list->>'total';
  END IF;
  FOR v_i IN 0 .. jsonb_array_length(v_list->'items') - 1 LOOP
    IF v_list->'items'->v_i->>'name' NOT IN ('S2红烧肉', '红烧_排骨') THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: 搜索红烧命中异常 %', v_list->'items'->v_i->>'name';
    END IF;
  END LOOP;
  IF v_list->'categories' <> v_cats_full THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索时 categories 不应被过滤';
  END IF;

  v_list := public.list_dishes(v_fid, NULL::text, ' 红烧 ', 1);
  IF (v_list->>'total')::integer <> 2 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: p_query 未 trim total=%', v_list->>'total';
  END IF;

  v_list := public.list_dishes(v_fid, NULL::text, '%', 1);
  IF (v_list->>'total')::integer <> 2 OR jsonb_array_length(v_list->'items') <> 2 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索百分号应按字面量匹配 2 道 total=%', v_list->>'total';
  END IF;
  FOR v_i IN 0 .. jsonb_array_length(v_list->'items') - 1 LOOP
    IF v_list->'items'->v_i->>'name' NOT IN ('100%纯肉丸', '香辣%鸡_丁') THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: 搜索百分号命中异常 %', v_list->'items'->v_i->>'name';
    END IF;
  END LOOP;

  v_list := public.list_dishes(v_fid, NULL::text, '_', 1);
  IF (v_list->>'total')::integer <> 2 OR jsonb_array_length(v_list->'items') <> 2 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索下划线应按字面量匹配 2 道 total=%', v_list->>'total';
  END IF;
  FOR v_i IN 0 .. jsonb_array_length(v_list->'items') - 1 LOOP
    IF v_list->'items'->v_i->>'name' NOT IN ('红烧_排骨', '香辣%鸡_丁') THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: 搜索下划线命中异常 %', v_list->'items'->v_i->>'name';
    END IF;
  END LOOP;

  v_list := public.list_dishes(v_fid, NULL::text, '100%', 1);
  IF (v_list->>'total')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 1
     OR v_list->'items'->0->>'name' <> '100%纯肉丸' THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索 100%% 异常 total=%', v_list->>'total';
  END IF;

  v_list := public.list_dishes(v_fid, NULL::text, 's2', 1);
  IF (v_list->>'total')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 1
     OR v_list->'items'->0->>'name' <> 'S2红烧肉' THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索应大小写不敏感 total=%', v_list->>'total';
  END IF;

  v_list := public.list_dishes(v_fid, NULL::text, '排骨', 1);
  IF (v_list->>'total')::integer <> 3 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索排骨应 3 道 total=%', v_list->>'total';
  END IF;

  -- 搜索 + 分类组合
  v_list := public.list_dishes(v_fid, '汤', '排骨', 1);
  IF (v_list->>'total')::integer <> 2 OR jsonb_array_length(v_list->'items') <> 2 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 汤+排骨 应 2 道 total=%', v_list->>'total';
  END IF;
  FOR v_i IN 0 .. jsonb_array_length(v_list->'items') - 1 LOOP
    IF v_list->'items'->v_i->>'name' NOT IN ('冬瓜排骨汤', '玉米排骨汤') THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: 汤+排骨 命中异常 %', v_list->'items'->v_i->>'name';
    END IF;
  END LOOP;
  IF v_list->'categories' <> v_cats_full THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索+分类时 categories 应为全量';
  END IF;

  v_list := public.list_dishes(v_fid, NULL::text, '不存在的菜名', 1);
  IF (v_list->>'total')::integer <> 0 OR v_list->'items' <> '[]'::jsonb OR v_list->'categories' <> v_cats_full THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 搜索无结果应空列表且分类聚合不变 list=%', v_list;
  END IF;

  -- ===== 9. 更新基础字段（version 1 → 2；steps 不动；换另一合法 path）=====
  v_res := public.save_dish(
    p_family_id => v_fid, p_dish_id => v_d1, p_name => 'S2秘制红烧肉', p_category => '荤菜',
    p_ingredients => '[{"name":"五花肉","amount":750,"unit":"g"},{"name":"冰糖","amount":30,"unit":"g"},{"name":"盐","amount":"适量","unit":"适量"}]'::jsonb,
    p_tags => '["费时","儿童"]'::jsonb, p_dietary_tags => '[]'::jsonb,
    p_standard_servings => 6, p_cookware => '炒锅', p_difficulty => 'hard',
    p_version => 1, p_image_url => v_d1_path2
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'false'
     OR COALESCE((v_res->>'version')::integer, 0) <> 2 OR COALESCE((v_res->>'dishId')::bigint, 0) <> v_d1 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 更新菜品未成功 res=%', v_res;
  END IF;
  IF (v_res->>'updatedAt') !~ v_ts_re THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 更新 updatedAt 格式异常 got=%', v_res->>'updatedAt';
  END IF;

  v_det := public.get_dish_detail(v_d1);
  IF v_det->'dish'->>'name' <> 'S2秘制红烧肉' OR v_det->'dish'->>'imageUrl' <> v_d1_path2
     OR (v_det->'dish'->>'standardServings')::integer <> 6 OR v_det->'dish'->>'cookware' <> '炒锅'
     OR v_det->'dish'->>'difficulty' <> 'hard' OR v_det->'dish'->>'category' <> '荤菜'
     OR v_det->'dish'->'ingredients' <> v_ings2 OR v_det->'dish'->'tags' <> '["费时","儿童"]'::jsonb
     OR v_det->'dish'->'dietaryTags' <> '[]'::jsonb OR (v_det->'dish'->>'version')::integer <> 2
     OR v_det->'dish'->'steps' <> '[]'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 更新后详情回显不一致 det=%', v_det->'dish';
  END IF;
  v_ts := v_det->'dish'->>'updatedAt';

  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 2);
  IF jsonb_array_length(v_list->'items') <> 1 OR v_list->'items'->0 <> jsonb_build_object(
      'dishId', v_d1, 'name', 'S2秘制红烧肉', 'category', '荤菜', 'imageUrl', v_d1_path2,
      'tags', '["费时","儿童"]'::jsonb, 'dietaryTags', '[]'::jsonb, 'standardServings', 6,
      'cookware', '炒锅', 'difficulty', 'hard', 'version', 2, 'stepCount', 0, 'updatedAt', v_ts) THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 更新后列表条目不一致 got=%', v_list->'items'->0;
  END IF;

  -- ===== 10. 旧版本更新 → VERSION_CONFLICT 且库不变（版本校验先于字段校验）=====
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_dish_id => v_d1, p_name => '旧版本覆盖', p_category => '荤菜', p_version => 1);
    RAISE EXCEPTION 'S2_CORE_FAIL: 旧 version=1 更新竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'VERSION_CONFLICT' THEN
      IF SQLERRM LIKE 'S2_CORE_FAIL%' THEN RAISE; END IF;
      RAISE EXCEPTION 'S2_CORE_FAIL: 旧版本更新应 VERSION_CONFLICT got=%', SQLERRM;
    END IF;
  END;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_dish_id => v_d1, p_name => '', p_version => 1);
    RAISE EXCEPTION 'S2_CORE_FAIL: 旧 version=1 + 非法名称竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'VERSION_CONFLICT' THEN
      IF SQLERRM LIKE 'S2_CORE_FAIL%' THEN RAISE; END IF;
      RAISE EXCEPTION 'S2_CORE_FAIL: 旧版本+非法字段应 VERSION_CONFLICT（先于字段校验） got=%', SQLERRM;
    END IF;
  END;
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_d1;
  SET LOCAL ROLE authenticated;
  IF v_row.version <> 2 OR v_row.name <> 'S2秘制红烧肉' OR v_row.image_url IS DISTINCT FROM v_d1_path2 OR v_row.steps <> '[]'::jsonb THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 冲突后库被改动 %', to_jsonb(v_row);
  END IF;

  -- ===== 11. save_dish_steps：3 步（trim / 仅 5 键 / durationMin 0 与 600 / imageUrl 透传保留）version 2 → 3 =====
  v_res := public.save_dish_steps(
    p_dish_id => v_d1,
    p_version => 2,
    p_steps => '[
      {"order":1,"text":" 五花肉切块焯水 ","durationMin":5,"tip":" 加姜片和料酒 ","imageUrl":"","foo":"bar"},
      {"order":2,"text":"热锅下糖炒色","durationMin":0,"tip":"","imageUrl":"legacy/path.png"},
      {"order":3,"text":"加水炖煮40分钟","durationMin":600,"imageUrl":null}
    ]'::jsonb
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE((v_res->>'dishId')::bigint, 0) <> v_d1
     OR COALESCE((v_res->>'version')::integer, 0) <> 3 OR COALESCE((v_res->>'stepCount')::integer, -1) <> 3 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: save_dish_steps 3 步未成功 res=%', v_res;
  END IF;
  IF (v_res->>'updatedAt') !~ v_ts_re THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: steps 保存 updatedAt 格式异常 got=%', v_res->>'updatedAt';
  END IF;

  v_det := public.get_dish_detail(v_d1);
  IF (v_det->'dish'->>'version')::integer <> 3 OR v_det->'dish'->'steps' <> v_steps_a THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 3 步保存后详情 steps 不一致 got=%', v_det->'dish'->'steps';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_det->'dish'->'steps'->0)) <> 5 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 步骤只应存 5 个规范键 got=%', v_det->'dish'->'steps'->0;
  END IF;
  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 2);
  IF jsonb_array_length(v_list->'items') <> 1 OR (v_list->'items'->0->>'stepCount')::integer <> 3
     OR (v_list->'items'->0->>'version')::integer <> 3 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 列表 stepCount/version 未反映步骤保存 got=%', v_list->'items'->0;
  END IF;

  -- ===== 12. 模拟上移（第 3 步移到第 1）+ 删除（原第 2 步）→ 重排 order 1..2 整体保存（version 3 → 4）=====
  v_res := public.save_dish_steps(
    p_dish_id => v_d1,
    p_version => 3,
    p_steps => '[
      {"order":1,"text":"加水炖煮40分钟","durationMin":600,"tip":"","imageUrl":""},
      {"order":2,"text":"五花肉切块焯水","durationMin":5,"tip":"加姜片和料酒","imageUrl":""}
    ]'::jsonb
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 4
     OR COALESCE((v_res->>'stepCount')::integer, -1) <> 2 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 重排后保存未成功 res=%', v_res;
  END IF;
  v_det := public.get_dish_detail(v_d1);
  IF (v_det->'dish'->>'version')::integer <> 4 OR v_det->'dish'->'steps' <> v_steps_b THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 重排后详情 steps 不一致 got=%', v_det->'dish'->'steps';
  END IF;

  -- ===== 13. 旧版本保存步骤 → VERSION_CONFLICT 且库不变 =====
  BEGIN
    PERFORM public.save_dish_steps(p_dish_id => v_d1, p_version => 3, p_steps => '[]'::jsonb);
    RAISE EXCEPTION 'S2_CORE_FAIL: 旧 version=3 保存步骤竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'VERSION_CONFLICT' THEN
      IF SQLERRM LIKE 'S2_CORE_FAIL%' THEN RAISE; END IF;
      RAISE EXCEPTION 'S2_CORE_FAIL: 旧版本保存步骤应 VERSION_CONFLICT got=%', SQLERRM;
    END IF;
  END;
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_d1;
  SET LOCAL ROLE authenticated;
  IF v_row.version <> 4 OR v_row.steps <> v_steps_b THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 步骤冲突后库被改动 version=% steps=%', v_row.version, v_row.steps;
  END IF;

  -- ===== 14. 空步骤数组合法（清空全部步骤；version 4 → 5）=====
  v_res := public.save_dish_steps(p_dish_id => v_d1, p_version => 4, p_steps => '[]'::jsonb);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 5
     OR COALESCE((v_res->>'stepCount')::integer, -1) <> 0 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 空步骤数组保存未成功 res=%', v_res;
  END IF;
  v_det := public.get_dish_detail(v_d1);
  IF v_det->'dish'->'steps' <> '[]'::jsonb OR (v_det->'dish'->>'version')::integer <> 5 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 清空后详情 steps/version 异常 det=%', v_det->'dish';
  END IF;

  -- ===== 15. delete_dish 软删（version 5 → 6）：行保留、列表/详情/分类/搜索隐藏 =====
  v_res := public.delete_dish(p_dish_id => v_d1);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE((v_res->>'dishId')::bigint, 0) <> v_d1 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删未成功 res=%', v_res;
  END IF;
  IF (v_res->>'deletedAt') !~ v_ts_re THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: deletedAt 格式异常 got=%', v_res->>'deletedAt';
  END IF;

  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_d1;
  SET LOCAL ROLE authenticated;
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删后行被物理删除';
  END IF;
  IF v_row.deleted_at IS NULL OR v_row.version <> 6 OR v_row.steps <> '[]'::jsonb
     OR v_row.name <> 'S2秘制红烧肉' OR v_row.image_url IS DISTINCT FROM v_d1_path2
     OR v_row.updated_at <> v_row.deleted_at THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删后行状态异常 %', to_jsonb(v_row);
  END IF;

  v_list := public.list_dishes(v_fid, NULL::text, NULL::text, 1);
  IF (v_list->>'total')::integer <> 20 OR jsonb_array_length(v_list->'items') <> 20 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删后列表总数应为 20 total=%', v_list->>'total';
  END IF;
  FOR v_i IN 0 .. jsonb_array_length(v_list->'items') - 1 LOOP
    IF (v_list->'items'->v_i->>'dishId')::bigint = v_d1 THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: 软删菜品仍在列表';
    END IF;
  END LOOP;
  IF jsonb_array_length(v_list->'categories') <> 6
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list->'categories') c WHERE c->>'name' = '荤菜' AND (c->>'count')::integer = 5)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list->'categories') c WHERE c->>'name' = '汤' AND (c->>'count')::integer = 5)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list->'categories') c WHERE c->>'name' = '素菜' AND (c->>'count')::integer = 4)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list->'categories') c WHERE c->>'name' = '主食' AND (c->>'count')::integer = 3)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list->'categories') c WHERE c->>'name' = '凉菜' AND (c->>'count')::integer = 2)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list->'categories') c WHERE c->>'name' = '家常菜' AND (c->>'count')::integer = 1) THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删后分类聚合异常 cats=%', v_list->'categories';
  END IF;
  FOR v_i IN 1 .. jsonb_array_length(v_list->'categories') - 1 LOOP
    IF (v_list->'categories'->v_i->>'count')::integer > (v_list->'categories'->(v_i - 1)->>'count')::integer THEN
      RAISE EXCEPTION 'S2_CORE_FAIL: 分类聚合未按 count DESC 排序 cats=%', v_list->'categories';
    END IF;
  END LOOP;

  v_list := public.list_dishes(v_fid, NULL::text, '红烧', 1);
  IF (v_list->>'total')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 1
     OR v_list->'items'->0->>'name' <> '红烧_排骨' THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删后搜索红烧应仅剩 红烧_排骨 list=%', v_list;
  END IF;
  v_list := public.list_dishes(v_fid, NULL::text, '秘制', 1);
  IF (v_list->>'total')::integer <> 0 THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删菜品仍被搜索到 total=%', v_list->>'total';
  END IF;

  BEGIN
    PERFORM public.get_dish_detail(v_d1);
    RAISE EXCEPTION 'S2_CORE_FAIL: 软删后详情竟可读';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'DISH_DELETED' THEN
      IF SQLERRM LIKE 'S2_CORE_FAIL%' THEN RAISE; END IF;
      RAISE EXCEPTION 'S2_CORE_FAIL: 软删后详情应 DISH_DELETED got=%', SQLERRM;
    END IF;
  END;
  BEGIN
    PERFORM public.delete_dish(p_dish_id => v_d1);
    RAISE EXCEPTION 'S2_CORE_FAIL: 重复删除竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'DISH_DELETED' THEN
      IF SQLERRM LIKE 'S2_CORE_FAIL%' THEN RAISE; END IF;
      RAISE EXCEPTION 'S2_CORE_FAIL: 重复删除应 DISH_DELETED got=%', SQLERRM;
    END IF;
  END;

  -- ===== 16. p_query 最长取前 30 字（管理员辅助插入 1 道 30 字名称菜品，用 35 字查询仍命中）=====
  RESET ROLE;
  INSERT INTO public.dishes (family_id, name, category, created_by) VALUES (v_fid, repeat('锅', 30), '家常菜', v_owner);
  SET LOCAL ROLE authenticated;
  v_list := public.list_dishes(v_fid, NULL::text, repeat('锅', 35), 1);
  IF (v_list->>'total')::integer <> 1 OR jsonb_array_length(v_list->'items') <> 1
     OR v_list->'items'->0->>'name' <> repeat('锅', 30) THEN
    RAISE EXCEPTION 'S2_CORE_FAIL: p_query 未按前 30 字截断 total=%', v_list->>'total';
  END IF;

  RESET ROLE;
  RAISE EXCEPTION 'S2_CORE_PASS';
END $$;
