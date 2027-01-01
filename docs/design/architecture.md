# 架构

说明代码的分层、各模块的职责，以及改动应放在哪里。

## 总览

仓库是 pnpm 工作区。界面与业务逻辑只有一份，Windows 与 Android 工程是包在外面的原生壳。

| 目录 | 职责 | 依赖 |
|---|---|---|
| `packages/core` | 数据模型、存储接口、课次展开、提醒、导入、备份 | 不依赖平台 |
| `apps/web` | 三端共用的界面、存储驱动与平台适配 | `packages/core` |
| `apps/desktop` | Tauri 2 壳：窗口、托盘、备份、局域网、更新 | `apps/web` 的构建产物 |
| `apps/mobile` | Capacitor 壳：插件、提醒投递、小组件 | `apps/web` 的构建产物 |
| `tools` | 校验、发布、预设同步与修复脚本 | — |

界面技术栈为 React 19、Vite 8、Tailwind CSS 4 与 Radix。

## 数据流

1. 启动时 `apps/web/src/db/platform.ts` 选择存储驱动，必要时执行迁移与恢复。
2. 界面经 `apps/web/src/data.ts` 读取学期快照，由 core 展开成每天的课次。
3. 写操作经 core 的 `mutations` 校验后落库，并增加写入代数，翻页与提醒扫描据此判断能否复用已读出的数据（`read-cache.ts`）。`app_meta` 的写入不计入。翻页复用快照时，与查看窗口无关的课次、重复条目与假期也沿用上次的结果（`data/load.ts`）。
4. 数据变化后，界面层更新[提醒计划](reminders.md)，并把数据写给悬浮窗和 Android 小组件。

## 核心模块

| 位置（`packages/core/src`） | 职责 |
|---|---|
| `storage.ts` | `Storage` 与 `Collection` 接口，业务代码只依赖它们 |
| `sqlite-storage.ts`、`db.ts`、`drivers/` | SQLite 实现与驱动接口 |
| `schema/`、`migrate.ts` | 建表语句与迁移 |
| `repository.ts`、`mutations/`、`validation.ts` | 读取、写入与校验 |
| `expand.ts` | 把排课、调课与假期展开成课次 |
| `reminders.ts`、`quiet-hours.ts` | 提醒时刻与勿扰判定 |
| `review-plan.ts`、`auto-review.ts` | 考前复习的空档排布与自动调整 |
| `backup.ts`、`share.ts`、`zip.ts` | 备份、分享文件与打包，见[存储与同步](storage-and-sync.md) |
| `import/` | ICS、CSV、Excel 与网页课表识别，[学校适配信息](adapt.contract.md)的整理 |
| `ai/` | AI 识别、生成、助手动作，MCP 客户端与服务端 |
| `settings.ts` | 设置项的描述表：键、解析、编码与校验 |
| `config/` | 内置预设快照 |
| `schools/` | 学校目录，体积大，不从包入口导出，由选校界面经 `@dawn-tick/core/schools` 引用 |

## 界面层

| 位置（`apps/web/src`） | 职责 |
|---|---|
| `app/` | 启动、会话与全局副作用 |
| `screens/` | 页面；大表单的状态逻辑放在旁边的 `*-model.ts` 中测试 |
| `components/` | 共用组件，基础组件在 `components/ui` |
| `data/`、`data-management.ts` | 界面使用的数据读写与导入导出 |
| `db/` | 各平台存储驱动、自检与恢复 |
| `lib/native.ts`、`lib/plugins.ts` | 调用 Rust 命令与 Android 插件的唯一入口 |
| `lan-sync*.ts`、`lan-pair*.ts` | 局域网同步 |
| `assistant/`、`mcp/`、`mcp-access/` | 助手的动作与对话，外部服务的配置与连接，外部 AI 访问，见 [AI 与助手](ai.md) |
| `mini/` | 悬浮窗页面 |

构建入口有三个：`index.html`、悬浮窗的 `mini.html`，以及教务窗口回传用的 `import-submit.html`。

## 原生层

Windows 与 Android 工程只提供系统能力，如窗口、通知、文件与局域网传输，业务规则不写在原生代码里。模块、启动顺序与安全边界见[原生层](native.md)。

## 唯一出处

修改以下内容时，只改对应的一处：

| 内容 | 位置 |
|---|---|
| 平台判断与平台能力 | `apps/web/src/platform-detect.ts`、`apps/web/src/lib/capabilities.ts` |
| 表结构 | `packages/core/src/schema/` |
| 设置项与备份键 | `packages/core/src/settings.ts` |
| `app_meta` 键名 | `apps/web/src/lib/meta-keys.ts` |
| 界面文案 | `apps/web/src/copy/` |
| 课程颜色 | `packages/core/src/colors.ts` |
| 主题颜色 | `apps/web/src/design/tokens.ts`，与 `styles.css` 保持一致 |
| 渠道功能差异 | `apps/web/src/channel.ts` |
| 版本号 | 根目录 `package.json` |
| 预设内容 | 独立仓库 `dawn-tick-presets` |

按改动类型列出的步骤见[常见改动](../development/recipes.md)。

跨语言的约定没有编译检查，改动时要同步契约文档：[Android 插件契约](../../apps/mobile/docs/plugins.contract.md)、[局域网同步契约](../../apps/mobile/docs/lan-sync.contract.md)。
