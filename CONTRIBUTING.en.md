# Contributing

[中文](CONTRIBUTING.md) · English

Rules for commits, branches and reviews. To set up your environment, see [Development setup](docs/development/setup.md); for how the code is organized, see [Architecture](docs/design/architecture.md). Both are in Chinese, as are all design, development and release documents linked below.

Submit school period times, academic system settings and page parsers to [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets).

## Workflow

1. For larger changes, open an issue describing your plan first, and start once it is agreed.
2. Branch from `dev` and merge back into `dev` through a PR. `main` is only for releases; do not commit to it directly.
3. Run the [pre-commit checks](docs/development/testing.md#提交前).
4. Open a PR that says what changed and how to verify it.

## Commits

- Use the format `type(scope): 中文短句`, where the summary is a short phrase in Chinese and `type` is one of `feat`, `fix`, `chore`, `docs`, `refactor` or `test`.
- Each commit does one thing.
- Do not put links in commit messages or PRs.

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
