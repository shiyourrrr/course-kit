import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import JSZip from 'jszip';

const root = path.resolve(import.meta.dirname, '..');
const slideText = '三角形两直角边的平方和等于斜边的平方';
const exampleNames = ['cinema', 'cinema-gougu', 'erci', 'gougu', 'imported-demo', 'jiangping', 'tixi', 'yicihanshu'];
const sampleDeck = (title, theme) => ({
  pack: 'math-junior',
  meta: { title },
  pages: [{ layout: 'cover', title, ...(theme ? { theme } : {}) }],
});

async function pptxFixture() {
  const zip = new JSZip();
  zip.file('ppt/presentation.xml', '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="12192000" cy="6858000"/></p:presentation>');
  for (let i = 1; i <= 5; i++) {
    zip.file('ppt/slides/slide' + i + '.xml', [
      '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>',
      '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>',
      '<p:spPr><a:xfrm><a:off x="1200000" y="840000"/><a:ext cx="10000000" cy="980000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>',
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="3200"/><a:t>课件验收第 ' + i + ' 页</a:t></a:r></a:p></p:txBody></p:sp>',
      '</p:spTree></p:cSld></p:sld>',
    ].join(''));
  }
  return zip.generateAsync({ type: 'base64' });
}

function filledPages({ pages, layouts }) {
  const byId = new Map(layouts.map(layout => [layout.id, layout]));
  return pages.map(({ index, layout }) => {
    const values = {};
    for (const slot of byId.get(layout).slots) {
      const [parent, field] = slot.split('[].');
      const key = parent.split('.').at(-1);
      if (field) {
        const rows = values[key] ??= [{}];
        rows[0][field] = field === 'num' ? '1' : slideText;
      } else if (key !== 'svg') {
        values[key] = slideText;
      }
    }
    return { index, values };
  });
}

test('P1 HTTP 验收', { timeout: 90_000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'course-kit-p1-http-'));
  let stub, server, closed;
  let lessonPrompt;
  t.after(async () => {
    if (server) {
      server.kill();
      await closed;
    }
    if (stub?.listening) await new Promise(resolve => stub.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  });
  for (const entry of ['server.mjs', 'app', 'tools', 'src', 'themes', 'presets']) {
    await fs.cp(path.join(root, entry), path.join(dir, entry), { recursive: true });
  }
  for (const pack of ['math-junior', 'cinema', 'general-elastic', 'imported-杂志风']) {
    await fs.cp(path.join(root, 'packs', pack), path.join(dir, 'packs', pack), { recursive: true });
  }
  await fs.symlink(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  await fs.mkdir(path.join(dir, 'examples'));
  for (const name of exampleNames) {
    const file = path.join('examples', name + '.deck.json');
    await fs.copyFile(path.join(root, file), path.join(dir, file));
  }

  stub = http.createServer(async (req, res) => {
    try {
      assert.equal(req.url, '/chat/completions');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { messages } = JSON.parse(Buffer.concat(chunks).toString());
      const input = JSON.parse(messages.at(-1).content.split('\n')[0]);
      const isPlan = messages[0].content.includes('重难点教学设计');
      let response = {};
      if (input.counts) {
        response.questions = [{ type: '单选', stem: '斜边长度是？', options: ['5', '6', '7', '8'], answer: 'A', explain: '勾股定理' }];
      } else if (!isPlan) {
        if (input.mode === 'lesson') lessonPrompt = { input, system: messages[0].content };
        const pages = filledPages(input);
        if (input.mode === 'homework') {
          for (const page of pages) {
            if (page.values.tasks) page.values.tasks = Array.from({ length: 8 }, () => ({ text: slideText }));
          }
        }
        if (input.brief === 'empty') pages.length = 0;
        if (input.brief === 'cover') pages.splice(1);
        if (input.brief === 'missing-last') pages.pop();
        if (input.brief === 'invalid-values') pages[1].values = 'invalid';
        if (input.brief === 'non-rendered-row') pages[1].values = { items: [{ unknown: slideText }] };
        response = { pages };
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }));
    } catch (err) {
      res.writeHead(500).end(err.message);
    }
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  await fs.mkdir(path.join(dir, 'app-data'));
  await fs.writeFile(path.join(dir, 'app-data', 'settings.json'), JSON.stringify({
    apiKey: 'local-test-key', model: 'local-test', baseUrl: 'http://127.0.0.1:' + stub.address().port,
  }));

  const env = { ...process.env, PORT: '0', COURSE_KIT_AI_MOCK: '' };
  server = spawn(process.execPath, ['server.mjs'], { cwd: dir, env, windowsHide: true });
  closed = once(server, 'close');
  let stderr = '';
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: server.stdout });
  const address = await Promise.race([
    once(lines, 'line').then(([line]) => line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]),
    closed.then(() => assert.fail('测试服务器启动失败：' + stderr)),
  ]);
  assert.ok(address);
  async function request(method, route, status, body) {
    const res = await fetch(address + '/api/' + route, {
      method,
      signal: AbortSignal.timeout(10_000),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    assert.ok([status].flat().includes(res.status), method + ' ' + route + ' → ' + res.status + '：' + text.slice(0, 350));
    return res.headers.get('content-type').includes('application/json') ? JSON.parse(text) : text;
  }
  const get = (route, status = 200) => request('GET', route, status);
  const post = (route, body, status = 200) => request('POST', route, status, body);
  const remove = (route, status = 200) => request('DELETE', route, status);

  await t.test('P1-01 普通课件和题单删除，内置示例、教材与试卷回归', async () => {
    const route = 'deck?name=p1-demo';
    await post(route, sampleDeck('旧课件'));
    await post(route, sampleDeck('待删除课件'));
    assert.equal((await get(route)).deck.meta.title, '待删除课件');
    const { token } = await post('draft?name=p1-demo', sampleDeck('未保存预览'));
    assert.ok((await remove(route)).ok);
    await get(route, 400);
    await get('preview?name=p1-demo&draft=' + token, 400);
    await assert.rejects(fs.stat(path.join(dir, 'examples/p1-demo.deck.json.prev')), { code: 'ENOENT' });

    const markdown = '# 临时题单\n\n### 1. [判断] 3 + 4 = 7。\n> 答案：正确\n';
    const { filename } = await post('question-bank', { markdown });
    const question = 'question-bank?file=' + encodeURIComponent(filename);
    await get(question);
    assert.ok((await remove(question)).ok);
    await get(question, 400);

    for (const name of [...exampleNames, 'GOUGU']) {
      assert.match((await remove('deck?name=' + name, 400)).error, /内置示例/);
    }
    assert.equal((await get('deck?name=gougu')).deck.pack, 'math-junior');

    for (const kind of ['book', 'paper']) {
      const { id } = await post(kind, { title: '验收资料', text: markdown });
      const resource = kind + '?id=' + id;
      await get(resource);
      assert.ok((await remove(resource)).ok);
      await get(resource, 400);
    }
  });

  const input = { filename: 'p1-fixture.pptx', name: 'P1 验收模板', base64: await pptxFixture(), extractAssets: false };
  const { packId, pages: importedPages } = await post('import-pptx', input);
  assert.equal(importedPages, 5);

  await t.test('P1-02 整套与单页模板引用受保护，释放后可删除', async () => {
    const route = 'templates?id=' + encodeURIComponent(packId);
    const base = sampleDeck('整套模板引用');
    await post('deck?name=whole', { ...base, pack: packId, pages: [{ layout: 'page-1', title: '整套模板引用' }] });
    assert.match((await remove(route, 400)).error, /整套模板引用/);
    await remove('deck?name=whole');

    const theme = 'pack:' + packId;
    await post('deck?name=themed', sampleDeck('单页主题引用', theme));
    const exported = await get('export?name=themed');
    assert.ok(exported.includes('data-page-theme="' + theme + '"'));
    assert.match((await remove(route, 400)).error, /单页主题引用/);
    if (process.platform === 'win32') {
      assert.match((await remove('templates?id=' + encodeURIComponent(packId.toUpperCase()), 400)).error, /单页主题引用/);
    }
    assert.equal(await get('export?name=themed'), exported);
    await remove('deck?name=themed');

    const spare = 'p1-unused-template';
    await fs.mkdir(path.join(dir, 'packs', spare));
    await fs.writeFile(path.join(dir, 'packs', spare, 'pack.json'), JSON.stringify({ id: spare, name: '闲置模板', layouts: [] }));
    assert.ok((await remove('templates?id=' + spare)).ok);
    await assert.rejects(fs.stat(path.join(dir, 'packs', spare)), { code: 'ENOENT' });
    assert.match((await post('deck?name=late', sampleDeck('引用失效主题', 'pack:' + spare), 400)).error, /模板已不存在/);

    const race = 'p1-race-template';
    await fs.mkdir(path.join(dir, 'packs', race));
    await fs.writeFile(path.join(dir, 'packs', race, 'pack.json'), JSON.stringify({ id: race, name: '并发验收模板', layouts: [] }));
    const [saved, deleted] = await Promise.all([
      post('deck?name=racing', sampleDeck('并发保存', 'pack:' + race), [200, 400]),
      remove('templates?id=' + race, [200, 400]),
    ]);
    assert.equal([saved, deleted].filter(result => result.ok).length, 1);
    if (saved.ok) {
      assert.match(deleted.error, /并发保存/);
      assert.match(await get('export?name=racing'), /并发保存/);
    } else {
      assert.match(saved.error, /模板已不存在/);
      await get('deck?name=racing', 400);
    }
  });

  for (const [pack, expected] of [['math-junior', 11], [packId, importedPages]]) {
    await t.test('P1-03 整课空结果、缺页和完整结果 · ' + pack, async () => {
      const generate = (brief, status = 200, mode) => post('generate', { pack, title: '勾股定理', grade: '八年级', brief, mode }, status);
      assert.match((await generate('empty', 400)).error, /未返回有效页面内容/);
      assert.match((await generate('empty', 400, 'unknown')).error, /未返回有效页面内容/);
      assert.match((await generate('cover', 400)).error, new RegExp('1/' + expected + '.*缺少'));
      assert.match((await generate('missing-last', 400)).error, new RegExp('缺少第 ' + expected + ' 页'));
      assert.match((await generate('invalid-values', 400)).error, /缺少第 2 页/);
      if (pack === 'math-junior') {
        assert.match((await generate('non-rendered-row', 400)).error, /缺少第 2 页/);
      }
      const deck = await generate('complete');
      assert.equal(deck.pages.length, expected);
      assert.match(lessonPrompt.system, /通常 2~3 条/);
      assert.match(lessonPrompt.system, /展开讲解与易错提醒写进讲稿/);
      assert.ok(Object.values(lessonPrompt.input.slotBudgets).some(slots => Object.values(slots).some(slot => slot.max > 0)));
      await post('deck?name=complete', deck);
      assert.match(await get('export?name=complete'), /三角形两直角边的平方和等于斜边的平方/);
    });
  }

  await t.test('AI 出卷和课后作业回归', async () => {
    const exam = await post('generate-exam', { title: '勾股定理', counts: { single: 1, judge: 1 } });
    assert.equal(exam.total, 1);
    assert.match(exam.warning, /判断缺 1 题/);
    for (const [pack, questionCount] of [['math-junior', 10], [packId, 5]]) {
      const homework = await post('generate', { title: '勾股定理', mode: 'homework', pack, questionCount });
      const distribution = homework.pages.filter(page => page.tasks?.length).map(page => page.tasks.length);
      assert.equal(distribution.reduce((total, count) => total + count, 0), questionCount);
      if (pack === 'math-junior') assert.deepEqual(distribution, [8, 2]);
    }
  });
});
