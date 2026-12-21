-- E02-T1 · 邀请码失败计数表（本待办专用；不改任何业务表、不改 RLS）
-- 只记「失败次数 + 时间窗」，不存明文邀请码；客户端无任何表级授权（见 t1_rate_limit_acl.sql）。
-- user_id 存 auth.uid()（四个邀请 RPC 已拒绝匿名 uid，故实际非空；为稳健仍允许 NULL）。
-- PG 中 NULL 不参与唯一约束：用 user_key = COALESCE(user_id,'__anon__') 作占位键，
-- 并对 (user_key, scope, target_id) 建唯一约束；该约束同时充当查表索引。
CREATE TABLE public.invite_attempts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      text,
  user_key     text NOT NULL,
  scope        text NOT NULL CHECK (scope IN ('family','meal')),
  target_id    bigint NOT NULL,
  fail_count   integer NOT NULL DEFAULT 1 CHECK (fail_count >= 1),
  window_start timestamptz NOT NULL DEFAULT now(),
  last_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invite_attempts_user_key_chk CHECK (user_key = COALESCE(user_id, '__anon__')),
  CONSTRAINT invite_attempts_uq UNIQUE (user_key, scope, target_id)
);
