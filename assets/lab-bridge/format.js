/* Shared human-readable summaries for proposed experiment parameters. */
const ARG_LABELS = {
  kind: '示例类型', id: '元件 ID', closed: '开关', seconds: '推进秒数',
  r1: 'R1', r2: 'R2', emf: '电动势', params: '元件参数', state: '元件状态',
  document: '结构化文档', reactionId: '反应路线', routeId: '合成路线',
  element: '元素', mode: '显示模式', orbital: '亚层轨道', model: '目标模型',
};
const ENUM_LABELS = {
  series: '串联电阻', parallel: '并联电阻', short: '受保护短路故障',
  true: '闭合/开启', false: '断开/关闭',
};

function humanValue(name, value, definition = {}) {
  if (value == null) return '未提供';
  if (definition.enumLabels?.[value] !== undefined) return definition.enumLabels[value];
  if (ENUM_LABELS[value] && definition.enum?.includes(value)) return ENUM_LABELS[value];
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return `${value.length} 项`;
  if (value.moleculeId) return `结构 ${value.moleculeId}`;
  if (Array.isArray(value.components) && Array.isArray(value.nodes)) {
    return `网表 ${value.components.length} 元件 / ${value.nodes.length} 节点`;
  }
  if (value.routeId) return `路线 ${value.routeId}`;
  const keys = Object.keys(value);
  return keys.length
    ? `${keys.length} 个字段（${keys.slice(0, 3).join('、')}${keys.length > 3 ? '…' : ''}）`
    : '空对象';
}

export function formatLabParams(params, capability = {}, options = {}) {
  const entries = Object.entries(params || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '');
  const limit = options.limit ?? 5;
  const text = entries.slice(0, limit).map(([name, value]) => {
    const definition = capability.parameters?.[name] || capability.properties?.[name] || {};
    const unit = definition.unit && definition.unit !== 'dimensionless' ? ` ${definition.unit}` : '';
    return `${definition.label || ARG_LABELS[name] || name}=${humanValue(name, value, definition)}${unit}`;
  }).join('；');
  const remaining = entries.length - Math.min(entries.length, limit);
  return `${text || '使用当前实验参数'}${remaining > 0 ? `；另 ${remaining} 项高级参数` : ''}`;
}

export function actionCapability(action, experiments = window.__EXPERIMENTS__ || []) {
  const item = experiments.find((entry) => entry.id === action?.experiment_id);
  const capabilities = item?.capabilities?.length ? item.capabilities : [item?.capability].filter(Boolean);
  const capability = capabilities.find((entry) => (entry.variantId || '') === (action?.variant_id || '')) || {};
  if (action?.semantic_action) {
    const args = capability.semanticActions?.[action.semantic_action]?.argsSchema || {};
    return { parameters: args.properties || {} };
  }
  return capability;
}
