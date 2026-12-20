-- S2-02 · get_dish_detail（菜品详情 / 编辑与步骤页回填）
-- 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（v1.1）§3.2；校验顺序：查无 DISH_NOT_FOUND → 非在册成员 FORBIDDEN → 已软删 DISH_DELETED
CREATE OR REPLACE FUNCTION public.get_dish_detail(p_dish_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_d public.dishes%ROWTYPE;
  v_is_owner boolean;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT * INTO v_d FROM public.dishes d WHERE d.id = p_dish_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISH_NOT_FOUND';
  END IF;

  IF NOT public.is_family_member(v_d.family_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF v_d.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'DISH_DELETED';
  END IF;

  v_is_owner := public.is_family_owner(v_d.family_id);

  RETURN jsonb_build_object(
    'ok', true,
    'dish', jsonb_build_object(
      'dishId', v_d.id,
      'familyId', v_d.family_id,
      'name', v_d.name,
      'category', v_d.category,
      'imageUrl', COALESCE(v_d.image_url, ''),
      'ingredients', v_d.ingredients,
      'tags', v_d.tags,
      'dietaryTags', v_d.dietary_tags,
      'standardServings', v_d.standard_servings,
      'cookware', COALESCE(v_d.cookware, ''),
      'difficulty', COALESCE(v_d.difficulty, ''),
      'steps', v_d.steps,
      'version', v_d.version,
      'createdAt', to_char(v_d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt', to_char(v_d.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    'viewer', jsonb_build_object('isOwner', v_is_owner, 'canEdit', v_is_owner)
  );
END;
$function$;
