# 界面设计

说明设计令牌、配色、布局、动效与基础组件的使用规则。文案写法见[写作规范](../development/writing.md)。

## 设计令牌

取值只在代码中定义，新增界面时使用令牌，不写具体数值：

| 内容 | 定义位置 |
|---|---|
| 字体、间距、圆角、字号、阴影、断点 | `apps/web/src/styles.css` 的 `@theme` |
| 主题颜色 | `apps/web/src/design/tokens.ts` 的 `PRESETS` |
| 课程颜色 | `packages/core/src/colors.ts` |

`tools/design/check-a11y.test.mjs` 检查 `tokens.ts` 与 `styles.css` 是否一致。

- 主题切换时，`applyTheme` 把颜色写入根节点的 `--dt-*` 变量。Tailwind 类名使用对应的语义名，如 `surface`、`ink`、`primary`。
- 字号用 `text-4xs` 至 `text-2xl`，不写 `text-[11px]` 这类固定值，否则字号设置对它不起作用。放大倍数在 `styles.css` 的 `--dt-font-scale` 与 `tokens.ts` 的 `FONT_SCALE`。
- 阴影使用 `shadow-sm`、`shadow-md` 与 `shadow-lg`，分别用于卡片、菜单与弹窗。
- 需要对齐的数字加 `.tabular`。

## 配色

| 主题 | 标识 | 主色 |
|---|---|---|
| 青春活力 | `vivid` | 珊瑚橙 |
| 清爽学院（默认） | `fresh` | 蓝 |
| 极简墨色 | `mono` | 墨黑 |
| 莫兰迪柔光 | `muted` | 灰绿 |

### 界面风格

| 风格 | 标识 | 外观 |
|---|---|---|
| 柔和卡片（默认） | `soft` | 不透明底色，浅阴影，不画边框 |
| 渐变玻璃 | `glass` | 渐变背景，半透明卡片，渐变色的上课卡片 |

- 风格与配色、深浅模式相互独立。`applyTheme` 把风格写到根节点的 `data-ui-style`，颜色取自 `PRESETS` 的 `glass` 或默认令牌。
- 内容卡片使用 `.dt-surface`，顶栏使用 `.dt-bar`，侧栏与底栏使用 `.dt-rail`，「正在上课」卡片使用 `.dt-hero`。不直接写 `border border-line bg-surface`。
- `glass` 的文字颜色按背景高光重新计算，渐变上的文字同样要达到 4.5:1。
- 背景模糊只用于盖住滚动内容的底栏，卡片只用半透明底色。
- 周视图的外框使用 `.dt-surface`，只画横向节次线，不画列分隔线。当前时间线 `NowIndicator` 只画在今天那一列。

### Android 小组件

- 样式由设置 `widgetStyle` 决定：`soft`、`glass`、`block`（课程色块），`follow` 取当前界面风格。
- 颜色在 `apps/web/src/widget-snapshot.ts` 按主题算好写入快照，原生侧只着色，不自行计算。新增颜色时两侧一起加。
- 白色形状由 `WidgetPaint` 着色，不为每种颜色建资源文件。
- 考试在待办小组件里的位置由设置 `widgetTodoExams` 决定：`date`、`first`（最近一场置顶）、`hidden`。置顶由原生侧按显示时刻挑选，考完即换下一场。
- 版面按启动器给出的尺寸取舍内容，放不下的整行不画，不显示省略号。

### 深浅与课程色

每套主题都有浅色与深色两版，深浅模式可选 `light`、`dark` 或 `system`。

- 文字与图标使用 `*-strong` 颜色。它们由原色调整明度得到，保证对比度达标。
- 原色只用于填充、色条和大面积色块。
- 导航与列表的当前项使用 `.dt-selected`：`selected` 底色、左侧指示条和加粗，不只靠颜色区分。
- `on-primary` 自动在黑与白之间选择。
- 课程色有 12 种，按课程创建顺序分配，用完后循环。课程块同时显示文字和左侧色条，颜色不作为唯一区分。

## 无障碍

| 对象 | 要求 |
|---|---|
| 正文与次要文字 | 对比度不低于 4.5:1 |
| 轮廓、焦点环与图标 | 对比度不低于 3:1 |
| 课程块内的文字 | 不低于 4.5:1，使用 `text`，不用 `muted` |
| 可点击区域 | 不小于 44×44px，使用 `min-h-tap` 或 `size-tap` |

- 四套主题的浅色与深色都必须通过 `node tools/design/check-a11y.mjs`。
- 图标按钮要有 `aria-label`，装饰图标加 `aria-hidden`。
- 加载中的按钮自动禁用并带 `aria-busy`，全屏等待蒙版使用 `role="status"`。

## 布局

| 断点 | 宽度 | 布局 |
|---|---|---|
| 默认 | 小于 768px | 单列，为底栏与悬浮按钮留白 |
| `tablet` | 768px 起 | 卡片可以并排 |
| `desktop` | 1024px 起 | 主区与侧列并排 |

AI 助手在 900px 及以上停靠在右侧，宽度取 `--dt-dock`，更窄时占满全屏。停靠时贴窗口右侧的固定元素按 `--dt-dock` 让位。1440px 以下临时折叠侧栏，课程详情改用覆盖层。

外壳固定占满窗口，只有主区和对话框正文可以滚动。周视图在任何宽度下都不横向滚动。

### 导航

- 主导航只有课表、日程、设置三个入口，桌面侧栏另有帮助与 AI 助手。
- 新的设置项放进已有分组。分段与分组的顺序只在 `apps/web/src/screens/settings-groups.ts` 定义。
- 从某一页打开的弹窗，关闭后停在原来的页面，不为打开弹窗切换页面。

## 动效

| 设置 | 行为 |
|---|---|
| `system` | 系统开启「减少动态效果」时停用动效 |
| `full` | 始终播放 |
| `off` | 始终停用 |

- 使用 `--dt-motion-fast`、`--dt-motion-base`、`--dt-motion-slow` 与 `--dt-motion-ease`，单个动画不超过 240ms。
- 新动画只改变 `transform`、`opacity` 或 `filter`。
- 列表加 `.dt-stagger` 后依次进入，延迟最多 100ms。
- 停用动效时同时取消按下的缩放，不影响布局。
- 翻周、翻日与周日切换使用 `PageSlide`，新内容从对应一侧滑入。脚本播放的动画先用 `lib/motion.ts` 的 `motionEnabled` 判断。
- 分段按钮与底栏的选中滑块只平移 `transform`，不在脚本里读取尺寸。
- 弹窗与抽屉都有退场动画。

## 随时间更新

- 用 `useNowTick` 取当前时刻，不自行 `setInterval`。相同间隔共用一个计时器，页面隐藏时停表。
- 列表使用 60 秒间隔，触发时刻对齐整分。逐秒变化的数字单独做成小组件。

## 等待与返回

### 等待

- 慢操作期间显示全屏蒙版并忽略重复点击，操作结束后无论成败都收起。同一时刻只显示一个操作名。
- 只读操作可按 Esc 或 Android 返回键中断，例如检查更新、测试连接和读取文件。中断后提示「已取消」，结果不写入。
- 写入操作不能中断，按下时提示「正在写入数据，不能中断」。

### 返回

Esc 与 Android 返回键按以下顺序处理：

1. 中断正在进行的操作。
2. 关闭弹窗；弹窗内有步骤时先退回上一步。
3. 返回上一级页面，例如从设置分组回到分组列表。
4. 从其他页面回到课表。
5. 已在课表页时，Android 最小化应用，其他平台不响应。

输入框内的 Esc 不触发页面返回。

## 组件

基础组件在 `apps/web/src/components/ui/`，新界面优先复用。

| 组件 | 用途 |
|---|---|
| `Button` | 按钮，`loading` 时自动禁用 |
| `Field` | 带标签、提示与帮助的表单项 |
| `NumberInput` | 数字框，可清空后重新输入，未填时离开恢复原值 |
| `PasswordInput` | 密码与密钥，可点「眼睛」查看正在输入的内容 |
| `SuggestInput` | 可直接输入，也可从用过的内容里选，如教师与地点 |
| `Combobox` | 可搜索的下拉框 |
| `HelpHint` | 「?」弹层，放较长的说明 |
| `Dialog`、`Sheet` | 对话框与移动端底部面板 |
| `ConfirmDialog` | 二次确认 |
| `SettingsPane`、`SettingsSection` | 设置分组的内容卡片，以及卡片内用分隔线分开的小节；卡片内不再套卡片 |
| `BusyOverlay` | 全屏等待蒙版 |
| `EmptyState`、`InlineError`、`StatusLine` | 空状态、错误与状态提示 |

- 选择起止节次使用 `apps/web/src/components/period-select.tsx` 的 `PeriodRangeFields`，选项带上课时间。
- 焦点管理与读屏语义由 Radix 负责，不自行实现弹窗。
- 图标来自 `lucide-react`。
- 变体使用 `class-variance-authority`，合并类名使用 `lib/cn.ts`。
