# 云数据库一键导出工具

## 它解决什么

WorkBuddy 内置数据库工具只能操作**当前会话归属的应用**（`applicationId` 由可信侧注入，模型不可指定），所以当前会话读不到旧应用 `wbapp_e8Y1cNYFIW2bMmazzX7PAl`（`does not belong to caller`）。内置工具集也**没有 dump/export 功能**。

本工具把导出动作压缩成 **8 条只读查询 + 1 条汇总命令**，在**旧应用归属账号的会话**里执行，即可把完整 schema（表/约束/索引/权限/RLS）+ 全部函数定义 + 触发器序列导出为可重放的 SQL。不连数据库、不含密钥、零依赖。

## 三步用法

### 第 1 步：生成导出 SQL（任何会话都能做，纯本地）

```bash
node scripts/db-export/export-one-click.js --emit
```

输出 8 项，每项含：
- `SQL:` 原文
- `SQL_BASE64:` base64 编码版（引号/换行多时用这个，避免转义错误）

### 第 2 步：在旧应用归属账号的会话里逐条执行并落盘

对每一项，调用数据库只读工具（以下为工具参数示意，实际以会话工具名为准）：

```
mode: "read"
applicationId: <旧应用 ID>
sql 或 sqlBase64: <第 1 步对应项>
```

把每条查询的**结果集**（JSON 数组）保存为 `db/export/01_tables.json` … `08_triggers_sequences.json`，文件名与 `--emit` 输出一致。

> 结果结构兼容性：`--assemble` 接受 `[...]` / `{rows:[...]}` / `{result:[...]}` 三种常见形态。若你的会话返回其它结构，把数据整理成 JSON 数组即可。

**数据导出（可选）**：对需要保留的表（至少演示家庭 #11 关联数据），逐条执行 `SELECT row_to_json(t) FROM public."<表名>" t ORDER BY t.id`，保存为 `db/export/data_<表名>.json`。

### 第 3 步：汇总为重建 SQL（纯本地）

```bash
node scripts/db-export/export-one-click.js --assemble
```

生成 `db/export/rebuild.sql`，顺序为：建表 → 约束 → 索引 → 表授权 → RLS → 函数（原文级保真重放）→ 函数 ACL → 触发器。

## 已知边界（务必人工核对）

| 项 | 说明 |
|---|---|
| 函数 ACL | `--assemble` 按项目统一口径生成"仅 `authenticated` 可调"；若旧环境有例外，核对 `07_function_grants.json` 后手工调整 |
| 序列当前值 | 需按 `08_triggers_sequences.json` 与数据最大 id，补 `SELECT setval(pg_get_serial_sequence(...), max(id))` |
| 业务数据 INSERT | 工具不自动拼数据 INSERT（字段/类型各异）；按 `data_*.json` 人工或半自动生成，注意显式 id 保留关联 |
| 扩展 | 若旧库启用了额外 extension，需人工补 `CREATE EXTENSION IF NOT EXISTS` |
| 归属校验 | 任何工具、任何会话都无法绕过——导出必须在有权账号下做，这不是工具能解决的 |

## 为什么不做成完全自动

`db_exec_sql` 是会话内的 MCP 工具、一次只接受一条 SQL，且 `applicationId` 由可信侧注入。独立脚本无法直接调用它、也不应持有账号凭证。因此"一键"的现实形态是：**脚本生成好全部 SQL 与汇总逻辑，人在有权会话里粘贴执行 8 次 + 落盘 + 跑 1 条汇总命令**——把原本几十次手工 catalog 查询和易错的 DDL 拼装压缩到最低。

完整背景与重建步骤见 `docs/S4_旧环境导出与重建方案.md`。
