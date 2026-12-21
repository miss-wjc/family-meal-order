-- 03 点单完成率：提交≥1单的成员数 ÷ 已加入成员数（均按 mealId+member 去重）
WITH joined AS (
  SELECT DISTINCT
    props->>'mealId' AS meal_id,
    coalesce(user_id, 'anon:' || coalesce(props->>'openid', '')) AS member_key
  FROM analytics_events
  WHERE event = 'meal_join' AND props->>'result' = 'ok'
    AND created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
    AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
),
ordered AS (
  SELECT DISTINCT
    props->>'mealId' AS meal_id,
    coalesce(user_id, 'anon:' || coalesce(props->>'openid', '')) AS member_key
  FROM analytics_events
  WHERE event = 'order_submit'
    AND created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
    AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
)
SELECT
  count(*) AS joined_members,
  count(j.meal_id) FILTER (WHERE o.member_key IS NOT NULL) AS ordered_members,
  round(
    count(j.meal_id) FILTER (WHERE o.member_key IS NOT NULL)::numeric
    / nullif(count(*), 0), 4
  ) AS order_completion_rate
FROM joined j
LEFT JOIN ordered o
  ON o.meal_id = j.meal_id AND o.member_key = j.member_key;
