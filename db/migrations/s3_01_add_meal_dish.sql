-- S3-01 · add_meal_dish（聚餐新增菜 / 幂等 / 重新启用 / 即时快照）
-- 契约：docs/S3_菜单快照与锁定_接口契约_v1.0.md §2.1/§2.2/§2.3/§3.1/§四
-- SECURITY DEFINER + search_path=public, pg_temp；调用方：authenticated（见 s3_05_acl.sql）
-- 不读 dishes 实时值作为菜单展示源；此处仅从 dishes 生成快照写入 meal_dishes.snapshot。
CREATE OR REPLACE FUNCTION public.add_meal_dish(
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
  v_existing meal_dishes%ROWTYPE;
  v_snapshot jsonb;
  v_dish_version integer;
  v_sort integer;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- 锁聚餐行，串行化菜单写
  SELECT * INTO v_meal FROM public.meals WHERE id = p_meal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEAL_NOT_FOUND';
  END IF;
  IF v_meal.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'MEAL_DELETED';
  END IF;

  -- 成员 / 权限（§2.3）：被本餐移除者 REMOVED；非家庭成员或非 owner/家庭 owner → FORBIDDEN
  IF EXISTS (SELECT 1 FROM public.meal_members mm WHERE mm.meal_id = p_meal_id AND mm.user_id = uid AND mm.removed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'REMOVED';
  END IF;
  IF NOT (public.is_family_member(v_meal.family_id) AND (v_meal.owner_id = uid OR public.is_family_owner(v_meal.family_id))) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- 聚餐状态：仅 open 可写，否则 MEAL_LOCKED（复用既有码，与 submit_order 一致）
  IF v_meal.status <> 'open' THEN
    RAISE EXCEPTION 'MEAL_LOCKED';
  END IF;

  -- 菜品校验（§3.1）：存在 / 未软删 / 属于该聚餐家庭
  SELECT * INTO v_dish FROM public.dishes WHERE id = p_dish_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISH_NOT_FOUND';
  END IF;
  IF v_dish.family_id <> v_meal.family_id THEN
    RAISE EXCEPTION 'FAMILY_MISMATCH';
  END IF;
  IF v_dish.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'DISH_DELETED';
  END IF;

  -- 快照（§2.1）：直接透传 S2 已归一化的 jsonb 列；空值字段归一化为 ""；版本号取 dishes.version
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

  -- 幂等 / 重新启用（§3.1）
  SELECT * INTO v_existing FROM public.meal_dishes md WHERE md.meal_id = p_meal_id AND md.dish_id = p_dish_id;
  IF FOUND THEN
    IF v_existing.enabled THEN
      -- 已启用：幂等成功，返回已有行，不重写快照（首单后旧菜冻结语义）
      RETURN jsonb_build_object(
        'ok', true,
        'mealId', p_meal_id,
        'dishId', p_dish_id,
        'enabled', true,
        'sortOrder', v_existing.sort_order,
        'menuLocked', v_meal.menu_locked,
        'snapshot', v_existing.snapshot
      );
    ELSE
      -- 软移除后重新加入：刷新快照，保留原 sort_order
      UPDATE public.meal_dishes md
         SET snapshot = v_snapshot,
             dish_version = v_dish_version,
             snapshot_at = now(),
             enabled = true
       WHERE md.meal_id = p_meal_id AND md.dish_id = p_dish_id;
      RETURN jsonb_build_object(
        'ok', true,
        'mealId', p_meal_id,
        'dishId', p_dish_id,
        'enabled', true,
        'sortOrder', v_existing.sort_order,
        'menuLocked', v_meal.menu_locked,
        'snapshot', v_snapshot
      );
    END IF;
  END IF;

  -- 新增菜：当前最大 sort_order + 1（首条为 0）
  SELECT COALESCE(MAX(md.sort_order) + 1, 0) INTO v_sort
  FROM public.meal_dishes md WHERE md.meal_id = p_meal_id;
  INSERT INTO public.meal_dishes (meal_id, dish_id, enabled, sort_order, snapshot, snapshot_at, dish_version)
  VALUES (p_meal_id, p_dish_id, true, v_sort, v_snapshot, now(), v_dish_version);

  RETURN jsonb_build_object(
    'ok', true,
    'mealId', p_meal_id,
    'dishId', p_dish_id,
    'enabled', true,
    'sortOrder', v_sort,
    'menuLocked', v_meal.menu_locked,
    'snapshot', v_snapshot
  );
END;
$function$;
