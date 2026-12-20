-- S2 校验与边界 SQL 事务级测试（S2_VALIDATE_PASS）
-- 执行：云数据库 migrate 模式单条 DO 块；临时用户/家庭 + authenticated 模拟 Owner；结尾 RAISE EXCEPTION 'S2_VALIDATE_PASS' 回滚（净增 0）。
-- 覆盖：契约 §3.3.1 / §2.1~§2.5 全部 INVALID_*（含 v1.1 INVALID_IMAGE_URL 非法样例组）、INVALID_VERSION、VERSION_CONFLICT、
--       DISH_NOT_FOUND；amount=0、"适量"归一、标签 10 项×10 字/11 项/11 字边界与去重去空、步骤 duration 0/600 边界与 -1/601/1.5 拒、
--       order 非连续拒、text 500/501、tip 200/201、imageUrl 500/501、steps 51 项拒、ingredients 51 项拒、50 项通过、
--       合法 imageUrl（含恰好 500 字）通过、空/null 归一 NULL 且读取 ""。
DO $$
DECLARE
  v_owner text := 'wx:s2-val-owner';
  v_fid bigint;
  v_res jsonb;
  v_det jsonb;
  v_base bigint;
  v_c2 bigint;
  v_cnt bigint;
  v_bad text;
  v_j jsonb;
  v_num integer;
  v_row public.dishes%ROWTYPE;
  v_ings50 jsonb;
  v_ings51 jsonb;
  v_steps50 jsonb;
  v_steps51 jsonb;
  v_steps_bd jsonb;
  v_long_path text;
  v_path500 text;
  v_tags10 jsonb;
  v_ings_bd jsonb;
BEGIN
  -- ===== 0. 预置：临时用户 + 临时家庭（管理员）=====
  INSERT INTO public.users (id, nickname) VALUES (v_owner, 'S2校验Owner');
  INSERT INTO public.families (name, owner_id, invite_code) VALUES ('S2校验测试家', v_owner, 'S2VAL001') RETURNING id INTO v_fid;
  INSERT INTO public.family_members (family_id, user_id, role) VALUES (v_fid, v_owner, 'owner');

  v_tags10 := '["十个字的标签甲甲甲甲","十个字的标签乙乙乙乙","十个字的标签丙丙丙丙","十个字的标签丁丁丁丁","十个字的标签戊戊戊戊","十个字的标签己己己己","十个字的标签庚庚庚庚","十个字的标签辛辛辛辛","十个字的标签壬壬壬壬","十个字的标签癸癸癸癸"]'::jsonb;
  v_long_path := 'users/u1/dishes/' || repeat('a', 470) || '.png';
  v_path500 := 'shared/u1/dishes/' || repeat('a', 479) || '.png';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- ===== 1. 基础菜：全缺省/空白归一（name trim；category 空 → 未分类；servings null → 1；
  --          ingredients/tags/dietaryTags null → []；cookware/difficulty 空 → NULL/""；image_url null → NULL/""）=====
  v_res := public.save_dish(
    p_family_id => v_fid, p_name => ' 校验基础菜 ', p_category => '   ',
    p_ingredients => NULL, p_tags => NULL, p_dietary_tags => NULL,
    p_standard_servings => NULL, p_cookware => '  ', p_difficulty => '',
    p_version => NULL, p_image_url => NULL
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 基础菜新建未成功 res=%', v_res;
  END IF;
  v_base := (v_res->>'dishId')::bigint;

  v_det := public.get_dish_detail(v_base);
  IF v_det->'dish'->>'name' <> '校验基础菜' OR v_det->'dish'->>'category' <> '未分类' OR v_det->'dish'->>'imageUrl' <> ''
     OR v_det->'dish'->'ingredients' <> '[]'::jsonb OR v_det->'dish'->'tags' <> '[]'::jsonb OR v_det->'dish'->'dietaryTags' <> '[]'::jsonb
     OR (v_det->'dish'->>'standardServings')::integer <> 1 OR v_det->'dish'->>'cookware' <> '' OR v_det->'dish'->>'difficulty' <> ''
     OR v_det->'dish'->'steps' <> '[]'::jsonb OR (v_det->'dish'->>'version')::integer <> 1 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 基础菜默认归一化异常 det=%', v_det->'dish';
  END IF;
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_base;
  SET LOCAL ROLE authenticated;
  IF v_row.image_url IS NOT NULL OR v_row.cookware IS NOT NULL OR v_row.difficulty IS NOT NULL OR v_row.ingredients <> '[]'::jsonb OR v_row.tags <> '[]'::jsonb OR v_row.dietary_tags <> '[]'::jsonb THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 基础菜落库 NULL/默认值异常 row=%', to_jsonb(v_row);
  END IF;

  -- ===== 2. 新建校验失败用例（每个均应抛对应错误码且不落库）=====

  -- 2.1 INVALID_DISH_NAME：空 / 空白 / 31 字 / null
  FOREACH v_bad IN ARRAY ARRAY['', '   ', repeat('菜', 31), NULL::text] LOOP
    BEGIN
      PERFORM public.save_dish(p_family_id => v_fid, p_name => v_bad);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法名称竟通过 [%]', v_bad;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_DISH_NAME' THEN
        RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法名称 [%] 应 INVALID_DISH_NAME got=%', left(COALESCE(v_bad, '<null>'), 40), SQLERRM;
      END IF;
    END;
  END LOOP;

  -- 2.2 INVALID_CATEGORY：21 字
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_category => repeat('类', 21));
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 21 字分类竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_CATEGORY' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 21 字分类应 INVALID_CATEGORY got=%', SQLERRM; END IF;
  END;

  -- 2.3 INVALID_SERVINGS：0 / 21 / -5
  FOREACH v_num IN ARRAY ARRAY[0, 21, -5] LOOP
    BEGIN
      PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_standard_servings => v_num);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法份数竟通过 [%]', v_num;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_SERVINGS' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法份数 [%] 应 INVALID_SERVINGS got=%', v_num, SQLERRM; END IF;
    END;
  END LOOP;

  -- 2.4 INVALID_INGREDIENT：类型/负数/单位/amount 规则/名称等（51 行另测）
  FOREACH v_j IN ARRAY ARRAY[
    '{}'::jsonb,
    '"abc"'::jsonb,
    '123'::jsonb,
    '[1]'::jsonb,
    '["盐"]'::jsonb,
    '[null]'::jsonb,
    '[[]]'::jsonb,
    '[{"name":"盐","amount":-1,"unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":-0.5,"unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":10,"unit":"kg"}]'::jsonb,
    '[{"name":"盐","amount":10,"unit":"克"}]'::jsonb,
    '[{"name":"盐","amount":10,"unit":"适量"}]'::jsonb,
    '[{"name":"盐","amount":"10","unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":"少许","unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":"","unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":"适量 "}]'::jsonb,
    '[{"name":"盐","amount":10}]'::jsonb,
    '[{"name":"盐","unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":null,"unit":"g"}]'::jsonb,
    '[{"amount":10,"unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":true,"unit":"g"}]'::jsonb,
    '[{"name":123,"amount":10,"unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":10,"unit":5}]'::jsonb,
    '[{"name":"   ","amount":10,"unit":"g"}]'::jsonb,
    '[{"name":"盐盐盐盐盐盐盐盐盐盐盐盐盐盐盐盐盐盐盐盐盐","amount":10,"unit":"g"}]'::jsonb,
    '[{"name":"盐","amount":1,"unit":"g"},{"name":"糖","amount":-1,"unit":"g"}]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_ingredients => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法配料竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_INGREDIENT' THEN
        RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法配料 [%] 应 INVALID_INGREDIENT got=%', left(v_j::text, 60), SQLERRM;
      END IF;
    END;
  END LOOP;

  -- 配料 51 行拒（50 行通过见 §3）
  SELECT jsonb_agg(jsonb_build_object('name', '食材' || g, 'amount', g, 'unit', 'g')) INTO v_ings50 FROM generate_series(1, 50) AS g;
  SELECT jsonb_agg(jsonb_build_object('name', '食材' || g, 'amount', g, 'unit', 'g')) INTO v_ings51 FROM generate_series(1, 51) AS g;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_ingredients => v_ings51);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 51 行配料竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_INGREDIENT' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 51 行配料应 INVALID_INGREDIENT got=%', SQLERRM; END IF;
  END;

  -- 2.5 INVALID_TAGS：tags 与 dietaryTags 各自独立校验（非数组/非字符串/11 字/11 项/嵌套）
  FOREACH v_j IN ARRAY ARRAY[
    '{"a":1}'::jsonb,
    '"辣"'::jsonb,
    '123'::jsonb,
    '[123]'::jsonb,
    '["辣",true]'::jsonb,
    '[["辣"]]'::jsonb,
    '["一二三四五六七八九十一"]'::jsonb,
    '["a","b","c","d","e","f","g","h","i","j","k"]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_tags => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 tags 竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_TAGS' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 tags [%] 应 INVALID_TAGS got=%', left(v_j::text, 60), SQLERRM; END IF;
    END;
    BEGIN
      PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_dietary_tags => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 dietaryTags 竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_TAGS' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 dietaryTags [%] 应 INVALID_TAGS got=%', left(v_j::text, 60), SQLERRM; END IF;
    END;
  END LOOP;
  -- tags 合法但 dietaryTags 非法 → INVALID_TAGS
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_tags => '["辣"]'::jsonb, p_dietary_tags => '["一二三四五六七八九十一"]'::jsonb);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: dietaryTags 超长竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_TAGS' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: dietaryTags 超长应 INVALID_TAGS got=%', SQLERRM; END IF;
  END;

  -- 2.6 INVALID_COOKWARE：21 字
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_cookware => repeat('具', 21));
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 21 字厨具竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_COOKWARE' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 21 字厨具应 INVALID_COOKWARE got=%', SQLERRM; END IF;
  END;

  -- 2.7 INVALID_DIFFICULTY：非枚举
  FOREACH v_bad IN ARRAY ARRAY['expert', 'EASY', '简单', 'hardd', 'Medium'] LOOP
    BEGIN
      PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_difficulty => v_bad);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法难度竟通过 [%]', v_bad;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_DIFFICULTY' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法难度 [%] 应 INVALID_DIFFICULTY got=%', v_bad, SQLERRM; END IF;
    END;
  END LOOP;

  -- 2.8 INVALID_IMAGE_URL（v1.1）：外链/非法前缀/..///空白/?/#/反斜杠/段数不足/超 500 字
  FOREACH v_bad IN ARRAY ARRAY[
    'https://example.com/a.png',
    'http://example.com/a.png',
    'other/u1/dishes/a.png',
    'shared/u1/../a.png',
    'shared/../dishes/a.png',
    'shared//u1/a.png',
    'shared/u1/dishes/a b.png',
    'shared/u1/dishes/a.png?x=1',
    'shared/u1/dishes/a.png#frag',
    'shared\u1\dishes\a.png',
    'shared/u1/a.png',
    'shared/u1/dishes/',
    '/shared/u1/dishes/a.png',
    'shared/u1/dishes/中文 图.png',
    'shared/u1/dishes/' || repeat('a', 480) || '.png'
  ] LOOP
    BEGIN
      PERFORM public.save_dish(p_family_id => v_fid, p_name => '校验菜', p_image_url => v_bad);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法图片地址竟通过 [%]', left(v_bad, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_IMAGE_URL' THEN
        RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法图片地址 [%] 应 INVALID_IMAGE_URL got=%', left(v_bad, 60), SQLERRM;
      END IF;
    END;
  END LOOP;
  -- 确认上组误写的合法项不存在：'shared/u1/dishes/中文 图.png' 含空格 → 非法；含中文无空格路径不被本规则拒绝（契约未限制字符集）

  -- 失败用例均不应落库（仍只有基础菜 1 道）
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id = v_fid;
  SET LOCAL ROLE authenticated;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 失败用例落库了，菜品数=%（应 1）', v_cnt;
  END IF;

  -- ===== 3. 边界通过用例 =====
  -- 3.1 全字段边界：名称 30 字 / 分类 20 字 / 10 项×10 字标签 / 份数 20 / 厨具 20 字 / 难度 easy /
  --     配料含 7 类单位、amount=0、小数、"适量"（unit 归一 适量）/ 合法长 path（489 字）
  v_ings_bd := ('[{"name":"' || repeat('料', 20) || '","amount":0,"unit":"根"},{"name":"水","amount":12.5,"unit":"ml"},{"name":"盐","amount":"适量","unit":"把"},{"name":"油","amount":0,"unit":"勺"},{"name":"酱","amount":0,"unit":"g"},{"name":"蒜","amount":2,"unit":"个"}]')::jsonb;
  v_res := public.save_dish(
    p_family_id => v_fid, p_name => repeat('名', 30), p_category => repeat('类', 20),
    p_ingredients => v_ings_bd, p_tags => v_tags10, p_dietary_tags => '["花生","海鲜","蛋奶","麸质"]'::jsonb,
    p_standard_servings => 20, p_cookware => repeat('具', 20), p_difficulty => 'easy',
    p_version => NULL, p_image_url => v_long_path
  );
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE(v_res->>'created', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 边界最大值菜品新建未成功 res=%', v_res;
  END IF;
  v_c2 := (v_res->>'dishId')::bigint;
  v_det := public.get_dish_detail(v_c2);
  IF v_det->'dish'->>'name' <> repeat('名', 30) OR v_det->'dish'->>'category' <> repeat('类', 20)
     OR (v_det->'dish'->>'standardServings')::integer <> 20 OR v_det->'dish'->>'cookware' <> repeat('具', 20)
     OR v_det->'dish'->>'difficulty' <> 'easy' OR v_det->'dish'->>'imageUrl' <> v_long_path THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 边界最大值菜品回显异常 det=%', v_det->'dish';
  END IF;
  IF v_det->'dish'->'tags' <> v_tags10 OR jsonb_array_length(v_det->'dish'->'tags') <> 10
     OR jsonb_typeof(v_det->'dish'->'tags'->0) <> 'string' THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 10 项×10 字标签未原样保留 tags=%', v_det->'dish'->'tags';
  END IF;
  IF v_det->'dish'->'ingredients' <> ('[{"name":"' || repeat('料', 20) || '","amount":0,"unit":"根"},{"name":"水","amount":12.5,"unit":"ml"},{"name":"盐","amount":"适量","unit":"适量"},{"name":"油","amount":0,"unit":"勺"},{"name":"酱","amount":0,"unit":"g"},{"name":"蒜","amount":2,"unit":"个"}]')::jsonb THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 边界配料归一（amount=0/小数/适量→unit=适量/7 单位）异常 got=%', v_det->'dish'->'ingredients';
  END IF;

  -- 3.2 配料 50 行通过
  v_res := public.save_dish(p_family_id => v_fid, p_name => '五十行配料菜', p_ingredients => v_ings50);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 50 行配料未通过 res=%', v_res; END IF;
  v_det := public.get_dish_detail((v_res->>'dishId')::bigint);
  IF jsonb_array_length(v_det->'dish'->'ingredients') <> 50 THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 50 行配料落库数=%', jsonb_array_length(v_det->'dish'->'ingredients'); END IF;

  -- 3.3 空图片（空白串）→ 归一 NULL，读取 ""；20 字厨具 + 单字标签 + 份数 1 边界
  v_res := public.save_dish(p_family_id => v_fid, p_name => '无图菜', p_image_url => '   ', p_tags => '["辣"]'::jsonb, p_standard_servings => 1, p_difficulty => 'medium', p_cookware => repeat('具', 20));
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 空白图片地址应归一为 NULL 通过 res=%', v_res; END IF;
  v_det := public.get_dish_detail((v_res->>'dishId')::bigint);
  IF v_det->'dish'->>'imageUrl' <> '' OR v_det->'dish'->'tags' <> '["辣"]'::jsonb OR (v_det->'dish'->>'standardServings')::integer <> 1 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 空白图片/单字标签/份数1 回显异常 det=%', v_det->'dish';
  END IF;
  RESET ROLE;
  SELECT image_url INTO v_bad FROM public.dishes WHERE id = (v_det->'dish'->>'dishId')::bigint;
  SET LOCAL ROLE authenticated;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 空白图片地址应存 NULL got=[%]', v_bad; END IF;

  -- 3.4 合法 path（含首尾空白 trim 后存 path）
  v_res := public.save_dish(p_family_id => v_fid, p_name => '带空格图', p_image_url => '  shared/u1/dishes/ok.png  ');
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 合法 path（带首尾空白）应通过 res=%', v_res; END IF;
  v_det := public.get_dish_detail((v_res->>'dishId')::bigint);
  IF v_det->'dish'->>'imageUrl' <> 'shared/u1/dishes/ok.png' THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 合法 path 未按 trim 后原样存 got=%', v_det->'dish'->>'imageUrl';
  END IF;

  -- 3.5 标签去重/去空保序（tags 与 dietaryTags）
  v_res := public.save_dish(p_family_id => v_fid, p_name => '标签归一菜', p_tags => '["辣","辣"," 凉 ","","  ","辣"," 凉 "]'::jsonb, p_dietary_tags => '["花生","花生","","海鲜","花生"]'::jsonb);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 标签去重/去空未通过 res=%', v_res; END IF;
  v_det := public.get_dish_detail((v_res->>'dishId')::bigint);
  IF v_det->'dish'->'tags' <> '["辣","凉"]'::jsonb OR v_det->'dish'->'dietaryTags' <> '["花生","海鲜"]'::jsonb THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 标签归一结果异常 tags=% dietary=%', v_det->'dish'->'tags', v_det->'dish'->'dietaryTags';
  END IF;

  -- 3.6 恰好 500 字合法 path 通过（'shared/u1/dishes/' 17 + 479 + '.png' 4 = 500）
  IF char_length(v_path500) <> 500 THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 测试数据 path500 长度=%（应 500）', char_length(v_path500); END IF;
  v_res := public.save_dish(p_family_id => v_fid, p_name => '五百字图片路径', p_image_url => v_path500);
  IF COALESCE(v_res->>'ok', '') <> 'true' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 恰好 500 字合法 path 未通过 res=%', v_res; END IF;
  v_det := public.get_dish_detail((v_res->>'dishId')::bigint);
  IF v_det->'dish'->>'imageUrl' <> v_path500 THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 500 字 path 回显不一致'; END IF;

  -- 此时成功落库 7 道（基础菜 + 6 道边界菜）
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NULL;
  SET LOCAL ROLE authenticated;
  IF v_cnt <> 7 THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 成功用例菜品数=%（应 7）', v_cnt; END IF;

  -- ===== 4. 更新版本校验（先于字段校验）=====
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_dish_id => v_base, p_name => '改名校验', p_category => '家常菜', p_version => NULL);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新缺 version 竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_VERSION' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新 p_version=NULL 应 INVALID_VERSION got=%', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_dish_id => v_base, p_name => '', p_version => NULL);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新缺 version + 非法名称竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_VERSION' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新 p_version=NULL+非法名称应 INVALID_VERSION got=%', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_dish_id => v_base, p_name => '改名校验', p_category => '家常菜', p_version => 2);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新错误 version 竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'VERSION_CONFLICT' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新 p_version=2 应 VERSION_CONFLICT got=%', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_dish_id => v_base, p_name => '', p_version => 2);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新错误 version + 非法名称竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'VERSION_CONFLICT' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新错误 version+非法名称应 VERSION_CONFLICT got=%', SQLERRM; END IF;
  END;

  -- ===== 5. save_dish_steps 校验（基础菜 version 仍为 1）=====
  -- 5.1 版本优先于步骤校验
  BEGIN
    PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => NULL, p_steps => '[]'::jsonb);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤保存缺 version 竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_VERSION' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤 p_version=NULL 应 INVALID_VERSION got=%', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 2, p_steps => '"x"'::jsonb);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤保存错误 version + 非法 steps 竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'VERSION_CONFLICT' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤错误 version 应 VERSION_CONFLICT（先于 steps） got=%', SQLERRM; END IF;
  END;

  -- 5.2 INVALID_STEP_LIST：null / 非数组 / 项非对象
  FOREACH v_j IN ARRAY ARRAY[
    NULL::jsonb,
    '{}'::jsonb,
    '"abc"'::jsonb,
    '123'::jsonb,
    'true'::jsonb,
    '[1]'::jsonb,
    '["abc"]'::jsonb,
    '[null]'::jsonb,
    '[[]]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 1, p_steps => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法步骤列表竟通过 [%]', left(COALESCE(v_j::text, '<null>'), 40);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_STEP_LIST' THEN
        RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法步骤列表 [%] 应 INVALID_STEP_LIST got=%', left(COALESCE(v_j::text, '<null>'), 40), SQLERRM;
      END IF;
    END;
  END LOOP;

  -- 5.3 INVALID_STEP_ORDER：order 非连续 1..n / 非整数 / 非数字 / 缺省
  FOREACH v_j IN ARRAY ARRAY[
    '[{"order":2,"text":"a"}]'::jsonb,
    '[{"order":2,"text":"a"},{"order":3,"text":"b"}]'::jsonb,
    '[{"order":1,"text":"a"},{"order":3,"text":"b"}]'::jsonb,
    '[{"order":1,"text":"a"},{"order":2,"text":"b"},{"order":2,"text":"c"}]'::jsonb,
    '[{"order":0,"text":"a"}]'::jsonb,
    '[{"order":-1,"text":"a"}]'::jsonb,
    '[{"order":1.5,"text":"a"}]'::jsonb,
    '[{"order":"1","text":"a"}]'::jsonb,
    '[{"text":"a"}]'::jsonb,
    '[{"order":null,"text":"a"}]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 1, p_steps => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 order 竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_STEP_ORDER' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 order [%] 应 INVALID_STEP_ORDER got=%', left(v_j::text, 60), SQLERRM; END IF;
    END;
  END LOOP;

  -- 5.4 INVALID_STEP_TEXT：空 / 空白 / 501 字 / 缺省 / null / 非字符串
  FOREACH v_j IN ARRAY ARRAY[
    '[{"order":1,"text":""}]'::jsonb,
    '[{"order":1,"text":"   "}]'::jsonb,
    ('[{"order":1,"text":"' || repeat('步', 501) || '"}]')::jsonb,
    '[{"order":1}]'::jsonb,
    '[{"order":1,"text":null}]'::jsonb,
    '[{"order":1,"text":123}]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 1, p_steps => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 text 竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_STEP_TEXT' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 text [%] 应 INVALID_STEP_TEXT got=%', left(v_j::text, 60), SQLERRM; END IF;
    END;
  END LOOP;

  -- 5.5 INVALID_STEP_DURATION：-1 / 601 / 1.5 / -0.5 / 600.5 / "5" / true / [] / {} / "abc"
  FOREACH v_j IN ARRAY ARRAY[
    '[{"order":1,"text":"a","durationMin":-1}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":601}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":1.5}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":-0.5}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":600.5}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":"5"}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":"abc"}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":true}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":[]}]'::jsonb,
    '[{"order":1,"text":"a","durationMin":{}}]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 1, p_steps => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 durationMin 竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_STEP_DURATION' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 durationMin [%] 应 INVALID_STEP_DURATION got=%', left(v_j::text, 60), SQLERRM; END IF;
    END;
  END LOOP;

  -- 5.6 INVALID_STEP_TIP：201 字 / 非字符串
  FOREACH v_j IN ARRAY ARRAY[
    ('[{"order":1,"text":"a","tip":"' || repeat('贴', 201) || '"}]')::jsonb,
    '[{"order":1,"text":"a","tip":123}]'::jsonb,
    '[{"order":1,"text":"a","tip":true}]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 1, p_steps => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 tip 竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_STEP_TIP' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 tip [%] 应 INVALID_STEP_TIP got=%', left(v_j::text, 60), SQLERRM; END IF;
    END;
  END LOOP;

  -- 5.7 INVALID_STEP_IMAGE：501 字 / 非字符串
  FOREACH v_j IN ARRAY ARRAY[
    ('[{"order":1,"text":"a","imageUrl":"' || repeat('图', 501) || '"}]')::jsonb,
    '[{"order":1,"text":"a","imageUrl":123}]'::jsonb,
    '[{"order":1,"text":"a","imageUrl":[]}]'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 1, p_steps => v_j);
      RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 imageUrl 竟通过 [%]', left(v_j::text, 60);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
      IF SQLERRM <> 'INVALID_STEP_IMAGE' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 非法 imageUrl [%] 应 INVALID_STEP_IMAGE got=%', left(v_j::text, 60), SQLERRM; END IF;
    END;
  END LOOP;

  -- 失败用例后基础菜未变（version=1，steps=[]）
  RESET ROLE;
  SELECT * INTO v_row FROM public.dishes WHERE id = v_base;
  SET LOCAL ROLE authenticated;
  IF v_row.version <> 1 OR v_row.steps <> '[]'::jsonb THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤失败用例改动了库 version=% steps=%', v_row.version, v_row.steps;
  END IF;

  -- 5.8 边界通过：text 500 / tip 200 / imageUrl 500 / durationMin 0 与 600 与 null（version 1 → 2）
  v_steps_bd := jsonb_build_array(
    jsonb_build_object('order', 1, 'text', repeat('步', 500), 'durationMin', 0, 'tip', repeat('贴', 200), 'imageUrl', repeat('图', 500)),
    jsonb_build_object('order', 2, 'text', '第二步', 'durationMin', 600),
    jsonb_build_object('order', 3, 'text', '第三步', 'durationMin', null, 'tip', null, 'imageUrl', null)
  );
  v_res := public.save_dish_steps(p_dish_id => v_base, p_version => 1, p_steps => v_steps_bd);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 2 OR COALESCE((v_res->>'stepCount')::integer, -1) <> 3 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤边界值（500/200/500/0/600/null）未通过 res=%', v_res;
  END IF;
  v_det := public.get_dish_detail(v_base);
  IF jsonb_array_length(v_det->'dish'->'steps') <> 3
     OR v_det->'dish'->'steps'->0->>'text' <> repeat('步', 500)
     OR v_det->'dish'->'steps'->0->>'tip' <> repeat('贴', 200)
     OR v_det->'dish'->'steps'->0->>'imageUrl' <> repeat('图', 500)
     OR (v_det->'dish'->'steps'->0->>'durationMin')::integer <> 0
     OR (v_det->'dish'->'steps'->1->>'durationMin')::integer <> 600
     OR v_det->'dish'->'steps'->1->>'tip' <> '' OR v_det->'dish'->'steps'->1->>'imageUrl' <> ''
     OR v_det->'dish'->'steps'->2->'durationMin' <> 'null'::jsonb
     OR v_det->'dish'->'steps'->2->>'tip' <> '' OR v_det->'dish'->'steps'->2->>'imageUrl' <> ''
     OR (v_det->'dish'->'steps'->2->>'order')::integer <> 3 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤边界值回显异常 steps=%', v_det->'dish'->'steps';
  END IF;

  -- 5.9 steps 51 项拒（INVALID_STEP_LIST）、50 项通过
  SELECT jsonb_agg(jsonb_build_object('order', g, 'text', '步骤' || g, 'durationMin', g * 10, 'tip', '', 'imageUrl', '')) INTO v_steps50 FROM generate_series(1, 50) AS g;
  SELECT jsonb_agg(jsonb_build_object('order', g, 'text', '步骤' || g, 'durationMin', g * 10, 'tip', '', 'imageUrl', '')) INTO v_steps51 FROM generate_series(1, 51) AS g;
  BEGIN
    PERFORM public.save_dish_steps(p_dish_id => v_base, p_version => 2, p_steps => v_steps51);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 51 步竟通过';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'INVALID_STEP_LIST' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 51 步应 INVALID_STEP_LIST got=%', SQLERRM; END IF;
  END;
  RESET ROLE;
  SELECT version INTO v_num FROM public.dishes WHERE id = v_base;
  SET LOCAL ROLE authenticated;
  IF v_num <> 2 THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 51 步失败后 version 变为 %', v_num; END IF;

  v_res := public.save_dish_steps(p_dish_id => v_base, p_version => 2, p_steps => v_steps50);
  IF COALESCE(v_res->>'ok', '') <> 'true' OR COALESCE((v_res->>'version')::integer, 0) <> 3 OR COALESCE((v_res->>'stepCount')::integer, -1) <> 50 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 50 步未通过 res=%', v_res;
  END IF;
  v_det := public.get_dish_detail(v_base);
  IF jsonb_array_length(v_det->'dish'->'steps') <> 50
     OR v_det->'dish'->'steps'->0->>'text' <> '步骤1'
     OR (v_det->'dish'->'steps'->49->>'order')::integer <> 50
     OR (v_det->'dish'->'steps'->49->>'durationMin')::integer <> 500
     OR (v_det->'dish'->>'version')::integer <> 3 THEN
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 50 步落库回显异常 steps0=% step49=%', v_det->'dish'->'steps'->0, v_det->'dish'->'steps'->49;
  END IF;

  -- ===== 6. DISH_NOT_FOUND =====
  BEGIN
    PERFORM public.get_dish_detail(900000000);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 不存在菜品详情竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_NOT_FOUND' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 详情查无应 DISH_NOT_FOUND got=%', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.save_dish(p_family_id => v_fid, p_dish_id => 900000000, p_name => '不存在菜', p_version => 1);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新不存在菜品竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_NOT_FOUND' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 更新查无应 DISH_NOT_FOUND（先于版本校验） got=%', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.save_dish_steps(p_dish_id => 900000000, p_version => 1, p_steps => '[]'::jsonb);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 保存不存在菜品步骤竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_NOT_FOUND' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 步骤查无应 DISH_NOT_FOUND got=%', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.delete_dish(p_dish_id => 900000000);
    RAISE EXCEPTION 'S2_VALIDATE_FAIL: 删除不存在菜品竟成功';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'S2_VALIDATE_FAIL%' THEN RAISE; END IF;
    IF SQLERRM <> 'DISH_NOT_FOUND' THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 删除查无应 DISH_NOT_FOUND got=%', SQLERRM; END IF;
  END;

  -- ===== 7. 收尾：成功落库仍为 7 道，回滚 =====
  RESET ROLE;
  SELECT count(*) INTO v_cnt FROM public.dishes WHERE family_id = v_fid AND deleted_at IS NULL;
  IF v_cnt <> 7 THEN RAISE EXCEPTION 'S2_VALIDATE_FAIL: 收尾菜品数=%（应 7）', v_cnt; END IF;
  RAISE EXCEPTION 'S2_VALIDATE_PASS';
END $$;
