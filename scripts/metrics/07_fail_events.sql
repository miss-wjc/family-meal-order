-- 07 失败埋点：各 *_fail 事件按 errCode 分布（含匿名事件 user_id IS NULL）
SELECT
  event,
  coalesce(props->>'errCode', '(none)') AS err_code,
  count(*) AS fail_count,
  count(*) FILTER (WHERE user_id IS NULL) AS anonymous_count
FROM analytics_events
WHERE event IN ('login_fail', 'join_fail', 'step_save_fail', 'summary_fail', 'shopping_generate_fail')
  AND created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
  AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
GROUP BY event, coalesce(props->>'errCode', '(none)')
ORDER BY event, fail_count DESC;
