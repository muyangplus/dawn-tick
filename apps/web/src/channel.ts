import { appShellCopy } from './copy/app-shell.ts';
export type Channel = 'dev' | 'beta' | 'release';

declare const __DT_CHANNEL__: string | undefined;

function injectedChannel(): string {
  return typeof __DT_CHANNEL__ === 'string' ? __DT_CHANNEL__ : 'dev';
}

export const CHANNEL: Channel = (() => {
  const raw = injectedChannel();
  return raw === 'beta' || raw === 'release' ? raw : 'dev';
})();

export const CHANNEL_LABEL: Record<Channel, string> = appShellCopy.channel;

/** 渠道独占功能：未列出的渠道隐藏对应入口。 */
export const FEATURES = {
  /** 日志导出与诊断信息 */
  diagnostics: ['dev', 'beta'],
  /** AI 识别课表、生成日程与设置 → AI */
  ai: ['dev', 'beta', 'release'],
  /** AI 助手接入外部服务（MCP） */
  mcp: ['dev', 'beta'],
  /** 外部 AI 通过 MCP 访问晓刻 */
  mcpAccess: ['dev', 'beta'],
} as const satisfies Record<string, readonly Channel[]>;

export type FeatureId = keyof typeof FEATURES;

export function featureVisible(id: FeatureId, channel: Channel = CHANNEL): boolean {
  return (FEATURES[id] as readonly Channel[]).includes(channel);
}

export function appVersion(): string {
  return typeof __DT_VERSION__ === 'string' ? __DT_VERSION__ : '0.0.0';
}
