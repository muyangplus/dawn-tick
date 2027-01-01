# 贡献指南

中文 · [English](CONTRIBUTING.en.md)

说明如何反馈问题、提出建议和提交代码。环境搭建见[开发环境](docs/development/setup.md)，代码组织见[架构](docs/design/architecture.md)。

## 选择入口

| 情况 | 去处 |
|---|---|
| 功能异常、显示错误或闪退 | [问题反馈](https://github.com/muyangplus/dawn-tick/issues/new?template=bug.yml)，写法见[反馈问题](#反馈问题) |
| 新功能或改进 | [功能建议](https://github.com/muyangplus/dawn-tick/issues/new?template=feature.yml)，先看[范围与决策](docs/product/scope.md) |
| 缺少学校，或学校作息、教务系统、页面解析器有误 | 预设仓库 [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets/issues/new/choose) |
| 安全漏洞 | 不要公开提交，按[安全策略](SECURITY.md)报告 |
| 修改代码或文档 | [提交代码](#提交代码) |

## 反馈问题

1. 更新到最新版本，确认问题仍然存在。
2. 在 [Issues](https://github.com/muyangplus/dawn-tick/issues?q=is%3Aissue) 中搜索。已有相同问题时，在那里补充你的平台、版本与复现步骤。
3. 在应用的「设置 → 关于」点「复制诊断信息」，再点「反馈问题」，选择「问题反馈」并粘贴。应用打不开时，写明版本号与系统版本。
4. 填写复现步骤、实际结果与预期结果。一个 issue 只写一个问题。

### 复现步骤

从打开哪个页面写起，每步一个操作，并写明是每次出现还是偶尔出现。

| 不要写 | 改为 |
|---|---|
| 导入有问题 | 1. 在「课表」导入 Excel 文件；2. 预览里有 8 门课；3. 写入后只有 7 门，每次都出现 |
| 提醒不准 | 设了提前 10 分钟提醒，08:00 的课到 07:58 才弹出，三天里出现两次 |

导入出错时，附上能复现的文件或页面片段，先把其中的个人信息换成虚构内容。

### 诊断日志

问题能复现，但诊断信息里看不出原因时，再附日志：

1. 在「设置 → 诊断与维护」开启「写入诊断日志」，「日志级别」选 debug。
2. 重新操作一遍，让问题出现。
3. 点「导出文件」。Android 点「查看日志」后复制。
4. 把「日志级别」改回 info。

### 个人信息

issue 是公开的。提交前检查文字、截图、日志与附件，去掉姓名、学号、账号、密码、Cookie、密钥，以及带令牌的地址。不要上传备份文件，里面有完整的课表与日程。

## 提交代码

1. 较大的改动先开 issue 说明方案，确认后再动手。错别字和小修复可以直接开 PR。
2. Fork 仓库，取消勾选只复制默认分支的选项，再从 `dev` 建分支。`main` 只用于发布，不直接提交。
3. 按[开发环境](docs/development/setup.md)安装依赖并启动。只改界面或业务逻辑时，有 Node 与 pnpm 就够了。
4. 修改代码，并满足[改动要求](#改动要求)。
5. 运行[提交前检查](docs/development/testing.md#提交前)。
6. 向 `dev` 开 PR，按模板写明改了什么、如何验证。界面改动附前后截图。

CI 全部通过后由维护者审阅。按审阅意见修改时，在原分支上继续提交，不用重开 PR。

提交 PR 即同意以 [Apache-2.0](LICENSE) 授权，并确认内容不侵犯第三方权利。

## 提交

- 格式为 `type(scope): 中文短句`，`type` 可用 `feat`、`fix`、`chore`、`docs`、`refactor`、`test`。
- 一次提交只做一件事。
- 提交信息与 PR 中不放链接，相关 issue 只写编号，如 `#12`。截图直接上传到 PR。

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
| 界面文案与文档 | 遵循[写作规范](docs/development/writing.md)与[界面用语](docs/development/ui-terms.md) |
| 原生接口或局域网协议 | 同步更新[Android 插件契约](apps/mobile/docs/plugins.contract.md)或[局域网同步契约](apps/mobile/docs/lan-sync.contract.md) |

发布由维护者执行，见[发布流程](docs/release/process.md)。
