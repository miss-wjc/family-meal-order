-- S2-06 · ACL：5 个 S2 函数的函数级授权（撤销 PUBLIC / anon，仅授予 authenticated）
-- 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（v1.1）§三 / §七；单条 DO 块，须在 5 个函数迁移之后、NOTIFY pgrst 之前（或之后均可）执行
DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.list_dishes(bigint, text, text, integer) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.list_dishes(bigint, text, text, integer) TO authenticated;

  REVOKE ALL ON FUNCTION public.get_dish_detail(bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.get_dish_detail(bigint) TO authenticated;

  REVOKE ALL ON FUNCTION public.save_dish(bigint, bigint, text, text, jsonb, jsonb, jsonb, integer, text, text, integer, text) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.save_dish(bigint, bigint, text, text, jsonb, jsonb, jsonb, integer, text, text, integer, text) TO authenticated;

  REVOKE ALL ON FUNCTION public.save_dish_steps(bigint, integer, jsonb) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.save_dish_steps(bigint, integer, jsonb) TO authenticated;

  REVOKE ALL ON FUNCTION public.delete_dish(bigint) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.delete_dish(bigint) TO authenticated;
END $$;
