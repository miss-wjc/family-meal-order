-- 01 聚餐创建数：区间内新建 meals（排除软删），目标 ≥15
SELECT count(*) AS meal_create_count
FROM meals
WHERE created_at >= /*START*/'2026-12-24T00:00:00+08:00'/*END*/
  AND created_at <  /*START*/'2026-12-31T00:00:00+08:00'/*END*/
  AND deleted_at IS NULL;
