-- S2-04 · save_dish_steps（步骤整体保存 + 乐观锁；Owner-only）
-- 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（v1.1）§3.4 / §2.3
-- 校验顺序：锁行 → 查无 DISH_NOT_FOUND → 非 Owner FORBIDDEN → 已软删 DISH_DELETED → 版本 → 步骤列表
CREATE OR REPLACE FUNCTION public.save_dish_steps(
  p_dish_id bigint,
  p_version integer,
  p_steps jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_row public.dishes%ROWTYPE;
  v_out jsonb := '[]'::jsonb;
  v_i integer;
  v_el jsonb;
  v_ord numeric;
  v_text text;
  v_dur_json jsonb;
  v_dnum numeric;
  v_dur integer;
  v_tip text;
  v_img text;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT * INTO v_row FROM public.dishes d WHERE d.id = p_dish_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISH_NOT_FOUND';
  END IF;
  IF NOT public.is_family_owner(v_row.family_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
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

  IF p_steps IS NULL OR jsonb_typeof(p_steps) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_STEP_LIST';
  END IF;
  IF jsonb_array_length(p_steps) > 50 THEN
    RAISE EXCEPTION 'INVALID_STEP_LIST';
  END IF;

  v_out := '[]'::jsonb;
  FOR v_i IN 0 .. jsonb_array_length(p_steps) - 1 LOOP
    v_el := p_steps -> v_i;
    IF jsonb_typeof(v_el) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_STEP_LIST';
    END IF;

    -- order：整数且等于下标 + 1（连续 1..n）
    IF COALESCE(jsonb_typeof(v_el -> 'order'), '') <> 'number' THEN
      RAISE EXCEPTION 'INVALID_STEP_ORDER';
    END IF;
    v_ord := (v_el ->> 'order')::numeric;
    IF v_ord <> trunc(v_ord) OR v_ord <> (v_i + 1) THEN
      RAISE EXCEPTION 'INVALID_STEP_ORDER';
    END IF;

    -- text：trim 后 1~500 字，必填
    IF COALESCE(jsonb_typeof(v_el -> 'text'), '') <> 'string' THEN
      RAISE EXCEPTION 'INVALID_STEP_TEXT';
    END IF;
    v_text := btrim(v_el ->> 'text');
    IF char_length(v_text) < 1 OR char_length(v_text) > 500 THEN
      RAISE EXCEPTION 'INVALID_STEP_TEXT';
    END IF;

    -- durationMin：缺省/null → null；否则整数 0~600
    v_dur_json := v_el -> 'durationMin';
    IF v_dur_json IS NULL OR jsonb_typeof(v_dur_json) = 'null' THEN
      v_dur := NULL;
    ELSIF jsonb_typeof(v_dur_json) = 'number' THEN
      v_dnum := (v_el ->> 'durationMin')::numeric;
      IF v_dnum <> trunc(v_dnum) OR v_dnum < 0 OR v_dnum > 600 THEN
        RAISE EXCEPTION 'INVALID_STEP_DURATION';
      END IF;
      v_dur := v_dnum::integer;
    ELSE
      RAISE EXCEPTION 'INVALID_STEP_DURATION';
    END IF;

    -- tip：可选字符串，trim 后 ≤200 字，未填存 ""
    IF (v_el -> 'tip') IS NULL OR jsonb_typeof(v_el -> 'tip') = 'null' THEN
      v_tip := '';
    ELSIF jsonb_typeof(v_el -> 'tip') = 'string' THEN
      v_tip := btrim(v_el ->> 'tip');
      IF char_length(v_tip) > 200 THEN
        RAISE EXCEPTION 'INVALID_STEP_TIP';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STEP_TIP';
    END IF;

    -- imageUrl：可选字符串，trim 后 ≤500 字，未填存 ""（本轮仅透传保留）
    IF (v_el -> 'imageUrl') IS NULL OR jsonb_typeof(v_el -> 'imageUrl') = 'null' THEN
      v_img := '';
    ELSIF jsonb_typeof(v_el -> 'imageUrl') = 'string' THEN
      v_img := btrim(v_el ->> 'imageUrl');
      IF char_length(v_img) > 500 THEN
        RAISE EXCEPTION 'INVALID_STEP_IMAGE';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STEP_IMAGE';
    END IF;

    -- 仅保留 5 个规范键，order 重排为 1..n
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'order', v_i + 1,
      'text', v_text,
      'durationMin', v_dur,
      'tip', v_tip,
      'imageUrl', v_img
    ));
  END LOOP;

  UPDATE public.dishes d
  SET steps = v_out,
      version = d.version + 1,
      updated_at = now()
  WHERE d.id = p_dish_id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'dishId', v_row.id,
    'version', v_row.version,
    'stepCount', jsonb_array_length(v_row.steps),
    'updatedAt', to_char(v_row.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END;
$function$;
