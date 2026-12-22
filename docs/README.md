# 晓刻文档

按目的查找文档。界面操作说明在应用内的帮助页。

| 想了解 | 文档 |
|---|---|
| 某个功能具体怎么工作 | [功能行为](product/features.md) |
| 做什么、不做什么，以及已定的口径 | [范围与决策](product/scope.md) |
| 代码怎么组织，改动该放在哪里 | [架构](design/architecture.md) |
| 数据表、时间口径与数据库迁移 | [数据模型](design/data-model.md) |
| 数据目录、日志、备份、导入导出与 WebDAV | [存储与同步](design/storage-and-sync.md) |
| 设计令牌、配色、布局、动效与组件 | [界面设计](design/ui.md) |
| 搭建环境、启动与打包 | [开发环境](development/setup.md) |
| 有哪些检查，提交前跑什么 | [测试与检查](development/testing.md) |
| 界面文案、日志与文档怎么写 | [写作规范](development/writing.md) |
| 渠道、版本号、发版步骤与密钥 | [发布流程](release/process.md) |
| 产物、下载源与应用更新 | [分发与更新](release/distribution.md) |

## 契约与工具文档

这些文档放在对应代码旁边：

| 文档 | 内容 |
|---|---|
| [局域网同步契约](../apps/mobile/docs/lan-sync.contract.md) | Windows、Android 与界面层共用的协议 |
| [安卓插件契约](../apps/mobile/docs/plugins.contract.md) | 界面层与 Android 原生插件的方法和字段 |
| [预设同步](../tools/presets/README.md) | 把预设仓库的快照同步为内置预设 |
| [学校目录](../tools/schools/README.md) | 生成内置的高校检索数据 |

## 仓库级文档

| 文档 | 内容 |
|---|---|
| [贡献指南](../CONTRIBUTING.md) | 提交、分支与审阅规则 |
| [安全策略](../SECURITY.md) | 漏洞报告方式与数据处理 |
| [变更日志](../CHANGELOG.md) | 各版本的变化，也是发布说明的来源 |
| [待办](../TODO.md) | 待验收与未完成的事 |
| [第三方许可证](../THIRD-PARTY-LICENSES.md) | 依赖清单与许可证全文，由脚本生成 |
