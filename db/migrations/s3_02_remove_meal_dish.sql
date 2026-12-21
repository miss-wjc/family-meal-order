-- S3-02 · remove_meal_dish（软移除菜单菜，保留行与快照）
-- 契约：docs/S3_菜单快照与锁定_接口契约_v1.0.md §2.2/§2.3/§3.2/§四
-- SECURITY DEFINER + search_path=public, pg_temp；调用方：authenticated（见 s3_05_acl.sql）
-- 首单后 menu_locked=true → MENU_LOCKED（旧菜不可移出，D2/Q-01）；软移除不物理删行。
CREATE OR REPLACE FUNCTION public.remove_meal_dish(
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
  v_in_menu boolean;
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

  SELECT EXISTS (
    SELECT 1 FROM public.meal_dishes md
    WHERE md.meal_id = p_meal_id AND md.dish_id = p_dish_id AND md.enabled
  ) INTO v_in_menu;
  IF NOT v_in_menu THEN
    RAISE EXCEPTION 'DISH_NOT_IN_MENU';
  END IF;

  -- 软移除：保留行与快照，仅置 enabled=false
  UPDATE public.meal_dishes md
     SET enabled = false
   WHERE md.meal_id = p_meal_id AND md.dish_id = p_dish_id;

  RETURN jsonb_build_object(
    'ok', true,
    'mealId', p_meal_id,
    'dishId', p_dish_id,
    'enabled', false,
    'menuLocked', v_meal.menu_locked
  );
END;
$function$;
