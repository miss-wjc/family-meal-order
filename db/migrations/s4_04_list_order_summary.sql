-- S4-04 · list_order_summary（全家点单汇总：按菜 / 按人两视图）
-- 契约：docs/S4_点单与汇总_接口契约_v1.0.md §2.4
-- SECURITY DEFINER + search_path=public, pg_temp；调用方 authenticated（见 s4_05_acl.sql）
-- 只读：orders + meal_dishes.snapshot + users.nickname + meal_members.removed_at；不读 dishes 实时值。
CREATE OR REPLACE FUNCTION public.list_order_summary(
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
  v_by_dish jsonb;
  v_by_person jsonb;
  v_dish_count bigint;
  v_total_qty bigint;
  v_person_count bigint;
  v_recommend integer;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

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

  -- 推荐道数：clamp(round(people_count*1.25), 2, 15)；异常人数（NULL/超范围）→ NULL
  v_recommend := CASE
    WHEN v_meal.people_count IS NULL OR v_meal.people_count < 1 OR v_meal.people_count > 30 THEN NULL
    ELSE LEAST(15, GREATEST(2, round(v_meal.people_count * 1.25)::integer))
  END;

  -- ===== 按菜视图：每道菜 + 总份数 + 点单人列表 + 快照忌口 =====
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'dishId', t.dish_id,
           'name', COALESCE(t.snapshot->>'name', ''),
           'imageUrl', COALESCE(t.snapshot->>'imageUrl', ''),
           'dietaryTags', COALESCE(t.snapshot->'dietaryTags', '[]'::jsonb),
           'totalQty', t.total_qty,
           'standardServings', COALESCE((t.snapshot->>'standardServings')::integer, 1),
           'orderers', t.orderers
         ) ORDER BY t.sort_order ASC, t.dish_id ASC), '[]'::jsonb)
  INTO v_by_dish
  FROM (
    SELECT
      md.dish_id AS dish_id,
      md.snapshot AS snapshot,
      md.sort_order AS sort_order,
      SUM(o.quantity)::bigint AS total_qty,
      COALESCE(jsonb_agg(jsonb_build_object(
        'userId', o.user_id,
        'nickname', COALESCE(NULLIF(btrim(u.nickname), ''), '家人'),
        'quantity', o.quantity,
        'remark', COALESCE(o.remark, ''),
        'dietaryNote', COALESCE(o.dietary_note, ''),
        'left', COALESCE(mm.removed_at IS NOT NULL, true)
      ) ORDER BY o.quantity DESC, o.user_id), '[]'::jsonb) AS orderers
    FROM public.orders o
    JOIN public.meal_dishes md ON md.meal_id = o.meal_id AND md.dish_id = o.dish_id
    LEFT JOIN public.users u ON u.id = o.user_id
    LEFT JOIN public.meal_members mm ON mm.meal_id = o.meal_id AND mm.user_id = o.user_id
    WHERE o.meal_id = p_meal_id
    GROUP BY md.dish_id, md.snapshot, md.sort_order
  ) t;

  -- ===== 按人视图：成员分组 + 各自菜品 =====
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'userId', p.user_id,
           'nickname', COALESCE(NULLIF(btrim(p.nickname), ''), '家人'),
           'left', p.left_flag,
           'items', p.items
         ) ORDER BY p.left_flag ASC, p.user_id), '[]'::jsonb)
  INTO v_by_person
  FROM (
    SELECT
      o.user_id AS user_id,
      COALESCE(u.nickname, '') AS nickname,
      COALESCE(mm.removed_at IS NOT NULL, true) AS left_flag,
      COALESCE(jsonb_agg(jsonb_build_object(
        'dishId', o.dish_id,
        'name', COALESCE(md.snapshot->>'name', ''),
        'quantity', o.quantity,
        'remark', COALESCE(o.remark, ''),
        'dietaryNote', COALESCE(o.dietary_note, '')
      ) ORDER BY md.sort_order ASC, o.dish_id ASC), '[]'::jsonb) AS items
    FROM public.orders o
    LEFT JOIN public.users u ON u.id = o.user_id
    LEFT JOIN public.meal_members mm ON mm.meal_id = o.meal_id AND mm.user_id = o.user_id
    LEFT JOIN public.meal_dishes md ON md.meal_id = o.meal_id AND md.dish_id = o.dish_id
    WHERE o.meal_id = p_meal_id
    GROUP BY o.user_id, u.nickname, mm.removed_at
  ) p;

  -- 顶部数字
  SELECT count(DISTINCT o.dish_id), COALESCE(SUM(o.quantity), 0), count(DISTINCT o.user_id)
  INTO v_dish_count, v_total_qty, v_person_count
  FROM public.orders o WHERE o.meal_id = p_meal_id;

  RETURN jsonb_build_object(
    'ok', true,
    'mealId', p_meal_id,
    'status', v_meal.status,
    'menuLocked', v_meal.menu_locked,
    'peopleCount', v_meal.people_count,
    'recommendDishCount', v_recommend,
    'stats', jsonb_build_object(
      'dishCount', v_dish_count,
      'totalQty', v_total_qty,
      'personCount', v_person_count
    ),
    'viewer', jsonb_build_object(
      'userId', uid,
      'isMealOwner', v_meal.owner_id = uid,
      'canManage', (v_meal.owner_id = uid OR public.is_family_owner(v_meal.family_id)) AND v_meal.status = 'open'
    ),
    'byDish', v_by_dish,
    'byPerson', v_by_person,
    'disclaimer', '忌口信息由家人填写，请烹饪前核实'
  );
END;
$function$;
