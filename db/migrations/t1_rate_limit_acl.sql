-- E02-T1 · ACL：invite_attempts 表客户端无任何表级授权（读写仅在 SECURITY DEFINER RPC 内进行）
-- 单条 DO 块：撤销 PUBLIC / anon / authenticated 的全部表级权限（表默认已无授权，此处显式加固）。
-- 四个邀请 RPC 的 ACL 不在此改动（CREATE OR REPLACE 保留原 ACL：authenticated 可执行、anon 无 EXECUTE）。
DO $$
BEGIN
  REVOKE ALL ON TABLE public.invite_attempts FROM PUBLIC, anon, authenticated;
END $$;
