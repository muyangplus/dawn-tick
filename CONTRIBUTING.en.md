# Contributing

[中文](CONTRIBUTING.md) · English

How to report problems, suggest features and submit code. To set up your environment, see [Development setup](docs/development/setup.md); for how the code is organized, see [Architecture](docs/design/architecture.md). Both are in Chinese, as are all design, development and release documents linked below.

## Where to go

| Situation | Where |
|---|---|
| Something fails, displays wrongly or crashes | [Bug report](https://github.com/muyangplus/dawn-tick/issues/new?template=bug.yml); see [Reporting a problem](#reporting-a-problem) |
| A new feature or an improvement | [Feature request](https://github.com/muyangplus/dawn-tick/issues/new?template=feature.yml); read [Scope and decisions](docs/en/product/scope.md) first |
| A school is missing, or its period times, academic system or page parser is wrong | The presets repository, [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets/issues/new/choose) |
| A security vulnerability | Do not report it publicly; follow the [security policy](SECURITY.en.md) |
| Changing code or documents | [Submitting code](#submitting-code) |

## Reporting a problem

The issue forms are in Chinese. You can fill them in in English.

1. Update to the latest version and check that the problem is still there.
2. Search the [issues](https://github.com/muyangplus/dawn-tick/issues?q=is%3Aissue). If the problem is already reported, add your platform, version and steps there.
3. In the app, go to 「设置 → 关于」 (Settings → About) and choose 「复制诊断信息」 (Copy diagnostic information). Then choose 「反馈问题」 (Report a problem), pick 「问题反馈」 (Bug report) and paste. If the app does not open, give the app version and the system version.
4. Fill in the steps to reproduce, the actual result and the expected result. Report one problem per issue.

### Steps to reproduce

Start from the page you opened, write one action per step, and say whether it happens every time or only sometimes.

| Instead of | Write |
|---|---|
| Import is broken | 1. Import an Excel file in 「课表」 (Timetable); 2. The preview shows 8 courses; 3. Only 7 are saved, every time |
| Reminders are late | With a 10-minute reminder set, the 08:00 class was announced at 07:58, twice in three days |

For import errors, attach a file or page fragment that reproduces the problem, with personal information replaced by made-up content.

### Diagnostic logs

Attach logs when the problem can be reproduced but the diagnostic information does not show the cause:

1. In 「设置 → 诊断与维护」 (Settings → Diagnostics and maintenance), turn on 「启用应用诊断日志」 (Enable app diagnostic logs) and set 「日志级别」 (Log level) to debug.
2. Repeat the steps until the problem appears.
3. Choose 「导出文件」 (Export file). On Android, choose 「查看日志」 (View logs) and copy them.
4. Set 「日志级别」 (Log level) back to info.

### Personal information

Issues are public. Before submitting, check the text, screenshots, logs and attachments, and remove names, student numbers, accounts, passwords, cookies, keys and addresses that contain tokens. Do not upload backup files: they contain your full timetable and schedule.

## Submitting code

1. For larger changes, open an issue describing your plan first, and start once it is agreed. Typos and small fixes can go straight to a PR.
2. Fork the repository, clear the option to copy only the default branch, and branch from `dev`. `main` is only for releases; do not commit to it directly.
3. Install dependencies and start the app as described in [Development setup](docs/development/setup.md). Node and pnpm are enough for UI or business logic changes.
4. Make your change and meet the [requirements by type of change](#requirements-by-type-of-change).
5. Run the [pre-commit checks](docs/development/testing.md#提交前).
6. Open a PR against `dev` and follow the template to say what changed and how to verify it. Attach before and after screenshots for UI changes.

The maintainer reviews the PR once all CI checks pass. To address review comments, keep committing to the same branch instead of opening a new PR.

By opening a PR you agree to license your contribution under [Apache-2.0](LICENSE) and confirm that it does not infringe third-party rights.

## Commits

- Use the format `type(scope): 中文短句`, where the summary is a short phrase in Chinese and `type` is one of `feat`, `fix`, `chore`, `docs`, `refactor` or `test`.
- Each commit does one thing.
- Do not put links in commit messages or PRs. Refer to related issues by number only, such as `#12`, and upload screenshots directly to the PR.

## Requirements by type of change

Step-by-step instructions for adding settings, native interfaces, assistant actions and more are in [Common changes](docs/development/recipes.md).

| Change | Requirement |
|---|---|
| New behavior | Has matching tests |
| Public behavior | Update the [relevant documents](docs/en/README.md) and the 「未发布」 (Unreleased) section of `CHANGELOG.md` |
| Time logic | Add cases in `packages/core/test/`; see [Time semantics](docs/design/data-model.md#时间口径) |
| Database schema | Append a new migration and never edit a released one; see [Adding a migration](docs/design/data-model.md#新增迁移) |
| Platform differences | Decide through `apps/web/src/platform-detect.ts` instead of scattering checks through UI code |
| Features shown per channel | Register them in `apps/web/src/channel.ts` and update the smoke test |
| UI copy and documents | Follow the [writing guide](docs/development/writing.md) |
| Native interfaces or the LAN protocol | Also update the [Android plugin contract](apps/mobile/docs/plugins.contract.md) or the [LAN sync contract](apps/mobile/docs/lan-sync.contract.md) |

Releases are made by the maintainer; see [Release process](docs/release/process.md).
