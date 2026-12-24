# 贡献指南

中文 · [English](CONTRIBUTING.en.md)

说明提交、分支与审阅的规则。环境搭建见[开发环境](docs/development/setup.md)，代码组织见[架构](docs/design/architecture.md)。

学校作息、教务系统配置与页面解析器请提交到 [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets)。

## 流程

1. 较大的改动先开 issue 说明方案，确认后再动手。
2. 从 `dev` 建分支，改动通过 PR 合入 `dev`。`main` 只用于发布，不直接提交。
3. 运行[提交前检查](docs/development/testing.md#提交前)。
4. 开 PR，写明改了什么、如何验证。

## 提交

- 格式为 `type(scope): 中文短句`，`type` 可用 `feat`、`fix`、`chore`、`docs`、`refactor`、`test`。
- 一次提交只做一件事。
- 提交信息与 PR 中不放链接。

## 改动要求

新增设置项、原生接口、助手动作等的具体步骤见[常见改动](docs/development/recipes.md)。

| 改动 | 要求 |
|---|---|
| 新行为 | 有对应测试 |
| 公开行为 | 更新[相关文档](docs/README.md)与 `CHANGELOG.md` 的「未发布」 |
| 时间逻辑 | 在 `packages/core/test/` 增加用例，见[时间口径](docs/design/data-model.md#时间口径) |
| 数据库结构 | 追加新迁移，不改已发布的迁移，见[新增迁移](docs/design/data-model.md#新增迁移) |
| 平台差异 | 经 `apps/web/src/platform-detect.ts` 判断，不在界面代码中分散判断 |
| 按渠道显示的功能 | 登记在 `apps/web/src/channel.ts`，并更新冒烟测试 |
| 界面文案与文档 | 遵循[写作规范](docs/development/writing.md) |
| 原生接口或局域网协议 | 同步更新[Android 插件契约](apps/mobile/docs/plugins.contract.md)或[局域网同步契约](apps/mobile/docs/lan-sync.contract.md) |

发布由维护者执行，见[发布流程](docs/release/process.md)。
