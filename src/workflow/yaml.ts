// v3 严格 YAML 子集解析器：只支持项目 canonical 定义所需语法，拒绝 alias/tag/merge/多文档/重复 key。
export class YamlParseError extends Error {
  readonly code = 'INVALID_YAML';
  constructor(message: string) { super(message); this.name = 'YamlParseError'; }
}

function fail(message: string): never { throw new YamlParseError(message); }

function stripComment(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote !== '') {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/u.test(line[i - 1] ?? ''))) return line.slice(0, i);
  }
  return line;
}

function splitFlow(body: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let quote = '';
  for (const ch of body) {
    if (quote !== '') {
      current += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '{' || ch === '[') depth += 1;
    if (ch === '}' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) { parts.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (quote !== '') fail('unterminated quote');
  if (depth !== 0) fail('unbalanced flow collection');
  if (current.trim().length > 0) parts.push(current.trim());
  return parts;
}

function unquote(text: string): string {
  if (text.startsWith('"') && text.endsWith('"')) {
    try { return JSON.parse(text) as string; } catch { return text.slice(1, -1); }
  }
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/gu, "'");
  return text;
}

function scalar(text: string): unknown {
  const value = text.trim();
  if (value === '') return '';
  if (value.startsWith('{') || value.startsWith('[')) return flow(value);
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) return unquote(value);
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null' || value === '~') return null;
  if (/^-?(?:0|[1-9]\d*)$/u.test(value)) return Number(value);
  return value;
}

function flow(text: string): unknown {
  if (text.startsWith('[')) {
    if (!text.endsWith(']')) fail('invalid flow sequence');
    return splitFlow(text.slice(1, -1)).map((part) => scalar(part));
  }
  if (!text.startsWith('{') || !text.endsWith('}')) fail('invalid flow map');
  const record: Record<string, unknown> = {};
  for (const part of splitFlow(text.slice(1, -1))) {
    const index = findColon(part);
    if (index < 0) fail(`invalid flow map entry: ${part}`);
    const key = part.slice(0, index).trim();
    if (key.length === 0 || key === '<<') fail(`invalid flow key: ${key}`);
    if (Object.prototype.hasOwnProperty.call(record, key)) fail(`duplicate key: ${key}`);
    record[key] = scalar(part.slice(index + 1));
  }
  return record;
}

function findColon(text: string): number {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== '') { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{' || ch === '[') depth += 1;
    if (ch === '}' || ch === ']') depth -= 1;
    if (ch === ':' && depth === 0) return i;
  }
  return -1;
}

interface Line { indent: number; text: string; raw: string; blank?: boolean; block?: boolean; }

const BLOCK_SCALAR_OPENER = /:\s*[|>][-]?\s*$/u;

function preprocess(source: string): Line[] {
  if (typeof source !== 'string') fail('source must be string');
  const rawLines = source.replace(/\r$/gmu, '').split('\n');
  const lines: Line[] = [];
  let blockParent: number | undefined;
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (blockParent !== undefined) {
      const spaceIndent = /^ */u.exec(raw)![0].length;
      if (trimmed.length === 0 || spaceIndent > blockParent) {
        lines.push({ indent: spaceIndent, text: trimmed, raw, ...(trimmed.length === 0 ? { blank: true } : {}), block: true });
        continue;
      }
      blockParent = undefined;
    }
    const leading = raw.slice(0, raw.length - raw.trimStart().length);
    if (leading.includes('\t')) fail('tabs are not allowed in indentation');
    if (raw.includes('\t')) fail('tabs are not allowed in structural YAML');
    const clean = stripComment(raw).replace(/\s+$/u, '');
    if (clean.trim().length === 0) continue;
    const text = clean.trim();
    if (text === '---' || text === '...') fail('multi-document YAML is not supported');
    if (/(?:^|\s)[&*][A-Za-z0-9_-]+/u.test(clean)) fail('anchors and aliases are not supported');
    if (/^\s*<</u.test(clean)) fail('merge keys are not supported');
    if (/(?:^|\s)(?:!!|!<|![A-Za-z])/u.test(clean)) fail('YAML tags are not supported');
    const indent = clean.length - clean.trimStart().length;
    lines.push({ indent, text, raw });
    if (BLOCK_SCALAR_OPENER.test(text)) blockParent = indent;
  }
  return lines;
}

class Parser {
  private index = 0;
  private readonly lines: Line[];
  constructor(lines: Line[]) { this.lines = lines; }

  parse(): unknown {
    if (this.lines.length === 0) fail('empty document');
    const value = this.block(this.lines[0]!.indent);
    if (this.index < this.lines.length) fail(`unexpected trailing content: ${this.lines[this.index]!.text}`);
    return value;
  }

  private block(indent: number): unknown {
    const line = this.lines[this.index];
    if (line === undefined) fail('unexpected end of document');
    if (line.indent !== indent) fail(`unexpected indentation: ${line.text}`);
    return line.text.startsWith('- ') || line.text === '-' ? this.sequence(indent) : this.mapping(indent);
  }

  private mapping(indent: number): Record<string, unknown> {
    const record: Record<string, unknown> = {};
    while (this.index < this.lines.length) {
      const line = this.lines[this.index]!;
      if (line.block === true) break;
      if (line.indent < indent) break;
      if (line.indent > indent) fail(`unexpected indentation: ${line.text}`);
      if (line.text.startsWith('- ') || line.text === '-') fail(`unexpected sequence in map: ${line.text}`);
      const colon = findColon(line.text);
      if (colon < 0) fail(`invalid mapping entry: ${line.text}`);
      const key = line.text.slice(0, colon).trim();
      if (key.length === 0 || key === '<<') fail(`invalid key: ${key}`);
      if (Object.prototype.hasOwnProperty.call(record, key)) fail(`duplicate key: ${key}`);
      const rest = line.text.slice(colon + 1).trim();
      this.index += 1;
      if (rest === '|' || rest === '|-' || rest === '>' || rest === '>-') {
        record[key] = this.blockScalar(indent, rest.startsWith('>'), rest.endsWith('-'));
      } else if (rest === '') {
        const next = this.lines[this.index];
        if (next === undefined || next.indent <= indent) record[key] = null;
        else record[key] = this.block(next.indent);
      } else {
        record[key] = scalar(rest);
      }
    }
    return record;
  }

  private sequence(indent: number): unknown[] {
    const list: unknown[] = [];
    while (this.index < this.lines.length) {
      const line = this.lines[this.index]!;
      if (line.block === true) break;
      if (line.indent < indent) break;
      if (line.indent > indent) fail(`unexpected indentation: ${line.text}`);
      if (!(line.text.startsWith('- ') || line.text === '-')) break;
      const rest = line.text === '-' ? '' : line.text.slice(2).trim();
      this.index += 1;
      if (rest === '') {
        const next = this.lines[this.index];
        if (next === undefined || next.indent <= indent) list.push(null);
        else list.push(this.block(next.indent));
      } else if (rest.startsWith('{') || rest.startsWith('[')) {
        list.push(scalar(rest));
      } else {
        const colon = findColon(rest);
        if (colon >= 0) {
          const map: Record<string, unknown> = {};
          const key = rest.slice(0, colon).trim();
          const value = rest.slice(colon + 1).trim();
          map[key] = value === '' ? null : scalar(value);
          list.push(map);
        } else {
          list.push(scalar(rest));
        }
      }
    }
    return list;
  }

  private blockScalar(parentIndent: number, folded: boolean, stripFinal: boolean): string {
    const collected: string[] = [];
    let contentIndent: number | undefined;
    while (this.index < this.lines.length) {
      const line = this.lines[this.index]!;
      if (line.block !== true) break;
      if (line.blank === true) { collected.push(''); this.index += 1; continue; }
      if (line.indent <= parentIndent) break;
      if (contentIndent === undefined) contentIndent = line.indent;
      collected.push(line.raw.slice(Math.min(contentIndent, line.raw.length)));
      this.index += 1;
    }
    while (collected.length > 0 && collected.at(-1) === '') collected.pop();
    let value: string;
    if (folded) {
      value = '';
      let pendingBlank = 0;
      let hasLine = false;
      for (const line of collected) {
        if (line === '') { pendingBlank += 1; continue; }
        if (!hasLine) { value = `${'\n'.repeat(pendingBlank)}${line}`; hasLine = true; }
        else if (pendingBlank > 0) value += `${'\n'.repeat(pendingBlank)}${line}`;
        else value += ` ${line}`;
        pendingBlank = 0;
      }
    } else {
      value = collected.join('\n');
    }
    if (!stripFinal && value.length > 0) value += '\n';
    return value;
  }
}

export function parseWorkflowYaml(source: string): unknown {
  return new Parser(preprocess(source)).parse();
}
