import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deleteTemplate } from '../src/template-store.mjs';
import { deleteQuestionSheet, saveQuestionSheet, listQuestionBank } from '../app/question-bank.mjs';
import { generateDeck } from '../app/ai.mjs';
import { loadElasticPack, enforceHybridBudgetsAndSplit, parseRequestedPageCount, resizeSkeleton } from '../src/template-hybrid.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('P1-02: deleteTemplate blocks deletion when referenced by single-page pages[].theme = pack:<id>', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ck-p102-'));
  try {
    const packId = 'user-template-ref-demo';
    await fs.mkdir(path.join(tmp, 'packs', packId), { recursive: true });
    await fs.writeFile(path.join(tmp, 'packs', packId, 'pack.json'), JSON.stringify({ id: packId, name: '演示模板', kind: 'user-template', layouts: [] }));
    await fs.mkdir(path.join(tmp, 'examples'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'examples', 'my-deck.deck.json'), JSON.stringify({
      pack: 'math-junior',
      meta: { title: '单页套用测试' },
      pages: [{ layout: 'cover', title: '封面', theme: 'pack:' + packId }],
    }));
    await assert.rejects(
      () => deleteTemplate(tmp, packId),
      /单页套用测试/
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P1-01: question-bank save & delete roundtrip', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ck-p101-'));
  try {
    const md = '<!-- ck-meta: {"topic":"勾股定理","grade":"八年级","difficulty":"tiered","source":"ai"} -->\n# 勾股定理练习\n\n### 1. [单选] 直角边为 3 和 4，斜边是？\n- [x] 5\n- [ ] 6\n> 答案：A\n';
    const saved = await saveQuestionSheet(tmp, md);
    assert.ok(saved.filename.endsWith('.md'));
    const before = await listQuestionBank(tmp);
    assert.equal(before.length, 1);
    assert.equal(before[0].source, 'ai');
    assert.equal(before[0].difficulty, 'tiered');
    await deleteQuestionSheet(tmp, saved.filename);
    const after = await listQuestionBank(tmp);
    assert.equal(after.length, 0);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P1-03: generateDeck rejects empty pages[] and severely incomplete responses from model', async () => {
  let mockBody = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ pages: [] }) } }] });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => JSON.parse(mockBody),
  });
  const prevMock = process.env.COURSE_KIT_AI_MOCK;
  const prevKey = process.env.DEEPSEEK_API_KEY;
  delete process.env.COURSE_KIT_AI_MOCK;
  process.env.DEEPSEEK_API_KEY = 'test-key';
  try {
    const pack = {
      id: 'test-pack',
      layouts: [
        { id: 'cover', name: '封面', slots: ['title', 'subtitle'] },
        { id: 'concept', name: '概念', slots: ['title', 'lead', 'items[].text'] },
      ],
    };
    const skeleton = [
      { layout: 'cover' },
      { layout: 'concept' },
      { layout: 'concept' },
      { layout: 'concept' },
      { layout: 'concept' },
    ];
    // 1) Empty pages[]
    await assert.rejects(
      () => generateDeck({ title: '测试课题', grade: '七年级', mode: 'lesson' }, pack, skeleton),
      /未返回有效页面内容/
    );
    // 2) Only 1 of 5 pages filled
    mockBody = JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ pages: [{ index: 1, values: { title: '只有封面' } }] }) } }],
    });
    await assert.rejects(
      () => generateDeck({ title: '测试课题', grade: '七年级', mode: 'lesson' }, pack, skeleton),
      /仅填入了 1\/5 页/
    );
  } finally {
    globalThis.fetch = origFetch;
    if (prevMock !== undefined) process.env.COURSE_KIT_AI_MOCK = prevMock;
    if (prevKey !== undefined) process.env.DEEPSEEK_API_KEY = prevKey; else delete process.env.DEEPSEEK_API_KEY;
  }
});

test('P2-05: general-elastic homework capacity supports 12 tasks across 2 homework pages without truncation', () => {
  const elastic = loadElasticPack();
  const hwLayout = elastic.layouts.find((l) => l.id === 'elastic-homework');
  assert.ok(hwLayout.capacity.tasks >= 6, 'elastic-homework capacity.tasks must be >= 6 to hold 12 tasks across 2 pages');
  const pages = [
    { layout: 'elastic-homework', title: '作业一', tasks: Array.from({ length: 6 }, (_, i) => ({ text: `第 ${i + 1} 题` })) },
    { layout: 'elastic-homework', title: '作业二', tasks: Array.from({ length: 6 }, (_, i) => ({ text: `第 ${i + 7} 题` })) },
  ];
  const split = enforceHybridBudgetsAndSplit(pages, elastic);
  const totalTasks = split.reduce((s, p) => s + (p.tasks?.length || 0), 0);
  assert.equal(totalTasks, 12);
});

test('built-in math-junior concept keeps 4 items in 1 rich 2x2 slide and splits 6 items evenly into 3+3', async () => {
  const mathPack = JSON.parse(await fs.readFile(path.join(ROOT, 'packs', 'math-junior', 'pack.json'), 'utf8'));
  const page4 = [{
    layout: 'concept',
    title: '复合函数的定义与内外层分解',
    lead: '设 y=f(u), u=g(x)',
    items: [1, 2, 3, 4].map((n) => ({ num: String(n), term: `要点${n}`, text: '这是一段用于测试防重叠与饱满密度的详细说明文本内容，包含完整条件与推导依据' })),
    note: '口诀总结',
  }];
  const out4 = enforceHybridBudgetsAndSplit(page4, mathPack);
  assert.equal(out4.length, 1, '4 items stay on 1 rich 2x2 slide');
  assert.equal(out4[0].items.length, 4);

  const page6 = [{
    layout: 'concept',
    title: '复合函数的定义与内外层分解',
    lead: '设 y=f(u), u=g(x)',
    items: [1, 2, 3, 4, 5, 6].map((n) => ({ num: String(n), term: `要点${n}`, text: '这是一段用于测试拆页的说明文本内容' })),
    note: '口诀总结',
  }];
  const out6 = enforceHybridBudgetsAndSplit(page6, mathPack);
  assert.equal(out6.length, 2);
  assert.equal(out6[0].items.length, 3);
  assert.equal(out6[1].items.length, 3);
  assert.match(out6[1].title, /（续）$/);
  assert.equal(out6[0].note, undefined);
  assert.equal(out6[1].note, '口诀总结');
});

test('free-text block fonts keep intact style attribute and missing pack: theme falls back without throwing', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ck-font-theme-'));
  try {
    const deckFile = path.join(tmpDir, 'test.deck.json');
    const outFile = path.join(tmpDir, 'test.html');
    const fonts = ['yahei', 'song', 'hei', 'kai', 'fangsong', 'mono'];
    const deck = {
      pack: 'math-junior',
      meta: { title: '字体与缺失主题测试' },
      pages: [{
        layout: 'cover',
        title: '测试页',
        theme: 'pack:deleted-template-xyz',
        freeBlocks: fonts.map((font, idx) => ({
          id: 'fb-' + font,
          type: 'text',
          x: 40,
          y: 40 + idx * 60,
          w: 400,
          h: 50,
          size: 28,
          font,
          text: '字体测试 ' + font,
        })),
      }],
    };
    await fs.writeFile(deckFile, JSON.stringify(deck, null, 2));
    execFileSync(process.execPath, [path.join(ROOT, 'src', 'render.mjs'), deckFile, '--out', outFile], {
      cwd: ROOT,
      stdio: 'pipe',
    });
    const html = await fs.readFile(outFile, 'utf8');
    for (const font of fonts) {
      const m = new RegExp(`data-free-id="fb-${font}"[^>]*style="([^"]+)"`).exec(html);
      assert.ok(m, `free block fb-${font} should have intact style attribute`);
      assert.match(m[1], /font-family:/, `free block fb-${font} style must retain font-family`);
    }
    assert.ok(!html.includes('data-page-theme="pack:deleted-template-xyz"'), 'missing pack: theme should fall back cleanly');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('homework enforceHybridBudgetsAndSplit preserves long problem stems up to 140 chars', () => {
  const elastic = loadElasticPack();
  const longStem = '已知二次函数 $y=ax^2+bx+c$ 的图像经过点 $(1,0)$、$(3,0)$ 和 $(0,3)$，请先求出该二次函数的解析式，再写出它的顶点坐标与对称轴方程，并判断当 $x>2$ 时函数的增减性。';
  const pages = [{
    layout: 'elastic-homework',
    title: '课后作业',
    tasks: [{ text: longStem, answer: 'y=x^2-4x+3' }],
  }];
  const out = enforceHybridBudgetsAndSplit(pages, elastic);
  assert.equal(out[0].tasks[0].text, longStem, 'long homework stem must not be truncated at 52 chars');
});

test('parseRequestedPageCount and resizeSkeleton honor explicit pageCount and brief requests like 生成23页', async () => {
  assert.equal(parseRequestedPageCount(undefined, '重点讲面积法证明，生成23页'), 23);
  assert.equal(parseRequestedPageCount(18, '生成23页'), 18);
  assert.equal(parseRequestedPageCount(undefined, '共 16 张 PPT'), 16);
  assert.equal(parseRequestedPageCount(undefined, '参照教材第 22 页'), null);
  assert.equal(parseRequestedPageCount(undefined, '参照课本第15-18页重点讲解'), null);
  assert.equal(parseRequestedPageCount(undefined, '需要 6 张插图'), null);
  assert.equal(parseRequestedPageCount(undefined, '需要 6 张课件插图'), null);
  assert.equal(parseRequestedPageCount(undefined, '需要 6 张课件 插图'), null);
  assert.equal(parseRequestedPageCount(undefined, '需要 6 张 PPT 配图'), null);
  assert.equal(parseRequestedPageCount(undefined, '需要 6 张 PPT'), 6);
  assert.equal(parseRequestedPageCount(undefined, '正常讲解'), null);

  const mathPack = JSON.parse(await fs.readFile(path.join(ROOT, 'packs', 'math-junior', 'pack.json'), 'utf8'));
  const base = ['cover', 'objectives', 'context', 'concept', 'formula', 'derive', 'example', 'practice', 'compare', 'summary', 'homework'].map((layout) => ({ layout }));
  const expanded = resizeSkeleton(base, 23, mathPack);
  assert.equal(expanded.length, 23);
  assert.equal(expanded[0].layout, 'cover');
  assert.equal(expanded.at(-2).layout, 'summary');
  assert.equal(expanded.at(-1).layout, 'homework');

  const shrunk = resizeSkeleton(base, 6, mathPack);
  assert.equal(shrunk.length, 6);
  assert.equal(shrunk[0].layout, 'cover');
});

test('generateDeck auto-retries wrong structure (slides/empty), rejects title-only pages, and preserves >cap items for splitting', async () => {
  const prevMock = process.env.COURSE_KIT_AI_MOCK;
  const prevKey = process.env.DEEPSEEK_API_KEY;
  const origFetch = globalThis.fetch;
  delete process.env.COURSE_KIT_AI_MOCK;
  process.env.DEEPSEEK_API_KEY = 'sk-test-retry';
  const mathPack = JSON.parse(await fs.readFile(path.join(ROOT, 'packs', 'math-junior', 'pack.json'), 'utf8'));
  const skeleton = [{ layout: 'cover' }, { layout: 'explain' }, { layout: 'derive' }];
  try {
    // 1) 第一次返回 slides（错误键名），第二次返回正确 pages（含 5 条 explain 和 6 步 derive）→ 自动重试成功且不提前截断
    let fillCalls = 0;
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const sys = body.messages?.[0]?.content || '';
      if (sys.includes('重难点教学设计')) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
      }
      fillCalls++;
      if (fillCalls === 1) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ slides: [] }) } }] }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                pages: [
                  { index: 1, values: { title: '测试课题', subtitle: '副标题' } },
                  { index: 2, values: { title: '图示讲解', points: [1, 2, 3, 4, 5].map((n) => ({ num: String(n), term: `点${n}`, text: `详细要点说明${n}` })) } },
                  { index: 3, values: { title: '推导过程', steps: [1, 2, 3, 4, 5, 6].map((n) => ({ text: `推导步骤${n}` })), conclusion: '最终结论' } },
                ],
              }),
            },
          }],
        }),
      };
    };
    const deck = await generateDeck({ title: '测试课题', grade: '高一', lessonType: 'new', mode: 'lesson' }, mathPack, skeleton);
    assert.equal(fillCalls, 2, 'should automatically retry on wrong structure');
    assert.equal(deck.pages[1].points.length, 5, '5 explain points must be preserved for downstream splitting');
    assert.equal(deck.pages[2].steps.length, 6, '6 derive steps must be preserved for downstream splitting');
    const split = enforceHybridBudgetsAndSplit(deck.pages, mathPack);
    const totalExplainPts = split.filter((p) => p.layout === 'explain').reduce((s, p) => s + p.points.length, 0);
    const totalDeriveSteps = split.filter((p) => p.layout === 'derive').reduce((s, p) => s + p.steps.length, 0);
    assert.equal(totalExplainPts, 5);
    assert.equal(totalDeriveSteps, 6);

    // 2) 仅返回 title 的非封面页必须被拒绝
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const sys = body.messages?.[0]?.content || '';
      if (sys.includes('重难点教学设计')) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                pages: [
                  { index: 1, values: { title: '封面' } },
                  { index: 2, values: { title: '只有标题的讲解页' } },
                  { index: 3, values: { title: '只有标题的推导页' } },
                ],
              }),
            },
          }],
        }),
      };
    };
    await assert.rejects(
      () => generateDeck({ title: '测试课题', grade: '高一', lessonType: 'new', mode: 'lesson' }, mathPack, skeleton),
      /缺少第|有效页面内容|格式不对/
    );

    // 3) 缺少 stem 的 example / practice 页必须被拒绝
    const exSkeleton = [{ layout: 'cover' }, { layout: 'example' }, { layout: 'practice' }];
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const sys = body.messages?.[0]?.content || '';
      if (sys.includes('重难点教学设计')) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                pages: [
                  { index: 1, values: { title: '封面' } },
                  { index: 2, values: { title: '例题', answer: 'x=2' } },
                  { index: 3, values: { title: '练习', answer: 'y=3' } },
                ],
              }),
            },
          }],
        }),
      };
    };
    await assert.rejects(
      () => generateDeck({ title: '无题干测试', grade: '高一', lessonType: 'new', mode: 'lesson' }, mathPack, exSkeleton),
      /缺少第|有效页面内容/
    );

    // 4) 20 页分批生成时，第二批多返回一个 index:1 不得覆盖第一批封面
    const sk20 = Array.from({ length: 20 }, (_, i) => ({ layout: i === 0 ? 'cover' : 'concept' }));
    let batchNo = 0;
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const sys = body.messages?.[0]?.content || '';
      if (sys.includes('重难点教学设计')) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
      }
      batchNo++;
      if (batchNo === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  pages: Array.from({ length: 10 }, (_, i) => ({
                    index: i + 1,
                    values: i === 0 ? { title: '第一批正确封面' } : { title: `概念${i + 1}`, items: [{ num: '1', term: '要点', text: '正文内容' }] },
                  })),
                }),
              },
            }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                pages: [
                  { index: 1, values: { title: '第二批误写封面' } },
                  ...Array.from({ length: 10 }, (_, i) => ({
                    index: i + 11,
                    values: { title: `概念${i + 11}`, items: [{ num: '1', term: '要点', text: '正文内容' }] },
                  })),
                ],
              }),
            },
          }],
        }),
      };
    };
    const deck20 = await generateDeck({ title: '20页测试', grade: '高一', lessonType: 'new', mode: 'lesson' }, mathPack, sk20);
    assert.equal(deck20.pages[0].title, '第一批正确封面', 'batch 2 must not overwrite batch 1 cover');

    // 5) 作业模式首次返回空题干时自动重试并成功
    let hwCalls = 0;
    globalThis.fetch = async () => {
      hwCalls++;
      if (hwCalls === 1) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ pages: [{ index: 1, values: { title: '作业', tasks: [{ text: '' }] } }] }) } }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ pages: [{ index: 1, values: { title: '作业', tasks: [{ text: '求 $y=x^2$ 的导数', answer: '2x' }] } }] }) } }] }) };
    };
    const hwDeck = await generateDeck({ title: '导数作业', grade: '高二', mode: 'homework', questionCount: 1 }, mathPack, [{ layout: 'homework' }]);
    assert.equal(hwCalls, 2, 'homework mode should auto-retry on empty tasks');
    assert.equal(hwDeck.pages[0].tasks.length, 1);

    // 6) 作业模式首次把题干放进封面或不存在的第 999 页时也必须自动重试并成功
    let hwMisplacedCalls = 0;
    globalThis.fetch = async () => {
      hwMisplacedCalls++;
      if (hwMisplacedCalls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  pages: [
                    { index: 1, values: { title: '封面', tasks: [{ text: '放错到封面的题' }] } },
                    { index: 999, values: { tasks: [{ text: '放错到999页的题' }] } },
                  ],
                }),
              },
            }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                pages: [
                  { index: 1, values: { title: '导数作业' } },
                  { index: 2, values: { title: '基础题', tasks: [{ text: '求 $y=x^3$ 的导数', answer: '3x^2' }] } },
                ],
              }),
            },
          }],
        }),
      };
    };
    const hwDeck2 = await generateDeck({ title: '导数作业', grade: '高二', mode: 'homework', questionCount: 1 }, mathPack, [{ layout: 'cover' }, { layout: 'homework' }]);
    assert.equal(hwMisplacedCalls, 2, 'homework mode should auto-retry when tasks are placed on cover or nonexistent page');
    assert.equal(hwDeck2.pages[1].tasks.length, 1);

    // 7) 作业模式同一页重复返回且后一条覆盖前一条（仅有 answer 无 text）时，必须触发自动重试并成功
    let hwDupCalls = 0;
    globalThis.fetch = async () => {
      hwDupCalls++;
      if (hwDupCalls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  pages: [
                    { index: 1, values: { title: '封面' } },
                    { index: 2, values: { title: '基础题', tasks: [{ text: '有效题干', answer: '1' }] } },
                    { index: 2, values: { title: '基础题', tasks: [{ answer: '1' }] } },
                  ],
                }),
              },
            }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                pages: [
                  { index: 1, values: { title: '封面' } },
                  { index: 2, values: { title: '基础题', tasks: [{ text: '重试后的有效题干', answer: '2' }] } },
                ],
              }),
            },
          }],
        }),
      };
    };
    const hwDeck3 = await generateDeck({ title: '重复页测试', grade: '高二', mode: 'homework', questionCount: 1 }, mathPack, [{ layout: 'cover' }, { layout: 'homework' }]);
    assert.equal(hwDupCalls, 2, 'homework mode should auto-retry when duplicate page index overwrites valid tasks');
    assert.equal(hwDeck3.pages[1].tasks[0].text, '重试后的有效题干');

    // 8) compare 页嵌套 left/right 对象与扁平 dotted 键都应完整保留，且含 LaTeX 公式的标题不被截断末尾汉字
    globalThis.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const sys = body.messages?.[0]?.content || '';
      if (sys.includes('重难点教学设计')) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                pages: [
                  { index: 1, values: { title: '封面' } },
                  {
                    index: 2,
                    values: {
                      kicker: '易混辨析',
                      title: '$\\sin 2x$ 与 $\\sin^2 x$ 求导对比',
                      left: { title: '$\\sin 2x$', items: [{ text: '外层正弦，内层 $2x$' }] },
                      right: { title: '$\\sin^2 x$', items: [{ text: '外层平方，内层 $\\sin x$' }] },
                      verdict: '先定层次再动手。',
                    },
                  },
                ],
              }),
            },
          }],
        }),
      };
    };
    const cmpDeck = await generateDeck({ title: '导数对比', grade: '高二', lessonType: 'new', mode: 'lesson' }, mathPack, [{ layout: 'cover' }, { layout: 'compare' }]);
    assert.equal(cmpDeck.pages[1].left.title, '$\\sin 2x$');
    assert.equal(cmpDeck.pages[1].left.items[0].text, '外层正弦，内层 $2x$');
    assert.equal(cmpDeck.pages[1].right.title, '$\\sin^2 x$');
    assert.equal(cmpDeck.pages[1].right.items[0].text, '外层平方，内层 $\\sin x$');
    const cmpChecked = enforceHybridBudgetsAndSplit(cmpDeck.pages, mathPack);
    assert.equal(cmpChecked[1].title, '$\\sin 2x$ 与 $\\sin^2 x$ 求导对比', 'LaTeX title must not be truncated mid-word');
  } finally {
    globalThis.fetch = origFetch;
    if (prevMock !== undefined) process.env.COURSE_KIT_AI_MOCK = prevMock;
    if (prevKey !== undefined) process.env.DEEPSEEK_API_KEY = prevKey; else delete process.env.DEEPSEEK_API_KEY;
  }
});
