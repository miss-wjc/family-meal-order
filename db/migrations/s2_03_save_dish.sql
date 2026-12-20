-- S2-03 · save_dish（新建 / 更新菜品基础字段；Owner-only）
-- 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（v1.1）§3.3 / §3.3.1 / §2.1 / §2.2 / §2.4 / §2.5
-- 说明：新建先锁家庭行再校验在册未删菜品数 <200；更新先锁菜品行并校验版本（先于字段校验），绝不修改 steps。
CREATE OR REPLACE FUNCTION public.save_dish(
  p_family_id bigint,
  p_dish_id bigint DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_category text DEFAULT NULL,
  p_ingredients jsonb DEFAULT NULL,
  p_tags jsonb DEFAULT NULL,
  p_dietary_tags jsonb DEFAULT NULL,
  p_standard_servings integer DEFAULT NULL,
  p_cookware text DEFAULT NULL,
  p_difficulty text DEFAULT NULL,
  p_version integer DEFAULT NULL,
  p_image_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_row public.dishes%ROWTYPE;
  v_cnt bigint;
  v_name text;
  v_cat text;
  v_serv integer;
  v_ings jsonb := '[]'::jsonb;
  v_tags jsonb := '[]'::jsonb;
  v_diet jsonb := '[]'::jsonb;
  v_cook text;
  v_diff text;
  v_img text;
  v_i integer;
  v_el jsonb;
  v_pass integer;
  v_src jsonb;
  v_out jsonb;
  v_seen text[];
  v_s text;
  v_iname text;
  v_unit text;
  v_amt numeric;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF NOT public.is_family_owner(p_family_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF p_dish_id IS NULL THEN
    -- 新建：串行化同家庭新建，再校验在册未删菜品上限 200
    PERFORM 1 FROM public.families f WHERE f.id = p_family_id FOR UPDATE;
    SELECT count(*) INTO v_cnt
    FROM public.dishes d
    WHERE d.family_id = p_family_id AND d.deleted_at IS NULL;
    IF v_cnt >= 200 THEN
      RAISE EXCEPTION 'FAMILY_DISH_LIMIT';
    END IF;
  ELSE
    -- 更新：锁行 → 存在 / 家庭归属 / 未删 / 版本（先于字段校验）
    SELECT * INTO v_row FROM public.dishes d WHERE d.id = p_dish_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'DISH_NOT_FOUND';
    END IF;
    IF v_row.family_id <> p_family_id THEN
      RAISE EXCEPTION 'FAMILY_MISMATCH';
    END IF;
    IF v_row.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'DISH_DELETED';
    END IF;
    IF p_version IS NULL THEN
      RAISE EXCEPTION 'INVALID_VERSION';
    END IF;
    IF p_version <> v_row.version THEN
      RAISE EXCEPTION 'VERSION_CONFLICT';
    END IF;
  END IF;

  -- 字段校验顺序：name → category → servings → ingredients → tags → dietary_tags → cookware → difficulty → image_url
  v_name := btrim(COALESCE(p_name, ''));
  IF char_length(v_name) < 1 OR char_length(v_name) > 30 THEN
    RAISE EXCEPTION 'INVALID_DISH_NAME';
  END IF;

  v_cat := NULLIF(btrim(COALESCE(p_category, '')), '');
  IF v_cat IS NULL THEN
    v_cat := '未分类';
  END IF;
  IF char_length(v_cat) > 20 THEN
    RAISE EXCEPTION 'INVALID_CATEGORY';
  END IF;

  IF p_standard_servings IS NULL THEN
    v_serv := 1;
  ELSIF p_standard_servings < 1 OR p_standard_servings > 20 THEN
    RAISE EXCEPTION 'INVALID_SERVINGS';
  ELSE
    v_serv := p_standard_servings;
  END IF;

  -- 配料：jsonb 数组 ≤50 行；仅保留 {name, amount, unit}
  IF p_ingredients IS NULL THEN
    v_ings := '[]'::jsonb;
  ELSE
    IF jsonb_typeof(p_ingredients) <> 'array' THEN
      RAISE EXCEPTION 'INVALID_INGREDIENT';
    END IF;
    IF jsonb_array_length(p_ingredients) > 50 THEN
      RAISE EXCEPTION 'INVALID_INGREDIENT';
    END IF;
    v_ings := '[]'::jsonb;
    FOR v_i IN 0 .. jsonb_array_length(p_ingredients) - 1 LOOP
      v_el := p_ingredients -> v_i;
      IF jsonb_typeof(v_el) <> 'object' THEN
        RAISE EXCEPTION 'INVALID_INGREDIENT';
      END IF;
      IF COALESCE(jsonb_typeof(v_el -> 'name'), '') <> 'string' THEN
        RAISE EXCEPTION 'INVALID_INGREDIENT';
      END IF;
      v_iname := btrim(v_el ->> 'name');
      IF char_length(v_iname) < 1 OR char_length(v_iname) > 20 THEN
        RAISE EXCEPTION 'INVALID_INGREDIENT';
      END IF;
      IF COALESCE(jsonb_typeof(v_el -> 'unit'), '') <> 'string' THEN
        RAISE EXCEPTION 'INVALID_INGREDIENT';
      END IF;
      v_unit := v_el ->> 'unit';
      IF v_unit NOT IN ('g', 'ml', '个', '根', '把', '勺', '适量') THEN
        RAISE EXCEPTION 'INVALID_INGREDIENT';
      END IF;
      IF COALESCE(jsonb_typeof(v_el -> 'amount'), '') = 'number' THEN
        v_amt := (v_el ->> 'amount')::numeric;
        IF v_amt < 0 THEN
          RAISE EXCEPTION 'INVALID_INGREDIENT';
        END IF;
        IF v_unit = '适量' THEN
          RAISE EXCEPTION 'INVALID_INGREDIENT';
        END IF;
        v_ings := v_ings || jsonb_build_array(jsonb_build_object('name', v_iname, 'amount', v_amt, 'unit', v_unit));
      ELSIF COALESCE(jsonb_typeof(v_el -> 'amount'), '') = 'string' AND (v_el ->> 'amount') = '适量' THEN
        -- amount = "适量" 时服务端归一 unit = "适量"
        v_ings := v_ings || jsonb_build_array(jsonb_build_object('name', v_iname, 'amount', '适量', 'unit', '适量'));
      ELSE
        RAISE EXCEPTION 'INVALID_INGREDIENT';
      END IF;
    END LOOP;
  END IF;

  -- 标签 / 过敏原标签：各 ≤10 项；每项字符串 trim 后 1~10 字；去空项、去重保序
  FOR v_pass IN 1 .. 2 LOOP
    IF v_pass = 1 THEN
      v_src := p_tags;
    ELSE
      v_src := p_dietary_tags;
    END IF;
    IF v_src IS NULL THEN
      v_out := '[]'::jsonb;
    ELSE
      IF jsonb_typeof(v_src) <> 'array' THEN
        RAISE EXCEPTION 'INVALID_TAGS';
      END IF;
      IF jsonb_array_length(v_src) > 10 THEN
        RAISE EXCEPTION 'INVALID_TAGS';
      END IF;
      v_out := '[]'::jsonb;
      v_seen := ARRAY[]::text[];
      FOR v_i IN 0 .. jsonb_array_length(v_src) - 1 LOOP
        IF jsonb_typeof(v_src -> v_i) <> 'string' THEN
          RAISE EXCEPTION 'INVALID_TAGS';
        END IF;
        v_s := btrim(v_src ->> v_i);
        IF v_s = '' THEN
          CONTINUE;
        END IF;
        IF char_length(v_s) > 10 THEN
          RAISE EXCEPTION 'INVALID_TAGS';
        END IF;
        IF NOT (v_s = ANY (v_seen)) THEN
          v_seen := array_append(v_seen, v_s);
          v_out := v_out || jsonb_build_array(v_s);
        END IF;
      END LOOP;
    END IF;
    IF v_pass = 1 THEN
      v_tags := v_out;
    ELSE
      v_diet := v_out;
    END IF;
  END LOOP;

  v_cook := NULLIF(btrim(COALESCE(p_cookware, '')), '');
  IF v_cook IS NOT NULL AND char_length(v_cook) > 20 THEN
    RAISE EXCEPTION 'INVALID_COOKWARE';
  END IF;

  v_diff := NULLIF(btrim(COALESCE(p_difficulty, '')), '');
  IF v_diff IS NOT NULL AND v_diff NOT IN ('easy', 'medium', 'hard') THEN
    RAISE EXCEPTION 'INVALID_DIFFICULTY';
  END IF;

  -- 图片（v1.1）：空 → NULL；非空须为合法云存储对象 path（shared|users/...，≥4 段，无空白/?#\\/../..//，≤500）
  v_img := NULLIF(btrim(COALESCE(p_image_url, '')), '');
  IF v_img IS NOT NULL THEN
    IF char_length(v_img) > 500
       OR v_img !~ '^(shared|users)/[^/]+/[^/]+/[^/]+(/[^/]+)*$'
       OR v_img ~ '[[:space:]?#]'
       OR position(chr(92) in v_img) > 0
       OR position('..' in v_img) > 0
       OR position('//' in v_img) > 0 THEN
      RAISE EXCEPTION 'INVALID_IMAGE_URL';
    END IF;
  END IF;

  IF p_dish_id IS NULL THEN
    INSERT INTO public.dishes (
      family_id, name, category, image_url, ingredients, tags, dietary_tags,
      standard_servings, cookware, difficulty, steps, version, created_by
    ) VALUES (
      p_family_id, v_name, v_cat, v_img, v_ings, v_tags, v_diet,
      v_serv, v_cook, v_diff, '[]'::jsonb, 1, uid
    )
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
      'ok', true,
      'dishId', v_row.id,
      'version', v_row.version,
      'created', true,
      'updatedAt', to_char(v_row.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    );
  ELSE
    -- 更新基础字段：绝不修改 steps
    UPDATE public.dishes d
    SET name = v_name,
        category = v_cat,
        image_url = v_img,
        ingredients = v_ings,
        tags = v_tags,
        dietary_tags = v_diet,
        standard_servings = v_serv,
        cookware = v_cook,
        difficulty = v_diff,
        version = d.version + 1,
        updated_at = now()
    WHERE d.id = p_dish_id
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
      'ok', true,
      'dishId', v_row.id,
      'version', v_row.version,
      'created', false,
      'updatedAt', to_char(v_row.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    );
  END IF;
END;
$function$;
