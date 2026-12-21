-- S4-03 · remove_member_order（Owner 删除他人点单，F-34）
-- 契约：docs/S4_点单与汇总_接口契约_v1.0.md §2.3
-- SECURITY DEFINER + search_path=public, pg_temp；调用方 authenticated（见 s4_05_acl.sql）
CREATE OR REPLACE FUNCTION public.remove_member_order(
  p_meal_id bigint,
  p_user_id text,
  p_dish_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_meal meals%ROWTYPE;
  v_deleted bigint;
  v_summary_version integer;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- 锁聚餐行
  SELECT * INTO v_meal FROM public.meals WHERE id = p_meal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEAL_NOT_FOUND';
  END IF;
  IF v_meal.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'MEAL_DELETED';
  END IF;

  -- 被本餐移除者（调用方）→ REMOVED
  IF EXISTS (SELECT 1 FROM public.meal_members mm WHERE mm.meal_id = p_meal_id AND mm.user_id = uid AND mm.removed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'REMOVED';
  END IF;
  IF NOT public.is_family_member(v_meal.family_id) THEN
    RAISE EXCEPTION 'FAMILY_MISMATCH';
  END IF;

  -- 仅管理者（聚餐 owner 或家庭 owner）可删他人点单（F-34）
  IF NOT (v_meal.owner_id = uid OR public.is_family_owner(v_meal.family_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_meal.status <> 'open' THEN
    RAISE EXCEPTION 'MEAL_LOCKED';
  END IF;

  -- p_user_id 必须为非空文本
  IF p_user_id IS NULL OR btrim(p_user_id) = '' THEN
    RAISE EXCEPTION 'INVALID_TARGET';
  END IF;

  -- 删指定成员在该菜的点单行
  DELETE FROM public.orders o
  WHERE o.meal_id = p_meal_id AND o.dish_id = p_dish_id AND o.user_id = p_user_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted = 0 THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  UPDATE public.meals m SET summary_version = COALESCE(m.summary_version, 0) + 1, updated_at = now()
  WHERE m.id = p_meal_id
  RETURNING m.summary_version INTO v_summary_version;

  RETURN jsonb_build_object(
    'ok', true,
    'mealId', p_meal_id,
    'userId', p_user_id,
    'dishId', p_dish_id,
    'menuLocked', v_meal.menu_locked,
    'summaryVersion', v_summary_version
  );
END;
$function$;
