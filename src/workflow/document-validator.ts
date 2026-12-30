import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseHtml } from 'parse5';
import { canonicalJson } from './digest.ts';
import { buildFileDeliveryReceipt, buildResponseDeliveryReceipt, formatForPath, sha256Text, type DeliveryReceipt } from './delivery-receipt.ts';
import type { Target } from './schema.ts';
import { resolveProjectPathStrict, validateFormalWritePaths } from './workspace-baseline.ts';

export interface DocumentValidationInput {
  readonly root: string;
  readonly target: Target;
  readonly goal: string;
  readonly requestedPaths: readonly string[];
  readonly allowedPaths: readonly string[];
  readonly finalCopy?: { readonly digest?: string; readonly content?: unknown };
  readonly reviewedDigests?: readonly string[];
  readonly checkedIds?: readonly string[];
  readonly runId?: string;
  readonly epoch?: number;
  readonly verifiedAt?: number;
}

export interface DocumentValidationSuccess {
  readonly ok: true;
  readonly receipt: DeliveryReceipt;
  readonly normalizedPaths: readonly string[];
  readonly contentDigest: string;
  readonly finalCopyDigest?: string;
}

export type DocumentValidationResult = DocumentValidationSuccess | { readonly ok: false; readonly reason: string };

const VOID_HTML_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const OPTIONAL_END_TAGS = new Set(['p', 'li', 'dt', 'dd', 'option', 'optgroup', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup', 'rt', 'rp', 'html', 'head', 'body']);
const PHRASING_TAGS = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);
const BLOCK_CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);

function contentDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function extractDocumentBody(content: unknown): string | undefined {
  if (content === null || typeof content !== 'object' || Array.isArray(content)) return undefined;
  const body = (content as Record<string, unknown>).body;
  if (typeof body !== 'string' || body.trim().length === 0) return undefined;
  return body;
}

export function validateHtmlDocument(text: string): { readonly ok: boolean; readonly reason?: string } {
  if (text.trim().length === 0) return { ok: false, reason: 'DELIVERY_HTML_EMPTY' };
  const parseErrors: string[] = [];
  const document = parseHtml(text, {
    sourceCodeLocationInfo: true,
    onParseError: (error) => {
      if (error.code !== 'missing-doctype') parseErrors.push(error.code);
    },
  });
  if (parseErrors.length > 0) return { ok: false, reason: `DELIVERY_HTML_PARSE_ERROR:${parseErrors[0]}` };
  type HtmlNode = {
    readonly tagName?: string;
    readonly childNodes?: readonly HtmlNode[];
    readonly sourceCodeLocation?: unknown;
    readonly value?: string;
  };
  const root = document as unknown as HtmlNode;
  const findElement = (node: HtmlNode, tag: string): HtmlNode | undefined => {
    if (node.tagName === tag) return node;
    for (const child of node.childNodes ?? []) {
      const found = findElement(child, tag);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const htmlElement = findElement(root, 'html');
  const bodyElement = htmlElement === undefined ? undefined : findElement(htmlElement, 'body');
  if (htmlElement?.sourceCodeLocation == null || bodyElement?.sourceCodeLocation == null) return { ok: false, reason: 'DELIVERY_HTML_STRUCTURE_MISSING' };
  const collectText = (node: HtmlNode): string => {
    if (node.tagName === 'script' || node.tagName === 'style') return '';
    if (typeof node.value === 'string') return node.value;
    return (node.childNodes ?? []).map(collectText).join(' ');
  };
  const textContent = collectText(bodyElement).replace(/\s+/gu, ' ').trim();
  if (textContent.length === 0) return { ok: false, reason: 'DELIVERY_HTML_EMPTY_TEXT' };

  const stack: string[] = [];
  const rawTextTags = new Set(['script', 'style', 'textarea', 'title', 'noscript']);
  const closeOpenTag = (tags: readonly string[], barriers: readonly string[]): void => {
    for (let cursor = stack.length - 1; cursor >= 0; cursor -= 1) {
      const entry = stack[cursor]!;
      if (tags.includes(entry)) {
        stack.length = cursor;
        return;
      }
      if (barriers.includes(entry)) return;
    }
  };
  const autoCloseForOpen = (name: string): void => {
    if (name === 'body') closeOpenTag(['head'], ['html']);
    if (BLOCK_CLOSES_P.has(name)) closeOpenTag(['p'], ['button', 'table', 'td', 'th', 'caption', 'template', 'object', 'html']);
    if (name === 'li') closeOpenTag(['li'], ['ul', 'ol', 'menu']);
    if (name === 'dt' || name === 'dd') closeOpenTag(['dt', 'dd'], ['dl']);
    if (name === 'td' || name === 'th') closeOpenTag(['td', 'th'], ['tr', 'table']);
    if (name === 'tr') closeOpenTag(['tr'], ['table', 'thead', 'tbody', 'tfoot']);
    if (name === 'thead' || name === 'tbody' || name === 'tfoot') closeOpenTag(['thead', 'tbody', 'tfoot'], ['table']);
    if (name === 'option') closeOpenTag(['option'], ['select', 'optgroup', 'datalist']);
    if (name === 'rt' || name === 'rp') closeOpenTag(['rt', 'rp'], ['ruby']);
  };
  const findTagEnd = (from: number): number | undefined => {
    let quote: string | undefined;
    for (let index = from; index < text.length; index += 1) {
      const char = text[index];
      if (quote !== undefined) {
        if (char === quote) quote = undefined;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === '>') {
        return index;
      }
    }
    return undefined;
  };
  const findRawClose = (from: number, name: string): number | undefined => {
    const lower = text.toLowerCase();
    let search = from;
    for (;;) {
      const found = lower.indexOf(`</${name}`, search);
      if (found < 0) return undefined;
      const next = lower[found + 2 + name.length];
      if (next === undefined || next === '>' || next === '/' || /\s/u.test(next)) return found;
      search = found + 2;
    }
  };
  let index = 0;
  while (index < text.length) {
    const opening = text.indexOf('<', index);
    if (opening < 0) break;
    if (text.startsWith('<!--', opening)) {
      const end = text.indexOf('-->', opening + 4);
      if (end < 0) return { ok: false, reason: 'DELIVERY_HTML_TAG_UNCLOSED:!--' };
      index = end + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', opening)) {
      const end = text.indexOf(']]>', opening + 9);
      if (end < 0) return { ok: false, reason: 'DELIVERY_HTML_TAG_UNCLOSED:CDATA' };
      index = end + 3;
      continue;
    }
    const marker = text[opening + 1];
    if (marker === '!' || marker === '?') {
      const end = findTagEnd(opening + 2);
      if (end === undefined) return { ok: false, reason: 'DELIVERY_HTML_TAG_UNCLOSED:declaration' };
      index = end + 1;
      continue;
    }
    const closing = marker === '/';
    let cursor = opening + (closing ? 2 : 1);
    while (cursor < text.length && /\s/u.test(text[cursor]!)) cursor += 1;
    const nameStart = cursor;
    while (cursor < text.length && /[A-Za-z0-9:-]/u.test(text[cursor]!)) cursor += 1;
    const name = text.slice(nameStart, cursor).toLowerCase();
    if (name.length === 0 || !/[A-Za-z]/u.test(name[0]!)) {
      index = opening + 1;
      continue;
    }
    const end = findTagEnd(cursor);
    if (end === undefined) return { ok: false, reason: `DELIVERY_HTML_TAG_UNCLOSED:${name}` };
    const selfClosing = !closing && /\/\s*$/u.test(text.slice(cursor, end));
    index = end + 1;
    if (closing) {
      while (stack.length > 0 && stack[stack.length - 1] !== name && OPTIONAL_END_TAGS.has(stack[stack.length - 1]!)) stack.pop();
      const top = stack[stack.length - 1];
      if (top === name) {
        stack.pop();
      } else {
        const targetIndex = stack.lastIndexOf(name);
        if (targetIndex < 0 || !stack.slice(targetIndex + 1).every((entry) => OPTIONAL_END_TAGS.has(entry) || PHRASING_TAGS.has(entry))) {
          return { ok: false, reason: `DELIVERY_HTML_TAG_MISMATCH:${name}` };
        }
        stack.length = targetIndex;
      }
    } else if (!selfClosing && !VOID_HTML_TAGS.has(name)) {
      autoCloseForOpen(name);
      stack.push(name);
      if (rawTextTags.has(name)) {
        const rawClose = findRawClose(index, name);
        if (rawClose === undefined) return { ok: false, reason: `DELIVERY_HTML_TAG_UNCLOSED:${name}` };
        index = rawClose;
      }
    }
  }
  const unclosed = [...stack].reverse().find((name) => !OPTIONAL_END_TAGS.has(name));
  if (unclosed !== undefined) return { ok: false, reason: `DELIVERY_HTML_TAG_UNCLOSED:${unclosed}` };
  return { ok: true };
}

function decodeUtf8(content: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return undefined;
  }
}

export function validateDocumentDelivery(input: DocumentValidationInput): DocumentValidationResult {
  const body = extractDocumentBody(input.finalCopy?.content);
  if (body === undefined) return { ok: false, reason: 'FINAL_COPY_MISSING_BODY' };
  const finalCopyDigest = input.finalCopy?.digest ?? (input.finalCopy?.content === undefined ? undefined : contentDigest(input.finalCopy.content));
  if (input.reviewedDigests !== undefined) {
    if (finalCopyDigest === undefined || !input.reviewedDigests.includes(finalCopyDigest)) return { ok: false, reason: 'FINAL_COPY_UNREVIEWED' };
  }
  if (input.target === 'response') {
    const contentDigestValue = sha256Text(body);
    return {
      ok: true,
      receipt: buildResponseDeliveryReceipt({
        target: 'response',
        runId: input.runId ?? 'local',
        epoch: input.epoch ?? 1,
        contentDigest: contentDigestValue,
        ...(finalCopyDigest === undefined ? {} : { finalCopyDigest }),
        ...(input.verifiedAt === undefined ? {} : { verifiedAt: input.verifiedAt }),
      }),
      normalizedPaths: [],
      contentDigest: contentDigestValue,
      ...(finalCopyDigest === undefined ? {} : { finalCopyDigest }),
    };
  }
  if (input.requestedPaths.length === 0) return { ok: false, reason: 'DELIVERY_PATH_REQUIRED' };
  const scope = validateFormalWritePaths({
    root: input.root,
    paths: input.requestedPaths,
    allowedPaths: input.allowedPaths,
    requestedPaths: input.requestedPaths,
  });
  if (!scope.ok) return { ok: false, reason: scope.reason };
  if (scope.normalizedPaths.length > 1) return { ok: false, reason: `MULTI_FILE_DELIVERY_UNSUPPORTED:${scope.normalizedPaths.join(',')}` };
  const checkerIds = [...(input.checkedIds ?? ['document-structure', 'utf8', 'readback'])];
  const fileReceipt = buildFileDeliveryReceipt({
    root: input.root,
    paths: scope.normalizedPaths,
    target: input.target,
    runId: input.runId ?? 'local',
    epoch: input.epoch ?? 1,
    ...(finalCopyDigest === undefined ? {} : { finalCopyDigest }),
    checkerIds,
    ...(input.verifiedAt === undefined ? {} : { verifiedAt: input.verifiedAt }),
  });
  if (!fileReceipt.ok) return fileReceipt;
  let combinedDigest = '';
  for (const file of fileReceipt.receipt.files ?? []) {
    const resolved = resolveProjectPathStrict(input.root, file.path);
    if (!resolved.ok) return { ok: false, reason: resolved.reason };
    const absolute = path.resolve(input.root, file.path);
    let buffer: Buffer;
    try {
      buffer = readFileSync(absolute);
    } catch {
      return { ok: false, reason: `DELIVERY_FILE_MISSING:${file.path}` };
    }
    if (buffer.length === 0) return { ok: false, reason: `DELIVERY_FILE_EMPTY:${file.path}` };
    const format = formatForPath(file.path);
    const text = decodeUtf8(buffer);
    if (text === undefined) return { ok: false, reason: `DELIVERY_ENCODING_INVALID:${file.path}` };
    const bodyTrim = body.replace(/\r\n/gu, '\n').trim();
    const textTrim = text.replace(/\r\n/gu, '\n').trim();
    if (textTrim.length === 0) return { ok: false, reason: `DELIVERY_FILE_EMPTY:${file.path}` };
    if (format === 'html') {
      const html = validateHtmlDocument(text);
      if (!html.ok) return { ok: false, reason: `${html.reason ?? 'DELIVERY_HTML_INVALID'}:${file.path}` };
    }
    if (format === 'json') {
      try { JSON.parse(text); } catch { return { ok: false, reason: `DELIVERY_JSON_INVALID:${file.path}` }; }
    }
    if (textTrim !== bodyTrim) return { ok: false, reason: `DELIVERY_CONTENT_MISMATCH:${file.path}` };
    combinedDigest += `${file.path}:${file.sha256};`;
  }
  const contentDigestValue = sha256Text(combinedDigest);
  return {
    ok: true,
    receipt: { ...fileReceipt.receipt, contentDigest: contentDigestValue },
    normalizedPaths: fileReceipt.receipt.files?.map((file) => file.path) ?? scope.normalizedPaths,
    contentDigest: contentDigestValue,
    ...(finalCopyDigest === undefined ? {} : { finalCopyDigest }),
  };
}
