-- 08 一次性快照：全部指标 + 统计区间，供 T+7d 归档（区间占位符同其它脚本）
WITH params AS (
  SELECT /*START*/'2026-12-24T00:00:00+08:00'::timestamptz/*END*/ AS t_start,
         /*START*/'2026-12-31T00:00:00+08:00'::timestamptz/*END*/ AS t_end
),
meal_create AS (
  SELECT count(*)::numeric v FROM meals, params p
  WHERE meals.created_at >= p.t_start AND meals.created_at < p.t_end AND meals.deleted_at IS NULL
),
joins AS (
  SELECT DISTINCT props->>'mealId' AS meal_id,
         coalesce(user_id, 'anon:' || coalesce(props->>'openid', '')) AS member_key
  FROM analytics_events, params p
  WHERE event='meal_join' AND props->>'result'='ok'
    AND created_at >= p.t_start AND created_at < p.t_end
),
orders_done AS (
  SELECT DISTINCT props->>'mealId' AS meal_id,
         coalesce(user_id, 'anon:' || coalesce(props->>'openid', '')) AS member_key
  FROM analytics_events, params p
  WHERE event='order_submit' AND created_at >= p.t_start AND created_at < p.t_end
),
step_views AS (
  SELECT count(*) FILTER (WHERE event='step_view') sv,
         count(*) FILTER (WHERE event='kitchen_open') kv
  FROM analytics_events, params p
  WHERE event IN ('step_view','kitchen_open') AND created_at >= p.t_start AND created_at < p.t_end
),
mw AS (
  SELECT id FROM meals, params p
  WHERE created_at >= p.t_start AND created_at < p.t_end AND deleted_at IS NULL
),
mc AS (SELECT m.id meal_id, count(DISTINCT mm.user_id) member_count FROM mw m LEFT JOIN meal_members mm ON mm.meal_id=m.id AND mm.removed_at IS NULL GROUP BY m.id),
oc AS (SELECT m.id meal_id, count(o.id) order_count FROM mw m LEFT JOIN orders o ON o.meal_id=m.id GROUP BY m.id)
SELECT
  (SELECT t_start FROM params) AS window_start,
  (SELECT t_end FROM params) AS window_end,
  (SELECT v FROM meal_create) AS meal_create_count,
  (SELECT count(*) FROM joins) AS total_joined_members,
  (SELECT round(count(*)::numeric / nullif(count(DISTINCT meal_id),0),2) FROM joins) AS avg_members_per_meal,
  (SELECT round(count(o.member_key)::numeric / nullif(count(*),0),4) FROM joins j LEFT JOIN orders_done o ON o.meal_id=j.meal_id AND o.member_key=j.member_key) AS order_completion_rate,
  (SELECT sv+kv FROM step_views) AS total_step_view_count,
  (SELECT count(*) FILTER (WHERE mc.member_count>=3 AND oc.order_count>=1) FROM mc JOIN oc USING (meal_id)) AS north_star_meals,
  (SELECT count(*) FROM analytics_events, params p WHERE event IN ('login_fail','join_fail','step_save_fail','summary_fail','shopping_generate_fail') AND created_at>=p.t_start AND created_at<p.t_end) AS total_fail_events;
