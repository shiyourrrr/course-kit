# course-kit（课件工作台）

给中小学老师用的本地备课工具：输入课题或挂上教材，快速生成整节课、课后作业和 A4 试卷，在浏览器里微调完，导出成**单个断网可放的 HTML 文件**，拷进 U 盘或发微信群，到教室电脑双击就能全屏放映。

![课件工作台界面](docs/preview.png)

## 为什么要做这个

用通用 AI 直接画 PPT，常见的问题不是不好看，而是**版式不稳**——字一多就溢出、换台电脑缺字体、改一页全乱套，最后还得花一小时手动调格式。

`course-kit` 把**版式**和**内容**拆开：
- 每种课型（封面、目标、概念、公式、例题、练习、对比、小结、作业）都由固定页型和字数上限兜底，不容易撑爆屏幕；
- AI 只负责按教学重点往槽位里填内容、写讲稿、出变式题；
- 最终产物是自包含的单文件 HTML（公式字体 KaTeX 和图片全部内联），不依赖教室网络，也不用装 Office 或浏览器插件。

## 主要功能

- **零门槛启动页（Launchpad）与液态玻璃工作台**：打开即见 Spotlight 课题框，支持直接选择年级、课型、内容饱满度与统一「参照」（教材 / 模板 / 参考试卷）；顶栏支持「进入工作台 / 返回主界面」双向切换。
- **一句话生成整节课（可控 4～30 页 + 智能防重叠）**：
  - 支持直接填写「目标页数」（4～30 页）或在补充要求中写「生成 23 页」（智能排除「教材第 22 页」「6 张配图」等非页数描述）；超过 12 页自动共享教学规划分批填页，避免长课件截断；
  - AI 先拆教学重难点再逐页填内容，自动生成每页口述讲稿（支持导出 Markdown 或 A4 打印版讲稿），对格式异常、缺题干或空心页自动重试校验；
  - 兼顾内容详实与零重叠：4 张概念卡自动切为 2×2 网格、无图讲解页自动展开为满屏双列卡片、高密度页自动温和缩放（正文保持 ≥18.5px）、超量步骤/条目自动均匀拆页。
- **离线可视化公式编辑器（MathLive）**：集成离线 MathLive 公式引擎，所见即所得输入分式、根号、上下标与方程组，内置 5 大中文分类符号面板与完整数学虚拟键盘，光标落在 `$...$` 内可一键回填编辑；导出仍使用离线 KaTeX，零外网依赖。
- **可视化画布编辑、离线调色盘与 6 种中文字体**：
  - 左侧大纲支持末尾加页、页间 `+` 插入与平滑聚焦；底部悬浮 Dock 提供 `＋ 文本`、`＋ 互动演示`、`＋ 图片` 三键直达；
  - 内置离线 `vanilla-colorful` 调色盘与本地持久化常用色板（支持存入与删除），以及 6 种离线字体（微软雅黑、宋体、黑体、楷体、仿宋、等宽），模板块与自由文字块均支持即时预览、精准 `Ctrl+Z` 撤销与离线导出。
- **教材库与原书页码溯源**：支持导入 Word（`.docx`）、纯文本、以及 PDF / MinerU 结果包（`.zip`），保留公式与插图；生成课件时可按原书页码范围（如 `22-25`）精准截取，并支持无损校准纸质课本页码偏移。
- **12 套主题、8 种切页动效与精准点击揭示**：支持整本或单页换主题（缺失自定义模板主题时优雅回退）；内置 11 种元素入场动效，选中元素点「入场动效」即可 1 步设置「立即 / 第 1～4 次点击出现」，右侧常驻「点击出现顺序」入口与计数，放映时严格按设定步数揭示，按 `A` 键可随时关闭全部动效。
- **互动演示块**：内置 6 套数学参数化模板（二次函数、一次函数、三角函数、几何动点、勾股拼图等）、24 个精选 PhET 中文实验（备课按需缓存、上课断网可用），也支持导入本地 `.html` 或嵌入 GeoGebra / Desmos 链接。
- **AI 智能出卷、题库多维筛选与课后作业**：
  - 课后作业支持可选总题量（3 / 5 / 6 / 8 / 10 / 12 题）、AI 自由度（严格紧扣教材 / 标准变式 / 自由拓展）、难度侧重与完整长题干（≤140 字），并自动跨页分摊与清理空尾页；
  - 试卷与题库支持按题型、来源、难度、章节/知识点多维胶囊筛选、AI 自动打标与删除管理，审核修改后一键导出**学生版 / 教师版** A4 打印 HTML。
- **导入学校 PPT / HTML 模板**：把 `.pptx` 转为可用模板包（支持保真短文本页 + 弹性内容页混合模式），素材库支持分组查看和批量清理。
- **新手引导与缓存清理**：首次打开提供 6 步高亮指引（右上角 `?` 可随时重看）；设置面板自带本机缓存统计与一键清理。

## 快速开始

### 方式一：本地源码运行

需要 Node.js 20+（推荐 Node 24）：

```bash
git clone https://github.com/shiyourrrr/course-kit.git
cd course-kit
npm install
node server.mjs --open
```

启动后浏览器会自动打开 `http://127.0.0.1:5178`（Windows 也可以直接双击 `start.bat`）。

### 方式二：打包成免安装版（发给不想装 Node 的同事）

```bash
node tools/portable.mjs
```

会在 `dist/课件工作台/` 生成自带 `node.exe` 与全部离线运行依赖的独立文件夹（压成 zip 约 43 MB，不含本机 API Key 和个人教材数据）。对方解压后双击「**启动课件工作台.bat**」即可使用。

### 配置 AI（可选）

本地编辑、微调、导出、离线演示和题单排版均**无需联网、无需 API Key**。如需使用 AI 生成整课、单页改写、写讲稿或智能出卷：

1. 在 [DeepSeek 开放平台](https://platform.deepseek.com)（或任意 OpenAI 兼容接口）创建 API Key；
2. 打开工作台右上角「⚙ 设置」，粘贴 Key 并保存；
3. 如需直接上传 PDF 教材做公式与页码解析，可在同一面板选填 [MinerU](https://mineru.net/apiManage) API Token（不填也可直接导入 MinerU 网页版导出的 `.zip`）。

所有密钥只保存在本机 `app-data/settings.json`（Windows 下自动收紧文件 ACL 仅当前用户可访问），不会被打包或上传。

## 放映快捷键

导出后的单文件 HTML 双击即可在任意现代浏览器放映：

| 操作 | 快捷键 |
| --- | --- |
| 下一页 / 下一步揭示 | `→`、`↓`、`空格`、`PageDown` |
| 上一页 | `←`、`↑`、`PageUp` |
| 全屏 / 退出全屏 | `F` / `Esc` |
| 九宫格总览 | `G` 或 `Esc` |
| 一键关闭 / 开启全部动效 | `A` |

## 命令行工具与测试

如果你习惯用命令行批量渲染或做二次开发：

```bash
# 渲染单份课件为离线 HTML
node src/render.mjs examples/gougu.deck.json --out examples/gougu.deck.html

# 静态自检（占位符 / 公式 / 外链 / 动效白名单）
node tools/lint.mjs examples/gougu.deck.html

# 真实浏览器量测页面是否溢出（需本机安装 Chrome 或 Edge）
node tools/check.mjs examples/gougu.deck.html

# 运行全套回归测试（355 条断言 + 8 份渲染 SHA-256 基线 + 59 项 Edge 浏览器回归）
node tools/test.mjs

# 运行专项单元测试（MinerU / 演示库 / 缓存与素材 / AI 出卷 / 混合模板 / 审计回归）
node --test test/mineru.test.mjs test/widget-library.test.mjs test/p5-audit-fixes.test.mjs test/cache-and-assets.test.mjs test/exam-ai.test.mjs test/p1-codex-fixes.test.mjs test/p2-hybrid-template.test.mjs test/popover-manager.test.mjs
```

## 目录概览

```text
course-kit/
├── server.mjs               # 本地 HTTP 服务与 API 路由（默认 5178 端口）
├── app/                     # 工作台前端与业务模块
│   ├── index.html / app.js / app.css
│   ├── launchpad.mjs        # 启动页（Spotlight 课题框、统一参照与最近课件）
│   ├── formula-editor.mjs   # 离线 MathLive 可视化公式编辑器
│   ├── tweak-inspector.mjs  # 离线调色盘、常用色板、字体与块微调面板
│   ├── popover-manager.mjs  # 画布悬浮编辑气泡与状态管理
│   ├── ai.mjs               # AI 分批填页、两阶段规划、单页改写、讲稿生成
│   ├── exam-ai.mjs          # AI 智能出卷与课后作业题量/自由度控制
│   ├── books.mjs / mineru.mjs # 教材库、MinerU 解析、页码截取与无损校准
│   ├── widget-library.mjs   # PhET 缓存、本地 HTML 与外链演示库
│   ├── cache-store.mjs      # 本机缓存清理与素材库管理
│   └── tour.mjs             # 6 步新手引导
├── src/                     # 离线单文件渲染器、运行时与清洗模块
├── packs/                   # 页型模板包（math-junior / cinema / general-elastic 等）
├── themes/                  # 12 套内置视觉主题 CSS
├── examples/                # 8 份内置示例课件
├── tools/                   # 打包、自检、PPT 导入与回归测试脚本
└── test/                    # 单元测试与渲染 SHA-256 基线
```

## 开源许可

MIT License。欢迎自由修改、自建学科页型包或在校内分发，保留出处即可。
