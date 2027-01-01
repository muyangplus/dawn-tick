# 晓刻文档

中文 · [English](en/README.md)

按读者的目的查找文档。界面操作说明在应用内的帮助页。

## 产品

| 文档 | 内容 |
|---|---|
| [功能行为](product/features.md) | 功能文档一览，平台与渠道的差异 |
| [课表](product/timetable.md) | 学期、周视图与日视图、调课停课、假期 |
| [日程](product/schedule.md) | 作业、考试、实验与日程，月历与订阅日历 |
| [导入](product/import.md) | 课表与考试安排的来源和识别规则 |
| [AI](product/assistant.md) | 识别、生成、助手、外部服务与外部 AI 访问 |
| [提醒](product/reminders.md) | 提前提醒、每晚预告、上课静音与勿扰 |
| [应用与界面](product/app.md) | 搜索、快捷键、桌面组件、外观、数据与更新 |
| [范围与决策](product/scope.md) | 做什么、不做什么，已定的口径与术语 |

## 设计

| 文档 | 内容 |
|---|---|
| [架构](design/architecture.md) | 代码分层、模块职责，改动该放在哪里 |
| [数据模型](design/data-model.md) | 数据表、时间口径与数据库迁移 |
| [存储与同步](design/storage-and-sync.md) | 数据目录、日志、备份、导入导出、WebDAV 与凭据 |
| [提醒调度](design/reminders.md) | 提醒的计算、投递与动作 |
| [AI 与助手](design/ai.md) | 草稿校验、助手动作与 MCP |
| [原生层](design/native.md) | Windows 与 Android 工程的模块、启动顺序与安全边界 |
| [学校适配信息约定](design/adapt.contract.md) | 自愿上传的内容、换成编号的规则与接口 |
| [界面设计](design/ui.md) | 设计令牌、配色、布局、动效与组件 |

## 开发

| 文档 | 内容 |
|---|---|
| [开发环境](development/setup.md) | 搭建环境、启动与打包 |
| [常见改动](development/recipes.md) | 新增设置项、原生接口、助手动作等的步骤 |
| [测试与检查](development/testing.md) | 有哪些检查，提交前运行什么 |
| [写作规范](development/writing.md) | 界面文案、日志、注释与文档的写法 |
| [界面用语](development/ui-terms.md) | 界面上的叫法、动词、句式与标点 |

## 发布

| 文档 | 内容 |
|---|---|
| [发布流程](release/process.md) | 渠道、版本号、发版步骤与密钥 |
| [分发与更新](release/distribution.md) | 产物、更新来源与应用更新 |
| [截图](images/README.md) | 首页、文档与官网使用的应用截图 |

## 契约与工具文档

这些文档放在对应代码旁边：

| 文档 | 内容 |
|---|---|
| [局域网同步契约](../apps/mobile/docs/lan-sync.contract.md) | Windows、Android 与界面层共用的协议 |
| [Android 插件契约](../apps/mobile/docs/plugins.contract.md) | 界面层与 Android 原生插件的方法和字段 |
| [预设同步](../tools/presets/README.md) | 把预设仓库的快照同步为内置预设 |
| [学校目录](../tools/schools/README.md) | 生成内置的高校检索数据 |

## 仓库级文档

| 文档 | 内容 |
|---|---|
| [贡献指南](../CONTRIBUTING.md) | 反馈问题、提出建议与提交代码 |
| [安全策略](../SECURITY.md) | 漏洞报告方式与数据处理 |
| [变更日志](../CHANGELOG.md) | 各版本的变化，也是发布说明的来源 |
| [待办](../TODO.md) | 待验收与未完成的事 |
| [第三方许可证](../THIRD-PARTY-LICENSES.md) | 依赖清单与许可证全文，由脚本生成 |
