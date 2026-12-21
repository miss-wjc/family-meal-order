-- S4-05 · ACL：4 个 S4 函数的函数级授权（撤销 PUBLIC / anon，仅授予 authenticated）
-- 契约：docs/S4_点单与汇总_接口契约_v1.0.md §1/§2；单条 DO 块，在 4 个函数迁移之后执行
DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.get_dish_cook_counts(jsonb) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.get_dish_cook_counts(jsonb) TO authenticated;

  REVOKE ALL ON FUNCTION public.delete_my_order(bigint, bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.delete_my_order(bigint, bigint) TO authenticated;

  REVOKE ALL ON FUNCTION public.remove_member_order(bigint, text, bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.remove_member_order(bigint, text, bigint) TO authenticated;

  REVOKE ALL ON FUNCTION public.list_order_summary(bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.list_order_summary(bigint) TO authenticated;
END $$;
