"""校验 GitHub Actions 工作流语法与必需的触发条件。

缺少 PyYAML 时跳过（退出码 0），不阻断验证流程。
"""
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover - 取决于本地环境
    print('PyYAML 未安装，跳过工作流校验')
    sys.exit(0)

REQUIRED_TRIGGERS = {
    'ci.yml': {'push', 'pull_request', 'workflow_dispatch'},
    'publish.yml': {'push', 'schedule', 'workflow_dispatch'},
    'push-site.yml': {'workflow_dispatch'},
}
REQUIRED_JOBS = {
    'ci.yml': {'node', 'schema', 'rust', 'rust-linux', 'android', 'timezones'},
    'publish.yml': {'plan', 'gate', 'windows', 'android', 'web', 'publish'},
    'push-site.yml': {'push'},
}
# 发布说明的比较基准：滚动标签会移动，不能进已发版正文；
# Full Changelog 由脚本手动拼进正文，所以不再要求 --notes-start-tag（两者同时传会互相覆盖）
PUBLISH_NOTES_REQUIRED = ['*-latest) PREV=""']
# 用 CHANGELOG 段落作正文时要自己补 Full Changelog 比较链接（--notes-file 不会自动生成）
PUBLISH_FULL_CHANGELOG_REQUIRED = ['**Full Changelog**: https://github.com/%s/compare/%s...%s', 'BODY_FILE']
# 标签已存在时不传 --target：附注标签对象不是有效目标
PUBLISH_TARGET_REQUIRED = ['TAG_EXISTS=false', 'args+=(--target "$TARGET")']
# 构建来源只解析一次：各任务检出同一提交，发布目标也用它
PUBLISH_BUILD_SHA_REQUIRED = ['ref: ${{ needs.plan.outputs.buildSha }}', 'TARGET="${BUILD_SHA:?BUILD_SHA 未设置}"']
PUBLISH_BUILD_SHA_FORBIDDEN = ['ref: ${{ needs.plan.outputs.buildRef }}']
# 滚动渠道原地更新：先删整个发布会留下一段没有可下载包的空窗
PUBLISH_ROLLING_FORBIDDEN = ['gh release delete "$TAG"']
# 独立 assets 仓库同步：产物推 GitHub 上的 dawn-tick-assets（按渠道分支 force-push），
# Gitee 侧从 GitHub 镜像；CI 不再直连 Gitee API（实测超时），旧 Gitee 脚本只留手动兜底
PUBLISH_ASSETS_REQUIRED = ['tools/release/publish-assets.mjs', 'ASSETS_TOKEN', 'ASSETS_REPO']
PUBLISH_ASSETS_FORBIDDEN = ['GITEE_TOKEN', 'tools/release/publish-gitee.mjs']
# 官网：只推测试版与正式版，后台网址只能来自 Secrets
PUSH_SITE_REQUIRED = [
    'python3 tools/release/push-site.py --to "$DOWNLOADS_URL"',
    'DOWNLOADS_URL: ${{ secrets.DOWNLOADS_URL }}',
    'DOWNLOADS_TOKEN: ${{ secrets.DOWNLOADS_TOKEN }}',
]
PUBLISH_SITE_REQUIRED = [*PUSH_SITE_REQUIRED, "if: env.CHANNEL != 'dev'"]
# 便携包说明：数据在程序所在目录，不是 %LOCALAPPDATA%
PUBLISH_PORTABLE_README_REQUIRED = ['数据与日志都在本目录']
PUBLISH_PORTABLE_README_FORBIDDEN = ['数据与日志目录：%LOCALAPPDATA%']
# 更新清单：发布产物必须带 version.json v2（渠道 / 版本 / 标签 / 提交 / 发布说明 + files / checksums），
# GitHub Release 与 assets 仓库共用同一份
PUBLISH_VERSION_JSON_REQUIRED = [
    'node tools/release/version-json.mjs',
    '--channel="$CHANNEL"',
    '--version="$MANIFEST_VERSION"',
    '--tag="$TAG"',
    '--commit="$BUILD_SHA"',
    '--out=out',
    # 客户端经镜像取清单时要验签
    'node tools/release/sign-manifest.mjs --out=out',
    'UPDATE_SIGNING_KEY: ${{ secrets.UPDATE_SIGNING_KEY }}',
    # 校验清单覆盖全部产物（含 version.json）：`sha256sum * > SHA256SUMS.txt`
    'SHA256SUMS.txt',
]


# 产物名前缀只由 plan.mjs 计算（-beta.N 标签带序号），工作流不自己拼
PUBLISH_ARTIFACT_NAME_REQUIRED = [
    'artifactPrefix: ${{ steps.compute.outputs.artifactPrefix }}',
    'SUFFIX="${ARTIFACT_PREFIX:?',
]


# 第三方 action 一律固定到提交号，行尾注明对应版本；标签可以被上游改指向别的提交
PINNED_ACTION = re.compile(r'uses:\s+[\w./-]+@[0-9a-f]{40}\s+#\s+\S+')


def check_pinned_actions(name: str, text: str) -> list:
    return [
        f'{name}:{number} action 没有固定到提交号: {line.strip()}'
        for number, line in enumerate(text.splitlines(), 1)
        if re.match(r'\s*(-\s+)?uses:\s', line) and 'uses: ./' not in line and not PINNED_ACTION.search(line)
    ]


def check_publish_notes(text: str) -> list:
    problems = [f'publish.yml 缺少发布说明比较基准的约束: {item}' for item in PUBLISH_NOTES_REQUIRED if item not in text]
    problems += [f'publish.yml 缺少 Full Changelog 链接: {item}' for item in PUBLISH_FULL_CHANGELOG_REQUIRED if item not in text]
    problems += [f'publish.yml 缺少发布目标的约束: {item}' for item in PUBLISH_TARGET_REQUIRED if item not in text]
    problems += [f'publish.yml 缺少构建提交的约束: {item}' for item in PUBLISH_BUILD_SHA_REQUIRED if item not in text]
    problems += [f'publish.yml 仍按分支名检出（应检出 plan 解析的提交）: {item}' for item in PUBLISH_BUILD_SHA_FORBIDDEN if item in text]
    problems += [f'publish.yml 滚动发布不应先删除: {item}' for item in PUBLISH_ROLLING_FORBIDDEN if item in text]
    problems += [f'publish.yml 便携包说明缺少: {item}' for item in PUBLISH_PORTABLE_README_REQUIRED if item not in text]
    problems += [f'publish.yml 便携包说明写错数据目录: {item}' for item in PUBLISH_PORTABLE_README_FORBIDDEN if item in text]
    problems += [f'publish.yml 产物名没有取自 plan 的前缀: {item}' for item in PUBLISH_ARTIFACT_NAME_REQUIRED if item not in text]
    problems += [f'publish.yml 缺少更新兜底清单的约束: {item}' for item in PUBLISH_VERSION_JSON_REQUIRED if item not in text]
    problems += [f'publish.yml 缺少 assets 仓库同步的约束: {item}' for item in PUBLISH_ASSETS_REQUIRED if item not in text]
    problems += [f'publish.yml 缺少推到官网的约束: {item}' for item in PUBLISH_SITE_REQUIRED if item not in text]
    problems += [f'publish.yml 仍在 CI 里直连 Gitee（已改为 assets 仓库 + Gitee 镜像）: {item}' for item in PUBLISH_ASSETS_FORBIDDEN if item in text]
    return problems


def main() -> int:
    failures = []
    for name, expected_triggers in REQUIRED_TRIGGERS.items():
        path = Path('.github/workflows') / name
        if not path.exists():
            failures.append(f'{name} 不存在')
            continue
        text = path.read_text(encoding='utf-8')
        try:
            data = yaml.safe_load(text)
        except yaml.YAMLError as error:
            failures.append(f'{name} 语法错误: {error}')
            continue

        failures.extend(check_pinned_actions(name, text))

        triggers = data.get(True) or data.get('on') or {}
        trigger_names = set(triggers if isinstance(triggers, list) else triggers.keys())
        missing = expected_triggers - trigger_names
        if missing:
            failures.append(f'{name} 缺少触发: {sorted(missing)}')

        jobs = set((data.get('jobs') or {}).keys())
        missing_jobs = REQUIRED_JOBS[name] - jobs
        if missing_jobs:
            failures.append(f'{name} 缺少任务: {sorted(missing_jobs)}')

        if name == 'push-site.yml':
            failures.extend(f'push-site.yml 缺少推到官网的约束: {item}' for item in PUSH_SITE_REQUIRED if item not in text)

        if name == 'publish.yml':
            # dev 分支推送即自动滚动发布：缺了这条，dev-latest 只能靠手动/定时
            push_cfg = triggers.get('push') if isinstance(triggers, dict) else None
            branches = (push_cfg or {}).get('branches') or []
            if 'dev' not in branches and 'dev' not in [str(b) for b in branches]:
                failures.append('publish.yml 缺少 push.branches: dev（dev 推送应自动滚动发布）')
            # 发布逻辑拆到 tools/release/publish.sh 后，约束在脚本里也要成立：两份文本合起来检查
            script = Path('tools/release/publish.sh')
            combined = text + (script.read_text(encoding='utf-8') if script.exists() else '')
            if not script.exists():
                failures.append('tools/release/publish.sh 不存在')
            failures.extend(check_publish_notes(combined))

    if failures:
        for failure in failures:
            print(failure)
        return 1
    print(f'工作流语法与触发正常（{len(REQUIRED_TRIGGERS)} 个）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
