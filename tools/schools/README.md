# 学校目录

说明如何生成 `packages/core/src/schools/directory.json`。它收录全国高校的名称、地区、类型与拼音，供应用离线搜索学校。

| 文件 | 作用 |
|---|---|
| `import-directory.mjs` | 从数据源生成目录，没有第三方依赖 |
| `pinyin-table.json` | 汉字拼音表 |
| `gen-pinyin-table.py` | 重新生成拼音表，需要 Python 与 `pypinyin` |

## 更新步骤

1. 把数据源放到 `out-local/colleage/`。该目录不提交。
2. 运行生成脚本：

   ```bash
   node tools/schools/import-directory.mjs
   ```

3. 查看输出的摘要。提示有「拼音表未覆盖的汉字」时，运行 `python tools/schools/gen-pinyin-table.py` 后重新生成。
4. 运行 `pnpm -C packages/core test`。
5. 提交 `directory.json`，如拼音表有变化则一并提交。

| 参数 | 作用 |
|---|---|
| `--source <目录>` | 指定数据源位置 |
| `--out <文件>` | 指定输出位置 |
| `--check` | 只比较，与现有文件不一致时退出码为 1 |

输入相同时输出逐字节相同；没有变化时不改动文件。

## 数据源

| 文件 | 用途 |
|---|---|
| `大学目录.json` | 校名列表 |
| `大学详情/<校名>.json` | 标签，以及简介中的简称 |
| `各行政区大学列表/<省>.json` | 学校代码、省市、办学层次与性质 |

同目录的 xls 名单不参与生成，只供人工核对。

不导入校徽、图片、简介全文与院士数等统计：前两项是外链，容易失效；后两项体积大或口径不一。

## 字段

| 字段 | 含义 |
|---|---|
| `id` | 教育部学校代码；没有代码的学校使用 `x-<拼音>` |
| `name` | 校名全称 |
| `shortName` | 简介中写明的简称 |
| `province`、`city` | 省级与地级行政区 |
| `tags` | 办学层次、性质与标签 |
| `category` | 门类，如理工、师范 |
| `pinyin`、`initials`、`shortPinyin` | 校名全拼、首字母与简称全拼 |
| `system` | 教务系统，数据源没有这项信息，一律为空 |

教务入口另在 `packages/core/src/import/schools.ts` 的 `MANUAL_SCHOOLS` 中维护。搜索与筛选规则见 `packages/core/src/schools/index.ts`。

## 已知限制

脚本会处理以下情况，并在摘要中列出：

- 部分详情文件的内容属于其他学校。简介与校名对不上时，整份详情不采用。
- 部分详情文件为空，对应学校没有标签。
- 个别学校改名或分校区，与官方名单不一致，由脚本的 `NAME_ALIASES` 补充省市。
- 港澳台学校没有学校代码和层次标签。
- 多音字按默认读音注音，个别简称的拼音可能与习惯读法不同。
- 简称含拼音表未覆盖的汉字时，不生成 `shortPinyin`。
- 不同学校的简称可能同音，搜索时按匹配程度与办学层次排序。
