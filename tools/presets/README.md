# 预设同步

说明如何把 `dawn-tick-presets` 仓库的快照同步为应用内置的预设。内置预设供离线使用，也在在线更新失败时兜底。

快照的格式、哈希与版本规则见预设仓库的[快照与版本](https://github.com/muyangplus/dawn-tick-presets/blob/main/docs/snapshot.md)。

## 文件

都在 `packages/core/src/config/`：

| 文件 | 内容 | 维护方式 |
|---|---|---|
| `builtin-preset-snapshot.json` | 预设快照原文，内置放假安排直接从这里读取 | 脚本写入，不手改 |
| `preset-version.json` | 内置预设的版本 | 脚本写入，不手改 |
| `timetables.json` | 内置作息 | 手动与预设仓库保持一致 |
| `systems.json` | 内置教务系统，数组顺序是识别优先级 | 手动与预设仓库保持一致 |

## 同步步骤

1. 在预设仓库修改内容、升版本，并运行 `npm run snapshot`。
2. 把同样的改动写进主仓库的 `timetables.json` 与 `systems.json`。
3. 运行同步脚本：

   ```bash
   node tools/presets/sync-snapshot.mjs --from <预设仓库目录>
   ```

4. 更新 `packages/core/test/fixtures/` 中来自预设仓库的基准文件。
5. 运行 `pnpm -C packages/core test` 与 `pnpm -C apps/web test`。

## 每年更新放假安排

国务院办公厅公布下一年安排后，在预设仓库新增 `presets/holidays/<年份>.json` 并发布，已安装的应用随预设更新获得。再按上面的步骤同步内置快照，供离线使用。

## 参数

| 参数 | 作用 |
|---|---|
| `--from <目录>` | 预设仓库位置，必填 |
| `--version <版本>` | 指定快照版本，默认取预设仓库的 `version.json` |
| `--check` | 只比较，不写文件 |
| `--out <目录>` | 写到其他目录，用于试运行与测试 |

- 内容相同时不改动文件。
- 写入前完成全部校验。快照缺失、哈希不符或内容与内置配置对不上时，退出码非 0，不写任何文件。

## 校验

`verifyBuiltinPresetSnapshot()` 在测试中检查：

- 快照哈希正确；
- 快照与 `timetables.json`、`systems.json` 的 id 集合一致；
- `sources` 与 `index` 中的路径格式正确。

它不比较正文，所以 `timetables.json` 与 `systems.json` 的内容差异要靠测试基准发现。

哈希算法只在 `packages/core/src/config/preset-hash.ts` 实现，应用与同步脚本都使用它。该文件要在浏览器中运行，不能使用 `node:crypto`。

编写测试时，会写文件的用例必须用 `--out` 指向临时目录，不能改动真实的内置配置。
