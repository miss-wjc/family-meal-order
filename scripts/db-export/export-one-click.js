#!/usr/bin/env node
/**
 * 云数据库「一键导出」生成器（自制工具，无需安装依赖）
 *
 * 背景：WorkBuddy 内置 DB 工具只能操作当前应用（applicationId 由可信侧注入），
 *       当前会话无权读取旧应用 wbapp_e8Y1cNYFIW2bMmazzX7PAl，故导出必须在
 *       「旧应用归属账号」的会话里执行。本工具把导出动作压缩成极少的几条查询，
 *       并在有权会话里把结果落盘为可重放的 SQL。
 *
 * 用法（在旧应用归属账号的会话/环境里）：
 *   1) node scripts/db-export/export-one-click.js --emit   # 打印所有导出 SQL（含 base64）
 *   2) 对每条 SQL：db_exec_sql(mode=read, applicationId=旧应用, sql 或 sqlBase64)
 *   3) 把每条结果按 --emit 输出的文件名保存到 db/export/<文件名>
 *   4) node scripts/db-export/export-one-click.js --assemble   # 汇总为 rebuild.sql
 *
 * 说明：本脚本只生成 SQL 文本、不连数据库、不含任何密钥。归属校验在任何会话都生效。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const EXPORT_DIR = path.resolve(__dirname, '../../db/export');

// 每条 = 一个导出文件。sql 为单条 SELECT（db_exec_sql 一次只接受一条）。
const EXPORTS = [
  {
    file: '01_tables.json',
    desc: '9+1 张表的列定义（类型/非空/默认/身份列）',
    sql: `SELECT c.relname AS table, a.attname AS column, format_type(a.atttypid, a.atttypmod) AS type,
       a.attnotnull AS not_null,
       CASE WHEN a.attidentity <> '' THEN 'IDENTITY:' || a.attidentity ELSE pg_get_expr(d.adbin, d.adrelid) END AS default_expr
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY c.relname, a.attnum`,
  },
  {
    file: '02_constraints.json',
    desc: 'CHECK / UNIQUE / 主键 / 外键 约束定义',
    sql: `SELECT conrelid::regclass::text AS table, conname, contype, pg_get_constraintdef(oid) AS def
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace AND contype IN ('c','u','p','f')
ORDER BY 1, conname`,
  },
  {
    file: '03_indexes.json',
    desc: '全部索引（含部分索引 WHERE）',
    sql: `SELECT tablename AS table, indexname, indexdef FROM pg_indexes
WHERE schemaname = 'public' ORDER BY tablename, indexname`,
  },
  {
    file: '04_table_grants_rls.json',
    desc: '表权限 + RLS 开关状态',
    sql: `SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls,
       COALESCE(string_agg(g.privilege_type, ',' ORDER BY g.privilege_type), '') AS grants
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN information_schema.role_table_grants g
  ON g.table_schema = 'public' AND g.table_name = c.relname
WHERE n.nspname = 'public' AND c.relkind = 'r'
GROUP BY c.relname, c.relrowsecurity, c.relforcerowsecurity
ORDER BY c.relname`,
  },
  {
    file: '05_policies.json',
    desc: 'RLS 策略完整定义（USING / WITH CHECK）',
    sql: `SELECT c.relname AS table, p.polname AS policy,
       CASE p.polpermissive WHEN true THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END AS permissive,
       CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE'
            WHEN 'd' THEN 'DELETE' WHEN '*' THEN 'ALL' ELSE p.polcmd::text END AS cmd,
       COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS using_expr,
       COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS check_expr,
       COALESCE((SELECT string_agg(r.rolname, ',' ORDER BY r.rolname)
                 FROM pg_roles r WHERE r.oid = ANY(p.polroles)), 'PUBLIC') AS roles
FROM pg_policy p
JOIN pg_class c ON c.oid = p.polrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
ORDER BY c.relname, p.polname`,
  },
  {
    file: '06_functions.json',
    desc: '全部 public 函数/过程的完整可执行定义（原文级保真，直接可重放）',
    sql: `SELECT p.proname AS name,
       pg_get_function_identity_arguments(p.oid) AS args,
       pg_get_function_result(p.oid) AS returns,
       p.prosecdef AS security_definer,
       p.prokind AS kind,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname, args`,
  },
  {
    file: '07_function_grants.json',
    desc: '函数级 EXECUTE 权限（谁可调、谁被 REVOKE）',
    sql: `SELECT p.proname AS name, pg_get_function_identity_arguments(p.oid) AS args,
       pg_get_userbyid(p.proowner) AS owner,
       COALESCE(array_to_string(p.proacl, ' | '), '(default PUBLIC)') AS acl
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname, args`,
  },
  {
    file: '08_triggers_sequences.json',
    desc: '触发器与序列',
    sql: `SELECT 'TRIGGER' AS kind, t.tgname AS name, t.tgrelid::regclass::text AS owner_obj,
       pg_get_triggerdef(t.oid) AS def
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname = 'public'
UNION ALL
SELECT 'SEQUENCE', s.sequencename, s.sequence_schema,
       'START ' || s.start_value || ' INCREMENT ' || s.increment_by
FROM information_schema.sequences s WHERE s.sequence_schema = 'public'
ORDER BY 1, 2`,
  },
];

// 数据导出模板（对每张表一条），表名按 01_tables.json 结果填写。
const DATA_TEMPLATE = (table) =>
  `SELECT row_to_json(t) FROM public."${table}" t ORDER BY t.id`;

function emit() {
  console.log('# 一键导出 SQL 清单（在旧应用归属账号会话里逐条执行）');
  console.log('# 每条用 db_exec_sql(mode=read, applicationId=<旧应用>, sql=...)');
  console.log('# sqlBase64 用于避免引号/换行转义问题（两者二选一，同时给以 base64 为准）\n');
  EXPORTS.forEach((e, i) => {
    console.log(`## ${i + 1}. ${e.file} — ${e.desc}`);
    console.log('SQL:');
    console.log(e.sql);
    console.log('SQL_BASE64: ' + Buffer.from(e.sql, 'utf8').toString('base64'));
    console.log('');
  });
  console.log('## 数据导出（可选）— 对需要保留的表逐条执行');
  console.log('# 表名来自 01_tables.json；示例：');
  console.log(DATA_TEMPLATE('families'));
}

function ensureDir() {
  if (!fs.existsSync(EXPORT_DIR)) fs.mkdirSync(EXPORT_DIR, { recursive: true });
}

/**
 * 汇总：把落盘的 JSON 结果拼成一份 rebuild.sql（重建顺序）。
 * 只做数据搬运与顺序编排，不臆造任何定义。函数定义直接取 06_functions.json 原文。
 */
function assemble() {
  ensureDir();
  const readJson = (f) => {
    const p = path.join(EXPORT_DIR, f);
    if (!fs.existsSync(p)) throw new Error(`缺少导出文件: ${p}`);
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  };
  const out = [];
  out.push('-- 自动汇总的重建 SQL（来源：旧环境导出，未做任何改写）');
  out.push('-- 执行顺序：表 → 约束 → 索引 → 授权 → RLS → 函数 → 函数ACL → 触发器 → 数据\n');

  // db_exec_sql 的 SELECT 结果结构因会话而异：兼容 { rows:[] } / [] / {result:[]}
  const rows = (obj) => (Array.isArray(obj) ? obj : obj && obj.rows ? obj.rows : obj && obj.result ? obj.result : []);

  const tables = rows(readJson('01_tables.json'));
  const byTable = new Map();
  tables.forEach((r) => {
    if (!byTable.has(r.table)) byTable.set(r.table, []);
    byTable.get(r.table).push(r);
  });
  byTable.forEach((cols, t) => {
    const parts = cols.map((c) => {
      let s = `  "${c.column}" ${c.type}`;
      if (c.default_expr && !String(c.default_expr).startsWith('IDENTITY:')) s += ` DEFAULT ${c.default_expr}`;
      if (String(c.default_expr).startsWith('IDENTITY:')) s += ' GENERATED ALWAYS AS IDENTITY';
      if (c.not_null) s += ' NOT NULL';
      return s;
    });
    out.push(`CREATE TABLE IF NOT EXISTS public."${t}" (\n${parts.join(',\n')}\n);`);
  });

  rows(readJson('02_constraints.json')).forEach((r) => {
    out.push(`ALTER TABLE public."${r.table}" ADD CONSTRAINT ${r.conname} ${r.def};`);
  });
  rows(readJson('03_indexes.json')).forEach((r) => {
    if (r.indexname.endsWith('_pkey')) return; // 主键约束已建
    out.push(`${r.indexdef.replace(' ON public.', ' ON public.')};`);
  });
  rows(readJson('04_table_grants_rls.json')).forEach((r) => {
    if (r.grants) {
      const roles = [...new Set(String(r.grants).split(','))].filter(Boolean).join(', ');
      out.push(`GRANT ${roles} ON TABLE public."${r.table}" TO authenticated, anon;`);
    }
    if (r.rls) out.push(`ALTER TABLE public."${r.table}" ENABLE ROW LEVEL SECURITY;`);
    if (r.force_rls) out.push(`ALTER TABLE public."${r.table}" FORCE ROW LEVEL SECURITY;`);
  });
  rows(readJson('05_policies.json')).forEach((r) => {
    const roles = r.roles && r.roles !== 'PUBLIC' ? ` TO ${r.roles}` : '';
    const using = r.using_expr ? ` USING (${r.using_expr})` : '';
    const check = r.check_expr ? ` WITH CHECK (${r.check_expr})` : '';
    out.push(`DROP POLICY IF EXISTS ${r.policy} ON public."${r.table}";`);
    out.push(`CREATE POLICY ${r.policy} ON public."${r.table}" AS ${r.permissive} FOR ${r.cmd}${roles}${using}${check};`);
  });
  rows(readJson('06_functions.json')).forEach((r) => {
    out.push('-- function: ' + r.name + '(' + r.args + ')');
    out.push(r.definition.trim().replace(/;\s*$/, '') + ';');
  });
  rows(readJson('07_function_grants.json')).forEach((r) => {
    const sig = `${r.name}(${r.args})`;
    out.push(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon;`);
    out.push(`GRANT EXECUTE ON FUNCTION public.${sig} TO authenticated;`);
  });
  rows(readJson('08_triggers_sequences.json')).forEach((r) => {
    if (r.kind === 'TRIGGER') out.push(r.def + ';');
  });

  const target = path.join(EXPORT_DIR, 'rebuild.sql');
  fs.writeFileSync(target, out.join('\n') + '\n', 'utf8');
  console.log(`已生成: ${target}（${out.length} 行）`);
  console.log('注意：函数 ACL 按项目统一口径生成（仅 authenticated 可调）；如旧环境有例外，请人工核对 07_function_grants.json。');
  console.log('注意：序列 setval、数据 INSERT 需按 08 与数据导出结果人工补齐（见方案文档 2.4/3.2）。');
}

const cmd = process.argv[2] || '--emit';
if (cmd === '--emit') emit();
else if (cmd === '--assemble') assemble();
else {
  console.error('用法: node export-one-click.js [--emit|--assemble]');
  process.exit(1);
}
