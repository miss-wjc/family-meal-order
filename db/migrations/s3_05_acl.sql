-- S3-05 · ACL：4 个 S3 函数的函数级授权（撤销 PUBLIC / anon，仅授予 authenticated）
-- 契约：docs/S3_菜单快照与锁定_接口契约_v1.0.md §2.3/§六；单条 DO 块，在 4 个函数迁移之后执行
DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.add_meal_dish(bigint, bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.add_meal_dish(bigint, bigint) TO authenticated;

  REVOKE ALL ON FUNCTION public.remove_meal_dish(bigint, bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.remove_meal_dish(bigint, bigint) TO authenticated;

  REVOKE ALL ON FUNCTION public.sync_meal_dish_snapshot(bigint, bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.sync_meal_dish_snapshot(bigint, bigint) TO authenticated;

  REVOKE ALL ON FUNCTION public.list_meal_menu(bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.list_meal_menu(bigint) TO authenticated;
END $$;
