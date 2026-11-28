# 课件工作台 · 交接说明（新对话请先读这份）

> 最后更新：2026-11-26 · 已完成 P4 自适应界面、12 套视觉主题 + 8 种转场 + 单页主题/页码、MinerU 云端/ZIP 教材导入与无损页码校准、多源演示库（PhET 离线缓存 / 本地 HTML / GeoGebra·Desmos 外链嵌入）、PPTAgent 两阶段规划 + 密度控制、零白闪双缓冲预览，以及 P5 Codex 审计 + Astra 复核全部 P0/P1/P2 修复。
> 项目路径：`D:\dsh日常生活会话区\course-kit`（本机免安装运行目录：`D:\课件工作台`，分发包：`D:\dsh日常生活会话区\交付\课件工作台-免安装版.zip`）

## 一、这个项目是什么

给老师用的**备课工作台**：AI 按课题 / 教材生成整节课（HTML 课件），老师在界面上微调，最后导出**断网可放的单文件 HTML** 给学生或教室电脑。

目标一句话：**把"备一节课"压到 5 分钟量级，且内容不能出错。**

**核心原则（用户定的，别改）**
1. **版式不归 AI**：页型库 + 12 栏栅格，AI 只填内容
2. **结构不归工具**：先对齐 → 方案卡 → 确认 → 生成
3. **不做**：PPTX 导出、题库判分、学情分析、商业化
4. 载体必须是**离线单文件 HTML**；讲稿可导 Word/Markdown

## 二、怎么跑

```powershell
cd D:\dsh日常生活会话区\course-kit
node server.mjs          # 默认 5178，浏览器自动打开
# 或双击「启动课件工作台.bat」/ 交付包里的同名 bat
```

- Node 24（本机 `D:\Node\node.exe`），原生 ESM，无框架、无构建步骤
- 端口可用 `PORT` 环境变量改
- **改了 `server.mjs` 必须重启服务**；只改 `app/`、`src/`、`packs/` 的，刷新浏览器即可

## 三、目录与关键文件

```
server.mjs             HTTP 服务 + 所有 API 路由
src/render.mjs         渲染器：deck.json + 页型包 → 单文件 HTML（命令行也可用）
src/template.mjs       模板占位符 {{tN}} / {{#arr}} 展开（支持 --annotate 给字段打标记）
src/blocks.mjs         块级微调（位移/宽高/隐藏）渲染
src/sanitize.mjs       外来 HTML 清洗（离线优先，去掉外链/危险内容）
src/base.css           所有课件的公共样式（字号用 --page-scale 缩放）
src/motion.css         元素入场动效
src/runtime.js         放映运行时（翻页/键盘/总览/演示块 Esc 转发）
src/widgets.mjs        演示块规范（改写自 CourseForge MIT）+ 校验（无外链/完整文档/≤300KB）
src/free-blocks.css    自由文字/图片/演示块样式
packs/math-junior/     页型包：pack.json（页型、容量、limits）+ layouts/*.html + theme.css
app/index.html         工作台页面骨架
app/app.js             工作台主逻辑（生成、微调、撤销、导出、各类对话框）
app/app.css            工作台样式（含动效层）
app/block-preview.js   预览 iframe 内的微调交互（拖动/拉角/就地改字/图片换图）
app/editor-preview.mjs 编辑器模式下注入预览的 CSS/脚本
app/ai.mjs             所有 AI 调用（两阶段规划/填页/单页改写/讲稿/演示块）+ 学段规则 + Windows ACL 收紧
app/motion-recipes.mjs 生成课件时按页型分配动效（同页型轮换）
app/question-bank.mjs  题库（questions/*.md）
app/books.mjs          教材库（books/，DOCX 切章、MinerU [P] 页码范围提取、PageIndex 定位、无损偏移校准）
app/mineru.mjs         MinerU v4 云端 PDF 解析 + 本地 ZIP 预算解压与插图提取
app/widget-library.mjs 多源演示库（6 内置参数模板 / 24 PhET 离线缓存 / 本地 HTML / GeoGebra·Desmos 外链）
app/template-library.mjs 模板库弹窗与懒加载预览帧
app/tour.mjs           新手引导（6 步 SVG 镂空聚光灯，借鉴 Driver.js MIT，零依赖）
app/cache-store.mjs    本机缓存统计/清理 + 素材库分组与单删/批量删除
app/exam-ai.mjs        AI 出卷与课后作业题量/自由度/难度控制（借鉴 exam_generator / mcq_generator / hlai_quizgen / TestPaperPro）
app/tweak-inspector.mjs 微调检查器 UI
app/papers.mjs         试卷库（papers/，参考卷）
themes/catalog.mjs     12 套内置视觉主题目录（配 `themes/*.css`）
examples/              8 份示例课件（*.deck.json）
tools/                 命令行工具与测试（见第六节）
docs/                  设计文档（导入 PPT / 试卷 / 教材库）
```

**用户数据目录（gitignore，且不进交付包）**
- `app-data/settings.json`：DeepSeek API Key（35 位，实测可用）、模型、接口地址
- `materials/` 课件材料、`books/` 教材、`papers/` 试卷库、`questions/` 题库
- `assets/`、`references/`：导入 PPT 后抽出的素材/参照

## 四、当前能力（已实现）

| 模块 | 状态 |
|---|---|
| 一句话生成整节课 | ✅ 课题/年级（1-6、初高中、大学）/课型/补充要求；可挂教材章节、试卷库、题库题目、材料；自动写每页讲稿 |
| 页型库 | ✅ `math-junior` 19 页型；12 栏栅格；页型带**条目容量**（学习目标 7 / 概念 6 / 图示 4 / 小结 9+ / 作业 8） |
| 微调 | ✅ 拖动、右下角拉角改宽高（Alt 等比、最小 40×40、内容区限制）、**双击文字就地改**、**双击图片换图**、自由图片效果面板（亮度/对比/饱和/模糊/圆角/透明/旋转/翻转/阴影/描边/裁切）、演示块可拖动缩放 |
| 演示块（AI 交互组件） | ✅ 页面工具「▣ 演示块」→ 写需求（支持 `[动画: 函数图像]`、`[交互: 参数滑块]` 等 teach-gen 标签）→ 生成断网自包含 HTML，沙箱 iframe 渲染；外链/超 300KB 拒收，失败自动返工一次再剥离外链 |
| 插入图片 | ✅ 页面工具「▣ 插入图片」，任何页都能插（不依赖图片位），从素材库或本地上传 |
| 动效 | ✅ 入场 11 种（淡入/上下移/左右滑/缩放/放大/轻旋/翻转/弹入/模糊）；生成时按页型配方 + 同页型轮换；元素级可单独设 |
| 字号 | ✅ 数字百分比（50~200），按页记忆，回车生效 |
| 讲稿 | ✅ 生成时自动写；单页「AI 写这一页」；整本「AI 补全全部讲稿」（19 页约 12 秒）；导出 Word/Markdown |
| 试卷 | ✅ 新建题单（学生版/教师版 HTML，A4 打印）+ 存题库；可从试卷库/题库载入 |
| 导入 PPT | ✅ 只抽素材/配色/结构当参照，**不产生可编辑页**；带只读预览 |
| 教材库 | ✅ DOCX 切章入库，生成时按章节注入（20k 字符预算，教材 > 试卷 > 材料） |
| 撤销 | ✅ 覆盖写字段/拖动/拉角/换图/背景/滑杆/拆页/加页/演示块/素材操作 |
| 自检 | ✅ `tools/check.mjs` 量溢出；`tools/lint.mjs` 校验动效白名单等 |
| 工作台动效 | ✅ 按钮/列表/对话框/提示条统一 cubic-bezier(.2,.8,.2,1)，编辑态不重放入场动画 |
| 导出 | ✅ 单文件 HTML（图片内联 base64）；讲稿 Word/MD；交付包（免安装 zip） |

## 五、重要行为约定（改代码前必读）

1. **字节不变原则**：没有微调/自由块/背景/字号等改动时，渲染输出必须与基线 SHA-256 一致；改 `base.css`/`runtime.js` 这类内联文件后要重算基线（见下）
2. **预览与导出分离**：`--annotate` 只在预览草稿里给字段加 `data-ck-f`，导出不带；`/api/export` 自己重新渲染草稿，**不依赖预览缓存**
3. **滑杆不重载**：所有滑杆（压暗/背景/图片效果）走 `liveStyle`/`imgFx` 消息即时改样式，松手只 `markDirty()`；避免整页重载白闪
4. **Esc 单一优先级**：编辑中（截断按键）→ 选中块（交父窗口）→ 全屏（退全屏）→ 其它（切总览）；运行时忽略按键重复、焦点在 contenteditable 时不处理、原生全屏交给浏览器
5. **编辑态按键不穿透**：编辑文字时运行时整体忽略按键（否则 Backspace 会翻页）；导航键只断传播、保留删除/光标默认行为
6. **演示块**：离线/缓存演示块渲染为 `<iframe sandbox="allow-scripts" srcdoc=...>` 并注入 Esc 转发脚本；含外链 `embedUrl` 的课件预览帧按需放宽 `allow-same-origin allow-forms allow-popups`，并配浮动退出全屏按钮；微调模式下 iframe `pointer-events:none` 让拖拽生效
7. **离线**：导出 HTML 不得有未声明外链；`src/sanitize.mjs` 与 `src/widgets.mjs` 负责清洗/校验
8. **端口探针**：`server.mjs` 在 `EADDRINUSE` 时先探测 `GET /api/health` 确认 `app === 'course-kit'` 才复用已有实例，避免误把其他服务当成编辑器

## 六、测试与验收

```powershell
node tools/test.mjs        # 全套：334 条断言，必须 0 失败（含 38 项浏览器回归 + 8 个 SHA-256 基线）
node --test test/mineru.test.mjs test/widget-library.test.mjs test/p5-audit-fixes.test.mjs  # 专项回归单测
node tools/check.mjs dist/xxx.html   # 单文件溢出检查
node tools/lint.mjs xxx.html         # 校验动效/结构
node src/render.mjs examples/erci.deck.json --out .tmp/x.html
node tools/portable.mjs    # 重打交付包 dist/课件工作台
```

- 单元测试：`test/block-rules.test.mjs`、`test/question-parse.test.mjs`、`test/widgets.test.mjs`、`test/mineru.test.mjs`、`test/widget-library.test.mjs`、`test/p5-audit-fixes.test.mjs`
- 浏览器测试：`tools/test-canvas.mjs`（微调拖拽/拉角/撤销/导出）、`tools/test-outline-sync.mjs`（大纲与预览同步）、`tools/test-editor-regressions.mjs`（38 条：Esc 优先级/编辑态按键/滑杆不重载/演示块 Esc 等）
- **渲染基线**：`test/render-sha256.json`（8 份示例课件 SHA-256）。严禁随意修改受保护 CSS 或破坏基线
- **验收习惯**：不信任 codex 自报，必须自己跑测试 + 浏览器实测 + 必要时量 API

## 七、交付物与备份

- 交付包目录：`D:\dsh日常生活会话区\course-kit\dist\课件工作台`（116 MB，含 node.exe，免安装）
- **分发 zip**：`D:\dsh日常生活会话区\交付\课件工作台-免安装版.zip`（42 MB）
  - 已核对：不含 `app-data`（API Key）、`materials/books/papers/questions`、`references/`、`.git`
  - 内含 `使用说明.txt`（五分钟上手/能力清单/常见问题/隐私提示）
  - 独立启动验证过（换端口 HTTP 200）
- 备份：git bundle + zip 已同步到
  - `C:\Users\Lenovo\Documents\course-kit-backup\2026-11-21\`
  - `C:\Users\Lenovo\OneDrive\course-kit-backup\`
- 重新打包：`node tools/portable.mjs` → `Compress-Archive dist/课件工作台/* → 交付/课件工作台-免安装版.zip`

## 八、已知边界 / 待验证

**需要用户真机验证的（决定后续方向）**
1. 真 key 生成一整节课 → 内容是否空泛、讲稿是否可用
2. ~~真打印一张（最好带演示块）~~ → **用户 2026-11-25 明确「不需要打印」，此项取消**。留个原理记录以防将来改主意：`file://` 下 iframe 是 opaque origin，`Ctrl+P` 只打当前文档，演示块必然印不出来，只能做打印版扁平化
3. 课堂连按一遍 → 动效/翻页/全屏手感

**已知风险**
- 任意块固定高度可能让密集卡片显挤或相邻重叠（尺寸不会自动缩内容）
- 演示块打印效果未实测（无头浏览器可打 PDF 验证）
- AI 生成演示块偶发不合规（有返工+剥离兜底，但仍可能失败）
- `deepseek-chat` 生成长课件可能截断/超时（90s 超时，最多 2 次尝试）

**明确砍掉、别再提**
- 试卷总分/大题校验（用户不用）
- 导入 PPT 同构合并（"创造不是修改"）
- PPTX 导出、题库判分、商业化

**待做（按用户优先级）**
- 演示块「放进新空白页」快捷
- 双 iframe 热切换（如果换页重载仍觉得闪）
- 教材 PDF 抽文本（需 pdfjs，扫描件明确报错）
- 题库挑题组卷

## 九、协作与工具约定

### 借鉴与模块化（用户硬要求，做任何新功能前先看这条）

1. **先找借鉴，别从零造**：新功能开工第一步，搜 3 个以上同类实现（开源/商业/同行），看做法、取舍、许可。MIT/Apache/BSD 可改写并署名；GPL/AGPL 只读不抄；来源不明的只借思路。调研 15 分钟为限，找不到就在文档里写"查过 X/Y/Z，无可借鉴"。
2. **结论落纸**：借鉴了谁、借哪部分、改了什么、许可怎么处理，写进 `docs/`（本文件或设计文档），别只留在对话里。先例：`src/widgets.mjs` 的演示块规范改写自 CourseForge（MIT）。
3. **功能一律模块化**：能独立成文件、能独立测试的，不许糊进大文件。一个文件一个职责、导出显式；跨模块只走接口，不共享可变全局态、不反向依赖（下层不 import 上层）。
4. **入口只接线**：新增逻辑先进合适的模块（`src/` 管渲染、`app/` 管工作台、`tools/` 管命令行），不要在 `server.mjs` / `app/app.js` 里堆业务。
5. **可验证性自查**：交付前问一句"这段能不能单独 `import` 出来跑测试"，不能就先拆。

### 工具与环境

- **代码分工**：实现/重构/调试优先交 codex；DSH 只写简单、零出错的代码并负责验收
- codex 调用：`%USERPROFILE%\.dsh\codex-team\run-codex.ps1 -BriefFile <brief> -Cwd <dir> -KeepRollout -SkipQuotaCheck -Force -MaxTodayTokens 20000000 -TimeoutSec 3600`
  - brief 放 `D:\dsh日常生活会话区\.codex-brief-*.md`，要求结果写 `*.report.md`，只回路径+摘要
  - **codex 已切回官方 ChatGPT 登录**（`www.007.team` 中转已删）；脚本内 `codex.exe` 路径已改为动态解析（Codex 升级换目录不再失效）
  - codex 现在较慢（单任务 30-45 分钟），大任务先拆小
- 环境：Windows 11 AMD64；Edge 在 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`（浏览器测试用）
- 系统代理 `127.0.0.1:10090`（mihomo）；**`plugins.jetbrains.com` 直连可用、走代理反而 SSL 失败**；`api.deepseek.com` 直连可用
- PyCharm 侧的 AI：Continue 插件（DeepSeek，配置 `~/.continue/config.yaml`，中文规则已加）；JetBrains AI Assistant 在大陆被禁用（410）

## 十、给新对话的第一条指令建议

```
先读 D:\dsh日常生活会话区\course-kit\docs\HANDOFF.md，然后：
1) 跑 node tools/test.mjs 与 node --test test/mineru.test.mjs test/widget-library.test.mjs test/p5-audit-fixes.test.mjs 确认全部 0 失败
2) 汇报当前 5178 是否在跑、git 是否干净
3) 等我说要做什么
4) 以后做项目一定一定要看看有没有可以借鉴的项目，走模块化的功能也是
```

> 注：`node tools/test.mjs` 偶发在 Windows 临时目录报 `EPERM ... rename ...canvas.deck.json.tmp`（文件锁/杀软扫描竞态，非代码 bug），原样重跑一次即可；连续两次失败才是真问题。

