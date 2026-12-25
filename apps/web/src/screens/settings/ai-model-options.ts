/** 一次最多列几项：有的服务返回几百个，其余靠输入筛选 */
export const MODEL_OPTION_LIMIT = 100;

export interface ModelOptions {
  items: string[];
  /** 符合条件但没列出的数量 */
  hidden: number;
}

/**
 * 模型候选。刚展开时列出全部，当前模型排最前；开始输入后按输入筛选，
 * 输入的名称排最前，列表里没有的模型也能直接用。
 */
export function modelOptions(models: readonly string[], value: string, filtering: boolean): ModelOptions {
  const text = value.trim();
  const query = filtering ? text.toLowerCase() : '';
  const matched = models.filter((model) => model !== text && model.toLowerCase().includes(query));
  const first = text !== '' ? [text] : [];
  const items = [...first, ...matched.slice(0, MODEL_OPTION_LIMIT - first.length)];
  return { items, hidden: first.length + matched.length - items.length };
}
