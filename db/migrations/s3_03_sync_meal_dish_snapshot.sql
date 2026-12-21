-- S3-03 · sync_meal_dish_snapshot（按菜品库当前值刷新已有菜快照）
-- 契约：docs/S3_菜单快照与锁定_接口契约_v1.0.md §2.1/§2.2/§2.3/§3.3/§四
-- SECURITY DEFINER + search_path=public, pg_temp；调用方：authenticated（见 s3_05_acl.sql）
-- 首单后 menu_locked=true → MENU_LOCKED（旧菜冻结，不可同步）；不动 enabled/sort_order/orders。
CREATE OR REPLACE FUNCTION public.sync_meal_dish_snapshot(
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
  v_dish dishes%ROWTYPE;
  v_in_menu boolean;
  v_snapshot jsonb;
  v_dish_version integer;
  v_snapshot_at timestamptz;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT * INTO v_meal FROM public.meals WHERE id = p_meal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEAL_NOT_FOUND';
  END IF;
  IF v_meal.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'MEAL_DELETED';
  END IF;

  IF EXISTS (SELECT 1 FROM public.meal_members mm WHERE mm.meal_id = p_meal_id AND mm.user_id = uid AND mm.removed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'REMOVED';
  END IF;
  IF NOT (public.is_family_member(v_meal.family_id) AND (v_meal.owner_id = uid OR public.is_family_owner(v_meal.family_id))) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_meal.status <> 'open' THEN
    RAISE EXCEPTION 'MEAL_LOCKED';
  END IF;
  IF v_meal.menu_locked THEN
    RAISE EXCEPTION 'MENU_LOCKED';
  END IF;

  -- 菜必须已在启用菜单（§3.3）
  SELECT EXISTS (
    SELECT 1 FROM public.meal_dishes md
    WHERE md.meal_id = p_meal_id AND md.dish_id = p_dish_id AND md.enabled
  ) INTO v_in_menu;
  IF NOT v_in_menu THEN
    RAISE EXCEPTION 'DISH_NOT_IN_MENU';
  END IF;

  -- 菜品库当前行必须存在且未软删
  SELECT * INTO v_dish FROM public.dishes WHERE id = p_dish_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISH_NOT_FOUND';
  END IF;
  IF v_dish.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'DISH_DELETED';
  END IF;

  v_snapshot := jsonb_build_object(
    'name', v_dish.name,
    'category', v_dish.category,
    'imageUrl', COALESCE(v_dish.image_url, ''),
    'ingredients', v_dish.ingredients,
    'standardServings', CASE WHEN v_dish.standard_servings BETWEEN 1 AND 20 THEN v_dish.standard_servings ELSE 1 END,
    'steps', v_dish.steps,
    'tags', v_dish.tags,
    'dietaryTags', v_dish.dietary_tags,
    'cookware', COALESCE(NULLIF(btrim(v_dish.cookware), ''), ''),
    'difficulty', COALESCE(NULLIF(btrim(v_dish.difficulty), ''), ''),
    'dishVersion', v_dish.version
  );
  v_dish_version := v_dish.version;
  v_snapshot_at := now();

  -- 只重写快照三要素，不动 enabled / sort_order / orders
  UPDATE public.meal_dishes md
     SET snapshot = v_snapshot,
         dish_version = v_dish_version,
         snapshot_at = v_snapshot_at
   WHERE md.meal_id = p_meal_id AND md.dish_id = p_dish_id;

  RETURN jsonb_build_object(
    'ok', true,
    'mealId', p_meal_id,
    'dishId', p_dish_id,
    'dishVersion', v_dish_version,
    'snapshotAt', to_char(v_snapshot_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'snapshot', v_snapshot
  );
END;
$function$;
