# 常见改动

按改动类型列出需要同步修改的位置。模块职责见[架构](../design/architecture.md)。

## 新增设置项

1. 在 `packages/core/src/settings.ts` 的 `AppSettings`、`DEFAULT_SETTINGS` 与 `FIELDS` 中声明键、默认值、解析与校验。
2. 只对本机有意义的，加入 `DEVICE_LOCAL_KEYS`，不进备份与同步。不应带到另一台设备的服务地址，加入 `LAN_EXCLUDED_KEYS`。
3. 在 `apps/web/src/copy/` 写文案，在对应设置分组加控件。
4. 在 `apps/web/src/screens/settings-search.ts` 加入名称，让设置搜索能找到它。
5. 允许助手修改的，在 `apps/web/src/assistant/actions-app.ts` 的 `SETTING_SPECS` 登记；不允许的加入 `AI_LOCKED_SETTINGS`。

设置放进已有分组。确需新增分组时，在 `apps/web/src/screens/settings-groups.ts` 登记。

## 新增 `app_meta` 键

不属于设置的本机状态才单独建键。

1. 在 `apps/web/src/lib/meta-keys.ts` 声明常量，并加入 `APP_META_KEYS`。
2. 用 `apps/web/src/lib/meta.ts` 的函数读写。
3. 更新 `apps/web/test/meta.test.ts`。

这些键默认不进备份。已有的键不改名。

## 新增 Rust 命令

1. 在 `apps/desktop/src-tauri/src/` 的对应模块实现，并加入 `lib.rs` 的 `generate_handler!`。
2. 在 `apps/web/src/lib/native.ts` 的 `NATIVE_COMMANDS` 登记并封装调用。
3. 返回给用户看的错误写进 `copy.rs`。
4. 为纯逻辑补 `cargo test`。

## 新增 Android 插件方法

1. 在 `apps/web/src/lib/plugins.ts` 的接口与 `PLUGIN_METHODS` 登记。
2. 在 Kotlin 或 Java 侧用 `@PluginMethod` 实现，方法名与字段名逐字一致。
3. 更新 [Android 插件契约](../../apps/mobile/docs/plugins.contract.md)。
4. 新插件还要加入 `PLUGIN_NAMES`，并在 `MainActivity.java` 注册。

旧安装包没有新方法，界面层要处理调用失败。

## 新增助手动作

1. 用 `defineAction` 定义。只依赖存储的放在 `packages/core/src/ai/`，依赖界面或平台的放在 `apps/web/src/assistant/`。
2. 选对[风险级别](../design/ai.md#助手动作)。会覆盖或删除大量数据的用 `danger`。
3. `parse` 校验全部参数，`preview` 写明将要发生的变化。
4. 加入所在文件导出的动作数组。`apps/web/src/assistant/panel-model.ts` 汇总全部动作。

## 新增平台或渠道差异

- 平台能力在 `apps/web/src/lib/capabilities.ts` 判断，界面只调用判断函数。
- 按渠道显示的功能登记在 `apps/web/src/channel.ts` 的 `FEATURES`，并更新冒烟检查。
- 同步更新[功能行为](../product/features.md)里的差异表。

## 新增耗时操作

用 `apps/web/src/lib/action.ts` 的 `useAction` 执行，它负责等待蒙版、防止重复点击与失败提示。只读操作可设为能中断，写入操作不能。

## 新增帮助条目

在 `apps/web/src/copy/help.ts` 添加。每条要有标题、一句话说明、至少两个关键词与两步操作，跳转目标必须是存在的设置分组，由 `apps/web/test/help-content.test.ts` 检查。

## 修改数据库结构

见[新增迁移](../design/data-model.md#新增迁移)。
