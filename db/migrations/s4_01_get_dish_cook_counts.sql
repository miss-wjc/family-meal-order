-- S4-01 · get_dish_cook_counts（批量「做过 K 次」只读聚合）
-- 契约：docs/S4_点单与汇总_接口契约_v1.0.md §2.1
-- SECURITY DEFINER + search_path=public, pg_temp；调用方 authenticated（见 s4_05_acl.sql）
-- 口径：同一家庭内，dish 在 closed/archived 且未删聚餐的启用菜单中出现的次数（§10.1）；一条 SQL 分组聚合，避免 N+1。
CREATE OR REPLACE FUNCTION public.get_dish_cook_counts(
  p_dish_ids jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_family_id bigint;
  v_result jsonb := '{}'::jsonb;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- 入参校验：必须是 jsonb 数组；空数组返回 {}；>100 或元素非数字 → INVALID_DISH_IDS
  IF p_dish_ids IS NULL OR jsonb_typeof(p_dish_ids) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_DISH_IDS';
  END IF;
  IF jsonb_array_length(p_dish_ids) = 0 THEN
    RETURN '{}'::jsonb;
  END IF;
  IF jsonb_array_length(p_dish_ids) > 100 THEN
    RAISE EXCEPTION 'INVALID_DISH_IDS';
  END IF;

  -- 调用者在册家庭（一个用户同一时间只在一个家庭在册；取最近加入）
  SELECT fm.family_id INTO v_family_id
  FROM public.family_members fm
  WHERE fm.user_id = uid AND fm.removed_at IS NULL
  ORDER BY fm.joined_at DESC, fm.id DESC
  LIMIT 1;
  IF v_family_id IS NULL OR NOT public.is_family_member(v_family_id) THEN
    RAISE EXCEPTION 'FAMILY_MISMATCH';
  END IF;

  -- 一条 SQL 分组聚合：closed/archived + 未删聚餐 + enabled 菜单 + 入参 dish 白名单 + 家庭隔离
  SELECT COALESCE(jsonb_object_agg(md.dish_id::text, md.cnt), '{}'::jsonb)
  INTO v_result
  FROM (
    SELECT md.dish_id AS dish_id, count(*)::bigint AS cnt
    FROM public.meal_dishes md
    JOIN public.meals m ON m.id = md.meal_id
    WHERE m.family_id = v_family_id
      AND m.status IN ('closed', 'archived')
      AND m.deleted_at IS NULL
      AND md.enabled
      AND md.dish_id IN (
        SELECT (elem #>> '{}')::bigint
        FROM jsonb_array_elements(p_dish_ids) AS elem
        WHERE jsonb_typeof(elem) IN ('number', 'string')
      )
    GROUP BY md.dish_id
  ) md;

  RETURN v_result;
END;
$function$;
