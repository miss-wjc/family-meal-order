-- S4-02 · delete_my_order（删除自己的点单行，减到 0）
-- 契约：docs/S4_点单与汇总_接口契约_v1.0.md §2.2
-- SECURITY DEFINER + search_path=public, pg_temp；调用方 authenticated（见 s4_05_acl.sql）
CREATE OR REPLACE FUNCTION public.delete_my_order(
  p_meal_id bigint,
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

  -- 锁聚餐行，串行化点单写（与 submit_order 同构）
  SELECT * INTO v_meal FROM public.meals WHERE id = p_meal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEAL_NOT_FOUND';
  END IF;
  IF v_meal.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'MEAL_DELETED';
  END IF;

  -- 被本餐移除者 → REMOVED（与 S3 写路径一致）
  IF EXISTS (SELECT 1 FROM public.meal_members mm WHERE mm.meal_id = p_meal_id AND mm.user_id = uid AND mm.removed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'REMOVED';
  END IF;
  IF NOT public.is_family_member(v_meal.family_id) THEN
    RAISE EXCEPTION 'FAMILY_MISMATCH';
  END IF;

  -- 仅 open 可写
  IF v_meal.status <> 'open' THEN
    RAISE EXCEPTION 'MEAL_LOCKED';
  END IF;

  -- 只允许删自己的行（uid 硬约束，杜绝越权删他人）
  DELETE FROM public.orders o
  WHERE o.meal_id = p_meal_id AND o.dish_id = p_dish_id AND o.user_id = uid;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted = 0 THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  -- 每次成功写递增 summary_version（汇总页据此提示"点单有更新"）
  UPDATE public.meals m SET summary_version = COALESCE(m.summary_version, 0) + 1, updated_at = now()
  WHERE m.id = p_meal_id
  RETURNING m.summary_version INTO v_summary_version;

  RETURN jsonb_build_object(
    'ok', true,
    'mealId', p_meal_id,
    'dishId', p_dish_id,
    'menuLocked', v_meal.menu_locked,
    'summaryVersion', v_summary_version
  );
END;
$function$;
