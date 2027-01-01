# 测试与检查

说明各项检查的作用、运行方式，以及提交前的要求。

## 提交前

```bash
pnpm typecheck
pnpm test
pnpm ui:smoke
```

再按改动范围运行：

| 改动 | 额外检查 |
|---|---|
| 数据库结构 | `python tools/schema-check/validate_schema.py` |
| 颜色、样式 | `node tools/design/check-a11y.mjs` |
| 界面文案 | `node tools/verify/check-ui-literals.mjs`、`node tools/verify/check-ui-terms.mjs` |
| 日志范围或原生日志 | `node tools/verify/check-log-scopes.mjs`、`node tools/verify/check-android-logs.mjs` |
| Android 小组件 | `node tools/verify/check-widget-contract.mjs`、`node tools/verify/check-widget-layouts.mjs` |
| 依赖 | `node tools/legal/collect-licenses.mjs --check` |
| 工作流 | `python tools/verify/check-workflows.py` |
| 版本号或变更日志 | `pnpm version:check`、`node tools/release/changelog.mjs --check` |
| 文档 | `node tools/verify/check-docs.mjs` |
| Rust | `cargo check --all-targets` 与 `cargo test` |

在 Windows 上可以一次运行全部检查：

```bash
powershell -File tools/verify/verify-all.ps1
```

它逐项输出 `[PASS]`、`[FAIL]` 或 `[SKIP]`，有失败时退出码为 1。未构建的安装包记为 `[SKIP]`。

## 单元测试

测试用 `node --test` 直接运行 `.ts` 文件，不需要构建。

| 范围 | 命令 |
|---|---|
| 全部 | `pnpm test` |
| core，内存存储 | `pnpm -C packages/core test` |
| core，SQLite 存储 | `pnpm -C packages/core test:sqlite` |
| web | `pnpm -C apps/web test` |
| 工具脚本 | `node --test "tools/**/*.test.mjs"` |
| 单个文件 | `node --test packages/core/test/weeks.test.ts` |

- core 测试在 SQLite 上再跑一遍，以覆盖外键与 `CHECK` 约束。只在 SQLite 上失败的已知问题用 `{ todo: sqliteTodo(...) }` 标注。
- web 测试用 `fake-indexeddb` 模拟浏览器存储。
- CI 还会在 `Asia/Kolkata` 与 `America/New_York` 时区运行，断言不能依赖本机时区。
- 新行为要有测试，新增测试文件会自动被发现。

## 界面冒烟

`pnpm ui:smoke` 在 jsdom 中渲染应用，检查引导、课表、日程、设置、导入和悬浮窗等流程。

```bash
pnpm ui:smoke                      # 全部用例
pnpm ui:smoke lan-sync onboarding  # 只跑指定用例
```

- 每个用例在独立的进程里运行，从空库开始，不依赖其他用例。用例并行运行，结果按用例表的顺序输出。
- 用例登记在 `apps/web/smoke/entry.tsx`，名字与同目录的文件名一致。`session.tsx` 写入种子数据并打开应用，种子数据与环境模拟在 `kit.tsx`。
- 新增用例：在 `apps/web/smoke` 新建文件，导出检查函数，再登记到 `entry.tsx`。
- 时区固定为 `Asia/Shanghai`，时钟也固定，结果不随运行时间变化。
- 检查数量不能少于 `apps/web/smoke/baseline.json` 的 `minChecks`。新增检查后同步提高它。只跑指定用例时不核对。
- 出现未处理的异步错误或控制台错误时，同样计为失败。

## 单独运行

| 检查 | 内容 |
|---|---|
| `tools/schema-check/validate_schema.py` | 在内存 SQLite 中按顺序执行所有迁移，检查约束与数据保留 |
| `tools/design/check-a11y.mjs` | 四套主题的对比度与触控尺寸 |
| `tools/verify/check-log-scopes.mjs` | 三端日志范围一致，原生日志不含敏感字段 |
| `tools/verify/check-ui-literals.mjs` | 组件中没有写死的中文文案 |
| `tools/verify/check-ui-terms.mjs` | 三端文案的叫法、标点与数字格式符合[界面用语](ui-terms.md) |
| `tools/verify/check-android-logs.mjs` | Android 的失败分支都有日志，且不泄露敏感内容 |
| `tools/verify/check-widget-contract.mjs` | 小组件快照的字段在 TypeScript 与 Kotlin 两侧一致 |
| `tools/verify/check-widget-layouts.mjs` | 小组件布局只用系统支持的控件 |
| `tools/verify/check-docs.mjs` | 文档的链接、路径与索引有效，英文文档有对应的中文文档 |

检查失败时按 `[FAIL]` 行给出的文件与行号修改。确需例外时，登记在脚本自带的清单里并写明原因。

## CI

`.github/workflows/ci.yml` 在推送 `dev`、`main`、版本标签以及 PR 时运行。

| 任务 | 内容 |
|---|---|
| `node` | 版本一致性、类型检查、测试、冒烟与静态检查 |
| `timezones` | 在另外两个时区运行测试 |
| `schema` | 数据库迁移与工作流约束 |
| `rust` | Windows 上的 Rust 检查与测试 |
| `rust-linux` | Linux 上的 Rust 测试与许可证清单 |
| `android` | 构建前端并编译 Android debug 包 |

Android 任务失败时，编译日志会推到 `ci-debug` 分支，不登录也能查看。
