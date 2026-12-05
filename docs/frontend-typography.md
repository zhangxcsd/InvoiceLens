# InvoiceLens 前端字体与排版规范

本文档为 **InvoiceLens `frontend/`** 的字体、字号、字色与表格排版的 **唯一约定来源**。实现 UI 时按本文档选用 Tailwind 类名，**避免**在各页面手写 `text-[12px]` 等魔法数字导致风格漂移。

**配套文档**：筛选条 / 工具条 / KPI 的 **宽度与组距** 见 `docs/frontend-control-density.md`（按信息角色定宽，不按剩余空间拉满）。

**权威配置（代码即规范）**

- 字号刻度：`frontend/tailwind.config.ts` → `theme.extend.fontSize`（`il-*` 前缀）
- 语义颜色：`frontend/tailwind.config.ts` → `theme.extend.colors` 与 `frontend/src/index.css` 的 `:root` CSS 变量
- 全局正文字体与 `html` 基准字号：`frontend/src/index.css`（`body`）

---

## 1. 字体族

全局正文栈已是无衬线（Windows 上主要为微软雅黑）：`PingFang SC` → `Microsoft YaHei` → `system-ui` 等（见 `frontend/src/index.css`）。**不要**为「全局统一」再手写 `font-family`；按场景分流 `font-sans` / `font-mono`。

| 场景 | 约定 |
|------|------|
| 界面中文、正文、按钮、表单 | 默认 `font-sans`（勿在页面重复写 `font-family`）。 |
| **数据表表体主列**（含作为主数据扫读的会话 ID、批次 ID、企业编码等） | 默认 `font-sans`，与「ODS 数据管理」表体一致；**不要**仅为 ID 列加 `font-mono`（等宽同字号更细，易显得「字更小」）。参考：`OdsOverviewPage` 会话摘要表、`DataPreviewPage` 明细表体。 |
| 磁盘路径、JSON 片段、英文字段**代码**副行、KPI/摘要条中的技术碎片 | `font-mono`，字号仍用下文 **语义字号 token**，勿混用多种 `text-[11px]` / `text-[12px]`。 |

---

## 2. 字号层级（必须使用 `il-*` token）

**规则：除本文档「第 6 节」允许的例外外，禁止在 JSX/CSS 中使用任意像素字号类（如 `text-[11px]`、`text-[13px]`）。**  
若现有设计需要新档位，先在 `tailwind.config.ts` 增加 `il-*` 项，再在页面引用。

| 语义 | Tailwind 类 | 典型用途 |
|------|---------------|----------|
| 登录区品牌名 | `text-il-login-brand` | 登录页产品标题 |
| 页面主标题 | `text-il-page-title`（常配 `font-semibold text-text`） | 各业务页 H1、对话框标题 |
| 页说明 / 次要段落 | `text-il-page-desc`（常配 `text-text-2`、`leading-relaxed`） | 标题下灰色说明文 |
| 顶栏 / 面包屑感小字 | `text-il-topbar`（配 `text-text-2` 或 `text-text-3`） | 与 `invoicelens.html` 顶栏一致的小字信息 |
| 卡片 / 区块标题 | `text-il-card-title`（常配 `font-semibold text-text`） | `Card` 默认标题、分区标题 |
| 表单标签 | `text-il-label`（常配 `font-medium text-text-2`） | 表单项上方标签 |
| 按钮内文 | `text-il-btn` | 主按钮、次按钮、文字按钮 |
| 输入框 / 下拉框内文字 | `text-il-input` | 紧凑控件内文（与原型一致偏小） |
| 辅助说明、KPI 小标签、脚注 | `text-il-meta`（常配 `text-text-3`） | 元数据标签、表格区次要说明 |
| 图表 X 轴 / 柱形类别标签 | `text-il-chart-axis`（常配 `text-text-3`） | 月份、税率档次等；见 §10 |
| 「即将 / 演示」角标 | `text-il-soon` | 与 `PrototypePageHeader` 角标一致 |
| 侧栏菜单 | `text-il-sidebar-parent` / `il-sidebar-child` / `il-sidebar-grand` | 仅侧栏层级菜单 |

**参考实现**：`frontend/src/components/PrototypePageHeader.tsx`（页面标题 + 说明 + 展开说明的字号组合）。

---

## 3. 字色（与字号解耦）

使用 Tailwind 语义色类，**不**为普通正文再引入一套新的 hex。

| 用途 | 类名 | 说明 |
|------|------|------|
| 主正文 | `text-text` | 标题、表格主数据、强调 ID 展示等 |
| 次级说明、标签 | `text-text-2` | 表单标签、次要句段 |
| 更弱提示、辅助信息 | `text-text-3` | 脚注、占位感说明 |
| 链接、主操作文字 | `text-accent`（可配 `hover:underline`） | 文字链、强调操作 |
| 成功态 | `text-green` | 优先与全局 token 一致 |
| 危险、错误 | `text-danger` | 删除、校验失败等 |

局部状态条（如黄底提示）可使用组件内背景色 + 配套深色字，但**段落层级**仍应优先落在 `text-text` / `text-text-2` / `text-text-3` 上。

---

## 4. 字重与行高

| 元素 | 约定 |
|------|------|
| 页面主标题、卡片标题、对话框标题 | `font-semibold` |
| 表单标签 | `font-medium` |
| 多行说明 | `text-il-page-desc` + `leading-relaxed` |
| 表格表头 | 可用 `font-semibold`；表体默认 `font-normal` |

---

## 5. 数据表格（ODS 预览、明细表等）

- **表体主文**：`text-il-page-desc`（12px）+ 默认无衬线；表头中文标签可用 `font-medium` / 语义字号。数据概览页可引用 `frontend/src/components/charts/chartStyles.ts` 中的 `dataTableClasses` 常量，避免类名散落。
- **表内 ID 主列**：会话 ID、批次 ID 等作为表体主数据时用 `font-sans`（见 §1），勿与摘要条技术展示混用同一套「一律 mono」。
- **列对齐**：文本列左对齐；金额、数量、税率等数字列 **右对齐**（`tabular-nums`），便于扫读；行号列可居中。
- **字段代码副行**（如表头下方英文字段名）：`font-mono` + `text-il-meta` + `text-text-3`。
- **表外技术元信息**（路径、摘要条中的批次/会话碎片）：可继续 `font-mono`，与表体主列分流。

---

## 10. 图表与数据概览页（DWS / ADS 等）

**实现来源**：`frontend/src/components/charts/`（`chartStyles.ts`、`ChartSvgFrame.tsx` 及具体图表组件）。

### 10.1 字号层级（图表专用）

| 语义 | Tailwind 类 | 典型用途 |
|------|-------------|----------|
| 折线 Y 轴刻度 | `text-il-label` + `text-text-3` + `tabular-nums` | 0、25、50、75、100 等 |
| 折线 X 轴 / 柱形类别 | `text-il-chart-axis` + `text-text-3` | 月份、税率档次等 |
| 图例、口径说明 | `text-il-meta` + `text-text-3` | 卡片下方 hint、系列图例 |
| 同页明细表 | 见 §5 | 与图表配套，表体 12px、表头 9px |

**禁止**：在 SVG 内使用 `<text>` 或 `text-[Npx]` 绘制坐标轴——`viewBox` 缩放会导致字号漂移。应使用 `ChartSvgFrame` 的 HTML overlay。

### 10.2 布局与尺寸

| 常量 | 值 | 说明 |
|------|-----|------|
| `CHART_BAR_MAX_PX` | 120 | 简易柱形图单柱最大高度 |
| `CHART_BAR_STRIP_CLASS` | `h-40` | 柱形图容器高度 |
| `CHART_TREND_LAYOUT` | 640×200 + pad | 折线图 viewBox，与 `ChartSvgFrame` 一致 |

柱形高度计算使用 `barHeightPx(value, max)`，勿在各页面复制魔法数字。

### 10.3 同页结构约定（数据概览）

推荐顺序：**筛选 Card → 折线/趋势 Card → 柱形/分布 Card → 明细表 Card**。筛选胶囊按钮使用 `filterPillClasses`。

### 10.4 Code Review 补充（图表）

- [ ] 坐标轴文字是否通过 `chartTypography` / `ChartSvgFrame`，而非 SVG `<text>`？
- [ ] 是否使用 `text-il-chart-axis` 而非 `text-[10px]`？
- [ ] 柱形图是否使用 `barHeightPx` 与 `CHART_BAR_MAX_PX`？
- [ ] 新增图表组件是否放在 `components/charts/` 并更新本文档？

---

## 6. 允许的例外与收敛策略

| 情况 | 处理方式 |
|------|----------|
| `Card` 的 `compact` 模式 | 仅收紧内边距；标题统一 `text-il-card-title`，与默认卡片同级，勿再单独放大。 |
| 历史页面存在大量 `text-[Npx]` | 修改该文件时 **顺带** 将触及区域改为 token；不强制一次性全仓库替换。 |

---

## 7. 文案与字体的关系

中文文案集中在 `frontend/src/copy/zh-CN.ts`，组件内用 `t.xxx` 引用。**字体类只决定样式，不替代文案集中管理。**

### 7.1 说明类文案的句末标点

适用于下列 **说明 / 注释 / 状态提示**（不是对话框长叙述、不是错误详情正文）：

- 页顶操作说明、`pageBody` / `pageDesc` / 区块 `*Desc`
- KPI 一行摘要、表格页脚提示、`loadMoreEnd`、筛选结果提示等短状态条

规则：

- **末句不加句号**：整段收尾不要以 `。` 结束。
- **中间分句仍可保留句号**：多句串联时，前面的完整分句可用 `。`，只去掉整段最后一个。
- **不适用于**：对话框说明、错误详情、需要完整书面叙述的长文——这类仍按完整叙述加句号。

### 7.2 页顶 / 区块「说明注释」样式（统一一类）

页标题下的操作说明、卡片/区块下的灰字 hint，视觉上视为 **同一类注释**，不要混用更大的正文档：

| 项 | 约定 |
|----|------|
| 字号 / 字色 | `text-il-meta` + `text-text-3`（可配 `leading-relaxed`） |
| 宽度 | `w-full`（或等价满宽）；**禁止**再为说明段加 `max-w-3xl` / `max-w-[920px]` 导致右侧留白提前断行 |
| 首选组件 | `PrototypePageHeader` 的 `description` / `note`（`plain` 与 `compact` 均为注释档）；手写页头须抄同一套类名 |
| 文案 | 遵守 §7.1 末句不加句号 |

存量手写页头 **不要求一次扫完**：改到某页或用户点名某页时再对齐；新页必须走本约定。

### 7.3 对话触发语（对齐本页说明注释）

用户只需说下面任一短句，即表示：**按本节对当前页（或点名页）做说明注释对齐**——字号/字色、满宽、末句句号；能迁 `PrototypePageHeader` 则迁，否则手写类名对齐。

- `对齐说明注释`
- `按 typography 7.2 对齐本页说明`
- `这页说明也按注释规范收一下`

---

## 8. Code Review 快速清单

- [ ] 新增/修改的 UI 是否优先使用 `il-*` 字号？
- [ ] 是否避免出现新的 `text-[10px]`～`text-[16px]` 任意类（除非本节例外）？
- [ ] 字色是否使用 `text-text` / `text-text-2` / `text-text-3` / `accent` / `danger` / `green`？
- [ ] 表体主数据（含作为主列的会话/批次 ID）是否用默认无衬线？路径 / JSON / 字段代码副行 / 摘要条技术碎片是否用 `font-mono`？
- [ ] 表格数字列是否右对齐？行号列是否居中（若有）？
- [ ] 页顶 / 区块说明是否为 `il-meta` + 满宽，且末句无句号（§7.1–7.2）？
- [ ] 图表页是否遵循 `docs/frontend-typography.md` §10 与 `components/charts/chartStyles.ts`？
- [ ] 改动页面是否已对照 `invoicelens.html` 或产品截图做视觉核对（见 `.cursor/rules/ui-prototype-selfcheck.mdc`）？
- [ ] 筛选条 / KPI 是否符合 `docs/frontend-control-density.md`（角色定宽、组间大于组内、避免空框拉伸）？

---

## 9. 修订流程

调整字号刻度或新增 `il-*` 时：

1. 修改 `frontend/tailwind.config.ts` 并更新本文档第 2 节表格。
2. 若与 HTML 原型 `invoicelens.html`  intentionally 对齐，在 PR 说明中注明对照关系。
3. 运行 `frontend/` 下 `npm run build` 确保通过。

---

**文档版本**：与仓库内 `tailwind.config.ts` 中 `il-*` 定义同步维护；若二者冲突，以 **`tailwind.config.ts` 为准** 并应修正本文档。
