import { aiCopy } from '../copy/settings-ai.ts';

export interface AiProvider {
  id: string;
  label: string;
  baseUrl: string;
  /** 本机服务不需要密钥 */
  needsKey: boolean;
}

/** 常见的 OpenAI 兼容服务；选中后只填接口地址，不另存一项设置。 */
export const AI_PROVIDERS: readonly AiProvider[] = [
  { id: 'deepseek', label: aiCopy.providers.deepseek, baseUrl: 'https://api.deepseek.com', needsKey: true },
  { id: 'dashscope', label: aiCopy.providers.dashscope, baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', needsKey: true },
  { id: 'moonshot', label: aiCopy.providers.moonshot, baseUrl: 'https://api.moonshot.cn/v1', needsKey: true },
  { id: 'zhipu', label: aiCopy.providers.zhipu, baseUrl: 'https://open.bigmodel.cn/api/paas/v4', needsKey: true },
  { id: 'siliconflow', label: aiCopy.providers.siliconflow, baseUrl: 'https://api.siliconflow.cn/v1', needsKey: true },
  { id: 'openai', label: aiCopy.providers.openai, baseUrl: 'https://api.openai.com/v1', needsKey: true },
  { id: 'ollama', label: aiCopy.providers.ollama, baseUrl: 'http://localhost:11434/v1', needsKey: false },
  { id: 'lmstudio', label: aiCopy.providers.lmstudio, baseUrl: 'http://localhost:1234/v1', needsKey: false },
];

/** 地址的来源（协议 + 域名 + 端口）；不是 http(s) 地址时为空串。 */
export function originOf(baseUrl: string): string {
  try {
    const url = new URL(baseUrl.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : '';
  } catch {
    return '';
  }
}

/** 按地址认出服务商；没有对应的是自定义，返回 null。 */
export function providerOf(baseUrl: string): AiProvider | null {
  const origin = originOf(baseUrl);
  return origin === '' ? null : (AI_PROVIDERS.find((provider) => originOf(provider.baseUrl) === origin) ?? null);
}
