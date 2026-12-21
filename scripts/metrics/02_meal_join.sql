-- 02 场均加入成员数：meal_join(result=ok) 按 mealId+user_id 去重，除以有加入的聚餐数
WITH ok_joins AS (
  SELECT DISTINCT
    props->>'mealId' AS meal_id,
    coalesce(user_id, 'anon:' || coalesce(props->>'openid', '')) AS member_key
  FROM analytics_events
  WHERE event = 'meal_join'
    AND props->>'result' = 'ok'
    AND created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
    AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
)
SELECT
  count(*) AS total_joined_members,
  count(DISTINCT meal_id) AS meals_with_join,
  round(count(*)::numeric / nullif(count(DISTINCT meal_id), 0), 2) AS avg_members_per_meal
FROM ok_joins;
