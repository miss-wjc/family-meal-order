-- S2-05 · delete_dish（软删；Owner-only；不动物理行 / steps / meal_dishes）
-- 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（v1.1）§3.5；校验顺序：查无 DISH_NOT_FOUND → 非 Owner FORBIDDEN → 已删 DISH_DELETED
CREATE OR REPLACE FUNCTION public.delete_dish(p_dish_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_row public.dishes%ROWTYPE;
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

  UPDATE public.dishes d
  SET deleted_at = now(),
      updated_at = now(),
      version = d.version + 1
  WHERE d.id = p_dish_id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'dishId', v_row.id,
    'deletedAt', to_char(v_row.deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END;
$function$;
