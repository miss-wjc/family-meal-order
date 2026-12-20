#!/usr/bin/env node
/**
 * seed-demo-family.js — 把 demo-data.js 写入演示环境（骨架，当前不可用）
 *
 * 状态：⚠️ 未接入。原因：
 *   1) WorkBuddy 云服务尚未开通（无 publicConfig / 无表）；
 *   2) 表结构与事务函数在 D1 设计评审后才确定，seed 的字段映射要跟着定。
 *
 * 云环境开通 + D1 建表后的接入顺序（不要跳步）：
 *   1) 建 9 张表与约束（见 docs/P0任务清单_v1.0.md S0 #3）
 *   2) 用演示账号登录后写 users / families / family_members
 *   3) 写 dishes（含 ingredients / steps / dietaryTags）
 *   4) 建 meals(open) + meal_dishes（含 snapshot，走与业务相同的快照函数）
 *   5) 写 orders（走 upsert 规则；首单会触发 menuLocked，不要绕过）
 *   6) 校验：采购生成用红烧肉 1 份 × 500g ÷ 4 份 = 125g 作为 sanity check
 *
 * 约定：只对演示/开发环境执行；不得对真实家庭数据执行；不写入真实手机号/微信号。
 */
const demo = require('./demo-data');

function main() {
  console.error('[seed] 尚未接入：WorkBuddy 云服务未开通 / 表结构未建（见文件头说明）。');
  console.error(`[seed] 已加载演示数据：家庭「${demo.DEMO_FAMILY.name}」、${demo.DEMO_DISHES.length} 道菜、${demo.DEMO_ORDERS.length} 条点单。`);
  process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { main };
