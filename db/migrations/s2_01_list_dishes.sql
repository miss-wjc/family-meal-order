-- S2-01 · list_dishes（菜品库列表 / 分类聚合 / 搜索 / 分页）
-- 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（v1.1）§3.1；SECURITY DEFINER + search_path=public, pg_temp；调用方：authenticated（见 s2_06_acl.sql）
CREATE OR REPLACE FUNCTION public.list_dishes(
  p_family_id bigint,
  p_category text DEFAULT NULL,
  p_query text DEFAULT NULL,
  p_page integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  uid text := auth.uid();
  v_cat text;
  v_q text;
  v_pattern text;
  v_page integer;
  v_offset bigint;
  v_total bigint;
  v_items jsonb;
  v_categories jsonb;
  v_family_name text;
  v_is_owner boolean;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF NOT public.is_family_member(p_family_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- 归一化过滤条件
  v_cat := NULLIF(btrim(COALESCE(p_category, '')), '');
  v_q := NULLIF(btrim(left(btrim(COALESCE(p_query, '')), 30)), '');
  IF v_q IS NOT NULL THEN
    -- ILIKE 通配符转义：\ 先转，再转 % 和 _
    v_pattern := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  IF p_page IS NULL OR p_page < 1 THEN
    v_page := 1;
  ELSE
    v_page := p_page;
  END IF;
  v_offset := (v_page::bigint - 1) * 20;

  -- 过滤后的总数
  SELECT count(*) INTO v_total
  FROM public.dishes d
  WHERE d.family_id = p_family_id
    AND d.deleted_at IS NULL
    AND (v_cat IS NULL OR d.category = v_cat)
    AND (v_pattern IS NULL OR d.name ILIKE v_pattern ESCAPE '\');

  -- 当前页条目（updated_at DESC, id DESC；每页固定 20）
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'dishId', x.id,
           'name', x.name,
           'category', x.category,
           'imageUrl', COALESCE(x.image_url, ''),
           'tags', x.tags,
           'dietaryTags', x.dietary_tags,
           'standardServings', x.standard_servings,
           'cookware', COALESCE(x.cookware, ''),
           'difficulty', COALESCE(x.difficulty, ''),
           'version', x.version,
           'stepCount', jsonb_array_length(x.steps),
           'updatedAt', to_char(x.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) ORDER BY x.updated_at DESC, x.id DESC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT d.id, d.name, d.category, d.image_url, d.tags, d.dietary_tags,
           d.standard_servings, d.cookware, d.difficulty, d.steps, d.version,
           d.updated_at
    FROM public.dishes d
    WHERE d.family_id = p_family_id
      AND d.deleted_at IS NULL
      AND (v_cat IS NULL OR d.category = v_cat)
      AND (v_pattern IS NULL OR d.name ILIKE v_pattern ESCAPE '\')
    ORDER BY d.updated_at DESC, d.id DESC
    LIMIT 20 OFFSET v_offset
  ) AS x;

  -- 分类聚合：该家庭全部未删菜品，不受 p_category / p_query 影响
  SELECT COALESCE(jsonb_agg(jsonb_build_object('name', c.category, 'count', c.cnt) ORDER BY c.cnt DESC, c.category ASC), '[]'::jsonb)
  INTO v_categories
  FROM (
    SELECT d.category, count(*)::integer AS cnt
    FROM public.dishes d
    WHERE d.family_id = p_family_id
      AND d.deleted_at IS NULL
    GROUP BY d.category
  ) AS c;

  SELECT btrim(f.name) INTO v_family_name
  FROM public.families f
  WHERE f.id = p_family_id AND f.deleted_at IS NULL;
  v_family_name := COALESCE(v_family_name, '');

  v_is_owner := public.is_family_owner(p_family_id);

  RETURN jsonb_build_object(
    'ok', true,
    'familyId', p_family_id,
    'familyName', v_family_name,
    'viewer', jsonb_build_object('isOwner', v_is_owner),
    'page', v_page,
    'pageSize', 20,
    'total', v_total,
    'hasMore', (v_page::bigint * 20) < v_total,
    'categories', v_categories,
    'items', v_items
  );
END;
$function$;
