const prefix = 'kimi.work.preset-state.v1:';
export function readPresetStorage(id: string): Record<string, string> {
  const raw = localStorage.getItem(prefix + id);
  if (raw === null) return {};
  const data: unknown = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || Object.values(data).some(value => typeof value !== 'string')) throw new Error('小组件存储格式无效');
  return data as Record<string, string>;
}
export function writePresetStorage(id: string, key: string, value: string | null): void {
  if (key.length > 200 || !key || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('无效的存储键');
  if (value !== null && value.length > 200000) throw new Error('小组件数据超过保存上限');
  const data = readPresetStorage(id);
  if (value === null) delete data[key];
  else data[key] = value;
  localStorage.setItem(prefix + id, JSON.stringify(data));
}
