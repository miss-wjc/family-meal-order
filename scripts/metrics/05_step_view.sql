-- 05 步骤查看次数：step_view + kitchen_open 事件数（按人次）
SELECT
  count(*) FILTER (WHERE event = 'step_view') AS step_view_count,
  count(*) FILTER (WHERE event = 'kitchen_open') AS kitchen_open_count,
  count(*) AS total_step_view_count
FROM analytics_events
WHERE event IN ('step_view', 'kitchen_open')
  AND created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
  AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/;
