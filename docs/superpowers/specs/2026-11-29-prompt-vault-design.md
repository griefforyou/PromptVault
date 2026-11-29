# PromptVault 提示词管理工具 — 设计规格

日期：2026-11-29
状态：已通过用户设计确认，待编写实施计划

## 1. 目标与范围

为 Windows 桌面环境开发一个本地提示词管理小工具，支持：

- 以「主题分类」组织提示词，主题可新建、重命名、删除。
- 新建、编辑提示词。
- 保存时可选择「作为新版本升级」：勾选则版本号 +1 并保留旧版；不勾选则覆盖当前版本（需二次确认）。
- 查阅每个提示词的完整历史版本。
- 任选两个版本做左右并排差异比对，行级高亮 + 行内词级标亮，类似 GitHub diff。
- 数据存本地 JSON 文件，目录可配置，支持导出/导入备份。

明确不做（YAGNI）：多用户/同步、云端存储、语义化版本号、富文本编辑、插件系统。

## 2. 技术选型

- Electron（主进程 + preload + 渲染进程），`contextIsolation: true`、`nodeIntegration: false`。
- 渲染层：原生 HTML/CSS/JS（ES Modules），无前端构建步骤。
- npm 依赖：`electron`（开发/运行时）、`diff`（差异算法）、`electron-builder`（可选，Windows 打包）。
- Node 24 / Windows 环境已确认可用，npm 网络可用。

## 3. 文件结构

```
D:\test\
  package.json
  main.js                       # Electron 主进程：窗口、IPC、文件存储
  preload.js                    # contextBridge 暴露受限 API（含 diff 函数）
  renderer\
    index.html
    styles.css
    app.js                      # 应用状态与界面协调
    modules\
      store.js                  # 封装 IPC 数据读写
      diff-view.js              # 左右并排 diff 渲染
      version.js                # 版本递增、时间格式化等纯逻辑
  test\
    version.test.js             # Node 内置 test runner
    diff-align.test.js
  docs\superpowers\specs\
    2026-11-29-prompt-vault-design.md
```

## 4. 数据模型

单一 JSON 文件 `data.json`：

```json
{
  "schemaVersion": 1,
  "settings": { "dataDir": "", "theme": "light" },
  "categories": [
    { "id": "cat_x", "name": "写作", "color": "#4f46e5" }
  ],
  "prompts": [
    {
      "id": "prm_x",
      "categoryId": "cat_x",
      "title": "周报润色",
      "currentVersion": 3,
      "updatedAt": "2026-11-29T10:00:00.000Z",
      "versions": [
        { "version": 1, "content": "...", "note": "初始版本", "updatedAt": "..." },
        { "version": 2, "content": "...", "note": "增加语气要求", "updatedAt": "..." }
      ]
    }
  ]
}
```

规则：

- ID 使用 `crypto.randomUUID()`（主进程生成或渲染进程生成均可，只要唯一）。
- 每个版本保存**完整内容快照**，不做 patch 链，保证任意两版可直接比对。
- `currentVersion` 与 `versions` 中最大版本号保持一致；v1 为新建时的初始版本。
- 内置分类「未分类」不可删除（id 固定 `cat_uncategorized`），用于承接被删除分类下的提示词。

## 5. 存储与异常处理

- 默认路径：`app.getPath('userData')/prompt-vault/data.json`；设置中可改 dataDir，改后迁移数据文件。
- 写入流程：写同目录临时文件 `data.json.tmp` → `fs.rename` 原子替换，避免写一半损坏。
- 首次启动若文件不存在，创建带「未分类」分类的初始数据。
- JSON 解析失败：将原文件重命名为 `data.json.corrupt.<timestamp>`，提示用户后以空数据启动，绝不静默覆盖。
- 导出：`dialog.showSaveDialog` 选择路径，写入格式化 JSON。导入：`dialog.showOpenDialog` 选择文件，校验结构后二次确认覆盖。
- 大文本提示词不做人为长度限制；历史版本全量保留。

## 6. 界面与交互

### 6.1 主布局

```
┌─────────────┬──────────────────────────────────────────┐
│ 主题分类     │  标题输入                                 │
│  ├ 写作      │  主题下拉                                 │
│  ├ 编程      │  ┌────────────────────────────────────┐  │
│  └ 未分类    │  │ 提示词内容（textarea）              │  │
│ ─────────── │  │                                    │  │
│ 提示词搜索   │  └────────────────────────────────────┘  │
│ 提示词列表   │  [新建] [保存] [历史版本] [设置]           │
│  · 周报润色  │  状态栏：v3 · 更新于 2026-11-29 10:00     │
└─────────────┴──────────────────────────────────────────┘
```

- 主题分类：双击重命名，右键菜单「重命名 / 删除」；提供显式「+ 新建主题」按钮。主题为平级结构，不设子主题。
- 提示词列表：按当前选中主题过滤，支持按标题输入即时过滤。
- 删除主题：若含提示词，确认后将其移动到「未分类」；内置「未分类」不可删除。

### 6.2 保存语义

- 新建提示词：填写标题、选主题、填内容 → 保存直接生成 v1（`note` 固定「初始版本」），不弹升级选项。
- 编辑已有提示词 → 点「保存」弹出保存对话框：
  - 变更说明（可选，单行输入）
  - 复选框「作为新版本升级（版本号 +1）」，**默认勾选**
  - 勾选：追加新版本快照，`currentVersion += 1`
  - 不勾选：覆盖当前版本内容/`updatedAt`；若填了变更说明，也更新当前版本的 note；需二次确认。
- 标题和所属主题的修改随保存立即生效（不单独做版本化），只有内容进入版本差异比对。

### 6.3 历史与比对

- 「历史版本」面板：列表显示版本号、更新时间、变更说明、内容前 80 字预览；单击只读预览该版本内容。
- 每个版本项提供「设为左侧」「设为右侧」两个按钮，左右各只能选一个版本；两边都选好后「对比」按钮可用。
- 对比视图：顶部 `vA ↔ vB`、`+N / -N` 统计、「交换左右」按钮；左右两栏等宽并排、可独立滚动。

## 7. 差异算法

- 使用 `diff` 包的 `diffLines(old, new)` 得到行级操作序列（含 `added` / `removed` / 值）。
- 行对齐：顺序扫描操作序列，将连续的 `removed` 块与紧随其后的 `added` 块按位置配对成「修改行」；落单的 removed/added 分别作为左/右独有行。输出行对数组 `[{ left?, right?, type }]`。
- 行级高亮：左独有行浅红底（`#ffe4e6`），右独有行浅绿底（`#dcfce7`），相同行无底色；行号显示在窄列。
- 行内词级标亮：对配对的修改行调用 `diffWords(leftText, rightText)`，仅把 `added`/`removed` 片段包 `<mark>`，颜色与行底色区分但同色系。
- 换行处理：按 `\n` 拆行并保留行尾换行信息，确保内容末尾换行不会被误判为新增行。
- 性能：文本按行处理，O(n·m) 的 diff 调用只在用户打开对比视图时执行；不做实时对比。

## 8. 安全边界

- 渲染进程不得 `require('fs')`，所有文件操作走 preload 暴露的白名单 IPC：`get-data`、`save-data`、`export-file`、`import-file`、`get-data-dir`、`set-data-dir`。
- preload 仅额外暴露纯函数 `diffLines`/`diffWords`（来自 `diff` 包），不暴露 Node 模块本身。
- 导入文件时校验 `schemaVersion`、`categories`、`prompts` 基本结构，防止恶意/错误文件导致界面崩溃。

## 9. 测试与验收

- Node 内置 `node:test` 单元测试：
  1. 版本递增：覆盖追加版本、覆盖保存、v1 初始化。
  2. diff 行对齐：纯新增、纯删除、修改对、空文本、末尾换行。
  3. 词级高亮：单行内单词替换只高亮变化片段。
- 手动验收流程：`npm start` → 新建主题 → 新建提示词 → 保存升级 3 次（不同 note）→ 打开历史 → 选 v1 与 v3 对比，确认左右高亮与统计正确 → 覆盖保存（不升级）确认版本不变 → 导出 JSON → 导入恢复 → 修改 dataDir 后重启确认数据仍在。
- 可选：`npm run dist` 生成 Windows 安装包。
