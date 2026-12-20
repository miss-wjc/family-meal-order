/**
 * 演示数据（假名，不含真实手机号；内测演示、回归、升级正式版审核体验路径复用）
 * 依据：PRD v1.1 第 4 节字段口径；单位枚举仅 g / ml / 个 / 根 / 把 / 勺 / 适量。
 *
 * 用途：
 *  - scripts/seed-demo-family.js（云环境开通后写入）
 *  - tests/unit 里的纯函数样例（如采购折算：红烧肉 standardServings=4）
 */
const DEMO_FAMILY = {
  name: '演示家庭',
  inviteCode: 'FAMDEMO1', // 8 位，仅演示/内测环境使用
};

const DEMO_MEAL = {
  title: '周日家庭聚餐',
  peopleCount: 4,
  remark: '演示聚餐（seed）',
  inviteCode: 'MEALDEMO',
  status: 'open',
};

const DEMO_USERS = [
  { key: 'owner', nickname: '演示家长', role: 'owner' },
  { key: 'member', nickname: '演示成员', role: 'member' },
];

const DEMO_DISHES = [
  {
    key: 'dish-braised-pork',
    name: '红烧肉',
    category: '荤菜',
    tags: ['费时'],
    dietaryTags: [],
    standardServings: 4,
    ingredients: [
      { name: '五花肉', amount: 500, unit: 'g' },
      { name: '冰糖', amount: 30, unit: 'g' },
      { name: '生姜', amount: 1, unit: '个' },
      { name: '料酒', amount: 2, unit: '勺' },
      { name: '老抽', amount: 1, unit: '勺' },
      { name: '盐', amount: '适量', unit: '适量' },
    ],
    steps: [
      { order: 1, text: '五花肉切块，冷水下锅焯水', durationMin: 5, tip: '加姜片和料酒去腥', imageUrl: '' },
      { order: 2, text: '锅里放少量油，下冰糖小火炒糖色', durationMin: 3, tip: '颜色枣红即可，别炒糊', imageUrl: '' },
      { order: 3, text: '下五花肉翻炒上色，加老抽和姜，倒热水没过肉', durationMin: 3, tip: '', imageUrl: '' },
      { order: 4, text: '大火烧开转小火加盖炖 40 分钟', durationMin: 40, tip: '中途翻动防粘底', imageUrl: '' },
      { order: 5, text: '大火收汁至浓稠', durationMin: 5, tip: '收汁时不停翻动', imageUrl: '' },
    ],
  },
  {
    key: 'dish-tomato-egg',
    name: '西红柿炒蛋',
    category: '家常菜',
    tags: ['儿童'],
    dietaryTags: ['蛋奶'],
    standardServings: 2,
    ingredients: [
      { name: '西红柿', amount: 2, unit: '个' },
      { name: '鸡蛋', amount: 3, unit: '个' },
      { name: '糖', amount: 5, unit: 'g' },
      { name: '盐', amount: '适量', unit: '适量' },
    ],
    steps: [
      { order: 1, text: '鸡蛋打散加少许盐，热锅滑炒至凝固盛出', durationMin: 2, tip: '油温六成热即可', imageUrl: '' },
      { order: 2, text: '西红柿切块下锅炒出汁', durationMin: 3, tip: '可加少许糖提鲜', imageUrl: '' },
      { order: 3, text: '倒回鸡蛋翻炒均匀，加盐调味出锅', durationMin: 1, tip: '', imageUrl: '' },
    ],
  },
  {
    key: 'dish-greens',
    name: '清炒时蔬',
    category: '素菜',
    tags: ['快手'],
    dietaryTags: [],
    standardServings: 2,
    ingredients: [
      { name: '上海青', amount: 300, unit: 'g' },
      { name: '蒜', amount: 2, unit: '个' },
      { name: '食用油', amount: 1, unit: '勺' },
      { name: '盐', amount: '适量', unit: '适量' },
    ],
    steps: [
      { order: 1, text: '上海青洗净沥干，蒜切片', durationMin: 2, tip: '', imageUrl: '' },
      { order: 2, text: '热锅下油爆香蒜片，下青菜大火快炒', durationMin: 2, tip: '大火快炒保持翠绿', imageUrl: '' },
      { order: 3, text: '加盐调味，断生即出锅', durationMin: 1, tip: '', imageUrl: '' },
    ],
  },
];

const DEMO_ORDERS = [
  { userKey: 'owner', dishKey: 'dish-braised-pork', quantity: 1, remark: '少放盐', dietaryNote: '' },
  { userKey: 'owner', dishKey: 'dish-tomato-egg', quantity: 1, remark: '', dietaryNote: '' },
  { userKey: 'member', dishKey: 'dish-greens', quantity: 1, remark: '少油', dietaryNote: '花生过敏' },
];

module.exports = { DEMO_FAMILY, DEMO_MEAL, DEMO_USERS, DEMO_DISHES, DEMO_ORDERS };
