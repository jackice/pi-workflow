import type { ManagedDefinition, Target } from './schema.ts';

export type TargetSource = 'explicit' | 'natural-language' | 'default';

export interface TargetResolution {
  readonly target: Target;
  readonly source: TargetSource;
  readonly reason: string;
  readonly requestedPaths: readonly string[];
  readonly ambiguous: boolean;
  readonly requiresClarification: boolean;
  readonly candidates: readonly Target[];
  readonly error?: string;
}

const KNOWN_EXTENSIONS = /\.(?:html?|md|markdown|txt|json|ya?ml|csv|pdf|docx?|rst|adoc|tex|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|css|scss|sass|less|sql|sh|zsh|bash|toml|ini|xml|svg|png|jpe?g|gif|webp|vue|svelte|lock|log|conf)$/iu;
const CODE_EXTENSIONS = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|sh|zsh|bash|vue|svelte)$/iu;
const EXTENSIONLESS_FILES = new Set(['Makefile', 'Dockerfile', 'Gemfile', 'Rakefile', 'Procfile', 'Justfile', 'Brewfile', 'Vagrantfile', 'Jenkinsfile', 'Containerfile', 'README', 'LICENSE', 'NOTICE', 'AUTHORS', 'CHANGELOG']);
const EXTENSIONLESS_TOKEN = /(?<![A-Za-z0-9._-])(?:Makefile|Dockerfile|Gemfile|Rakefile|Procfile|Justfile|Brewfile|Vagrantfile|Jenkinsfile|Containerfile|README|LICENSE|NOTICE|AUTHORS|CHANGELOG)(?![A-Za-z0-9._-])/gu;
const PATH_TOKEN = /(?<![A-Za-z0-9._-])((?:(?:~|\.{1,2})?\/[\p{L}\p{N}._:：-]+(?:\/[\p{L}\p{N}._:：-]+)*|[A-Za-z0-9._:：-]+\/[\p{L}\p{N}._:：-]+(?:\/[\p{L}\p{N}._:：-]+)*|[A-Za-z0-9._:：-]+\.[A-Za-z][A-Za-z0-9]{0,7}))(?![A-Za-z0-9._-])/gu;
const QUOTED_PATH_TOKEN = /["'`]{1,2}([^"'`\n]*?\.[A-Za-z][A-Za-z0-9]{0,7})["'`]{1,2}/gu;
const UNICODE_BARE_AFTER_CUE = /(?:保存到|保存至|保存为|保存进|写入|写进|写到|输出到|导出到|生成到|另存为|放入文件|写入文件|写到文件|存到文件|保存在)\s*["'`：:]?\s*([\p{L}\p{N}_-]+\.[A-Za-z][A-Za-z0-9]{0,7})/gu;
const CONNECTOR_GAP = /^\s*(?:和|与|及|、|,|，|\band\b)\s*$/iu;

function cleanPathToken(token: string): string {
  return token.replace(/^["'`([{]+|["'`)\]},.;:，。；：、]+$/gu, '');
}

function hasPathPrefix(token: string): boolean {
  return /^(?:~\/|\.{1,2}\/|\/)/u.test(token);
}

function hasKnownExtension(token: string): boolean {
  return KNOWN_EXTENSIONS.test(token);
}

function isBasicPathShape(token: string): boolean {
  const prefix = hasPathPrefix(token);
  const slash = token.includes('/');
  const extension = hasKnownExtension(token);
  const extensionless = EXTENSIONLESS_FILES.has(token);
  if (!(prefix || slash || extension || extensionless)) return false;
  if (!prefix && slash && !extension) {
    const segments = token.split('/').filter((segment) => segment.length > 0);
    if (segments.length === 0) return false;
    if (segments.some((segment) => /^[A-Z]/u.test(segment))) return false;
  }
  return true;
}

function isReferenceContext(beforeTail: string): boolean {
  if (/(?:参考|参照|阅读|查看|查阅|基于|根据|解释|说明|介绍|分析|讲解|提及|讲述|讨论|关于|针对|提到|说到|谈到|涉及(?:到)?|描写(?:到)?|描述(?:到)?)\s*["'`：:]?\s*$/u.test(beforeTail)) return true;
  return /(?:^|[^A-Za-z])(?:read|explain|explaining|describe|describing|mention|mentioning|about|regarding|refer(?:ence)?(?:\s+to)?|based\s+on)\s+["'`]?$/iu.test(beforeTail);
}

function isDeliveryContext(beforeTail: string): boolean {
  if (/(?:(?:保存到|保存至|保存为|保存进|存入|存到|存为|存进|写到|写入|写进|输出到|输出进|输出为|导出到|导出为|生成到|生成进|另存为|另存到|落盘到|放到|放进|放在|保存在|放入|写至|存至)\s*(?:文件\s*)?["'`：:]?\s*)$/u.test(beforeTail)) return true;
  if (/(?:写|撰写|起草|编写|生成|输出|导出|保存|产出)(?:了)?[^。；;！!，,、\n]{0,12}?(?:到|至|进)\s*(?:文件\s*)?["'`：:]?\s*$/u.test(beforeTail)) return true;
  if (/\b(?:save|export|store|dump|output|write|draft|generate|produce|put)\b[^.;\n]{0,60}?\b(?:to|into|in|as|at)\s+(?:(?:the|a|an)\s+)?(?:new\s+)?(?:file\s+)?["'`]?$/iu.test(beforeTail)) return true;
  if (/\b(?:save|export|store|dump|output|write|create|open|draft|generate|produce|put)\s+(?:(?:the|a|an)\s+)?(?:new\s+)?(?:file\s+)?["'`]?$/iu.test(beforeTail)) return true;
  return /\b(?:create|open)\s+(?:(?:a|an|the)\s+)?(?:new\s+)?file\s+(?:(?:for|to)\s+)?["'`]?$/iu.test(beforeTail);
}

function isCodeContext(beforeTail: string, after: string): boolean {
  if (/\b(?:fix|implement|edit|modify|update|change|refactor|remove|delete|add|move|copy|rename|patch|optimize|rewrite|create|test)\b[^.;\n]{0,40}?\b(?:in|from|to|into|on|for|at)\s+(?:(?:the|a|an)\s+)?(?:file\s+)?["'`]?$/iu.test(beforeTail)) return true;
  if (/\b(?:fix|edit|modify|update|change|refactor|implement|remove|delete|rename|patch|optimize|rewrite|create|add)\s+["'`]?$/iu.test(beforeTail)) return true;
  if (/(?:添加|新增|实现|修复|修改|删除|移除|更新|重构|优化|编辑|处理)[^。；;！!，,、\n]{0,20}?(?:到|至|进|在)\s*(?:文件\s*)?["'`：:]?\s*$/u.test(beforeTail)) return true;
  if (/(?:修复|修改|编辑|更新|实现|添加|新增|删除|移除|重构|优化|改写|改造|处理)\s*(?:文件\s*)?["'`：:]?\s*$/u.test(beforeTail)) return true;
  if (/(?:在|给|对)\s*["'`：:]?\s*$/u.test(beforeTail) && /^\s*(?:中|里|上|内)?\s*(?:添加|新增|修改|修复|删除|移除|更新|重构|优化|改造|编辑|实现|处理)/u.test(after)) return true;
  return /^\s*(?:中|里|上|内)\s*(?:添加|新增|修改|修复|删除|移除|更新|重构|优化|改造|编辑|实现|处理)/u.test(after);
}

function isAcceptedPath(token: string, deliveryContext: boolean, codeContext: boolean): boolean {
  if (/\s/u.test(token)) return deliveryContext && hasKnownExtension(token);
  if (!isBasicPathShape(token)) return false;
  if (EXTENSIONLESS_FILES.has(token)) return deliveryContext || codeContext;
  const prefix = hasPathPrefix(token);
  const slash = token.includes('/');
  const extension = hasKnownExtension(token);
  if (!prefix && !slash && extension && CODE_EXTENSIONS.test(token) && !codeContext) return false;
  return deliveryContext || codeContext;
}

function candidateTokens(goal: string, includeWeak = false): Array<{ readonly token: string; readonly index: number }> {
  const scan = goal
    .replace(/https?:\/\/[^\s]+/giu, (match) => ' '.repeat(match.length))
    .replace(/\\/gu, '/');
  const accept = (token: string): boolean => {
    if (/\s/u.test(token)) return hasKnownExtension(token) || hasPathPrefix(token) || token.includes('/');
    if (includeWeak) {
      return hasPathPrefix(token) || token.includes('/') || hasKnownExtension(token) || EXTENSIONLESS_FILES.has(token);
    }
    return isBasicPathShape(token);
  };
  const found = new Map<string, { readonly token: string; readonly index: number }>();
  const add = (token: string, index: number): void => {
    if (!accept(token)) return;
    found.set(`${index}:${token}`, { token, index });
  };
  const quotedSpans: Array<{ readonly start: number; readonly end: number }> = [];
  for (const match of scan.matchAll(QUOTED_PATH_TOKEN)) {
    const raw = match[1] ?? '';
    const start = match.index ?? 0;
    quotedSpans.push({ start, end: start + match[0].length });
    add(cleanPathToken(raw), start + match[0].indexOf(raw));
  }
  for (const match of scan.matchAll(PATH_TOKEN)) {
    const index = match.index ?? 0;
    if (quotedSpans.some((span) => index >= span.start && index < span.end)) continue;
    add(cleanPathToken(match[0]), index);
  }
  for (const match of scan.matchAll(UNICODE_BARE_AFTER_CUE)) {
    const raw = match[1] ?? '';
    add(cleanPathToken(raw), (match.index ?? 0) + match[0].lastIndexOf(raw));
  }
  for (const match of scan.matchAll(EXTENSIONLESS_TOKEN)) {
    add(match[0], match.index ?? 0);
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}

export function extractFileLikeTokens(goal: string): string[] {
  return [...new Set(candidateTokens(goal, true).map((candidate) => candidate.token))];
}

export function extractRequestedPaths(goal: string): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const effectiveGoal = positiveClauses(goal);
  const scan = effectiveGoal
    .replace(/https?:\/\/[^\s]+/giu, (match) => ' '.repeat(match.length))
    .replace(/\\/gu, '/');
  let lastAccepted: { readonly end: number; readonly mode: 'delivery' | 'code' } | undefined;
    for (const candidate of candidateTokens(effectiveGoal)) {
    const before = scan.slice(0, candidate.index);
    const beforeTail = before.slice(-96).replace(/["'`]{2,}$/u, '"');
    const after = scan.slice(candidate.index + candidate.token.length);
    if (isReferenceContext(beforeTail)) continue;
    if (!hasKnownExtension(candidate.token) && /(?:\b(?:guide|introduction)\s+to)\s+["'`]?$/iu.test(beforeTail)) continue;
    const continuation = lastAccepted !== undefined && CONNECTOR_GAP.test(scan.slice(lastAccepted.end, candidate.index));
    const deliveryContext = isDeliveryContext(beforeTail) || (continuation && lastAccepted?.mode === 'delivery');
    const codeContext = isCodeContext(beforeTail, after) || (continuation && lastAccepted?.mode === 'code');
    if (!isAcceptedPath(candidate.token, deliveryContext, codeContext)) continue;
    if (!seen.has(candidate.token)) {
      seen.add(candidate.token);
      paths.push(candidate.token);
    }
    lastAccepted = { end: candidate.index + candidate.token.length, mode: codeContext && !deliveryContext ? 'code' : 'delivery' };
  }
  return paths;
}

const NEGATED_FILE = /(?:(?:不要|别|不用|不需要|无需|禁止|不必|切勿|勿)[^。；;！!\n]{0,20}(?:保存|写入|写到|存到|存为|生成文件|输出文件|落盘|另存|save|write|export|output|dump)|(?:(?:don't|do not|never|without|no need to|not need to)\b[^.;!\n]{0,30}\b(?:save|write|export|output|dump)\b)|\b(?:no|not)\s+(?:save|write|export|output)\b)/iu;

function positiveClauses(goal: string): string {
  const quoted: string[] = [];
  const masked = goal.replace(QUOTED_PATH_TOKEN, (match) => {
    quoted.push(match);
    return `\u0000${quoted.length - 1}\u0000`;
  });
  const clauses = masked.split(/(?<=[。；;！!，,])|\b(?:and|then)\b|(?=不要|别|不用|不需要|无需|禁止|不必|切勿|勿)|(?=\b(?:don't|do not|never|without|no need to|not need to)\b)/iu);
  return clauses.map((clause) => NEGATED_FILE.test(clause) ? ' ' : clause).join(' ').replace(/\u0000(\d+)\u0000/gu, (_match, index: string) => quoted[Number(index)] ?? '');
}
const SAVE_ACTION = /(?:保存到|保存进|保存|存入|存到|存为|存进|写到|写入|写进|输出到|输出进|导出到|生成到|落盘|另存|放入|放进|放在|保存在|save\b|export\b|write\s+to\b|store\b|dump\b|output\s+to)/iu;
const WRITE_ACTION = /(?:\b(?:write|draft|create|generate|output|produce|put)\b|写|撰写|起草|编写|生成|输出|产出)/iu;
const FILE_WORD = /(?:\b(?:file|files|path|document)\b|文件|路径|文档|稿件)/iu;
const FORMAT_ONLY = /(?:\b(?:html|htm|markdown|md|txt|text|pdf|docx?)\b|HTML|htm|markdown|pdf)/u;
const EXPLAIN_ONLY = /^\s*(?:(?:please|请帮我|麻烦你|可以帮我|请问|请|麻烦|你能|能否|可以|帮我|我想了解|我想知道)\s*[,，:：、]?\s*)*(?:(?:can|could|would|will)\s+you\s*[,，:：、]?\s*)?(?:explain|describe|summari[sz]e|compare|discuss|what|why|how|tell|show|list|read|解释|说明|介绍|分析|对比|汇总|总结|如何|怎么|怎样|想知道|能否说明|问|查看|看看|什么是|是什么意思)/iu;
const CLAUSE_SPLIT = /(?:并(?:且)?|然后|同时|接着|顺便|再|[,，;；]|\b(?:and|then)\b)/iu;
const QUESTION_PREFIX = /^(?:如何|怎么|怎样|how\b|what\b|why\b|能否|是否|请问)/iu;
const IMPERATIVE_SAVE = /^(?:(?:然后|接着|同时|并(?:且)?|and|then)\s*)?(?:保存|写入|写到|存到|另存|save\b|write\s+(?:to|into)|export\b|output\s+to|store\b|dump\b)/iu;

function legalTargets(definition: ManagedDefinition): Target[] {
  if (definition.delivery !== 'document' || definition.access !== 'write') return [];
  const declared = definition.targets ?? [];
  const targets = declared.filter((target): target is Target => target === 'response' || target === 'project-file');
  if (targets.length > 0) return [...targets];
  return ['response'];
}

export function resolveTarget(input: {
  readonly goal: string;
  readonly definition: ManagedDefinition;
  readonly explicitTarget?: Target;
  readonly explicitPaths?: readonly string[];
}): TargetResolution {
  const goal = input.goal ?? '';
  const positiveGoal = positiveClauses(goal);
  const requestedPaths = input.explicitPaths !== undefined && input.explicitPaths.length > 0
    ? [...new Set(input.explicitPaths)]
    : extractRequestedPaths(goal);
  const legal = legalTargets(input.definition);
  const candidates = [...legal];
  if (input.explicitTarget !== undefined) {
    if (!legal.includes(input.explicitTarget)) {
      return { target: input.explicitTarget, source: 'explicit', reason: 'explicit target is not declared by workflow', requestedPaths, ambiguous: false, requiresClarification: true, candidates, error: `TARGET_NOT_DECLARED:${input.explicitTarget}` };
    }
    if (input.explicitTarget === 'project-file' && requestedPaths.length === 0) {
      return { target: 'project-file', source: 'explicit', reason: 'explicit project-file target requires a concrete path', requestedPaths, ambiguous: false, requiresClarification: true, candidates };
    }
    if (input.explicitTarget === 'project-file' && requestedPaths.length > 1) {
      return { target: 'project-file', source: 'explicit', reason: 'multiple delivery files require separate reviewed artifacts; clarify a single target path', requestedPaths, ambiguous: true, requiresClarification: true, candidates };
    }
    return { target: input.explicitTarget, source: 'explicit', reason: 'explicit target command', requestedPaths, ambiguous: false, requiresClarification: false, candidates };
  }
  if (legal.length === 0) {
    return { target: 'response', source: 'default', reason: 'workflow has no document response/project-file branch', requestedPaths, ambiguous: false, requiresClarification: false, candidates: [] };
  }
  const clauseParts = goal.split(CLAUSE_SPLIT);
  const hasPath = requestedPaths.length > 0;
  const saveAction = SAVE_ACTION.test(positiveGoal);
  const writeAction = WRITE_ACTION.test(positiveGoal);
  const fileWord = FILE_WORD.test(positiveGoal);
  const format = FORMAT_ONLY.test(positiveGoal);
  const outputAction = /(?:输出|output|产出)/iu.test(positiveGoal);
  const acceptFileTarget = (reason: string, requiresClarification: boolean, ambiguous = false): TargetResolution => {
    if (!legal.includes('project-file')) {
      return { target: 'project-file', source: 'natural-language', reason, requestedPaths, ambiguous, requiresClarification: true, candidates, error: 'TARGET_NOT_DECLARED:project-file' };
    }
    return { target: 'project-file', source: 'natural-language', reason, requestedPaths, ambiguous, requiresClarification, candidates };
  };
  const acceptResponseTarget = (reason: string, ambiguous = false, paths: readonly string[] = requestedPaths): TargetResolution => {
    if (!legal.includes('response')) {
      return { target: 'response', source: 'natural-language', reason, requestedPaths: paths, ambiguous, requiresClarification: true, candidates, error: 'TARGET_NOT_DECLARED:response' };
    }
    return { target: 'response', source: 'natural-language', reason, requestedPaths: paths, ambiguous, requiresClarification: ambiguous, candidates };
  };
  if (NEGATED_FILE.test(goal) && positiveGoal.trim().length === 0) {
    return acceptResponseTarget('negated file save intent', false, []);
  }
  if (requestedPaths.length > 1) {
    return { target: 'project-file', source: 'natural-language', reason: 'multiple delivery files require separate reviewed artifacts; clarify a single target path', requestedPaths, ambiguous: true, requiresClarification: true, candidates };
  }
  if (EXPLAIN_ONLY.test(goal)) {
    const laterText = clauseParts.slice(1).join(' ').trim();
    const laterQuestion = QUESTION_PREFIX.test(laterText);
    const laterExplicitSave = IMPERATIVE_SAVE.test(laterText);
    const laterPaths = extractRequestedPaths(laterText);
    const laterSave = SAVE_ACTION.test(laterText);
    const laterWrite = WRITE_ACTION.test(laterText);
    const laterFormat = FORMAT_ONLY.test(laterText);
    const laterFileWord = FILE_WORD.test(laterText);
    const laterOutput = /(?:输出|output|生成|generate)/iu.test(laterText);
    const laterFileIntent = laterExplicitSave || (!laterQuestion && (laterPaths.length > 0 || laterSave || (laterWrite && (laterFileWord || laterFormat || laterOutput))));
    if (!laterFileIntent) return acceptResponseTarget('explanation-only request has no file delivery intent', false, []);
  }
  if (hasPath && (saveAction || writeAction || outputAction || /(?:输出|output|生成|generate)/iu.test(positiveGoal))) {
    return acceptFileTarget(`file/path intent: ${requestedPaths.join(', ')}`, false);
  }
  if (saveAction) {
    return acceptFileTarget(hasPath ? `file/path intent: ${requestedPaths.join(', ')}` : 'save/write to file intent without explicit path', !hasPath);
  }
  if (writeAction && (fileWord || hasPath)) {
    return acceptFileTarget('file delivery intent without explicit path', !hasPath);
  }
  if ((writeAction || outputAction) && format && !fileWord && !hasPath) {
    return acceptResponseTarget('output format mentioned without explicit save file/path; clarify response vs project-file', true);
  }
  if (!legal.includes('response')) {
    return { target: 'project-file', source: 'default', reason: 'workflow declares project-file only', requestedPaths, ambiguous: false, requiresClarification: requestedPaths.length === 0, candidates };
  }
  return acceptResponseTarget('no explicit file delivery intent');
}
