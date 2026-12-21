-- S3-04 · list_meal_menu（聚餐菜单聚合读：快照 + orderedQty）
-- 契约：docs/S3_菜单快照与锁定_接口契约_v1.0.md §2.3/§3.4/§四
-- SECURITY DEFINER + search_path=public, pg_temp；调用方：authenticated（见 s3_05_acl.sql）
-- 快照直接来自 meal_dishes.snapshot（不读 dishes 实时值）；orderedQty 从 orders 聚合（含所有成员）。
CREATE OR REPLACE FUNCTION public.list_meal_menu(
  p_meal_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_meal meals%ROWTYPE;
  v_items jsonb;
  v_can_manage boolean;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- 读门槛：任何 can_view_meal 为真的成员可读；非成员 FORBIDDEN
  IF NOT public.can_view_meal(p_meal_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO v_meal FROM public.meals WHERE id = p_meal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEAL_NOT_FOUND';
  END IF;
  IF v_meal.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'MEAL_DELETED';
  END IF;

  v_can_manage := (v_meal.owner_id = uid OR public.is_family_owner(v_meal.family_id)) AND v_meal.status = 'open';

  -- 启用菜单项，按 sort_order, id 排序；快照字段直接取自 meal_dishes.snapshot
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'mealDishId', md.id,
           'dishId', md.dish_id,
           'name', COALESCE(md.snapshot->>'name', ''),
           'category', COALESCE(md.snapshot->>'category', ''),
           'imageUrl', COALESCE(md.snapshot->>'imageUrl', ''),
           'tags', COALESCE(md.snapshot->'tags', '[]'::jsonb),
           'dietaryTags', COALESCE(md.snapshot->'dietaryTags', '[]'::jsonb),
           'standardServings', COALESCE((md.snapshot->>'standardServings')::integer, 1),
           'ingredients', COALESCE(md.snapshot->'ingredients', '[]'::jsonb),
           'steps', COALESCE(md.snapshot->'steps', '[]'::jsonb),
           'cookware', COALESCE(md.snapshot->>'cookware', ''),
           'difficulty', COALESCE(md.snapshot->>'difficulty', ''),
           'dishVersion', COALESCE((md.snapshot->>'dishVersion')::integer, md.dish_version),
           'snapshotAt', to_char(md.snapshot_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'orderedQty', (SELECT COALESCE(SUM(o.quantity), 0) FROM public.orders o WHERE o.meal_id = md.meal_id AND o.dish_id = md.dish_id),
           'sortOrder', md.sort_order
         ) ORDER BY md.sort_order ASC, md.id ASC), '[]'::jsonb)
  INTO v_items
  FROM public.meal_dishes md
  WHERE md.meal_id = p_meal_id AND md.enabled;

  RETURN jsonb_build_object(
    'ok', true,
    'mealId', p_meal_id,
    'menuLocked', v_meal.menu_locked,
    'status', v_meal.status,
    'canManage', v_can_manage,
    'items', v_items
  );
END;
$function$;
