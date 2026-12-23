import type { PlaybookDefinition, PlaybookStage } from './schema.ts';

/**
 * 受限 YAML v1 解析：只接受顶层标量、stages 列表与 flow/block map。
 * 不支持 alias/tag/merge key/锚点/多文档；未知键由 schema 校验拒绝。
 */
export class YamlError extends Error {
  readonly code = 'INVALID_YAML';

  constructor(message: string) {
    super(message);
    this.name = 'YamlError';
  }
}

function scalar(value: string): unknown {
  const text = value.trim();
  if (text === '') return '';
  if (text.startsWith('{') || text.startsWith('[')) return flow(text);
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) return text.slice(1, -1);
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null' || text === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/u.test(text)) return Number(text);
  return text;
}

function splitFlow(body: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote = '';
  for (const character of body) {
    if (quote !== '') {
      current += character;
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'") { quote = character; current += character; continue; }
    if (character === ',') { parts.push(current); current = ''; continue; }
    current += character;
  }
  if (quote !== '') throw new YamlError('unterminated quote');
  if (current.trim().length > 0) parts.push(current);
  return parts.map((part) => part.trim());
}

function flow(text: string): unknown {
  if (text.startsWith('[') && text.endsWith(']')) return splitFlow(text.slice(1, -1)).map((part) => scalar(part));
  if (text.startsWith('{') && text.endsWith('}')) {
    const record: Record<string, unknown> = {};
    for (const part of splitFlow(text.slice(1, -1))) {
      const index = part.indexOf(':');
      if (index < 0) throw new YamlError(`invalid flow map entry: ${part}`);
      const key = part.slice(0, index).trim();
      if (key.length === 0 || key === '<<') throw new YamlError(`invalid flow key: ${key}`);
      if (key in record) throw new YamlError(`duplicate key: ${key}`);
      record[key] = scalar(part.slice(index + 1));
    }
    return record;
  }
  return scalar(text);
}

export function parsePlaybookYaml(source: string): PlaybookDefinition {
  if (source.includes('\t')) throw new YamlError('tabs are not allowed');
  if (/^\s*(?:---|\.\.\.)\s*$/mu.test(source)) throw new YamlError('multi-document YAML is not supported');
  if (/(?:^|\s)[&*][A-Za-z0-9_-]+/u.test(source)) throw new YamlError('anchors and aliases are not supported');
  if (/^\s*<</mu.test(source)) throw new YamlError('merge keys are not supported');
  if (/(?:^|\s)(?:!!|!<|![A-Za-z])/mu.test(source)) throw new YamlError('YAML tags are not supported');
  const lines = source.split('\n').map((line) => line.replace(/\s+#.*$/u, '').replace(/\r$/u, '')).filter((line) => line.trim().length > 0 && !line.trim().startsWith('#'));
  const root: Record<string, unknown> = {};
  let inStages = false;
  const stages: Array<Record<string, unknown>> = [];
  let current: Record<string, unknown> | undefined;
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    const text = line.trim();
    if (indent === 0) {
      const index = text.indexOf(':');
      if (index < 0) throw new YamlError(`invalid top-level line: ${text}`);
      const key = text.slice(0, index).trim();
      const value = text.slice(index + 1).trim();
      if (key in root) throw new YamlError(`duplicate key: ${key}`);
      if (key === 'stages') {
        if (value !== '') throw new YamlError('stages must be a block list');
        inStages = true;
        continue;
      }
      if (inStages) throw new YamlError('stage list cannot be followed by top-level keys');
      root[key] = scalar(value);
      continue;
    }
    if (!inStages) throw new YamlError(`unexpected indentation: ${text}`);
    if (text.startsWith('- ')) {
      const rest = text.slice(2).trim();
      current = {};
      stages.push(current);
      if (rest.startsWith('{')) {
        Object.assign(current, flow(rest) as Record<string, unknown>);
        continue;
      }
      const index = rest.indexOf(':');
      if (index < 0) throw new YamlError(`invalid stage entry: ${rest}`);
      current[rest.slice(0, index).trim()] = scalar(rest.slice(index + 1));
      continue;
    }
    if (current === undefined) throw new YamlError('stage property without a stage');
    const index = text.indexOf(':');
    if (index < 0) throw new YamlError(`invalid stage property: ${text}`);
    const key = text.slice(0, index).trim();
    if (key in current) throw new YamlError(`duplicate stage key: ${key}`);
    current[key] = scalar(text.slice(index + 1));
  }
  if (inStages) root.stages = stages as unknown as PlaybookStage[];
  return root as unknown as PlaybookDefinition;
}
