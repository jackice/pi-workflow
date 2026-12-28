// index.ts
import path9 from "node:path";
import { homedir as homedir2 } from "node:os";

// src/workflow/host.ts
import { appendFileSync, existsSync as existsSync7, mkdirSync as mkdirSync3, mkdtempSync, realpathSync as realpathSync2, readFileSync as readFileSync7, rmSync, writeFileSync as writeFileSync2 } from "node:fs";
import { execFileSync as execFileSync3, spawnSync } from "node:child_process";
import path8 from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

// src/workflow/registry.ts
import { createHash as createHash3 } from "node:crypto";

// src/workflow/digest.ts
function canonicalJson(value, seen = new Set) {
  if (value === null)
    return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value))
        throw new Error("canonical JSON rejects non-finite numbers");
      return JSON.stringify(value);
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (seen.has(value))
        throw new Error("canonical JSON rejects cycles");
      seen.add(value);
      try {
        if (Array.isArray(value))
          return `[${value.map((item) => canonicalJson(item, seen)).join(",")}]`;
        const record = value;
        const parts = Object.keys(record).sort().map((key) => {
          if (record[key] === undefined)
            throw new Error(`canonical JSON rejects undefined field ${key}`);
          return `${JSON.stringify(key)}:${canonicalJson(record[key], seen)}`;
        });
        return `{${parts.join(",")}}`;
      } finally {
        seen.delete(value);
      }
    }
    default:
      throw new Error(`canonical JSON rejects ${typeof value}`);
  }
}

// src/workflow/loader.ts
import { createHash as createHash2 } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import path from "node:path";

// src/workflow/schema.ts
import { createHash } from "node:crypto";
var ID = /^[a-z][a-z0-9-]{0,63}$/u;
var RESERVED_ARTIFACTS = new Set(["changeset", "review-input", "current-goal", "authorized-scope", "check-manifest"]);
var RISK_ORDER = ["simple", "standard", "complex"];
var REQUIREMENTS = ["regression", "equivalence", "benchmark", "independent-review", "dual-pass-review"];
var OUTPUT_TYPES = ["requirements", "spec", "plan", "report", "document", "review", "findings"];

class WorkflowSchemaError extends Error {
  code = "INVALID_WORKFLOW";
  constructor(message) {
    super(message);
    this.name = "WorkflowSchemaError";
  }
}
function fail(message) {
  throw new WorkflowSchemaError(message);
}
function deepFreeze(value) {
  if (value === null || typeof value !== "object")
    return value;
  for (const key of Object.keys(value))
    deepFreeze(value[key]);
  return Object.freeze(value);
}
var isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function exactKeys(value, allowed, where) {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      fail(`${where}: unknown field ${key}`);
}
function text(value, where) {
  if (typeof value !== "string" || value.trim().length === 0)
    fail(`${where}: non-empty string required`);
  return value;
}
function stringArray(value, where, allowEmpty = true) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim().length === 0))
    fail(`${where}: string array required`);
  if (!allowEmpty && value.length === 0)
    fail(`${where}: must not be empty`);
  return value;
}
function parseOutput(value, where) {
  if (!isRecord(value))
    fail(`${where}: output object required`);
  exactKeys(value, ["id", "type"], where);
  const id = text(value.id, `${where}.id`);
  if (!ID.test(id) || RESERVED_ARTIFACTS.has(id))
    fail(`${where}.id: invalid artifact id ${id}`);
  if (!OUTPUT_TYPES.includes(value.type))
    fail(`${where}.type: invalid output type`);
  return { id, type: value.type };
}
function parseStage(raw, where, variant, prevOutputs, outputs) {
  if (!isRecord(raw))
    fail(`${where}: stage object required`);
  const kind = raw.kind;
  if (typeof kind !== "string")
    fail(`${where}: kind required`);
  const when = raw.when;
  if (when !== undefined && when !== "project-output")
    fail(`${where}.when: only project-output is allowed`);
  if (when !== undefined && !variant.writeDocument)
    fail(`${where}.when: project-output only allowed for write document`);
  const id = text(raw.id, `${where}.id`);
  if (!ID.test(id))
    fail(`${where}.id: invalid stage id`);
  const base = { id, ...when === undefined ? {} : { when: "project-output" } };
  const parseInputs = (value, key) => {
    if (value === undefined)
      return;
    const inputs = stringArray(value, `${where}.${key}`);
    for (const input of inputs)
      if (!prevOutputs.has(input))
        fail(`${where}.${key}: unknown or forward artifact ${input}`);
    return inputs;
  };
  const registerOutput = (output, key) => {
    if (outputs.has(output.id))
      fail(`${where}.${key}: duplicate artifact id ${output.id}`);
    outputs.set(output.id, output.type);
    prevOutputs.add(output.id);
  };
  switch (kind) {
    case "agent": {
      exactKeys(raw, ["id", "kind", "agent", "task", "output", "inputs", "when"], where);
      const agent = text(raw.agent, `${where}.agent`);
      const task = text(raw.task, `${where}.task`);
      const output = parseOutput(raw.output, `${where}.output`);
      const inputs = parseInputs(raw.inputs, "inputs");
      registerOutput(output, "output");
      return { ...base, kind, agent, task, output, ...inputs === undefined ? {} : { inputs } };
    }
    case "approval": {
      exactKeys(raw, ["id", "kind", "target", "when"], where);
      const target = text(raw.target, `${where}.target`);
      if (!prevOutputs.has(target))
        fail(`${where}.target: unknown or forward artifact ${target}`);
      return { ...base, kind, target };
    }
    case "task-loop": {
      exactKeys(raw, ["id", "kind", "agent", "reviewer", "strategy", "when"], where);
      const agent = text(raw.agent, `${where}.agent`);
      const reviewer = raw.reviewer === undefined ? undefined : text(raw.reviewer, `${where}.reviewer`);
      if (reviewer === "main")
        fail(`${where}.reviewer: main cannot review`);
      if (raw.strategy !== "inline" && raw.strategy !== "serial-sdd")
        fail(`${where}.strategy: inline or serial-sdd required`);
      if (raw.strategy !== variant.strategy)
        fail(`${where}.strategy: must equal variant strategy`);
      return { ...base, kind, agent, ...reviewer === undefined ? {} : { reviewer }, strategy: raw.strategy };
    }
    case "verify": {
      exactKeys(raw, ["id", "kind", "scope", "when"], where);
      if (raw.scope !== "task" && raw.scope !== "integration")
        fail(`${where}.scope: task or integration required`);
      return { ...base, kind, scope: raw.scope };
    }
    case "review": {
      exactKeys(raw, ["id", "kind", "agent", "target", "output", "when"], where);
      const agent = text(raw.agent, `${where}.agent`);
      if (agent === "main")
        fail(`${where}.agent: main cannot perform independent review`);
      const target = text(raw.target, `${where}.target`);
      if (!["changeset", "review-input"].includes(target) && !prevOutputs.has(target))
        fail(`${where}.target: unknown or forward artifact ${target}`);
      if (raw.output === undefined)
        return { ...base, kind, agent, target };
      const output = parseOutput(raw.output, `${where}.output`);
      if (output.type !== "review")
        fail(`${where}.output.type: review required`);
      registerOutput(output, "output");
      return { ...base, kind, agent, target, output };
    }
    case "fanout": {
      exactKeys(raw, ["id", "kind", "agents", "tasks", "verifier", "output", "when"], where);
      const agents = stringArray(raw.agents, `${where}.agents`, false);
      if (agents.length > 4 || agents.some((agent) => agent === "main"))
        fail(`${where}.agents: 1..4 non-main roles required`);
      const tasks = stringArray(raw.tasks, `${where}.tasks`, false);
      if (tasks.length !== agents.length)
        fail(`${where}.tasks: length must equal agents`);
      const verifier = text(raw.verifier, `${where}.verifier`);
      if (verifier === "main")
        fail(`${where}.verifier: main cannot verify`);
      const output = parseOutput(raw.output, `${where}.output`);
      if (output.type !== "findings")
        fail(`${where}.output.type: findings required`);
      registerOutput(output, "output");
      return { ...base, kind, agents, tasks, verifier, output };
    }
    case "complete": {
      exactKeys(raw, ["id", "kind", "when"], where);
      if (when !== undefined)
        fail(`${where}.when: complete cannot be conditional`);
      return { ...base, kind };
    }
    default:
      fail(`${where}.kind: unknown stage kind ${kind}`);
  }
}
function parseVariant(raw, where, definition) {
  if (!isRecord(raw))
    fail(`${where}: variant object required`);
  exactKeys(raw, ["strategy", "requires", "stages", "budget"], where);
  if (!["readonly", "inline", "serial-sdd"].includes(raw.strategy))
    fail(`${where}.strategy: invalid strategy`);
  const strategy = raw.strategy;
  if (!Array.isArray(raw.requires))
    fail(`${where}.requires: array required`);
  const requires = raw.requires.map((item) => {
    if (!REQUIREMENTS.includes(item))
      fail(`${where}.requires: invalid requirement`);
    return item;
  });
  if (new Set(requires).size !== requires.length)
    fail(`${where}.requires: duplicate requirement`);
  if (!Array.isArray(raw.stages) || raw.stages.length === 0)
    fail(`${where}.stages: non-empty array required`);
  if (raw.stages.length > 32)
    fail(`${where}.stages: at most 32 stages`);
  const writeDocument = definition.delivery === "document" && definition.access === "write";
  const prevOutputs = new Set;
  const outputs = new Map;
  const stageIds = new Set;
  const stages = [];
  for (let i = 0;i < raw.stages.length; i += 1) {
    const stage = parseStage(raw.stages[i], `${where}.stages[${i}]`, { strategy, writeDocument }, prevOutputs, outputs);
    if (stageIds.has(stage.id))
      fail(`${where}.stages[${i}].id: duplicate stage id ${stage.id}`);
    stageIds.add(stage.id);
    stages.push(stage);
    if (stage.kind === "complete" && i !== raw.stages.length - 1)
      fail(`${where}.stages: complete must be last and unique`);
  }
  if (stages.filter((stage) => stage.kind === "complete").length !== 1 || stages.at(-1)?.kind !== "complete")
    fail(`${where}.stages: exactly one complete stage required at end`);
  if (definition.delivery === "report" && strategy !== "readonly")
    fail(`${where}.strategy: report variants must be readonly`);
  if (definition.delivery === "document" && definition.access === "read-only" && strategy !== "readonly")
    fail(`${where}.strategy: read-only document variants must be readonly`);
  if (strategy === "readonly" && stages.some((stage) => stage.kind === "task-loop"))
    fail(`${where}.stages: readonly variant cannot contain task-loop`);
  if (definition.delivery === "code" && definition.risk.minimum === "complex" && strategy !== "serial-sdd")
    fail(`${where}.strategy: complex code must use serial-sdd`);
  if (definition.delivery === "code" && stages.some((stage) => stage.when !== undefined))
    fail(`${where}.stages: when not allowed for code`);
  const budgetValue = raw.budget;
  let budget;
  if (budgetValue !== undefined) {
    if (!isRecord(budgetValue))
      fail(`${where}.budget: object required`);
    exactKeys(budgetValue, ["maxDelegations", "maxRepairRounds", "maxParallel"], `${where}.budget`);
    const { maxDelegations, maxRepairRounds, maxParallel } = budgetValue;
    if (typeof maxDelegations !== "number" || !Number.isInteger(maxDelegations) || maxDelegations < 1 || maxDelegations > 16)
      fail(`${where}.budget.maxDelegations: 1..16 required`);
    if (typeof maxRepairRounds !== "number" || !Number.isInteger(maxRepairRounds) || maxRepairRounds < 0 || maxRepairRounds > 3)
      fail(`${where}.budget.maxRepairRounds: 0..3 required`);
    if (typeof maxParallel !== "number" || !Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > 4)
      fail(`${where}.budget.maxParallel: 1..4 required`);
    budget = { maxDelegations, maxRepairRounds, maxParallel };
  }
  return { strategy, requires, stages, ...budget === undefined ? {} : { budget } };
}
function validateBranch(definition, risk, variant, target) {
  const isWriteDocument = definition.delivery === "document" && definition.access === "write";
  const effectiveStages = target === "response" && isWriteDocument ? variant.stages.filter((stage) => stage.when === undefined) : variant.stages;
  const effectiveStrategy = target === "response" && isWriteDocument ? "readonly" : variant.strategy;
  const where = `${definition.id}/${risk}/${target ?? "default"}`;
  const complete = effectiveStages.at(-1);
  if (effectiveStages.filter((stage) => stage.kind === "complete").length !== 1 || complete?.kind !== "complete")
    fail(`${where}: effective stages must end with one complete`);
  if (effectiveStrategy === "readonly" && effectiveStages.some((stage) => stage.kind === "task-loop"))
    fail(`${where}: readonly effective path cannot contain task-loop`);
  if (isWriteDocument && target === "project-file" && effectiveStages.some((stage) => stage.when === undefined && stage.kind === "task-loop"))
    fail(`${where}: unexpected task-loop`);
  const outputType = new Map;
  const visibleOutputs = new Set;
  for (const stage of effectiveStages) {
    if (stage.kind === "agent") {
      if (stage.inputs !== undefined) {
        for (const input of stage.inputs)
          if (!visibleOutputs.has(input))
            fail(`${where}: ${stage.id}.inputs references artifact unavailable after target filter: ${input}`);
      }
      outputType.set(stage.output.id, stage.output.type);
      visibleOutputs.add(stage.output.id);
    } else if (stage.kind === "approval") {
      if (!visibleOutputs.has(stage.target))
        fail(`${where}: ${stage.id}.target references artifact unavailable after target filter: ${stage.target}`);
    } else if (stage.kind === "review") {
      if (!["changeset", "review-input"].includes(stage.target) && !visibleOutputs.has(stage.target))
        fail(`${where}: ${stage.id}.target references artifact unavailable after target filter: ${stage.target}`);
      if (stage.output !== undefined) {
        outputType.set(stage.output.id, stage.output.type);
        visibleOutputs.add(stage.output.id);
      }
    } else if (stage.kind === "fanout") {
      outputType.set(stage.output.id, stage.output.type);
      visibleOutputs.add(stage.output.id);
    }
  }
  const complex = definition.risk.minimum === "complex" || risk === "complex";
  const needWriteGates = definition.delivery === "code" || isWriteDocument && target === "project-file";
  if (needWriteGates) {
    if (effectiveStrategy === "readonly")
      fail(`${where}: write path cannot be readonly`);
    const taskLoopIndex = effectiveStages.findIndex((stage) => stage.kind === "task-loop");
    if (taskLoopIndex < 0)
      fail(`${where}: task-loop required`);
    const loop = effectiveStages[taskLoopIndex];
    if (loop.reviewer === undefined && (definition.delivery === "code" || risk === "complex"))
      fail(`${where}: reviewer required`);
    const verifyIndex = effectiveStages.findIndex((stage, index) => index > taskLoopIndex && stage.kind === "verify" && stage.scope === "integration");
    if (verifyIndex < 0)
      fail(`${where}: integration verify after task-loop required`);
    const reviewIndex = effectiveStages.findIndex((stage, index) => index > verifyIndex && stage.kind === "review");
    if (reviewIndex < 0 && (definition.delivery === "code" || isWriteDocument && complex))
      fail(`${where}: independent review after integration verify required`);
    if (reviewIndex >= 0) {
      const finalReview = effectiveStages[reviewIndex];
      if (definition.delivery === "code" || complex) {
        if (!["changeset", "review-input"].includes(finalReview.target))
          fail(`${where}: final review must target changeset or review-input`);
      }
    }
    if (complex) {
      if (effectiveStrategy !== "serial-sdd")
        fail(`${where}: complex write requires serial-sdd`);
      const findOrdered = (kind, predicate, after = -1) => effectiveStages.findIndex((stage, index) => index > after && stage.kind === kind && predicate(stage));
      const specIndex = findOrdered("agent", (stage) => stage.kind === "agent" && stage.output.type === "spec");
      if (specIndex < 0)
        fail(`${where}: complex requires spec agent`);
      const specId = effectiveStages[specIndex].output.id;
      const specReview = findOrdered("review", (stage) => stage.kind === "review" && stage.target === specId, specIndex);
      const specApproval = findOrdered("approval", (stage) => stage.kind === "approval" && stage.target === specId, specReview);
      const planIndex = findOrdered("agent", (stage) => stage.kind === "agent" && stage.output.type === "plan", specApproval);
      if (specReview < 0 || specApproval < 0 || planIndex < 0)
        fail(`${where}: complex requires spec review/approval then plan`);
      const planId = effectiveStages[planIndex].output.id;
      const planReview = findOrdered("review", (stage) => stage.kind === "review" && stage.target === planId, planIndex);
      const planApproval = findOrdered("approval", (stage) => stage.kind === "approval" && stage.target === planId, planReview);
      if (planReview < 0 || planApproval < 0 || planApproval >= taskLoopIndex)
        fail(`${where}: complex requires plan review/approval before task-loop`);
    } else if (effectiveStrategy === "serial-sdd") {
      const planIndex = effectiveStages.findIndex((stage) => stage.kind === "agent" && stage.output.type === "plan");
      if (planIndex < 0 || planIndex > taskLoopIndex)
        fail(`${where}: serial-sdd requires plan artifact before task-loop`);
    }
  } else {
    if (isWriteDocument && target === "response" && complex) {
      if (!effectiveStages.some((stage) => stage.kind === "review" && stage.agent !== "main"))
        fail(`${where}: complex write-document response requires independent edit review`);
    }
    if (definition.delivery === "document" && definition.access === "read-only" && complex) {
      if (!effectiveStages.some((stage) => stage.kind === "review" && stage.agent !== "main"))
        fail(`${where}: complex read-only document requires independent edit review`);
    }
    if (definition.delivery === "report" && complex && variant.requires.includes("dual-pass-review")) {
      const reviews = effectiveStages.filter((stage) => stage.kind === "review");
      if (reviews.length < 2 || !reviews.every((stage) => stage.target === reviews[0].target))
        fail(`${where}: complex report with dual-pass-review requires two blind reviews on the same target`);
    }
  }
}
var PUBLISHED_SHAPES = {
  feature: { delivery: "code", access: "write" },
  "bug-fix": { delivery: "code", access: "write" },
  refactoring: { delivery: "code", access: "write" },
  performance: { delivery: "code", access: "write" },
  investigation: { delivery: "report", access: "read-only" },
  review: { delivery: "report", access: "read-only" },
  writing: { delivery: "document", access: "write" }
};
var PUBLISHED_REQUIREMENTS = {
  feature: { simple: ["independent-review"], standard: ["independent-review"], complex: ["independent-review"] },
  "bug-fix": { simple: ["regression", "independent-review"], standard: ["regression", "independent-review"], complex: ["regression", "independent-review"] },
  refactoring: { simple: ["equivalence", "independent-review"], standard: ["equivalence", "independent-review"], complex: ["equivalence", "independent-review"] },
  performance: { simple: ["benchmark", "independent-review"], standard: ["benchmark", "independent-review"], complex: ["benchmark", "independent-review"] },
  investigation: { simple: [], standard: [], complex: [] },
  review: { simple: ["independent-review"], standard: ["independent-review"], complex: ["independent-review", "dual-pass-review"] },
  writing: { simple: [], standard: [], complex: ["independent-review"] }
};
function enforcePublishedContract(definition) {
  const shape = PUBLISHED_SHAPES[definition.id];
  if (shape === undefined)
    return;
  if (definition.delivery !== shape.delivery || definition.access !== shape.access)
    fail(`${definition.id}: published delivery/access commitment cannot be changed`);
  const requirements = PUBLISHED_REQUIREMENTS[definition.id];
  if (requirements === undefined)
    return;
  for (const [risk, required] of Object.entries(requirements)) {
    const variant = definition.variants[risk];
    if (variant === undefined)
      continue;
    for (const requirement of required)
      if (!variant.requires.includes(requirement))
        fail(`${definition.id}/${risk}: published requirement ${requirement} cannot be dropped`);
  }
}
function validateWorkflowDefinition(input) {
  if (!isRecord(input))
    fail("definition must be an object");
  if (input.version !== 3)
    fail("version must be 3");
  const execution = input.execution;
  if (execution === "direct")
    fail("direct workflow definitions are no longer supported; use execution: managed");
  if (execution !== "managed")
    fail("execution must be managed");
  exactKeys(input, ["version", "id", "name", "description", "execution", "access", "delivery", "risk", "variants", "targets"], "managed");
  const id = text(input.id, "id");
  if (!ID.test(id))
    fail("managed: id must be lowercase kebab-case");
  const name = text(input.name, "name");
  const description = text(input.description, "description");
  if (input.access !== "read-only" && input.access !== "write")
    fail("managed: access must be read-only or write");
  const access = input.access;
  if (!["code", "document", "report"].includes(input.delivery))
    fail("managed: delivery is invalid");
  const delivery = input.delivery;
  if (delivery === "report" && access !== "read-only")
    fail("managed: report must be read-only");
  if (delivery === "code" && access !== "write")
    fail("managed: code must be write");
  if (!isRecord(input.risk))
    fail("managed: risk object required");
  exactKeys(input.risk, ["minimum"], "managed.risk");
  if (!RISK_ORDER.includes(input.risk.minimum))
    fail("managed: risk.minimum is invalid");
  const minimum = input.risk.minimum;
  let targets;
  if (delivery === "document") {
    if (access === "write") {
      const rawTargets = input.targets;
      if (!Array.isArray(rawTargets) || rawTargets.length === 0 || rawTargets.some((t) => t !== "response" && t !== "project-file"))
        fail("managed: write document requires targets");
      targets = [...rawTargets];
      if (new Set(targets).size !== targets.length)
        fail("managed: duplicate targets");
      if (targets.length === 1 && targets[0] !== "project-file")
        fail("managed: write document targets must be [project-file] or [response, project-file]");
      if (targets.length === 2 && !(targets.includes("response") && targets.includes("project-file")))
        fail("managed: invalid write document targets");
    } else if (input.targets !== undefined) {
      if (!Array.isArray(input.targets) || input.targets.length !== 1 || input.targets[0] !== "response")
        fail("managed: read-only document targets only response");
      targets = ["response"];
    }
  } else if (input.targets !== undefined)
    fail("managed: targets only allowed for document");
  if (!isRecord(input.variants))
    fail("managed: variants object required");
  const variantKeys = Object.keys(input.variants);
  for (const key of variantKeys)
    if (!RISK_ORDER.includes(key))
      fail(`managed: unknown variant ${key}`);
  const minIndex = RISK_ORDER.indexOf(minimum);
  const variants = {};
  for (let i = minIndex;i < RISK_ORDER.length; i += 1) {
    const risk = RISK_ORDER[i];
    if (!(risk in input.variants))
      fail(`managed: missing required variant ${risk}`);
    if (input.variants[risk] === null || input.variants[risk] === undefined)
      fail(`managed: variant ${risk} must not be null`);
  }
  for (const key of variantKeys) {
    const risk = key;
    if (RISK_ORDER.indexOf(risk) < minIndex)
      fail(`managed: variant ${key} below minimum`);
    const variant = parseVariant(input.variants[key], `managed.variants.${key}`, { version: 3, id, name, description, execution: "managed", access, delivery, risk: { minimum }, variants: {} });
    variants[risk] = variant;
  }
  const definition = { version: 3, id, name, description, execution: "managed", access, delivery, risk: { minimum }, variants, ...targets === undefined ? {} : { targets } };
  for (const risk of Object.keys(variants)) {
    const variant = variants[risk];
    if (delivery === "document" && access === "write" && targets?.includes("response"))
      validateBranch(definition, risk, variant, "response");
    if (delivery === "document" && access === "write" && targets?.includes("project-file"))
      validateBranch(definition, risk, variant, "project-file");
    if (!(delivery === "document" && access === "write"))
      validateBranch(definition, risk, variant);
  }
  enforcePublishedContract(definition);
  return deepFreeze(definition);
}
function compileVariant(definition, risk, target) {
  const variant = definition.variants[risk];
  if (variant === undefined)
    fail(`${definition.id}: variant ${risk} unavailable`);
  if (RISK_ORDER.indexOf(risk) < RISK_ORDER.indexOf(definition.risk.minimum))
    fail(`${definition.id}: variant ${risk} below minimum`);
  if (definition.delivery === "document" && definition.access === "write") {
    if (target === undefined)
      fail(`${definition.id}: target required for write document`);
    if (!definition.targets?.includes(target))
      fail(`${definition.id}: target ${target} not declared`);
  }
  if (definition.delivery !== "document" || definition.access !== "write")
    target = undefined;
  const effectiveStages = target === "response" ? variant.stages.filter((stage) => stage.when === undefined) : variant.stages;
  const effectiveStrategy = target === "response" ? "readonly" : variant.strategy;
  validateBranch(definition, risk, variant, target);
  return { definition, variant, effectiveStrategy, stages: effectiveStages };
}
function digestWorkflowDefinition(definition) {
  validateWorkflowDefinition(definition);
  return createHash("sha256").update(canonicalJson(definition)).digest("hex");
}

// src/workflow/yaml.ts
class YamlParseError extends Error {
  code = "INVALID_YAML";
  constructor(message) {
    super(message);
    this.name = "YamlParseError";
  }
}
function fail2(message) {
  throw new YamlParseError(message);
}
function stripComment(line) {
  let quote = "";
  for (let i = 0;i < line.length; i += 1) {
    const ch = line[i];
    if (quote !== "") {
      if (ch === quote)
        quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/u.test(line[i - 1] ?? "")))
      return line.slice(0, i);
  }
  return line;
}
function splitFlow(body) {
  const parts = [];
  let current = "";
  let depth = 0;
  let quote = "";
  for (const ch of body) {
    if (quote !== "") {
      current += ch;
      if (ch === quote)
        quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "{" || ch === "[")
      depth += 1;
    if (ch === "}" || ch === "]")
      depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (quote !== "")
    fail2("unterminated quote");
  if (depth !== 0)
    fail2("unbalanced flow collection");
  if (current.trim().length > 0)
    parts.push(current.trim());
  return parts;
}
function unquote(text2) {
  if (text2.startsWith('"') && text2.endsWith('"')) {
    try {
      return JSON.parse(text2);
    } catch {
      return text2.slice(1, -1);
    }
  }
  if (text2.startsWith("'") && text2.endsWith("'"))
    return text2.slice(1, -1).replace(/''/gu, "'");
  return text2;
}
function scalar(text2) {
  const value = text2.trim();
  if (value === "")
    return "";
  if (value.startsWith("{") || value.startsWith("["))
    return flow(value);
  if (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'"))
    return unquote(value);
  if (value === "true")
    return true;
  if (value === "false")
    return false;
  if (value === "null" || value === "~")
    return null;
  if (/^-?(?:0|[1-9]\d*)$/u.test(value))
    return Number(value);
  return value;
}
function flow(text2) {
  if (text2.startsWith("[")) {
    if (!text2.endsWith("]"))
      fail2("invalid flow sequence");
    return splitFlow(text2.slice(1, -1)).map((part) => scalar(part));
  }
  if (!text2.startsWith("{") || !text2.endsWith("}"))
    fail2("invalid flow map");
  const record = {};
  for (const part of splitFlow(text2.slice(1, -1))) {
    const index = findColon(part);
    if (index < 0)
      fail2(`invalid flow map entry: ${part}`);
    const key = part.slice(0, index).trim();
    if (key.length === 0 || key === "<<")
      fail2(`invalid flow key: ${key}`);
    if (Object.prototype.hasOwnProperty.call(record, key))
      fail2(`duplicate key: ${key}`);
    record[key] = scalar(part.slice(index + 1));
  }
  return record;
}
function findColon(text2) {
  let depth = 0;
  let quote = "";
  for (let i = 0;i < text2.length; i += 1) {
    const ch = text2[i];
    if (quote !== "") {
      if (ch === quote)
        quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{" || ch === "[")
      depth += 1;
    if (ch === "}" || ch === "]")
      depth -= 1;
    if (ch === ":" && depth === 0)
      return i;
  }
  return -1;
}
var BLOCK_SCALAR_OPENER = /:\s*[|>][-]?\s*$/u;
function preprocess(source) {
  if (typeof source !== "string")
    fail2("source must be string");
  const rawLines = source.replace(/\r$/gmu, "").split(`
`);
  const lines = [];
  let blockParent;
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (blockParent !== undefined) {
      const spaceIndent = /^ */u.exec(raw)[0].length;
      if (trimmed.length === 0 || spaceIndent > blockParent) {
        lines.push({ indent: spaceIndent, text: trimmed, raw, ...trimmed.length === 0 ? { blank: true } : {}, block: true });
        continue;
      }
      blockParent = undefined;
    }
    const leading = raw.slice(0, raw.length - raw.trimStart().length);
    if (leading.includes("\t"))
      fail2("tabs are not allowed in indentation");
    if (raw.includes("\t"))
      fail2("tabs are not allowed in structural YAML");
    const clean = stripComment(raw).replace(/\s+$/u, "");
    if (clean.trim().length === 0)
      continue;
    const text2 = clean.trim();
    if (text2 === "---" || text2 === "...")
      fail2("multi-document YAML is not supported");
    if (/(?:^|\s)[&*][A-Za-z0-9_-]+/u.test(clean))
      fail2("anchors and aliases are not supported");
    if (/^\s*<</u.test(clean))
      fail2("merge keys are not supported");
    if (/(?:^|\s)(?:!!|!<|![A-Za-z])/u.test(clean))
      fail2("YAML tags are not supported");
    const indent = clean.length - clean.trimStart().length;
    lines.push({ indent, text: text2, raw });
    if (BLOCK_SCALAR_OPENER.test(text2))
      blockParent = indent;
  }
  return lines;
}

class Parser {
  index = 0;
  lines;
  constructor(lines) {
    this.lines = lines;
  }
  parse() {
    if (this.lines.length === 0)
      fail2("empty document");
    const value = this.block(this.lines[0].indent);
    if (this.index < this.lines.length)
      fail2(`unexpected trailing content: ${this.lines[this.index].text}`);
    return value;
  }
  block(indent) {
    const line = this.lines[this.index];
    if (line === undefined)
      fail2("unexpected end of document");
    if (line.indent !== indent)
      fail2(`unexpected indentation: ${line.text}`);
    return line.text.startsWith("- ") || line.text === "-" ? this.sequence(indent) : this.mapping(indent);
  }
  mapping(indent) {
    const record = {};
    while (this.index < this.lines.length) {
      const line = this.lines[this.index];
      if (line.block === true)
        break;
      if (line.indent < indent)
        break;
      if (line.indent > indent)
        fail2(`unexpected indentation: ${line.text}`);
      if (line.text.startsWith("- ") || line.text === "-")
        fail2(`unexpected sequence in map: ${line.text}`);
      const colon = findColon(line.text);
      if (colon < 0)
        fail2(`invalid mapping entry: ${line.text}`);
      const key = line.text.slice(0, colon).trim();
      if (key.length === 0 || key === "<<")
        fail2(`invalid key: ${key}`);
      if (Object.prototype.hasOwnProperty.call(record, key))
        fail2(`duplicate key: ${key}`);
      const rest = line.text.slice(colon + 1).trim();
      this.index += 1;
      if (rest === "|" || rest === "|-" || rest === ">" || rest === ">-") {
        record[key] = this.blockScalar(indent, rest.startsWith(">"), rest.endsWith("-"));
      } else if (rest === "") {
        const next = this.lines[this.index];
        if (next === undefined || next.indent <= indent)
          record[key] = null;
        else
          record[key] = this.block(next.indent);
      } else {
        record[key] = scalar(rest);
      }
    }
    return record;
  }
  sequence(indent) {
    const list = [];
    while (this.index < this.lines.length) {
      const line = this.lines[this.index];
      if (line.block === true)
        break;
      if (line.indent < indent)
        break;
      if (line.indent > indent)
        fail2(`unexpected indentation: ${line.text}`);
      if (!(line.text.startsWith("- ") || line.text === "-"))
        break;
      const rest = line.text === "-" ? "" : line.text.slice(2).trim();
      this.index += 1;
      if (rest === "") {
        const next = this.lines[this.index];
        if (next === undefined || next.indent <= indent)
          list.push(null);
        else
          list.push(this.block(next.indent));
      } else if (rest.startsWith("{") || rest.startsWith("[")) {
        list.push(scalar(rest));
      } else {
        const colon = findColon(rest);
        if (colon >= 0) {
          const map = {};
          const key = rest.slice(0, colon).trim();
          const value = rest.slice(colon + 1).trim();
          map[key] = value === "" ? null : scalar(value);
          list.push(map);
        } else {
          list.push(scalar(rest));
        }
      }
    }
    return list;
  }
  blockScalar(parentIndent, folded, stripFinal) {
    const collected = [];
    let contentIndent;
    while (this.index < this.lines.length) {
      const line = this.lines[this.index];
      if (line.block !== true)
        break;
      if (line.blank === true) {
        collected.push("");
        this.index += 1;
        continue;
      }
      if (line.indent <= parentIndent)
        break;
      if (contentIndent === undefined)
        contentIndent = line.indent;
      collected.push(line.raw.slice(Math.min(contentIndent, line.raw.length)));
      this.index += 1;
    }
    while (collected.length > 0 && collected.at(-1) === "")
      collected.pop();
    let value;
    if (folded) {
      value = "";
      let pendingBlank = 0;
      let hasLine = false;
      for (const line of collected) {
        if (line === "") {
          pendingBlank += 1;
          continue;
        }
        if (!hasLine) {
          value = `${`
`.repeat(pendingBlank)}${line}`;
          hasLine = true;
        } else if (pendingBlank > 0)
          value += `${`
`.repeat(pendingBlank)}${line}`;
        else
          value += ` ${line}`;
        pendingBlank = 0;
      }
    } else {
      value = collected.join(`
`);
    }
    if (!stripFinal && value.length > 0)
      value += `
`;
    return value;
  }
}
function parseWorkflowYaml(source) {
  return new Parser(preprocess(source)).parse();
}

// src/workflow/loader.ts
var MAX_WORKFLOW_FILE_BYTES = 64 * 1024;
var MAX_WORKFLOW_DEFINITIONS = 128;
function sha256(value) {
  return createHash2("sha256").update(value).digest("hex");
}
function loadWorkflowFile(filePath) {
  let info;
  try {
    info = lstatSync(filePath);
  } catch (error) {
    return { diagnostic: { file: filePath, code: "READ_FAILED", message: String(error) } };
  }
  if (!info.isFile() || info.isSymbolicLink())
    return { diagnostic: { file: filePath, code: "NOT_REGULAR_FILE", message: "workflow source must be a regular file" } };
  if (info.size > MAX_WORKFLOW_FILE_BYTES)
    return { diagnostic: { file: filePath, code: "FILE_TOO_LARGE", message: `workflow file exceeds ${MAX_WORKFLOW_FILE_BYTES} bytes` } };
  let source;
  try {
    const buffer = readFileSync(filePath);
    source = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch (error) {
    const message = String(error);
    return { diagnostic: { file: filePath, code: message.includes("encoding") || message.includes("UTF-8") ? "INVALID_ENCODING" : "READ_FAILED", message } };
  }
  let raw;
  try {
    raw = parseWorkflowYaml(source);
  } catch (error) {
    const id = typeof raw === "object" && raw !== null && typeof raw.id === "string" ? raw.id : undefined;
    return { diagnostic: { file: filePath, code: "INVALID_YAML", message: error instanceof Error ? error.message : String(error), ...id === undefined ? {} : { id } } };
  }
  let definition;
  try {
    definition = validateWorkflowDefinition(raw);
  } catch (error) {
    const candidateId = raw !== null && typeof raw === "object" && typeof raw.id === "string" ? raw.id : undefined;
    return { diagnostic: { file: filePath, code: "INVALID_SCHEMA", message: error instanceof Error ? error.message : String(error), ...candidateId === undefined ? {} : { id: candidateId } } };
  }
  return { definition: Object.freeze({ id: definition.id, definition, sourcePath: filePath, sourceDigest: sha256(source), definitionDigest: sha256(JSON.stringify(definition)), fileName: path.basename(filePath) }) };
}
function loadWorkflowDirectory(directory) {
  let names;
  if (!existsSync(directory))
    return { directory, definitions: [], diagnostics: [] };
  try {
    names = readdirSync(directory).filter((name) => name.endsWith(".yaml") || name.endsWith(".yml")).sort();
  } catch (error) {
    return { directory, definitions: [], diagnostics: [{ file: directory, code: "DIRECTORY_READ_FAILED", message: String(error) }] };
  }
  const diagnostics = [];
  const loaded = new Map;
  const duplicateIds = new Set;
  let fileCount = 0;
  for (const name of names) {
    if (fileCount >= MAX_WORKFLOW_DEFINITIONS) {
      diagnostics.push({ file: path.join(directory, name), code: "TOO_MANY_DEFINITIONS", message: `more than ${MAX_WORKFLOW_DEFINITIONS} workflow files` });
      break;
    }
    fileCount += 1;
    const result = loadWorkflowFile(path.join(directory, name));
    if (result.diagnostic !== undefined) {
      diagnostics.push(result.diagnostic);
      continue;
    }
    const definition = result.definition;
    if (loaded.has(definition.id) || duplicateIds.has(definition.id)) {
      duplicateIds.add(definition.id);
      loaded.delete(definition.id);
      diagnostics.push({ file: definition.sourcePath, code: "DUPLICATE_ID", message: `duplicate workflow id: ${definition.id}`, id: definition.id });
      continue;
    }
    loaded.set(definition.id, definition);
  }
  for (const id of duplicateIds)
    for (let i = diagnostics.length - 1;i >= 0; i -= 1)
      if (diagnostics[i].code === "DUPLICATE_ID" && diagnostics[i].id === id && diagnostics[i].file !== path.join(directory, id)) {}
  return { directory, definitions: [...loaded.values()], diagnostics };
}

// src/workflow/registry.ts
class RegistryError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "RegistryError";
    this.code = code;
  }
}
function buildRegistrySnapshot(input) {
  const layers = [
    ...input.layers.filter((layer) => layer.source === "bundled"),
    ...input.layers.filter((layer) => layer.source === "global"),
    ...input.projectTrusted === true ? input.layers.filter((layer) => layer.source === "project") : []
  ];
  const effective = new Map;
  const blocked = new Set;
  const diagnostics = [];
  for (const layer of layers) {
    const result = loadWorkflowDirectory(layer.directory);
    diagnostics.push(...result.diagnostics.map((entry) => ({ ...entry, file: `${layer.source}:${entry.file}` })));
    const unknownBad = result.diagnostics.some((diag) => diag.id === undefined);
    const layerBadIds = new Set;
    const local = new Map;
    for (const def of result.definitions)
      local.set(def.id, def);
    if (unknownBad) {
      for (const id of [...effective.keys()]) {
        effective.delete(id);
        blocked.add(id);
      }
      for (const id of local.keys())
        blocked.add(id);
      continue;
    }
    for (const diag of result.diagnostics) {
      if (diag.id !== undefined) {
        layerBadIds.add(diag.id);
        effective.delete(diag.id);
        blocked.add(diag.id);
        local.delete(diag.id);
      }
    }
    for (const [id, def] of local) {
      if (layerBadIds.has(id))
        continue;
      effective.set(id, def);
      blocked.delete(id);
    }
  }
  if (input.projectTrusted !== true) {
    for (const diag of diagnostics)
      if (diag.file.startsWith("project:")) {}
  }
  const definitions = new Map([...effective.entries()].sort(([a], [b]) => a.localeCompare(b)));
  const revision = input.revision ?? 1;
  const rootIdentity = {
    bundled: input.layers.find((layer) => layer.source === "bundled")?.directory ?? "",
    global: input.layers.find((layer) => layer.source === "global")?.directory ?? "",
    ...input.layers.find((layer) => layer.source === "project") === undefined ? {} : { project: input.layers.find((layer) => layer.source === "project").directory },
    projectTrusted: input.projectTrusted === true
  };
  const digest = createHash3("sha256").update(canonicalJson({
    revision,
    rootIdentity,
    definitions: [...definitions.values()].map((entry) => ({ id: entry.id, source: entry.sourcePath, sourceDigest: entry.sourceDigest, definitionDigest: entry.definitionDigest, definition: entry.definition })),
    diagnostics,
    blocked: [...blocked].sort()
  })).digest("hex");
  const readonlyDefinitions = Object.freeze({
    size: definitions.size,
    get: (key) => definitions.get(key),
    has: (key) => definitions.has(key),
    entries: () => definitions.entries(),
    keys: () => definitions.keys(),
    values: () => definitions.values(),
    forEach: (callback, thisArg) => {
      definitions.forEach((value, key) => callback.call(thisArg, value, key, readonlyDefinitions));
    },
    [Symbol.iterator]: () => definitions.entries()
  });
  const readonlyBlocked = Object.freeze({
    size: blocked.size,
    has: (value) => blocked.has(value),
    entries: () => blocked.entries(),
    keys: () => blocked.keys(),
    values: () => blocked.values(),
    forEach: (callback, thisArg) => {
      blocked.forEach((value) => callback.call(thisArg, value, value, readonlyBlocked));
    },
    [Symbol.iterator]: () => blocked.values()
  });
  const snapshot = Object.freeze({
    revision,
    digest,
    rootIdentity: Object.freeze({ ...rootIdentity }),
    definitions: readonlyDefinitions,
    diagnostics: Object.freeze([...diagnostics]),
    blockedIds: readonlyBlocked,
    get(id) {
      return definitions.get(id);
    },
    catalog() {
      return Object.freeze([...definitions.values()].map(({ definition }) => Object.freeze({
        id: definition.id,
        name: definition.name,
        description: definition.description,
        execution: definition.execution,
        access: definition.access
      })));
    },
    select(selectionInput) {
      const selection = selectionInput.selection ?? { kind: "native" };
      if (selection.kind === "native")
        return;
      if (selection.kind === "pinned" || selection.kind === "explicit") {
        const loaded = definitions.get(selection.workflowId);
        if (loaded === undefined)
          throw new RegistryError(blocked.has(selection.workflowId) ? "WORKFLOW_DEGRADED" : "UNKNOWN_WORKFLOW", `unknown or unavailable workflow: ${selection.workflowId}`);
        return { kind: "managed", definition: loaded.definition, source: selection.kind, loaded };
      }
      if (selectionInput.proposal !== undefined) {
        const loaded = definitions.get(selectionInput.proposal.workflowId);
        if (loaded === undefined)
          throw new RegistryError(blocked.has(selectionInput.proposal.workflowId) ? "WORKFLOW_DEGRADED" : "UNKNOWN_WORKFLOW", `proposed workflow unavailable: ${selectionInput.proposal.workflowId}`);
        return { kind: "managed", definition: loaded.definition, source: "auto", loaded };
      }
      return;
    }
  });
  return snapshot;
}

// src/workflow/host.ts
import { createHash as createHash9, randomUUID as randomUUID3 } from "node:crypto";

// src/workflow/engine.ts
import { createHash as createHash8, randomUUID as randomUUID2 } from "node:crypto";
import { execFileSync as execFileSync2 } from "node:child_process";
import { closeSync as closeSync2, existsSync as existsSync6, mkdirSync as mkdirSync2, openSync as openSync2, readFileSync as readFileSync6, readdirSync as readdirSync2, unlinkSync as unlinkSync2, writeFileSync } from "node:fs";
import path7 from "node:path";

// src/workflow/journal.ts
import { closeSync, existsSync as existsSync2, fsyncSync, mkdirSync, openSync, readFileSync as readFileSync2, renameSync, statSync, ftruncateSync, unlinkSync, writeSync } from "node:fs";
import { createHash as createHash4 } from "node:crypto";
import path2 from "node:path";
class JournalError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "JournalError";
    this.code = code;
  }
}
function fsyncDir(dir) {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function hashRecord(record) {
  return createHash4("sha256").update(canonicalJson(record)).digest("hex");
}
function parseRecord(line) {
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new JournalError("JOURNAL_CORRUPT", "invalid JSON record");
  }
  if (parsed === null || typeof parsed !== "object")
    throw new JournalError("JOURNAL_CORRUPT", "journal record is not an object");
  const record = parsed;
  if (record.v !== 1 || typeof record.hash !== "string" || !("event" in record) || !Number.isInteger(record.seq) || record.seq < 1 || typeof record.prevHash !== "string" || !/^[0-9a-f]{64}$/u.test(record.prevHash)) {
    throw new JournalError("JOURNAL_CORRUPT", "journal record is malformed");
  }
  const body = {
    v: 1,
    seq: record.seq,
    prevHash: record.prevHash,
    event: record.event,
    ..."state" in record ? { state: record.state } : {}
  };
  if (hashRecord(body) !== record.hash)
    throw new JournalError("JOURNAL_CORRUPT", `journal hash mismatch at seq ${record.seq}`);
  return { ...body, hash: record.hash };
}

class Journal {
  dir;
  file;
  checkpointFile;
  maxBytes;
  maxSegments;
  last;
  constructor(dir, options = {}) {
    this.dir = dir;
    this.file = path2.join(dir, "events.jsonl");
    this.checkpointFile = path2.join(dir, "state.json");
    this.maxBytes = options.maxBytes ?? 4 * 1024 * 1024;
    this.maxSegments = Math.max(1, options.maxSegments ?? 4);
  }
  segmentPath(index) {
    return `${this.file}.${index}`;
  }
  segmentFiles() {
    const files = [];
    for (let index = this.maxSegments;index >= 1; index -= 1) {
      const file = this.segmentPath(index);
      if (existsSync2(file))
        files.push(file);
    }
    if (existsSync2(this.file))
      files.push(this.file);
    return files;
  }
  append(event, state) {
    mkdirSync(this.dir, { recursive: true, mode: 448 });
    if (this.last === undefined) {
      const records = this.replay();
      this.last = records.at(-1) === undefined ? { seq: 0, hash: "0".repeat(64) } : { seq: records.at(-1)?.seq, hash: records.at(-1)?.hash };
    }
    const body = {
      v: 1,
      seq: this.last.seq + 1,
      prevHash: this.last.hash,
      event,
      ...state === undefined ? {} : { state }
    };
    const record = { ...body, hash: hashRecord(body) };
    if (existsSync2(this.file) && statSync(this.file).size + Buffer.byteLength(JSON.stringify(record)) + 1 > this.maxBytes)
      this.rotate();
    const created = !existsSync2(this.file);
    const fd = openSync(this.file, "a", 384);
    try {
      writeSync(fd, `${JSON.stringify(record)}
`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (created)
      fsyncDir(this.dir);
    this.last = { seq: record.seq, hash: record.hash };
    return record;
  }
  replay() {
    const files = this.segmentFiles();
    if (files.length === 0)
      return [];
    const records = [];
    let previous;
    for (const file of files) {
      const text2 = readFileSync2(file, "utf8");
      if (text2.length === 0)
        continue;
      const trailingNewline = text2.endsWith(`
`);
      const lines = text2.split(`
`);
      if (trailingNewline)
        lines.pop();
      for (let index = 0;index < lines.length; index += 1) {
        const line = lines[index];
        let record;
        try {
          record = parseRecord(line);
        } catch (error) {
          if (file === this.file && !trailingNewline && index === lines.length - 1) {
            throw new JournalError("JOURNAL_TAIL_CORRUPT", `half-written journal tail at seq ${previous === undefined ? 1 : previous.seq + 1}`);
          }
          if (error instanceof JournalError)
            throw error;
          throw new JournalError("JOURNAL_CORRUPT", String(error));
        }
        if (previous !== undefined && (record.seq !== previous.seq + 1 || record.prevHash !== previous.hash)) {
          throw new JournalError("JOURNAL_CORRUPT", `journal record ${record.seq} is malformed or out of order`);
        }
        records.push(record);
        previous = record;
      }
    }
    this.last = records.length === 0 ? undefined : { seq: records.at(-1)?.seq, hash: records.at(-1)?.hash };
    return records;
  }
  repairTail() {
    if (!existsSync2(this.file))
      throw new JournalError("JOURNAL_CORRUPT", "journal file is missing");
    const text2 = readFileSync2(this.file, "utf8");
    if (text2.endsWith(`
`))
      throw new JournalError("JOURNAL_CORRUPT", "journal has no partial tail to repair");
    const boundary = text2.lastIndexOf(`
`);
    const prefix = boundary < 0 ? "" : text2.slice(0, boundary + 1);
    const removed = boundary < 0 ? text2 : text2.slice(boundary + 1);
    if (removed.length === 0)
      throw new JournalError("JOURNAL_CORRUPT", "journal has no partial tail to repair");
    this.replayAllExceptActiveTail(prefix);
    const auditPath = path2.join(this.dir, `events.jsonl.tail-corrupt.${Date.now()}.audit`);
    const auditFd = openSync(auditPath, "wx", 384);
    try {
      writeSync(auditFd, removed);
      fsyncSync(auditFd);
    } finally {
      closeSync(auditFd);
    }
    const fd = openSync(this.file, "r+");
    try {
      ftruncateSync(fd, Buffer.byteLength(prefix));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    fsyncDir(this.dir);
    return { removed, auditPath };
  }
  replayAllExceptActiveTail(activePrefix) {
    const records = [];
    let previous;
    for (const file of this.segmentFiles()) {
      const text2 = file === this.file ? activePrefix : readFileSync2(file, "utf8");
      if (text2.length === 0)
        continue;
      const lines = text2.split(`
`);
      if (text2.endsWith(`
`))
        lines.pop();
      for (const line of lines) {
        if (line.length === 0)
          continue;
        const record = parseRecord(line);
        if (previous !== undefined && (record.seq !== previous.seq + 1 || record.prevHash !== previous.hash)) {
          throw new JournalError("JOURNAL_CORRUPT", `journal record ${record.seq} is malformed or out of order`);
        }
        records.push(record);
        previous = record;
      }
    }
    return records;
  }
  rotate() {
    const oldest = this.segmentPath(this.maxSegments);
    if (existsSync2(oldest))
      unlinkSync(oldest);
    for (let index = this.maxSegments - 1;index >= 1; index -= 1) {
      const from = this.segmentPath(index);
      if (existsSync2(from))
        renameSync(from, this.segmentPath(index + 1));
    }
    renameSync(this.file, this.segmentPath(1));
    fsyncDir(this.dir);
  }
  checkpoint(state, options = {}) {
    const records = this.replay();
    const last = records.at(-1);
    if (last === undefined)
      throw new JournalError("JOURNAL_CORRUPT", "cannot checkpoint an empty journal");
    const record = { v: 1, lastSeq: last.seq, lastHash: last.hash, state };
    mkdirSync(this.dir, { recursive: true, mode: 448 });
    const temp = `${this.checkpointFile}.${process.pid}.tmp`;
    try {
      const fd = openSync(temp, "wx", 384);
      try {
        writeSync(fd, `${JSON.stringify(record)}
`);
        if (options.durable !== false)
          fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, this.checkpointFile);
      if (options.durable !== false)
        fsyncDir(this.dir);
    } catch (error) {
      try {
        unlinkSync(temp);
      } catch {}
      throw error;
    }
    return record;
  }
  restore() {
    const records = this.replay();
    const last = records.at(-1);
    const lastState = last?.state;
    if (!existsSync2(this.checkpointFile)) {
      return { records, ...lastState === undefined ? {} : { state: lastState } };
    }
    let parsed;
    try {
      parsed = JSON.parse(readFileSync2(this.checkpointFile, "utf8"));
    } catch {
      throw new JournalError("JOURNAL_CHECKPOINT_MISMATCH", "checkpoint is not valid JSON");
    }
    const checkpoint = parsed;
    if (checkpoint.v !== 1 || typeof checkpoint.lastSeq !== "number" || typeof checkpoint.lastHash !== "string" || !("state" in checkpoint)) {
      throw new JournalError("JOURNAL_CHECKPOINT_MISMATCH", "checkpoint shape is invalid");
    }
    const checkpointSeq = checkpoint.lastSeq;
    if (last === undefined || checkpointSeq > last.seq)
      throw new JournalError("JOURNAL_CHECKPOINT_MISMATCH", "checkpoint is ahead of journal tail");
    const atCheckpoint = records.find((record) => record.seq === checkpointSeq);
    if (atCheckpoint === undefined || atCheckpoint.hash !== checkpoint.lastHash)
      throw new JournalError("JOURNAL_CHECKPOINT_MISMATCH", "checkpoint does not match the journal");
    const after = records.filter((record) => record.seq > checkpointSeq);
    const state = after.length > 0 ? lastState ?? checkpoint.state : checkpoint.state;
    return { records, state };
  }
}

// src/workflow/check.ts
import { existsSync as existsSync3, readFileSync as readFileSync3 } from "node:fs";
import path3 from "node:path";
var PURPOSES = ["local-test", "build", "lint", "benchmark", "smoke"];
var PHASES = ["red-green", "green", "integration"];
var SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
function fail3(message) {
  throw new Error(`INVALID_CHECK: ${message}`);
}
function relativePath(value, what) {
  if (typeof value !== "string" || value.length === 0 || value.includes("\x00") || value.includes("..") || value.startsWith("/"))
    fail3(`${what} must be a relative path`);
}
function readCheckDefinitions(agentDir) {
  const file = path3.join(agentDir, "workflows", "checks.json");
  if (!existsSync3(file))
    return {};
  const raw = JSON.parse(readFileSync3(file, "utf8"));
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("workflows/checks.json must be an object");
  const result = {};
  for (const [id, value] of Object.entries(raw)) {
    const definition = validateCheckDefinition(value);
    if (definition.id !== id)
      throw new Error(`check id mismatch: ${id}`);
    result[id] = definition;
  }
  return result;
}
function validateCheckDefinition(input) {
  if (input === null || typeof input !== "object")
    fail3("definition must be an object");
  if (!SAFE_ID.test(input.id))
    fail3("id is invalid");
  if (!Array.isArray(input.argv) || input.argv.length === 0)
    fail3("argv must be non-empty");
  for (const arg of input.argv)
    if (typeof arg !== "string" || arg.includes("\x00"))
      fail3("argv must contain NUL-free strings");
  const [command, ...args] = input.argv;
  if (command === undefined)
    fail3("argv must be non-empty");
  if (["sh", "bash", "zsh"].includes(command) && args[0] === "-c")
    fail3("shell -c is not allowed");
  if (command === "eval")
    fail3("evaluated commands are not allowed");
  relativePath(input.cwd, "cwd");
  if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 900000)
    fail3("timeoutMs must be 1..900000");
  if (!Array.isArray(input.expectedExitCodes) || input.expectedExitCodes.length === 0)
    fail3("expectedExitCodes must be non-empty");
  for (const code of input.expectedExitCodes)
    if (!Number.isInteger(code))
      fail3("expectedExitCodes must be integers");
  if (!PURPOSES.includes(input.purpose))
    fail3("purpose is invalid");
  if (!PHASES.includes(input.phase))
    fail3("phase is invalid");
  if (!Array.isArray(input.dispatchInputs))
    fail3("dispatchInputs must be an array");
  for (const entry of input.dispatchInputs)
    relativePath(entry, "dispatchInputs");
  if (input.phase === "red-green") {
    if (input.redExpectedExitCodes === undefined || input.redExpectedExitCodes.length === 0)
      fail3("red-green checks require redExpectedExitCodes");
    if (input.redExpectedExitCodes.some((code) => code === 0))
      fail3("redExpectedExitCodes must not contain 0");
    if (input.regression === undefined)
      fail3("red-green checks require regression metadata");
    const regression = input.regression;
    if (!SAFE_ID.test(regression.id))
      fail3("regression id is invalid");
    if (typeof regression.expectedFailure !== "string" || regression.expectedFailure.length === 0)
      fail3("regression expectedFailure is required");
    if (regression.testInputs.length === 0)
      fail3("regression testInputs is required");
    for (const entry of regression.testInputs)
      relativePath(entry, "regression testInputs");
  }
  if (input.report !== undefined) {
    if (!["junit", "tap", "json"].includes(input.report.format))
      fail3("report format is invalid");
    relativePath(input.report.path, "report path");
  }
  return input;
}

// src/workflow/check-runner.ts
import { createHash as createHash6 } from "node:crypto";
import { existsSync as existsSync5, statSync as statSync3 } from "node:fs";
import { spawn } from "node:child_process";
import path5 from "node:path";
import { randomUUID } from "node:crypto";

// src/workflow/check-report.ts
import { createHash as createHash5 } from "node:crypto";
import { existsSync as existsSync4, lstatSync as lstatSync2, readFileSync as readFileSync4, realpathSync, statSync as statSync2 } from "node:fs";
import path4 from "node:path";
var MAX_REPORT_BYTES = 1024 * 1024;
function decodeXml(value) {
  return value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
}
function attr(attrs, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "u").exec(attrs);
  if (match === null)
    return;
  return decodeXml(match[1] ?? match[2] ?? "");
}
function parseJunit(content) {
  const cases = [];
  const pattern = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/gu;
  for (const match of content.matchAll(pattern)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const name = [attr(attrs, "classname"), attr(attrs, "name")].filter((entry) => entry !== undefined && entry.length > 0).join(".");
    if (name.length === 0)
      continue;
    if (/<error\b/u.test(body)) {
      const errorMatch = /<error\b([^>]*?)(?:\/>|>([\s\S]*?)<\/error>)/u.exec(body);
      const message = errorMatch === null ? undefined : attr(errorMatch[1] ?? "", "message") ?? decodeXml(errorMatch[2] ?? "").trim();
      cases.push({ name, status: "error", ...message === undefined || message.length === 0 ? {} : { message } });
    } else if (/<failure\b/u.test(body)) {
      const failureMatch = /<failure\b([^>]*?)(?:\/>|>([\s\S]*?)<\/failure>)/u.exec(body);
      const message = failureMatch === null ? undefined : attr(failureMatch[1] ?? "", "message") ?? decodeXml(failureMatch[2] ?? "").trim();
      cases.push({ name, status: "failed", ...message === undefined || message.length === 0 ? {} : { message } });
    } else if (/<skipped\b/u.test(body)) {
      cases.push({ name, status: "skipped" });
    } else {
      cases.push({ name, status: "passed" });
    }
  }
  return cases;
}
function parseTap(content) {
  const cases = [];
  const lines = content.split(`
`);
  for (let index = 0;index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (/^Bail out!/iu.test(line)) {
      cases.push({ name: "bail-out", status: "error", message: line });
      continue;
    }
    const match = /^(not ok|ok)\b\s*(?:\d+\s*)?(?:-\s*)?(.*)$/u.exec(line);
    if (match === null)
      continue;
    const ok = match[1] === "ok";
    const description = match[2] ?? "";
    const directive = /\s+#\s*(SKIP|TODO)\b(.*)$/iu.exec(description);
    const name = (directive === null ? description : description.slice(0, directive.index)).trim();
    if (name.length === 0)
      continue;
    const diagnostics = [];
    let inYaml = false;
    for (let next = index + 1;next < lines.length; next += 1) {
      const diagnostic = lines[next].trim();
      if (diagnostic === "---") {
        inYaml = true;
        continue;
      }
      if (inYaml) {
        if (diagnostic === "...") {
          inYaml = false;
          break;
        }
        if (diagnostic.length > 0)
          diagnostics.push(diagnostic);
        continue;
      }
      if (!diagnostic.startsWith("#"))
        break;
      diagnostics.push(diagnostic.replace(/^#\s*/u, ""));
    }
    const message = diagnostics.length === 0 ? undefined : diagnostics.join(`
`);
    if (directive !== null) {
      const kind = directive[1].toUpperCase();
      cases.push({ name, status: kind === "SKIP" ? "skipped" : "xfail", ...message === undefined ? {} : { message } });
    } else {
      cases.push({ name, status: ok ? "passed" : "failed", ...message === undefined ? {} : { message } });
    }
  }
  return cases;
}
function normalizeStatus(entry) {
  const raw = String(entry.status ?? entry.state ?? entry.outcome ?? "").toLowerCase();
  if (["passed", "pass", "ok", "success"].includes(raw))
    return "passed";
  if (["failed", "fail", "failure"].includes(raw))
    return "failed";
  if (["skipped", "skip", "pending"].includes(raw))
    return "skipped";
  if (["xfail", "todo", "expected_failure"].includes(raw))
    return "xfail";
  if (["error", "errored", "broken"].includes(raw))
    return "error";
  if (entry.passed === true || entry.ok === true)
    return "passed";
  if (entry.passed === false || entry.ok === false)
    return entry.error === true || entry.kind === "error" ? "error" : "failed";
  if (entry.skipped === true)
    return "skipped";
  return "error";
}
function parseJsonReport(content) {
  const parsed = JSON.parse(content);
  const list = Array.isArray(parsed) ? parsed : parsed !== null && typeof parsed === "object" ? parsed.tests ?? parsed.cases ?? parsed.results : undefined;
  if (!Array.isArray(list))
    return [];
  const cases = [];
  for (const item of list) {
    if (item === null || typeof item !== "object" || Array.isArray(item))
      continue;
    const entry = item;
    const nameValue = entry.name ?? entry.title ?? entry.test ?? entry.description;
    if (typeof nameValue !== "string" || nameValue.length === 0)
      continue;
    const status = normalizeStatus(entry);
    const messageValue = entry.message ?? entry.error ?? entry.failure ?? entry.stack;
    const message = typeof messageValue === "string" ? messageValue : messageValue !== undefined ? JSON.stringify(messageValue) : undefined;
    cases.push({ name: nameValue, status, ...message === undefined || message.length === 0 ? {} : { message } });
  }
  return cases;
}
function parseCheckReport(input) {
  const base = {
    format: input.contract.format,
    path: input.contract.path,
    digest: createHash5("sha256").update(input.content).digest("hex"),
    stale: input.stale
  };
  try {
    const cases = input.contract.format === "junit" ? parseJunit(input.content) : input.contract.format === "tap" ? parseTap(input.content) : parseJsonReport(input.content);
    if (cases.length === 0)
      return { ...base, cases, parseError: "REPORT_EMPTY" };
    return { ...base, cases };
  } catch (error) {
    return { ...base, cases: [], parseError: `REPORT_PARSE_FAILED:${error instanceof Error ? error.message : String(error)}` };
  }
}
function readCheckReport(input) {
  const file = path4.resolve(input.root, input.contract.path);
  if (!existsSync4(file)) {
    return { format: input.contract.format, path: input.contract.path, digest: "", stale: input.existedBefore, cases: [], parseError: "REPORT_MISSING" };
  }
  let content;
  try {
    const rootReal = realpathSync(input.root);
    const link = lstatSync2(file);
    if (link.isSymbolicLink() || !link.isFile())
      return { format: input.contract.format, path: input.contract.path, digest: "", stale: true, cases: [], parseError: "REPORT_NOT_FILE" };
    const real = realpathSync(file);
    const relative = path4.relative(rootReal, real);
    if (relative.length === 0 || relative.startsWith("..") || path4.isAbsolute(relative))
      return { format: input.contract.format, path: input.contract.path, digest: "", stale: true, cases: [], parseError: "REPORT_OUTSIDE_ROOT" };
    const stat = statSync2(file);
    if (!stat.isFile())
      return { format: input.contract.format, path: input.contract.path, digest: "", stale: true, cases: [], parseError: "REPORT_NOT_FILE" };
    if (stat.size > MAX_REPORT_BYTES)
      return { format: input.contract.format, path: input.contract.path, digest: "", stale: true, cases: [], parseError: "REPORT_TOO_LARGE" };
    const bytes = readFileSync4(file);
    if (bytes.byteLength > MAX_REPORT_BYTES)
      return { format: input.contract.format, path: input.contract.path, digest: createHash5("sha256").update(bytes).digest("hex"), stale: input.existedBefore, cases: [], parseError: "REPORT_TOO_LARGE" };
    content = bytes.toString("utf8");
  } catch (error) {
    return { format: input.contract.format, path: input.contract.path, digest: "", stale: input.existedBefore, cases: [], parseError: `REPORT_READ_FAILED:${error instanceof Error ? error.message : String(error)}` };
  }
  let afterMtimeMs;
  try {
    afterMtimeMs = statSync2(file).mtimeMs;
  } catch (error) {
    return { format: input.contract.format, path: input.contract.path, digest: "", stale: true, cases: [], parseError: `REPORT_STAT_FAILED:${error instanceof Error ? error.message : String(error)}` };
  }
  const stale = input.beforeMtimeMs !== undefined ? afterMtimeMs <= input.beforeMtimeMs : afterMtimeMs < input.startedAt;
  return parseCheckReport({ contract: input.contract, content, stale });
}
function matchingCases(summary, expectedCase) {
  if (expectedCase === undefined || expectedCase.length === 0)
    return summary.cases;
  return summary.cases.filter((entry) => entry.name === expectedCase);
}
function reportHealthy(summary) {
  return summary.stale !== true && summary.parseError === undefined && summary.cases.length > 0;
}
function redAssertionObserved(evidence, check) {
  if (evidence.cleanup !== "confirmed" || evidence.timedOut || evidence.signal !== null || evidence.exitCode === null)
    return false;
  if (!(check.redExpectedExitCodes ?? []).includes(evidence.exitCode))
    return false;
  const expectedFailure = check.regression?.expectedFailure ?? "";
  if (expectedFailure.length === 0)
    return false;
  const summary = evidence.report;
  if (summary === undefined || !reportHealthy(summary))
    return false;
  if (summary.cases.some((entry) => entry.status === "error" || entry.status === "skipped" || entry.status === "xfail"))
    return false;
  const matched = matchingCases(summary, check.report?.expectedCase);
  if (check.report?.expectedCase !== undefined && matched.length !== 1)
    return false;
  if (matched.length !== 1 || matched[0].status !== "failed")
    return false;
  return (matched[0].message ?? "").includes(expectedFailure);
}
function greenPassed(evidence, check) {
  if (evidence.cleanup !== "confirmed" || evidence.timedOut || evidence.signal !== null || evidence.exitCode === null)
    return false;
  if (!check.expectedExitCodes.includes(evidence.exitCode))
    return false;
  if (check.report === undefined)
    return true;
  const summary = evidence.report;
  if (summary === undefined || !reportHealthy(summary))
    return false;
  if (summary.cases.some((entry) => entry.status !== "passed"))
    return false;
  const matched = matchingCases(summary, check.report.expectedCase);
  if (check.report.expectedCase !== undefined)
    return matched.length === 1 && matched[0].status === "passed";
  return true;
}

// src/workflow/check-runner.ts
var MAX_OUTPUT_BYTES = 1024 * 1024;
function hash(value) {
  return createHash6("sha256").update(value).digest("hex");
}
function resolveExecutable(command, cwd, envPath) {
  if (command.includes("/")) {
    const absolute = path5.resolve(cwd, command);
    if (!existsSync5(absolute))
      throw new Error(`CHECK_EXECUTABLE_MISSING: ${command}`);
    return absolute;
  }
  for (const dir of (envPath ?? "").split(path5.delimiter)) {
    if (dir.length === 0)
      continue;
    const candidate = path5.join(dir, command);
    try {
      if (statSync3(candidate).isFile())
        return candidate;
    } catch {}
  }
  throw new Error(`CHECK_EXECUTABLE_MISSING: ${command}`);
}
function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}
async function runCheck(input) {
  const definition = validateCheckDefinition(input.definition);
  const cwd = path5.resolve(input.root, definition.cwd);
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", ...input.env };
  const executable = resolveExecutable(definition.argv[0], cwd, env.PATH);
  const argv = [executable, ...definition.argv.slice(1)];
  const startedAt = Date.now();
  const reportFile = definition.report === undefined ? undefined : path5.resolve(cwd, definition.report.path);
  const reportExistedBefore = reportFile === undefined ? false : existsSync5(reportFile);
  const reportBeforeMtimeMs = reportFile !== undefined && reportExistedBefore ? statSync3(reportFile).mtimeMs : undefined;
  return await new Promise((resolve, reject) => {
    const child = spawn(executable, argv.slice(1), { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let killTimer;
    const append = (current, chunk) => {
      if (current.length >= MAX_OUTPUT_BYTES)
        return current;
      return current + chunk.toString("utf8").slice(0, MAX_OUTPUT_BYTES - current.length);
    };
    child.stdout.on("data", (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr = append(stderr, chunk);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {}
      killTimer = setTimeout(() => {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }, 2000);
    }, definition.timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      if (killTimer !== undefined)
        clearTimeout(killTimer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (killTimer !== undefined)
        clearTimeout(killTimer);
      const alive = child.pid === undefined ? false : groupAlive(child.pid);
      const report = definition.report === undefined ? undefined : readCheckReport({ root: cwd, contract: definition.report, startedAt, existedBefore: reportExistedBefore, beforeMtimeMs: reportBeforeMtimeMs });
      resolve({
        id: randomUUID(),
        checkId: definition.id,
        argv,
        cwd,
        startedAt,
        endedAt: Date.now(),
        exitCode: code,
        signal,
        timedOut,
        cleanup: alive ? "unknown" : "confirmed",
        stdout,
        stderr,
        stdoutHash: hash(stdout),
        stderrHash: hash(stderr),
        ...report === undefined ? {} : { report }
      });
    });
  });
}

// src/workflow/scope.ts
import { execFileSync } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
import { readFileSync as readFileSync5 } from "node:fs";
import path6 from "node:path";
function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}
function untrackedContentDigest(root, statusZ) {
  const records = statusZ.split("\x00").filter((entry) => entry.length > 0);
  const files = records.filter((record) => record.startsWith("?? ")).map((record) => record.slice(3)).filter((relative) => relative.length > 0).sort();
  return files.map((relative) => {
    try {
      return { path: relative, sha256: createHash7("sha256").update(readFileSync5(path6.join(root, relative))).digest("hex") };
    } catch {
      return { path: relative, sha256: "MISSING" };
    }
  });
}
function parseStatus(statusZ) {
  const paths = [];
  const records = statusZ.split("\x00").filter((entry) => entry.length > 0);
  for (let index = 0;index < records.length; index += 1) {
    const record = records[index];
    const code = record.slice(0, 2);
    const target = record.slice(3);
    if (target.length > 0)
      paths.push(target);
    if (code.includes("R") || code.includes("C"))
      index += 1;
  }
  return [...new Set(paths)].sort();
}
function captureGitBaseline(root) {
  let head = null;
  try {
    head = git(root, ["rev-parse", "--verify", "HEAD"]).trim();
  } catch {
    head = null;
  }
  const statusZ = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const diff = head === null ? git(root, ["diff", "--binary", "--"]) : git(root, ["diff", "--binary", "HEAD", "--"]);
  const untracked = untrackedContentDigest(root, statusZ);
  const digest = createHash7("sha256").update(JSON.stringify({ head, statusZ, diff, untracked })).digest("hex");
  return { head, statusZ, changedPaths: parseStatus(statusZ), digest };
}
function matches(relative, pattern) {
  if (pattern === "." || pattern === "**")
    return true;
  if (pattern.endsWith("/**"))
    return relative === pattern.slice(0, -3) || relative.startsWith(`${pattern.slice(0, -3)}/`);
  return relative === pattern;
}
function validateScope(input) {
  const outOfScope = input.changedPaths.filter((changed) => !input.allowedPaths.some((pattern) => matches(changed, pattern)));
  return { ok: outOfScope.length === 0, outOfScope };
}
function committedChangedPaths(root, baseOid) {
  try {
    return [...new Set(git(root, ["diff", "--name-only", `${baseOid}..HEAD`, "--"]).split(`
`).filter((line) => line.length > 0))].sort();
  } catch {
    return [];
  }
}

// src/workflow/review-schema.ts
var REVIEW_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["version", "verdict", "dimensions", "summary", "findings", "coverage", "reviewedPackageDigest"],
  properties: {
    version: { const: 1 },
    verdict: { enum: ["pass", "fail", "blocked"] },
    dimensions: {
      type: "object",
      additionalProperties: false,
      required: ["spec", "quality"],
      properties: {
        spec: { enum: ["pass", "fail", "not_applicable"] },
        quality: { enum: ["pass", "fail", "not_applicable"] }
      }
    },
    summary: { type: "string", minLength: 1, maxLength: 4000 },
    reviewedPackageDigest: { type: "string", pattern: "^[0-9a-f]{64}$" },
    coverage: { type: "array", maxItems: 1000, items: { type: "string", minLength: 1, maxLength: 1024 } },
    findings: {
      type: "array",
      maxItems: 200,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "severity", "message", "evidenceRefs"],
        properties: {
          id: { type: "string", minLength: 1, maxLength: 128 },
          severity: { enum: ["critical", "high", "medium", "low"] },
          message: { type: "string", minLength: 1, maxLength: 4000 },
          evidenceRefs: { type: "array", maxItems: 100, items: { type: "string", minLength: 1, maxLength: 1024 } },
          file: { type: "string", maxLength: 1024 },
          line: { type: "integer", minimum: 0 }
        }
      }
    }
  }
});
class ReviewReportError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "ReviewReportError";
    this.code = code;
  }
}
var REPORT_KEYS = new Set(["version", "verdict", "dimensions", "summary", "findings", "coverage", "reviewedPackageDigest"]);
var DIMENSION_KEYS = new Set(["spec", "quality"]);
var FINDING_KEYS = new Set(["id", "severity", "message", "evidenceRefs", "file", "line"]);
var DIMENSIONS = ["pass", "fail", "not_applicable"];
var SEVERITIES = ["critical", "high", "medium", "low"];
function fail4(message) {
  throw new ReviewReportError("INVALID_REPORT", message);
}
function parseReviewReport(input, options = {}) {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    fail4("report must be an object");
  const value = input;
  for (const key of Object.keys(value))
    if (!REPORT_KEYS.has(key))
      fail4(`unexpected report field ${key}`);
  if (value.version !== 1)
    fail4("version must be 1");
  if (value.verdict !== "pass" && value.verdict !== "fail" && value.verdict !== "blocked")
    fail4("verdict is invalid");
  if (value.dimensions === null || typeof value.dimensions !== "object")
    fail4("dimensions must be an object");
  const dimensions = value.dimensions;
  for (const key of Object.keys(dimensions))
    if (!DIMENSION_KEYS.has(key))
      fail4(`unexpected dimension ${key}`);
  for (const key of ["spec", "quality"]) {
    if (typeof dimensions[key] !== "string" || !DIMENSIONS.includes(dimensions[key]))
      fail4(`dimension ${key} is invalid`);
  }
  if (options.kind !== "document" && (dimensions.spec === "not_applicable" || dimensions.quality === "not_applicable")) {
    throw new ReviewReportError("DIMENSION_REQUIRED", "code review requires both spec and quality dimensions");
  }
  if (typeof value.summary !== "string" || value.summary.length === 0 || value.summary.length > 4000)
    fail4("summary is invalid");
  if (typeof value.reviewedPackageDigest !== "string" || !/^[0-9a-f]{64}$/u.test(value.reviewedPackageDigest))
    fail4("reviewedPackageDigest must be a sha256 hex digest");
  if (!Array.isArray(value.coverage) || value.coverage.length > 1000 || value.coverage.some((entry) => typeof entry !== "string" || entry.length === 0 || entry.length > 1024))
    fail4("coverage must be an array of path strings");
  if (!Array.isArray(value.findings) || value.findings.length > 200)
    fail4("findings must be an array of at most 200");
  const findingIds = new Set;
  const findings = value.findings.map((item) => {
    if (item === null || typeof item !== "object")
      fail4("finding must be an object");
    const finding = item;
    for (const key of Object.keys(finding))
      if (!FINDING_KEYS.has(key))
        fail4(`unexpected finding field ${key}`);
    if (typeof finding.id !== "string" || finding.id.length === 0 || finding.id.length > 128)
      fail4("finding id is invalid");
    if (findingIds.has(finding.id))
      fail4(`duplicate finding id ${finding.id}`);
    findingIds.add(finding.id);
    if (typeof finding.severity !== "string" || !SEVERITIES.includes(finding.severity))
      fail4("finding severity is invalid");
    if (typeof finding.message !== "string" || finding.message.length === 0 || finding.message.length > 4000)
      fail4("finding message is invalid");
    if (!Array.isArray(finding.evidenceRefs) || finding.evidenceRefs.length > 100 || finding.evidenceRefs.some((entry) => typeof entry !== "string" || entry.length === 0 || entry.length > 1024))
      fail4("finding evidenceRefs is invalid");
    if (finding.file !== undefined && (typeof finding.file !== "string" || finding.file.length > 1024))
      fail4("finding file is invalid");
    if (finding.line !== undefined && (!Number.isSafeInteger(finding.line) || finding.line < 0))
      fail4("finding line is invalid");
    return {
      id: finding.id,
      severity: finding.severity,
      message: finding.message,
      evidenceRefs: finding.evidenceRefs,
      ...typeof finding.file === "string" ? { file: finding.file } : {},
      ...typeof finding.line === "number" ? { line: finding.line } : {}
    };
  });
  if (value.verdict === "pass" && findings.some((finding) => finding.severity === "critical" || finding.severity === "high")) {
    throw new ReviewReportError("VERDICT_CONTRADICTION", "pass verdict contradicts critical/high findings");
  }
  if (value.verdict === "pass") {
    if (dimensions.spec !== "pass")
      throw new ReviewReportError("VERDICT_CONTRADICTION", "pass verdict requires spec pass");
    if (options.kind !== "document" ? dimensions.quality !== "pass" : dimensions.quality === "fail") {
      throw new ReviewReportError("VERDICT_CONTRADICTION", "pass verdict contradicts failing quality dimension");
    }
  }
  return {
    version: 1,
    verdict: value.verdict,
    dimensions: { spec: dimensions.spec, quality: dimensions.quality },
    summary: value.summary,
    findings,
    coverage: value.coverage,
    reviewedPackageDigest: value.reviewedPackageDigest
  };
}

// src/workflow/engine.ts
function isRecord2(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
var RISK_ORDER2 = ["simple", "standard", "complex"];
function riskRank(risk) {
  return RISK_ORDER2.indexOf(risk);
}
function riskFloorFromGoalText(goal) {
  if (/(complex|architecture|migration|refactor across|architecture-wide|system-wide|multi-module|系统级|跨模块重构|迁移|并发|安全审计|公开\s*api|public\s*api)/iu.test(goal))
    return "complex";
  if (/(multiple files|integration|cross-module|多文件|集成|模块间)/iu.test(goal))
    return "standard";
  return "simple";
}
function maxRiskValue(left, right) {
  return riskRank(left) >= riskRank(right) ? left : right;
}
function parsePlanTasks(content) {
  if (!isRecord2(content) || !Array.isArray(content.tasks) || content.tasks.length === 0)
    throw new Error("TASKS_MISSING");
  const tasks = content.tasks.map((item, index) => {
    if (!isRecord2(item))
      throw new Error(`TASK_INVALID:${index}`);
    const id = typeof item.id === "string" && item.id.length > 0 ? item.id : "";
    const title = typeof item.title === "string" && item.title.length > 0 ? item.title : "";
    const brief = typeof item.brief === "string" && item.brief.length > 0 ? item.brief : "";
    if (!id || !title || !brief)
      throw new Error(`TASK_FIELDS_MISSING:${index}`);
    const strings = (value, field, required = true) => {
      if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
        if (!required && value === undefined)
          return [];
        throw new Error(`TASK_FIELD_INVALID:${index}:${field}`);
      }
      return value;
    };
    const acceptance = acceptanceIds(strings(item.acceptance, "acceptance", false), `TASK_ACCEPTANCE_INVALID:${id}`, true);
    return {
      id,
      title,
      brief,
      dependencies: strings(item.dependencies, "dependencies", false),
      ownedPaths: strings(item.ownedPaths, "ownedPaths", false),
      acceptance,
      checkIds: strings(item.checkIds, "checkIds", false)
    };
  });
  const seen = new Set;
  tasks.forEach((task, index) => {
    if (seen.has(task.id))
      throw new Error(`TASK_DUPLICATE_ID:${task.id}`);
    for (const dependency of task.dependencies) {
      if (!seen.has(dependency))
        throw new Error(`TASK_DEPENDENCY_INVALID:${task.id}:${dependency}`);
    }
    seen.add(task.id);
    if (task.checkIds.length === 0)
      throw new Error(`TASK_CHECKS_MISSING:${task.id}`);
    acceptanceIds(task.acceptance, `TASK_ACCEPTANCE_INVALID:${task.id}`, true);
  });
  return tasks;
}
function contentDigest(content) {
  return createHash8("sha256").update(canonicalJson(content)).digest("hex");
}
function acceptanceIds(value, where, allowEmpty = false) {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.trim().length === 0)) {
    throw new Error(`${where}: acceptance ids must be non-empty strings`);
  }
  const ids = value.map((entry) => entry.trim());
  if (!allowEmpty && ids.length === 0)
    throw new Error(`${where}: acceptance ids required`);
  if (new Set(ids).size !== ids.length)
    throw new Error(`${where}: duplicate acceptance id`);
  return ids;
}

class WorkflowEngine {
  agentDir;
  reviewer;
  agentPort;
  gateLease;
  workspaceClose;
  constructor(deps) {
    this.agentDir = deps.agentDir;
    this.reviewer = deps.reviewer;
    this.agentPort = deps.agentPort;
    this.gateLease = deps.gateLease;
    this.workspaceClose = deps.workspaceClose;
  }
  runDir(runId) {
    return path7.join(this.agentDir, "workflows", "v3", "runs", runId);
  }
  persist(run, event) {
    const dir = this.runDir(run.id);
    mkdirSync2(dir, { recursive: true, mode: 448 });
    const journal = new Journal(dir);
    journal.append(event, run);
    run.updatedAt = Date.now();
    journal.checkpoint(run, { durable: false });
  }
  load(runId) {
    const dir = this.runDir(runId);
    if (!existsSync6(path7.join(dir, "state.json")) && !existsSync6(path7.join(dir, "events.jsonl")))
      return;
    const restored = new Journal(dir).restore();
    return restored.state;
  }
  runIds() {
    const runsDir = path7.join(this.agentDir, "workflows", "v3", "runs");
    if (!existsSync6(runsDir))
      return [];
    return readdirSync2(runsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  }
  latestRunId(sessionId, activeOnly = false) {
    let latest;
    for (const id of this.runIds()) {
      try {
        const run = this.load(id);
        if (run === undefined)
          continue;
        if (sessionId !== undefined && run.sessionId !== sessionId)
          continue;
        if (activeOnly && (run.status === "completed" || run.status === "cancelled" || run.status === "blocked"))
          continue;
        if (latest === undefined || run.updatedAt > latest.updatedAt)
          latest = { id, updatedAt: run.updatedAt };
      } catch {}
    }
    return latest?.id;
  }
  async withEffect(run, effect, action, after) {
    const operationId = randomUUID2();
    run.inflight = { ...effect, operationId, ...effect.taskId === undefined ? {} : { taskId: effect.taskId }, startedAt: Date.now() };
    this.persist(run, { type: "EFFECT_INTENT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId });
    try {
      const value = await action();
      if (after !== undefined)
        after(value);
      delete run.inflight;
      this.persist(run, { type: "EFFECT_RECEIPT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: "completed" });
      return value;
    } catch (error) {
      delete run.inflight;
      this.persist(run, { type: "EFFECT_RECEIPT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: "failed", error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  create(input) {
    if (input.goal.trim().length === 0)
      throw new Error("GOAL_REQUIRED");
    if (input.loaded.definition.execution !== "managed")
      throw new Error("NOT_MANAGED_WORKFLOW");
    if (input.loaded.definition.delivery === "code" && !input.allowedPaths.length)
      throw new Error("G0_SCOPE_REQUIRED");
    const compiled = compileVariant(input.loaded.definition, input.risk, input.target ?? "response");
    const checks = readCheckDefinitions(this.agentDir);
    const redGreen = Object.values(checks).filter((check) => check.phase === "red-green");
    if (compiled.stages.some((stage) => stage.kind === "task-loop") && redGreen.length === 0)
      throw new Error("CHECK_MANIFEST_REQUIRED");
    const base = captureGitBaseline(input.root);
    const first = compiled.stages[0];
    if (first === undefined)
      throw new Error("EMPTY_WORKFLOW");
    const runId = randomUUID2();
    let root = input.root;
    let worktree;
    if (compiled.effectiveStrategy === "serial-sdd") {
      if (base.head === null)
        throw new Error("G0_GIT_REQUIRED");
      if (input.worktree !== undefined) {
        root = input.worktree.path;
        worktree = input.worktree;
      } else {
        const wt = path7.join(this.agentDir, "workflows", "v3", "worktrees", runId);
        mkdirSync2(path7.dirname(wt), { recursive: true, mode: 448 });
        execFileSync2("git", ["-C", input.root, "worktree", "add", "--detach", wt, base.head], { stdio: "ignore" });
        root = wt;
        worktree = { path: wt, baseOid: base.head };
      }
    }
    const now = Date.now();
    const run = {
      version: 3,
      id: runId,
      sessionId: input.sessionId,
      workflowId: input.loaded.id,
      definitionDigest: digestWorkflowDefinition(input.loaded.definition),
      definition: input.loaded.definition,
      variant: input.risk,
      risk: input.risk,
      strategy: compiled.effectiveStrategy,
      delivery: input.loaded.definition.delivery,
      target: input.target ?? "response",
      goal: input.goal,
      goalRevision: 1,
      root,
      originRoot: input.root,
      ...worktree === undefined ? {} : { worktree },
      ...input.workspaceRef === undefined ? {} : { workspaceRef: input.workspaceRef },
      allowedPaths: [...input.allowedPaths],
      stages: compiled.stages,
      checks,
      base,
      status: "ready",
      cursor: { stageId: first.id, step: "enter", round: 0, taskIndex: 0 },
      artifacts: [],
      checkRecords: [],
      reviews: [],
      rejectedReviewAttempts: [],
      approvals: [],
      taskBindings: [],
      repairs: 0,
      maxRepairs: Math.min(input.maxRepairs ?? compiled.variant.budget?.maxRepairRounds ?? 3, 10),
      delegations: 0,
      maxDelegations: Math.min(compiled.variant.budget?.maxDelegations ?? 16, 64),
      createdAt: now,
      updatedAt: now
    };
    this.persist(run, { type: "RUN_CREATED", runId: run.id, goal: run.goal, workflowId: run.workflowId, variant: run.variant, baseDigest: base.digest, strategy: run.strategy, ...worktree === undefined ? {} : { worktree: worktree.path } });
    return run;
  }
  currentStage(run) {
    const stage = run.stages.find((entry) => entry.id === run.cursor.stageId);
    if (stage === undefined)
      throw new Error(`STAGE_NOT_FOUND:${run.cursor.stageId}`);
    return stage;
  }
  nextStage(run) {
    const index = run.stages.findIndex((entry) => entry.id === run.cursor.stageId);
    const next = run.stages[index + 1];
    if (next === undefined) {
      run.cursor = { ...run.cursor, stageId: run.cursor.stageId, step: "complete" };
      return;
    }
    run.cursor = { ...run.cursor, stageId: next.id, step: "enter", taskIndex: 0 };
  }
  checkOf(run, phase, checkIds) {
    const all = Object.values(run.checks).filter((check) => checkIds === undefined || checkIds.includes(check.id));
    if (phase === "red-green")
      return all.filter((check) => check.phase === "red-green");
    if (phase === "green")
      return all.filter((check) => check.phase === "green" || check.phase === "red-green");
    return all.filter((check) => check.phase === "integration");
  }
  reportPaths(run) {
    return Object.values(run.checks).flatMap((check) => check.report === undefined ? [] : [check.report.path]);
  }
  changedPathsFrom(run, after) {
    const reportFiles = this.reportPaths(run);
    const committed = run.base.head === null ? [] : committedChangedPaths(run.root, run.base.head);
    return [...new Set([...run.base.changedPaths, ...after.changedPaths, ...committed])].filter((entry) => !reportFiles.includes(entry)).sort();
  }
  currentChangedPaths(run) {
    return this.changedPathsFrom(run, captureGitBaseline(run.root));
  }
  async runChecks(run, phase, stageId, checkIds, options = {}) {
    if (run.pendingLease !== undefined)
      return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
    const checks = phase === "red" ? this.checkOf(run, "red-green", checkIds) : phase === "green" ? this.checkOf(run, "green", checkIds) : this.checkOf(run, "integration");
    if (checks.length === 0)
      return { ok: false, reason: `CHECK_MISSING:${phase}` };
    for (let index = 0;index < checks.length; index += 1) {
      const check = checks[index];
      if (phase === "green" && check.phase === "red-green") {
        const red = [...run.checkRecords].reverse().find((record2) => record2.phase === "red" && record2.stageId === stageId && record2.checkId === check.id && record2.passed);
        if (red === undefined)
          return { ok: false, reason: `RED_CHECK_MISSING:${check.id}` };
        if (red.inputDigests === undefined)
          return { ok: false, reason: `REGRESSION_BINDING_MISSING:${check.id}` };
        if (contentDigest(red.inputDigests) !== contentDigest(this.checkInputDigests(run, check))) {
          return { ok: false, reason: `REGRESSION_INPUT_CHANGED:${check.id}` };
        }
      }
      const redInputDigests = phase === "red" ? this.checkInputDigests(run, check) : undefined;
      let leaseId;
      let leaseToken;
      if (this.gateLease !== undefined) {
        const rawRequestId = `${run.id}_${stageId}_${phase}_${check.id}_${run.checkRecords.length + 1}`;
        const cleaned = rawRequestId.replace(/[^A-Za-z0-9._-]/gu, "_");
        const requestId = cleaned.slice(0, 128);
        let grant;
        try {
          grant = await this.gateLease.tryAcquire({ ownerRef: run.id, requestId });
        } catch (error) {
          return { ok: false, reason: `GATE_LEASE_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}` };
        }
        if (!grant.granted || grant.leaseId === undefined || grant.token === undefined)
          return { ok: false, reason: `GATE_LEASE_BUSY:${grant.reason ?? "busy"}` };
        leaseId = grant.leaseId;
        leaseToken = grant.token;
        run.pendingLease = { leaseId, requestId };
        this.persist(run, { type: "CHECK_LEASE_ACQUIRED", runId: run.id, stageId, checkId: check.id, requestId });
      }
      let passed = false;
      let record;
      try {
        await this.withEffect(run, { kind: "check", stageId, ...check.id === undefined ? {} : { taskId: check.id } }, () => runCheck({ definition: check, root: run.root }), (evidence) => {
          passed = phase === "red" ? redAssertionObserved(evidence, check) : greenPassed(evidence, check);
          record = { id: randomUUID2(), checkId: check.id, phase, stageId, evidence, passed, ...redInputDigests === undefined ? {} : { inputDigests: redInputDigests } };
          run.checkRecords.push(record);
          this.persist(run, { type: "CHECK_RECORDED", runId: run.id, checkId: check.id, phase, evidenceId: record.id, exitCode: evidence.exitCode, cleanup: evidence.cleanup, timedOut: evidence.timedOut, passed });
          if (passed) {
            if (index === checks.length - 1)
              options.onPassed?.();
          } else
            options.onFailed?.(phase === "red" ? "RED_ASSERTION_NOT_OBSERVED" : `GREEN_NOT_PASSED:${check.id}`);
        });
      } catch (error) {
        if (leaseId !== undefined && leaseToken !== undefined && this.gateLease !== undefined) {
          try {
            const released = await this.gateLease.release({ leaseId, token: leaseToken });
            if (released.released) {
              delete run.pendingLease;
              this.persist(run, { type: "CHECK_LEASE_RELEASED", runId: run.id, stageId, checkId: check.id });
            } else {
              this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: "release_false" });
              return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
            }
          } catch {
            this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: "release_threw" });
            return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
          }
        }
        return { ok: false, reason: `CHECK_EXECUTION_ERROR:${error instanceof Error ? error.message : String(error)}` };
      }
      if (leaseId !== undefined && leaseToken !== undefined && this.gateLease !== undefined) {
        try {
          const released = await this.gateLease.release({ leaseId, token: leaseToken });
          if (!released.released) {
            this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: "release_false" });
            return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
          }
          delete run.pendingLease;
          this.persist(run, { type: "CHECK_LEASE_RELEASED", runId: run.id, stageId, checkId: check.id });
        } catch (error) {
          this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: error instanceof Error ? error.message : String(error) });
          return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
        }
      }
      if (!passed)
        return { ok: false, reason: phase === "red" ? "RED_ASSERTION_NOT_OBSERVED" : `GREEN_NOT_PASSED:${check.id}` };
    }
    return { ok: true };
  }
  async runReview(run, stageId, target, agent, options = {}) {
    if (this.reviewer === undefined)
      return { ok: false, reason: "REVIEWER_UNAVAILABLE" };
    if (run.delegations >= run.maxDelegations)
      return { ok: false, reason: "DELEGATION_BUDGET_EXHAUSTED" };
    run.delegations += 1;
    const after = captureGitBaseline(run.root);
    const changedPaths = this.changedPathsFrom(run, after);
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok)
      return { ok: false, reason: `SCOPE_VIOLATION:${scope.outOfScope.join(",")}` };
    const targetArtifact = this.findArtifact(run, target);
    const packageDigest = targetArtifact === undefined ? after.digest : contentDigest({ snapshot: after.digest, target: { id: targetArtifact.id, digest: targetArtifact.digest, content: targetArtifact.content } });
    const reviewTargetKind = options.changeset === true ? "changeset" : targetArtifact === undefined ? "external" : targetArtifact.type;
    const effectiveTarget = options.taskId === undefined ? target : `${target}@${options.taskId}`;
    const reviewKind = reviewTargetKind === "document" ? "document" : "code";
    let outcome = { ok: false, reason: "REVIEW_NOT_COMPLETED" };
    try {
      await this.withEffect(run, { kind: "review", stageId }, () => this.reviewer.review({ run, stageId, agent, target: effectiveTarget, packageDigest, changedPaths }), (result) => {
        let report;
        try {
          report = parseReviewReport(result.raw, { kind: reviewKind === "document" ? "document" : "code" });
        } catch (error) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, `REVIEW_SCHEMA_INVALID:${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        const attemptUsed = run.reviews.some((entry) => entry.attempt.runId === result.attempt.runId && entry.attempt.attemptId === result.attempt.attemptId) || run.rejectedReviewAttempts.some((entry) => entry.runId === result.attempt.runId && entry.attemptId === result.attempt.attemptId);
        if (attemptUsed) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_ATTEMPT_REUSED");
          return;
        }
        if (report.reviewedPackageDigest !== packageDigest) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_PACKAGE_DIGEST_MISMATCH");
          return;
        }
        const priorSameTarget = [...run.reviews].reverse().find((entry) => entry.target === effectiveTarget && entry.stageId !== stageId);
        if (priorSameTarget !== undefined && priorSameTarget.packageDigest !== packageDigest) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "DUAL_PASS_SNAPSHOT_MISMATCH");
          return;
        }
        if (!this.reviewCoverageValid(report, effectiveTarget, targetArtifact, changedPaths)) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_COVERAGE_MISSING");
          return;
        }
        const afterReview = captureGitBaseline(run.root);
        if (afterReview.digest !== after.digest) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_SNAPSHOT_DRIFT");
          return;
        }
        if (!result.fresh) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_NOT_FRESH");
          return;
        }
        const record = { id: randomUUID2(), stageId, target: effectiveTarget, attempt: result.attempt, fresh: result.fresh, packageDigest, report };
        run.reviews.push(record);
        run.updatedAt = Date.now();
        this.persist(run, { type: "REVIEW_RECORDED", runId: run.id, stageId, reviewId: record.id, verdict: report.verdict, attempt: result.attempt, fresh: result.fresh, packageDigest });
        const allowFailedReport = run.strategy === "readonly" && run.delivery === "report";
        if (report.verdict !== "pass") {
          outcome = allowFailedReport ? { ok: true, failed: true } : { ok: false, reason: `REVIEW_${report.verdict.toUpperCase()}` };
          if (outcome.ok)
            options.onAccepted?.(record);
          return;
        }
        if (report.dimensions.spec !== "pass" || reviewKind === "code" && report.dimensions.quality !== "pass" || reviewKind === "document" && report.dimensions.quality === "fail") {
          outcome = { ok: false, reason: "REVIEW_DIMENSIONS_FAILED" };
          return;
        }
        if (report.findings.some((finding) => finding.severity === "critical" || finding.severity === "high")) {
          outcome = { ok: false, reason: "REVIEW_HIGH_FINDING" };
          return;
        }
        outcome = { ok: true };
        options.onAccepted?.(record);
      });
    } catch (error) {
      return { ok: false, reason: `REVIEWER_ERROR:${error instanceof Error ? error.message : String(error)}` };
    }
    return outcome;
  }
  reviewMatchesSnapshot(run, review, after) {
    const baseTarget = review.target.split("@")[0] ?? review.target;
    const targetArtifact = this.findArtifact(run, baseTarget);
    const expected = targetArtifact === undefined ? after.digest : contentDigest({ snapshot: after.digest, target: { id: targetArtifact.id, digest: targetArtifact.digest, content: targetArtifact.content } });
    return review.packageDigest === expected;
  }
  reviewCoverageValid(report, target, targetArtifact, changedPaths) {
    const covered = new Set(report.coverage);
    const baseTarget = target.split("@")[0] ?? target;
    if (changedPaths.some((entry) => !covered.has(entry)))
      return false;
    if (targetArtifact !== undefined && !covered.has(targetArtifact.id))
      return false;
    if (targetArtifact === undefined && changedPaths.length === 0 && !covered.has(baseTarget))
      return false;
    return report.coverage.length > 0;
  }
  recordRejectedReview(run, stageId, attempt, reason) {
    run.rejectedReviewAttempts.push({ ...attempt });
    this.persist(run, { type: "REVIEW_REJECTED", runId: run.id, stageId, attempt, reason });
    return { ok: false, reason };
  }
  stageIndex(run, stageId) {
    return run.stages.findIndex((entry) => entry.id === stageId);
  }
  invalidateFromStage(run, stageId) {
    const index = this.stageIndex(run, stageId);
    if (index < 0)
      return;
    const stageIndexById = new Map(run.stages.map((stage, position) => [stage.id, position]));
    run.artifacts = run.artifacts.filter((artifact) => (stageIndexById.get(artifact.stageId) ?? -1) < index);
    run.approvals = run.approvals.filter((approval) => (stageIndexById.get(approval.stageId) ?? -1) < index);
    run.reviews = run.reviews.filter((review) => (stageIndexById.get(review.stageId) ?? -1) < index);
  }
  returnToStage(run, stageId, reason) {
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    this.invalidateFromStage(run, stageId);
    run.status = "running";
    run.cursor = { ...run.cursor, stageId, step: "enter", taskIndex: 0 };
    this.persist(run, { type: "RETURN_STAGE", runId: run.id, stageId, reason });
    this.persist(run, { type: "STEP", runId: run.id, stageId, step: "enter" });
    return { run, action: "awaiting-submit", reason, prompt: `return to ${stageId}: ${reason}` };
  }
  handleReviewFailure(run, stage, target, reason) {
    const targetArtifact = this.findArtifact(run, target);
    if (targetArtifact !== undefined) {
      const producer = run.stages.find((entry) => entry.id === targetArtifact.stageId);
      if (producer !== undefined && producer.kind !== "complete" && producer.kind !== "approval") {
        const latestReview = [...run.reviews].reverse().find((entry) => entry.stageId === stage.id);
        const evidenceInsufficient = /EVIDENCE_INSUFFICIENT/u.test(reason) || latestReview?.report.findings.some((finding) => /EVIDENCE_INSUFFICIENT/u.test(finding.message)) === true;
        if (evidenceInsufficient && targetArtifact.type === "document" && producer.kind === "agent" && (producer.inputs?.length ?? 0) > 0) {
          const upstream = (producer.inputs ?? []).map((id) => this.findArtifact(run, id)).filter((artifact) => artifact !== undefined).sort((left, right) => this.stageIndex(run, left.stageId) - this.stageIndex(run, right.stageId))[0];
          if (upstream !== undefined) {
            if (run.repairs >= run.maxRepairs) {
              const blockedReason = `REPAIR_LIMIT:EVIDENCE_INSUFFICIENT:${upstream.stageId}`;
              return this.block(run, blockedReason);
            }
            run.repairs += 1;
            this.persist(run, { type: "EVIDENCE_INVALIDATED", runId: run.id, reason: "EVIDENCE_INSUFFICIENT", stageId: upstream.stageId });
            return this.returnToStage(run, upstream.stageId, "EVIDENCE_INSUFFICIENT");
          }
        }
        return this.returnToStage(run, producer.id, reason);
      }
    }
    return this.repairOrBlock(run, reason);
  }
  restoreTaskCursor(run, taskLoopId, taskIndex, reason) {
    run.status = "repairing";
    delete run.taskPhase;
    delete run.taskFailure;
    run.cursor = { ...run.cursor, stageId: taskLoopId, step: "red", taskIndex, round: run.cursor.round + 1 };
    this.persist(run, { type: "EVIDENCE_INVALIDATED", runId: run.id, reason, taskIndex });
  }
  repairOrBlock(run, reason, step = "green") {
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    run.repairs += 1;
    if (run.repairs > run.maxRepairs) {
      run.status = "blocked";
      run.blockReason = `REPAIR_LIMIT:${reason}`;
      this.persist(run, { type: "BLOCKED", runId: run.id, reason: run.blockReason });
      return { run, action: "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    }
    const taskLoop = run.stages.find((stage) => stage.kind === "task-loop");
    if (taskLoop === undefined) {
      run.status = "blocked";
      run.blockReason = `BLOCKED:${reason}`;
      this.persist(run, { type: "BLOCKED", runId: run.id, reason: run.blockReason });
      return { run, action: "blocked", reason: run.blockReason };
    }
    run.status = "repairing";
    delete run.taskPhase;
    delete run.taskFailure;
    run.cursor = { ...run.cursor, stageId: taskLoop.id, step, round: run.cursor.round + 1 };
    this.persist(run, { type: "REPAIRING", runId: run.id, reason, step: run.cursor.step, round: run.cursor.round });
    return { run, action: "awaiting-submit", ...reason === undefined ? {} : { reason }, prompt: `repair required: ${reason}` };
  }
  findArtifact(run, id) {
    return [...run.artifacts].reverse().find((entry) => entry.id === id);
  }
  validateArtifact(output, content, options = {}, run) {
    if (!isRecord2(content))
      throw new Error("INVALID_ARTIFACT:object required");
    if (output.type === "requirements") {
      try {
        acceptanceIds(content.acceptance, "INVALID_ARTIFACT:acceptance");
      } catch {
        throw new Error("INVALID_ARTIFACT:acceptance required");
      }
      if (typeof content.goal !== "string" || content.goal.trim().length === 0)
        throw new Error("INVALID_ARTIFACT:goal required");
    } else if (output.type === "spec") {
      if (typeof content.summary !== "string" || typeof content.design !== "string" || !Array.isArray(content.acceptance) || !Array.isArray(content.risks))
        throw new Error("INVALID_ARTIFACT:spec shape");
      let specAcceptance;
      try {
        specAcceptance = acceptanceIds(content.acceptance, "INVALID_ARTIFACT:spec acceptance");
      } catch {
        throw new Error("INVALID_ARTIFACT:spec acceptance required");
      }
      const required = run === undefined ? [] : this.requiredAcceptance(run);
      if (required.length > 0) {
        const specSet = new Set(specAcceptance);
        const reqSet = new Set(required);
        for (const id of required)
          if (!specSet.has(id))
            throw new Error(`INVALID_ARTIFACT:spec acceptance missing ${id}`);
        for (const id of specAcceptance)
          if (!reqSet.has(id))
            throw new Error(`INVALID_ARTIFACT:spec acceptance unknown ${id}`);
      }
    } else if (output.type === "plan") {
      return { ...content, tasks: parsePlanTasks(content) };
    } else if (output.type === "report" || output.type === "document") {
      if (typeof content.body !== "string" || content.body.trim().length === 0 || !Array.isArray(content.coverage) || !Array.isArray(content.evidenceRefs))
        throw new Error(`INVALID_ARTIFACT:${output.type} shape`);
    } else if (output.type === "review") {
      parseReviewReport(content, { kind: options.reviewKind ?? "code" });
    } else if (output.type === "findings") {
      if (!Array.isArray(content.findings) && !(Array.isArray(content.globalIds) && Array.isArray(content.members) && isRecord2(content.verifier)))
        throw new Error("INVALID_ARTIFACT:findings shape");
    }
    return content;
  }
  requiredAcceptance(run) {
    const req = [...run.artifacts].reverse().find((entry) => entry.type === "requirements");
    if (req !== undefined && isRecord2(req.content))
      return acceptanceIds(req.content.acceptance, "requirements");
    const spec = [...run.artifacts].reverse().find((entry) => entry.type === "spec");
    if (spec !== undefined && isRecord2(spec.content))
      return acceptanceIds(spec.content.acceptance, "spec acceptance");
    return [];
  }
  latestConfirmedCheckRecord(run, phase, checkId, check) {
    const record = [...run.checkRecords].reverse().find((entry) => entry.phase === phase && entry.checkId === checkId);
    if (record === undefined || !record.passed)
      return;
    if (record.evidence === undefined || record.evidence.cleanup !== "confirmed")
      return;
    if (phase === "red" && check !== undefined) {
      if (record.inputDigests === undefined)
        return;
      if (contentDigest(record.inputDigests) !== contentDigest(this.checkInputDigests(run, check)))
        return;
    }
    return record;
  }
  verifyAcceptanceEvidence(run, snapshotDigest) {
    const required = this.requiredAcceptance(run);
    if (required.length === 0)
      return { ok: true, records: [] };
    const planArtifact = [...run.artifacts].reverse().find((entry) => entry.type === "plan");
    const planTasks = planArtifact === undefined ? undefined : parsePlanTasks(planArtifact.content);
    const taskLoop = run.stages.find((stage) => stage.kind === "task-loop");
    const records = [];
    for (const acceptanceId of required) {
      if (planTasks !== undefined) {
        const matching = planTasks.filter((task) => task.acceptance.includes(acceptanceId));
        if (matching.length === 0)
          return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING:${acceptanceId}` };
        if (taskLoop === undefined) {
          const artifactRefs = run.artifacts.filter((entry) => entry.type === "requirements" || entry.type === "spec" || entry.type === "plan").map((entry) => entry.id);
          records.push({ acceptanceId, verificationMethod: "plan-artifact", checkIds: [], evidenceRefs: artifactRefs, snapshotDigest, verified: true, verifiedAt: Date.now(), taskIds: matching.map((task) => task.id) });
          continue;
        }
        const checkIds2 = new Set;
        const evidenceRefs2 = new Set;
        const taskIds = [];
        for (const task of matching) {
          taskIds.push(task.id);
          if (run.strategy === "serial-sdd") {
            const binding = run.taskBindings.find((entry) => entry.taskId === task.id);
            if (binding === undefined)
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_BINDING:${acceptanceId}:${task.id}` };
            if (binding.manifestDigest !== this.manifestDigest() || contentDigest(binding.checkDigests) !== contentDigest(this.taskCheckDigests(run, task)) || this.taskInputsChanged(binding, this.taskInputDigests(run, task))) {
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_STALE:${acceptanceId}:${task.id}` };
            }
          }
          if (task.checkIds.length === 0)
            return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_CHECK:${acceptanceId}:${task.id}` };
          for (const checkId of task.checkIds) {
            const check = Object.values(run.checks).find((entry) => entry.id === checkId);
            if (check === undefined)
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_CHECK:${acceptanceId}:${checkId}` };
            if (check.phase === "red-green") {
              const red = this.latestConfirmedCheckRecord(run, "red", checkId, check);
              if (red === undefined)
                return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${checkId}:red` };
              evidenceRefs2.add(red.id);
            }
            const greenPhase = check.phase === "integration" ? "integration" : "green";
            const green = this.latestConfirmedCheckRecord(run, greenPhase, checkId, check);
            if (green === undefined)
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${checkId}` };
            evidenceRefs2.add(green.id);
            checkIds2.add(checkId);
          }
          if (run.strategy === "serial-sdd") {
            const review = [...run.reviews].reverse().find((entry) => entry.fresh && entry.report.verdict === "pass" && entry.target === `changeset@${task.id}`);
            if (review === undefined)
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${acceptanceId}:${task.id}` };
            evidenceRefs2.add(review.id);
          }
        }
        records.push({ acceptanceId, verificationMethod: "plan-task", checkIds: [...checkIds2].sort(), evidenceRefs: [...evidenceRefs2], snapshotDigest, verified: true, verifiedAt: Date.now(), taskIds });
        continue;
      }
      const reviews = run.reviews.filter((entry) => entry.fresh && entry.report.verdict === "pass");
      if (taskLoop === undefined) {
        const acceptanceArtifacts = run.artifacts.filter((entry) => entry.type === "requirements" || entry.type === "spec");
        const artifactIds = new Set(acceptanceArtifacts.map((entry) => entry.id));
        const boundReviews = reviews.filter((entry) => artifactIds.has(entry.target.split("@")[0] ?? entry.target));
        if (boundReviews.length > 0) {
          records.push({ acceptanceId, verificationMethod: "review", checkIds: [], evidenceRefs: boundReviews.map((entry) => entry.id), snapshotDigest, verified: true, verifiedAt: Date.now() });
          continue;
        }
        const approvals = run.approvals.filter((approval) => acceptanceArtifacts.some((artifact) => artifact.id === approval.target && artifact.digest === approval.digest));
        if (approvals.length === 0)
          return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${acceptanceId}` };
        records.push({ acceptanceId, verificationMethod: "requirements-approval", checkIds: [], evidenceRefs: [...acceptanceArtifacts.map((entry) => entry.id), ...approvals.map((approval) => `approval:${approval.target}`)], snapshotDigest, verified: true, verifiedAt: Date.now() });
        continue;
      }
      const redGreenChecks = Object.values(run.checks).filter((check) => check.phase === "red-green");
      const integrationChecks = Object.values(run.checks).filter((check) => check.phase === "integration");
      if (redGreenChecks.length === 0 || integrationChecks.length === 0)
        return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_CHECKS:${acceptanceId}` };
      const checkIds = new Set;
      const evidenceRefs = new Set;
      for (const check of Object.values(run.checks)) {
        if (check.phase === "red-green") {
          const red = this.latestConfirmedCheckRecord(run, "red", check.id, check);
          if (red === undefined)
            return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}:red` };
          evidenceRefs.add(red.id);
          const green = this.latestConfirmedCheckRecord(run, "green", check.id, check);
          if (green === undefined)
            return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}` };
          evidenceRefs.add(green.id);
          checkIds.add(check.id);
        } else if (check.phase === "green") {
          const green = this.latestConfirmedCheckRecord(run, "green", check.id, check);
          if (green === undefined)
            return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}` };
          evidenceRefs.add(green.id);
          checkIds.add(check.id);
        } else if (check.phase === "integration") {
          const integration = this.latestConfirmedCheckRecord(run, "integration", check.id, check);
          if (integration === undefined)
            return { ok: false, reason: `ACCEPTANCE_EVIDENCE_INVALID:${acceptanceId}:${check.id}` };
          evidenceRefs.add(integration.id);
          checkIds.add(check.id);
        }
      }
      if (reviews.length === 0)
        return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${acceptanceId}` };
      for (const review of reviews)
        evidenceRefs.add(review.id);
      records.push({ acceptanceId, verificationMethod: "inline-task-loop", checkIds: [...checkIds].sort(), evidenceRefs: [...evidenceRefs], snapshotDigest, verified: true, verifiedAt: Date.now() });
    }
    return { ok: true, records };
  }
  storeArtifact(run, stageId, output, content, options = {}) {
    const validated = this.validateArtifact(output, content, options, run);
    if (output.type === "plan") {
      const required = this.requiredAcceptance(run);
      if (required.length > 0) {
        const tasks = parsePlanTasks(validated);
        const covered = new Set(tasks.flatMap((task) => task.acceptance));
        for (const id of required)
          if (!covered.has(id))
            throw new Error(`ACCEPTANCE_UNCOVERED:${id}`);
      }
    }
    const digest = contentDigest(validated);
    run.artifacts.push({ id: output.id, type: output.type, digest, content: validated, stageId });
    this.persist(run, { type: "ARTIFACT", runId: run.id, stageId, artifactId: output.id, artifactType: output.type, digest });
  }
  async runFanout(run, stage) {
    if (this.agentPort === undefined)
      return { ok: false, reason: "AGENT_PORT_UNAVAILABLE" };
    if (run.delegations + stage.agents.length + 1 > run.maxDelegations)
      return { ok: false, reason: "DELEGATION_BUDGET_EXHAUSTED" };
    run.delegations += stage.agents.length + 1;
    const members = [];
    const findingIds = [];
    for (let index = 0;index < stage.agents.length; index += 1) {
      const agent = stage.agents[index];
      const task = stage.tasks[index];
      let result;
      try {
        result = await this.agentPort.run({ run, stageId: stage.id, agent, task, output: { id: `member-${index}`, type: "findings" }, inputs: [], access: "read" });
      } catch (error) {
        return { ok: false, reason: `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}` };
      }
      if (!isRecord2(result.content) || !Array.isArray(result.content.findings))
        return { ok: false, reason: "FANOUT_FINDINGS_INVALID" };
      const localIds = new Set;
      for (const finding of result.content.findings) {
        if (!isRecord2(finding) || typeof finding.id !== "string" || finding.id.length === 0)
          return { ok: false, reason: "FANOUT_FINDING_ID_MISSING" };
        if (typeof finding.severity !== "string" || !["critical", "high", "medium", "low"].includes(finding.severity) || typeof finding.message !== "string" || finding.message.length === 0)
          return { ok: false, reason: "FANOUT_FINDING_INVALID" };
        if (localIds.has(finding.id))
          return { ok: false, reason: `FANOUT_DUPLICATE_LOCAL_ID:${finding.id}` };
        localIds.add(finding.id);
        findingIds.push(`m${index}:${finding.id}`);
      }
      members.push({ content: result.content, ...result.attempt === undefined ? {} : { attempt: result.attempt } });
    }
    let verifier;
    try {
      verifier = await this.agentPort.run({ run, stageId: stage.id, agent: stage.verifier, task: `verify findings ${findingIds.join(", ")}`, output: { id: stage.output.id, type: "findings" }, inputs: members.map((member) => member.content), access: "read" });
    } catch (error) {
      return { ok: false, reason: `VERIFIER_ERROR:${error instanceof Error ? error.message : String(error)}` };
    }
    if (!isRecord2(verifier.content) || !Array.isArray(verifier.content.results))
      return { ok: false, reason: "FANOUT_VERIFIER_INVALID" };
    const seen = new Set;
    const results = [];
    for (const item of verifier.content.results) {
      if (!isRecord2(item) || typeof item.globalId !== "string" || !["confirmed", "refuted", "unresolved"].includes(item.status))
        return { ok: false, reason: "FANOUT_VERIFIER_ITEM_INVALID" };
      if (seen.has(item.globalId))
        return { ok: false, reason: `FANOUT_VERIFIER_DUPLICATE:${item.globalId}` };
      if (!findingIds.includes(item.globalId))
        return { ok: false, reason: `FANOUT_VERIFIER_EXTRA:${item.globalId}` };
      seen.add(item.globalId);
      results.push({ globalId: item.globalId, status: item.status });
    }
    for (const id of findingIds)
      if (!seen.has(id))
        return { ok: false, reason: `FANOUT_COVERAGE_INVALID:${id}` };
    const confirmedIds = results.filter((item) => item.status === "confirmed").map((item) => item.globalId);
    const unresolved = results.filter((item) => item.status === "unresolved").map((item) => item.globalId);
    this.storeArtifact(run, stage.id, stage.output, { members, verifier: { results }, globalIds: findingIds, confirmedIds, dispositions: results });
    if (unresolved.length > 0)
      return { ok: false, reason: `FANOUT_UNRESOLVED:${unresolved.join(",")}` };
    return { ok: true };
  }
  taskItems(run) {
    const plan = [...run.artifacts].reverse().find((entry) => entry.type === "plan");
    if (plan === undefined)
      throw new Error("TASKS_MISSING");
    return parsePlanTasks(plan.content);
  }
  async reviseGoal(run, input) {
    if (run.status === "completed" || run.status === "cancelled")
      return { run, action: "blocked", reason: "GOAL_REVISION_NOT_ALLOWED" };
    if (run.inflight !== undefined)
      return this.block(run, `GOAL_REVISION_RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
    const leaseError = await this.reconcilePendingLease(run);
    if (leaseError !== undefined)
      return this.block(run, leaseError);
    const goal = input.goal === undefined ? run.goal : input.goal.trim();
    if (goal.length === 0)
      throw new Error("GOAL_REQUIRED");
    const previousRisk = run.risk;
    let nextRisk = maxRiskValue(run.risk, riskFloorFromGoalText(goal));
    if (run.definition !== undefined)
      nextRisk = maxRiskValue(nextRisk, run.definition.risk.minimum);
    const riskUpgraded = nextRisk !== run.risk;
    if (riskUpgraded) {
      if (run.definition === undefined)
        return this.block(run, "GOAL_REVISION_DEFINITION_MISSING");
      let compiled;
      try {
        compiled = compileVariant(run.definition, nextRisk, run.target);
      } catch (error) {
        return this.block(run, `GOAL_REVISION_VARIANT_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}`);
      }
      if (compiled.effectiveStrategy === "serial-sdd" && run.strategy !== "serial-sdd" && run.worktree === undefined) {
        const base = captureGitBaseline(run.originRoot);
        if (base.head === null)
          return this.block(run, "GOAL_REVISION_GIT_REQUIRED");
        if (base.statusZ.length > 0)
          return this.block(run, "GOAL_REVISION_ORIGIN_DIRTY");
        if (input.worktree !== undefined && input.workspaceRef !== undefined) {
          run.root = input.worktree.path;
          run.worktree = { path: input.worktree.path, baseOid: input.worktree.baseOid };
          run.workspaceRef = input.workspaceRef;
        } else {
          const worktreePath = path7.join(this.agentDir, "workflows", "v3", "worktrees", run.id);
          if (!existsSync6(worktreePath)) {
            mkdirSync2(path7.dirname(worktreePath), { recursive: true, mode: 448 });
            execFileSync2("git", ["-C", run.originRoot, "worktree", "add", "--detach", worktreePath, base.head], { stdio: "ignore" });
          }
          run.root = worktreePath;
          run.worktree = { path: worktreePath, baseOid: base.head };
        }
      }
      run.risk = nextRisk;
      run.variant = nextRisk;
      run.strategy = compiled.effectiveStrategy;
      run.stages = compiled.stages;
      run.maxRepairs = Math.min(compiled.variant.budget?.maxRepairRounds ?? 3, 10);
      run.maxDelegations = Math.min(compiled.variant.budget?.maxDelegations ?? 16, 64);
    }
    run.goal = goal;
    run.goalRevision = (run.goalRevision ?? 1) + 1;
    run.artifacts = [];
    run.checkRecords = [];
    run.reviews = [];
    run.rejectedReviewAttempts = [];
    run.approvals = [];
    run.taskBindings = [];
    run.repairs = 0;
    delete run.acceptanceEvidence;
    delete run.taskPhase;
    delete run.taskFailure;
    delete run.blockReason;
    delete run.finalize;
    run.status = "ready";
    const first = run.stages[0];
    if (first === undefined)
      return this.block(run, "UNKNOWN_STAGE");
    run.cursor = { stageId: first.id, step: "enter", round: 0, taskIndex: 0 };
    run.updatedAt = Date.now();
    this.persist(run, { type: "GOAL_REVISED", runId: run.id, goal: run.goal, revision: run.goalRevision, reason: input.reason ?? "user_revision", risk: run.risk, variant: run.variant, strategy: run.strategy, previousRisk, riskUpgraded });
    return this.advance(run);
  }
  async approve(run, stageId) {
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    if (run.status === "completed" || run.status === "blocked")
      return { run, action: run.status === "completed" ? "completed" : "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    const approveLeaseError = await this.reconcilePendingLease(run);
    if (approveLeaseError !== undefined)
      return { run, action: "blocked", reason: approveLeaseError };
    const stage = this.currentStage(run);
    if (run.cursor.stageId !== stageId || stage.kind !== "approval")
      return { run, action: "blocked", reason: `NOT_APPROVAL_STAGE:${stageId}` };
    const artifact = this.findArtifact(run, stage.target);
    if (artifact === undefined)
      return { run, action: "blocked", reason: `APPROVAL_TARGET_MISSING:${stage.target}` };
    const digest = contentDigest(artifact.content);
    if (digest !== artifact.digest)
      return this.block(run, `APPROVAL_ARTIFACT_DRIFT:${stage.target}`);
    run.approvals.push({ stageId, target: stage.target, digest, approvedAt: Date.now() });
    this.persist(run, { type: "APPROVED", runId: run.id, stageId, target: stage.target, digest });
    this.nextStage(run);
    return this.advance(run);
  }
  async reject(run, stageId) {
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    if (run.status === "completed" || run.status === "blocked")
      return { run, action: run.status === "completed" ? "completed" : "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    const rejectLeaseError = await this.reconcilePendingLease(run);
    if (rejectLeaseError !== undefined)
      return { run, action: "blocked", reason: rejectLeaseError };
    const stage = this.currentStage(run);
    if (run.cursor.stageId !== stageId || stage.kind !== "approval")
      return { run, action: "blocked", reason: `NOT_APPROVAL_STAGE:${stageId}` };
    this.persist(run, { type: "REJECTED", runId: run.id, stageId, target: stage.target });
    const artifact = this.findArtifact(run, stage.target);
    const producer = artifact === undefined ? undefined : run.stages.find((entry) => entry.id === artifact.stageId);
    if (producer !== undefined) {
      return this.returnToStage(run, producer.id, "APPROVAL_REJECTED");
    }
    return this.block(run, "APPROVAL_REJECTED");
  }
  taskCheckDigests(run, task) {
    const digests = {};
    const checks = this.checkOf(run, "green", task.checkIds);
    for (const check of checks)
      digests[check.id] = contentDigest(check);
    return digests;
  }
  taskInputFiles(run, task) {
    const files = new Set;
    for (const check of this.checkOf(run, "green", task.checkIds)) {
      for (const file of check.dispatchInputs)
        files.add(file);
      for (const file of check.regression?.testInputs ?? [])
        files.add(file);
    }
    return [...files].sort();
  }
  taskInputDigests(run, task) {
    const digests = {};
    for (const file of this.taskInputFiles(run, task)) {
      const full = path7.join(run.root, file);
      digests[file] = existsSync6(full) ? contentDigest(readFileSync6(full, "utf8")) : "MISSING";
    }
    return digests;
  }
  checkInputFiles(check) {
    const files = new Set;
    for (const file of check.dispatchInputs)
      files.add(file);
    for (const file of check.regression?.testInputs ?? [])
      files.add(file);
    return [...files].sort();
  }
  checkInputDigests(run, check) {
    const digests = {};
    for (const file of this.checkInputFiles(check)) {
      const full = path7.join(run.root, file);
      digests[file] = existsSync6(full) ? contentDigest(readFileSync6(full, "utf8")) : "MISSING";
    }
    return digests;
  }
  regressionInputDrift(run) {
    const latest = new Map;
    for (const record of run.checkRecords) {
      if (record.phase !== "red" || !record.passed)
        continue;
      latest.set(`${record.stageId}\x00${record.checkId}`, record);
    }
    for (const record of latest.values()) {
      const check = Object.values(run.checks).find((entry) => entry.id === record.checkId);
      if (check === undefined || record.inputDigests === undefined)
        return `REGRESSION_BINDING_MISSING:${record.checkId}`;
      if (contentDigest(record.inputDigests) !== contentDigest(this.checkInputDigests(run, check)))
        return `REGRESSION_INPUT_CHANGED:${record.checkId}`;
    }
    return;
  }
  manifestDigest() {
    return contentDigest(readCheckDefinitions(this.agentDir));
  }
  taskInputsChanged(binding, current) {
    const keys = new Set([...Object.keys(binding.inputDigests), ...Object.keys(current)]);
    for (const key of keys)
      if (binding.inputDigests[key] !== current[key])
        return true;
    return false;
  }
  recordTaskBinding(run, stageId, task) {
    const binding = {
      taskId: task.id,
      stageId,
      checkDigests: this.taskCheckDigests(run, task),
      inputDigests: this.taskInputDigests(run, task),
      manifestDigest: this.manifestDigest()
    };
    run.taskBindings = [...run.taskBindings.filter((entry) => entry.taskId !== task.id), binding];
    this.persist(run, { type: "TASK_BINDING", runId: run.id, taskId: task.id, checkDigests: binding.checkDigests, inputDigests: binding.inputDigests, manifestDigest: binding.manifestDigest });
  }
  earliestRegression(run, tasks) {
    const currentManifest = this.manifestDigest();
    let earliest;
    for (const binding of run.taskBindings) {
      const task = tasks.find((entry) => entry.id === binding.taskId);
      const index = tasks.findIndex((entry) => entry.id === binding.taskId);
      if (task === undefined || index < 0)
        continue;
      let reason;
      if (binding.manifestDigest !== currentManifest || contentDigest(this.taskCheckDigests(run, task)) !== contentDigest(binding.checkDigests))
        reason = `CHECK_MANIFEST_CHANGED:${task.id}`;
      else if (this.taskInputsChanged(binding, this.taskInputDigests(run, task)))
        reason = `REGRESSION_INPUT_CHANGED:${task.id}`;
      if (reason !== undefined && (earliest === undefined || index < earliest.index))
        earliest = { taskId: task.id, index, reason };
    }
    return earliest;
  }
  async serialTaskLoop(run, stage) {
    if (this.agentPort === undefined)
      return { run, action: "blocked", reason: "AGENT_PORT_UNAVAILABLE" };
    const stale = this.revalidateApprovals(run);
    if (stale !== undefined)
      return this.block(run, stale);
    let tasks;
    try {
      tasks = this.taskItems(run);
    } catch (error) {
      return this.block(run, error instanceof Error ? error.message : String(error));
    }
    let taskIndex = run.cursor.taskIndex;
    let step = run.cursor.step === "green" ? "green" : "red";
    while (taskIndex < tasks.length) {
      const task = tasks[taskIndex];
      if (run.taskFailure !== undefined && run.taskFailure.taskIndex === taskIndex) {
        const failedReason = run.taskFailure.reason;
        delete run.taskFailure;
        return this.repairOrBlock(run, failedReason, step);
      }
      if (step === "red") {
        run.cursor = { ...run.cursor, stageId: stage.id, step: "red", taskIndex };
        if (run.taskPhase === undefined || run.taskPhase === "red-agent") {
          run.taskPhase = "red-agent";
          this.persist(run, { type: "TASK_ENTER", runId: run.id, stageId: stage.id, taskId: task.id, round: run.cursor.round, phase: "red-agent" });
          try {
            await this.withEffect(run, { kind: "agent", stageId: stage.id, taskId: task.id }, () => this.agentPort.run({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] write failing test and report red: ${task.brief}`, output: { id: `task-${task.id}`, type: "report" }, inputs: [], access: "write" }), () => {
              run.taskPhase = "red-check";
              this.persist(run, { type: "TASK_PHASE", runId: run.id, phase: "red-check", taskIndex });
            });
          } catch (error) {
            return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`, "red");
          }
        }
        const red = await this.runChecks(run, "red", stage.id, task.checkIds, { onPassed: () => {
          step = "green";
          delete run.taskPhase;
          run.cursor = { ...run.cursor, step: "green" };
          this.persist(run, { type: "STEP", runId: run.id, stageId: stage.id, step: "green", taskIndex });
        }, onFailed: (reason) => {
          run.taskFailure = { reason, taskIndex };
          this.persist(run, { type: "TASK_FAILED", runId: run.id, reason, taskIndex });
        } });
        if (!red.ok)
          return this.repairOrBlock(run, red.reason ?? "RED_FAILED", "red");
      }
      if (run.taskPhase === undefined || run.taskPhase === "green-agent") {
        run.taskPhase = "green-agent";
        this.persist(run, { type: "TASK_PHASE", runId: run.id, phase: "green-agent", taskIndex });
        try {
          await this.withEffect(run, { kind: "agent", stageId: stage.id, taskId: task.id }, () => this.agentPort.run({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] implement green: ${task.brief}`, output: { id: `task-${task.id}`, type: "report" }, inputs: [], access: "write" }), () => {
            run.taskPhase = "green-check";
            this.persist(run, { type: "TASK_PHASE", runId: run.id, phase: "green-check", taskIndex });
          });
        } catch (error) {
          return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`, "green");
        }
      }
      if (run.taskPhase === "green-check") {
        const green = await this.runChecks(run, "green", stage.id, task.checkIds, { onPassed: () => {
          run.taskPhase = "review";
          this.persist(run, { type: "TASK_PHASE", runId: run.id, phase: "review", taskIndex });
        }, onFailed: (reason) => {
          run.taskFailure = { reason, taskIndex };
          this.persist(run, { type: "TASK_FAILED", runId: run.id, reason, taskIndex });
        } });
        if (!green.ok)
          return this.repairOrBlock(run, green.reason ?? "GREEN_FAILED", green.reason?.startsWith("REGRESSION_INPUT_CHANGED:") === true ? "red" : "green");
      }
      if (run.taskPhase === "review") {
        const currentDigest = captureGitBaseline(run.root).digest;
        const matching = [...run.reviews].reverse().find((entry) => entry.stageId === stage.id && entry.target === `changeset@${task.id}` && entry.fresh && entry.packageDigest === currentDigest);
        if (matching !== undefined) {
          const report = matching.report;
          const accepted = report.verdict === "pass" && report.dimensions.spec === "pass" && report.dimensions.quality === "pass" && !report.findings.some((finding) => finding.severity === "critical" || finding.severity === "high");
          if (!accepted)
            return this.repairOrBlock(run, report.verdict !== "pass" ? `REVIEW_${report.verdict.toUpperCase()}` : "REVIEW_FAILED", "green");
        } else {
          const review = await this.runReview(run, stage.id, "changeset", stage.reviewer ?? "reviewer", { changeset: true, taskId: task.id });
          if (!review.ok)
            return this.repairOrBlock(run, review.reason ?? "REVIEW_FAILED", "green");
        }
      }
      this.recordTaskBinding(run, stage.id, task);
      const regression = this.earliestRegression(run, tasks);
      if (regression !== undefined) {
        run.taskBindings = run.taskBindings.filter((entry) => {
          const index = tasks.findIndex((candidate) => candidate.id === entry.taskId);
          return index < regression.index;
        });
        this.restoreTaskCursor(run, stage.id, regression.index, regression.reason);
        taskIndex = regression.index;
        step = "red";
        continue;
      }
      taskIndex += 1;
      step = "red";
      delete run.taskPhase;
      delete run.taskFailure;
      run.cursor = { ...run.cursor, taskIndex, step: "red" };
      this.persist(run, { type: "TASK_COMPLETED", runId: run.id, stageId: stage.id, taskId: task.id, nextTaskIndex: taskIndex });
    }
    this.nextStage(run);
    this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
    return this.advance(run);
  }
  revalidateApprovals(run) {
    for (const approval of run.approvals) {
      const artifact = this.findArtifact(run, approval.target);
      if (artifact === undefined)
        return `APPROVAL_TARGET_MISSING:${approval.target}`;
      const actual = contentDigest(artifact.content);
      if (actual !== artifact.digest || artifact.digest !== approval.digest)
        return `APPROVAL_ARTIFACT_TAMPERED:${approval.target}`;
    }
    return;
  }
  async reconcilePendingLease(run) {
    if (run.pendingLease === undefined)
      return;
    if (this.gateLease === undefined)
      return `LEASE_RECONCILE_REQUIRED:${run.pendingLease.leaseId}`;
    try {
      const recoveredLeaseId = run.pendingLease.leaseId;
      await this.gateLease.recoverRelease({ leaseId: run.pendingLease.leaseId, requestId: run.pendingLease.requestId });
      delete run.pendingLease;
      this.persist(run, { type: "LEASE_RECOVERED", runId: run.id, leaseId: recoveredLeaseId });
      return;
    } catch (error) {
      return `LEASE_RECONCILE_REQUIRED:${error instanceof Error ? error.message : String(error)}`;
    }
  }
  block(run, reason) {
    run.status = "blocked";
    run.blockReason = reason;
    this.persist(run, { type: "BLOCKED", runId: run.id, reason });
    return { run, action: "blocked", reason };
  }
  finalizeCancel(run, reason) {
    run.status = "cancelled";
    run.cancelReason = reason;
    delete run.inflight;
    const lockPath = path7.join(this.runDir(run.id), "finalize.lock");
    if (existsSync6(lockPath)) {
      try {
        const owner = JSON.parse(readFileSync6(lockPath, "utf8"));
        if (owner.pid === process.pid && owner.runId === run.id)
          unlinkSync2(lockPath);
      } catch {}
    }
    this.persist(run, { type: "CANCELLED", runId: run.id, reason });
    return { run, action: "cancelled", reason };
  }
  cancel(run, reason = "user_cancelled") {
    if (run.status === "completed" || run.status === "cancelled")
      return { run, action: "cancelled", reason };
    if (run.inflight !== undefined)
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}`);
    if (run.pendingLease !== undefined)
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`);
    if (run.workspaceRef !== undefined && run.workspaceClosed === undefined)
      return this.block(run, `WORKSPACE_RECONCILE_REQUIRED:cancel:${run.workspaceRef.workspaceId}`);
    return this.finalizeCancel(run, reason);
  }
  async cancelWithWorkspace(run, reason = "user_cancelled") {
    if (run.status === "completed" || run.status === "cancelled")
      return { run, action: "cancelled", reason };
    if (run.inflight !== undefined)
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}`);
    if (run.pendingLease !== undefined)
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`);
    if (run.workspaceRef !== undefined && run.workspaceClosed === undefined) {
      const closed = await this.closeWorkspace(run, "cancel");
      if (!closed.ok)
        return this.block(run, closed.reason);
    }
    return this.finalizeCancel(run, reason);
  }
  async closeWorkspace(run, reason) {
    if (run.workspaceRef === undefined)
      return { ok: true };
    if (run.workspaceClosed !== undefined && run.workspaceClosed.workspaceId === run.workspaceRef.workspaceId && run.workspaceClosed.generation === run.workspaceRef.generation && run.workspaceClosed.state === "closed")
      return { ok: true };
    if (this.workspaceClose === undefined)
      return { ok: false, reason: "WORKSPACE_RECONCILE_REQUIRED:close_port_unavailable" };
    if (run.inflight !== undefined)
      return { ok: false, reason: `WORKSPACE_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}` };
    const operationId = `${run.id}-workspace-close`;
    try {
      const closed = await this.workspaceClose.close({ operationId, ref: run.workspaceRef, disposition: "retain" });
      if (closed.workspaceId !== run.workspaceRef.workspaceId || closed.generation !== run.workspaceRef.generation || closed.state !== "closed") {
        return { ok: false, reason: `WORKSPACE_RECONCILE_REQUIRED:receipt_mismatch:${closed.state}` };
      }
      run.workspaceClosed = { operationId, workspaceId: closed.workspaceId, generation: closed.generation, disposition: "retain", state: closed.state, closedAt: Date.now() };
      this.persist(run, { type: "WORKSPACE_CLOSED", runId: run.id, operationId, workspaceId: closed.workspaceId, generation: closed.generation, disposition: "retain", state: closed.state, reason });
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: `WORKSPACE_RECONCILE_REQUIRED:close_failed:${error instanceof Error ? error.message : String(error)}` };
    }
  }
  async recover(runId, options = {}) {
    const dir = this.runDir(runId);
    const journal = new Journal(dir);
    let restored;
    try {
      restored = journal.restore();
    } catch (error) {
      const code = error instanceof Error && "code" in error ? String(error.code) : "";
      if (code === "JOURNAL_TAIL_CORRUPT" && options.repairTail === true) {
        journal.repairTail();
        restored = journal.restore();
      } else {
        throw error;
      }
    }
    const run = restored.state;
    if (run === undefined)
      throw new Error("RUN_STATE_MISSING");
    const leaseError = await this.reconcilePendingLease(run);
    if (leaseError !== undefined) {
      if (run.status === "cancelled" || run.status === "completed")
        return { run, action: run.status === "completed" ? "completed" : "cancelled", reason: leaseError };
      return this.block(run, leaseError);
    }
    if (run.status === "completed" || run.status === "cancelled")
      return { run, action: run.status === "completed" ? "completed" : "cancelled", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    if (run.status === "blocked" && run.finalize === undefined)
      return { run, action: "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    if (run.inflight !== undefined)
      return this.block(run, `RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
    if (run.status === "running" || run.status === "repairing") {
      if (run.cursor.step === "review" || run.cursor.step === "integration")
        return this.block(run, `RECONCILE_REQUIRED:phase_${run.cursor.step}`);
    }
    if (run.status === "finalizing" || run.status === "blocked" && run.finalize !== undefined) {
      if (run.finalize === undefined)
        return this.block(run, "FINALIZE_RECONCILE_REQUIRED:missing_intent");
      const after = captureGitBaseline(run.root);
      if (after.digest !== run.finalize.snapshotDigest)
        return this.block(run, "FINALIZE_RECONCILE_REQUIRED:snapshot_drift");
      const lockPath = path7.join(dir, "finalize.lock");
      if (existsSync6(lockPath)) {
        let stale = false;
        try {
          const owner = JSON.parse(readFileSync6(lockPath, "utf8"));
          if (typeof owner.pid === "number" && owner.pid !== process.pid) {
            try {
              process.kill(owner.pid, 0);
            } catch {
              stale = true;
            }
          }
          if (owner.pid === process.pid)
            stale = true;
        } catch {
          stale = false;
        }
        if (!stale)
          return this.block(run, "FINALIZE_LEASE_BUSY");
        try {
          unlinkSync2(lockPath);
        } catch {}
      }
      const workspaceResult = await this.closeWorkspace(run, "finalize");
      if (!workspaceResult.ok) {
        this.persist(run, { type: "WORKSPACE_CLOSE_UNKNOWN", runId: run.id, reason: workspaceResult.reason });
        return this.block(run, workspaceResult.reason);
      }
      run.status = "completed";
      delete run.blockReason;
      run.terminal = { snapshotDigest: run.finalize.snapshotDigest, changedPaths: run.finalize.changedPaths, completedAt: Date.now() };
      delete run.finalize;
      this.persist(run, { type: "FINALIZE_RECEIPT", runId: run.id, snapshotDigest: run.terminal.snapshotDigest, changedPaths: run.terminal.changedPaths, recovered: true, ...run.workspaceClosed === undefined ? {} : { workspaceClosed: run.workspaceClosed } });
      return { run, action: "completed" };
    }
    this.persist(run, { type: "RECOVERED", runId: run.id, cursor: run.cursor, status: run.status });
    return { run, action: "awaiting-submit", prompt: `recovered run=${run.id} stage=${run.cursor.stageId} step=${run.cursor.step}` };
  }
  async advance(run) {
    if (run.status === "completed")
      return { run, action: "completed" };
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    if (run.status === "blocked")
      return { run, action: "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    const advanceLeaseError = await this.reconcilePendingLease(run);
    if (advanceLeaseError !== undefined)
      return { run, action: "blocked", reason: advanceLeaseError };
    if (run.status === "finalizing")
      return this.recover(run.id);
    if (run.cursor.step === "await-approval") {
      const pendingStage = this.currentStage(run);
      if (pendingStage.kind === "approval")
        return { run, action: "awaiting-approval", prompt: `approval required for ${pendingStage.target}` };
    }
    run.status = "running";
    this.persist(run, { type: "STAGE_ENTER", runId: run.id, stageId: run.cursor.stageId, step: run.cursor.step });
    for (;; ) {
      const stage = this.currentStage(run);
      if (stage.kind === "task-loop" && stage.strategy === "serial-sdd" && (run.cursor.step === "red" || run.cursor.step === "green")) {
        return this.serialTaskLoop(run, stage);
      }
      if (run.cursor.step === "enter") {
        if (stage.kind === "agent") {
          if (stage.agent === "main") {
            const inputs2 = (stage.inputs ?? []).map((id) => ({ id, content: this.findArtifact(run, id)?.content }));
            return { run, action: "awaiting-submit", prompt: inputs2.length === 0 ? stage.task : `${stage.task}
INPUTS:${JSON.stringify(inputs2)}` };
          }
          if (this.agentPort === undefined)
            return this.block(run, "AGENT_PORT_UNAVAILABLE");
          const inputs = (stage.inputs ?? []).map((id) => this.findArtifact(run, id)?.content).filter((value) => value !== undefined);
          let blockReason;
          try {
            await this.withEffect(run, { kind: "agent", stageId: stage.id }, () => this.agentPort.run({ run, stageId: stage.id, agent: stage.agent, task: stage.task, output: stage.output, inputs, access: "read" }), (result) => {
              try {
                this.storeArtifact(run, stage.id, stage.output, result.content);
                this.nextStage(run);
                this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
              } catch (error) {
                blockReason = error instanceof Error ? error.message : String(error);
                throw error;
              }
            });
          } catch (error) {
            if (blockReason !== undefined)
              return this.block(run, blockReason);
            return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`);
          }
          continue;
        }
        if (stage.kind === "approval") {
          run.cursor = { ...run.cursor, step: "await-approval" };
          this.persist(run, { type: "AWAIT_APPROVAL", runId: run.id, stageId: stage.id, target: stage.target });
          return { run, action: "awaiting-approval", prompt: `approval required for ${stage.target}` };
        }
        if (stage.kind === "fanout") {
          let fanoutResult = { ok: false, reason: "FANOUT_NOT_COMPLETED" };
          try {
            await this.withEffect(run, { kind: "fanout", stageId: stage.id }, () => this.runFanout(run, stage), (result) => {
              fanoutResult = result;
              if (result.ok) {
                this.nextStage(run);
                this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
              }
            });
          } catch (error) {
            return this.block(run, error instanceof Error ? error.message : String(error));
          }
          if (!fanoutResult.ok)
            return this.repairOrBlock(run, fanoutResult.reason ?? "FANOUT_FAILED");
          continue;
        }
        if (stage.kind === "task-loop") {
          if (stage.strategy === "serial-sdd")
            return this.serialTaskLoop(run, stage);
          run.cursor = { ...run.cursor, step: "red" };
          this.persist(run, { type: "STEP", runId: run.id, stageId: stage.id, step: "red" });
          return { run, action: "awaiting-submit", prompt: "write a failing test and submit phase=red" };
        }
        if (stage.kind === "verify") {
          run.cursor = { ...run.cursor, step: "integration" };
          this.persist(run, { type: "STEP", runId: run.id, stageId: stage.id, step: "integration" });
          const result = await this.runChecks(run, "integration", stage.id, undefined, { onPassed: () => {
            this.nextStage(run);
            this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
          } });
          if (!result.ok)
            return this.repairOrBlock(run, result.reason ?? "INTEGRATION_FAILED");
          continue;
        }
        if (stage.kind === "review") {
          run.cursor = { ...run.cursor, step: "review" };
          this.persist(run, { type: "STEP", runId: run.id, stageId: stage.id, step: "review" });
          let artifactError;
          const result = await this.runReview(run, stage.id, stage.target, stage.agent, { onAccepted: (record) => {
            if (stage.output === undefined) {
              this.nextStage(run);
              this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
              return;
            }
            const targetArtifact = this.findArtifact(run, stage.target);
            const reviewKind = targetArtifact?.type === "document" ? "document" : "code";
            try {
              this.storeArtifact(run, stage.id, stage.output, record.report, { reviewKind });
              this.nextStage(run);
              this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
            } catch (error) {
              artifactError = error instanceof Error ? error.message : String(error);
              throw error;
            }
          } });
          if (artifactError !== undefined)
            return this.block(run, artifactError);
          if (!result.ok)
            return this.handleReviewFailure(run, stage, stage.target, result.reason ?? "REVIEW_FAILED");
          continue;
        }
        if (stage.kind === "complete") {
          if (run.strategy === "serial-sdd" && run.taskBindings.length > 0) {
            const tasks = this.taskItems(run);
            const regression = this.earliestRegression(run, tasks);
            if (regression !== undefined) {
              const taskLoop = run.stages.find((entry) => entry.kind === "task-loop");
              if (taskLoop !== undefined) {
                run.taskBindings = run.taskBindings.filter((entry) => {
                  const index = tasks.findIndex((candidate) => candidate.id === entry.taskId);
                  return index < regression.index;
                });
                this.restoreTaskCursor(run, taskLoop.id, regression.index, regression.reason);
                return this.serialTaskLoop(run, taskLoop);
              }
            }
          }
          const lockPath = path7.join(this.runDir(run.id), "finalize.lock");
          mkdirSync2(this.runDir(run.id), { recursive: true, mode: 448 });
          let lockFd;
          try {
            lockFd = openSync2(lockPath, "wx", 384);
            writeFileSync(lockFd, JSON.stringify({ pid: process.pid, runId: run.id, startedAt: Date.now() }));
          } catch {
            return this.block(run, "FINALIZE_LEASE_BUSY");
          }
          try {
            const after = captureGitBaseline(run.root);
            const changedPaths = this.changedPathsFrom(run, after);
            const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
            if (!scope.ok)
              return this.repairOrBlock(run, `SCOPE_VIOLATION:${scope.outOfScope.join(",")}`);
            const hasTaskLoop = run.stages.some((entry) => entry.kind === "task-loop");
            if (hasTaskLoop) {
              if (!run.checkRecords.some((record) => record.phase === "red" && record.passed))
                return this.repairOrBlock(run, "RED_CHECK_MISSING");
              if (!run.checkRecords.some((record) => record.phase === "green" && record.passed))
                return this.repairOrBlock(run, "GREEN_CHECK_MISSING");
              if (!run.checkRecords.some((record) => record.phase === "integration" && record.passed))
                return this.repairOrBlock(run, "INTEGRATION_CHECK_MISSING");
              if (run.strategy === "serial-sdd") {
                const tasks = this.taskItems(run);
                for (const task of tasks) {
                  const taskLoopId = run.stages.find((entry) => entry.kind === "task-loop").id;
                  const green = await this.runChecks(run, "green", taskLoopId, task.checkIds);
                  if (!green.ok)
                    return this.repairOrBlock(run, green.reason ?? "PRIOR_EVIDENCE_INVALIDATED");
                }
              }
            }
            const inputDrift = this.regressionInputDrift(run);
            if (inputDrift !== undefined)
              return this.repairOrBlock(run, inputDrift, "red");
            const requiredAcceptance = this.requiredAcceptance(run);
            if (requiredAcceptance.length > 0) {
              const planArtifact = [...run.artifacts].reverse().find((entry) => entry.type === "plan");
              if (planArtifact !== undefined) {
                const tasks = parsePlanTasks(planArtifact.content);
                const covered = new Set(tasks.flatMap((task) => task.acceptance));
                for (const id of requiredAcceptance)
                  if (!covered.has(id))
                    return this.repairOrBlock(run, `ACCEPTANCE_UNCOVERED:${id}`);
              } else if (run.stages.some((entry) => entry.kind === "agent" && entry.output.type === "plan")) {
                return this.repairOrBlock(run, "PLAN_ARTIFACT_MISSING");
              }
            }
            const staleApproval = this.revalidateApprovals(run);
            if (staleApproval !== undefined)
              return this.repairOrBlock(run, staleApproval);
            const reviewStages = run.stages.filter((entry) => entry.kind === "review");
            const snapshotReviews = reviewStages.filter((entry) => entry.target === "changeset" || entry.target === "review-input");
            const finalReview = snapshotReviews[snapshotReviews.length - 1] ?? (run.strategy === "readonly" && run.delivery === "report" ? reviewStages[reviewStages.length - 1] : undefined);
            if (finalReview !== undefined) {
              const bound = run.reviews.filter((entry) => entry.stageId === finalReview.id && entry.fresh && this.reviewMatchesSnapshot(run, entry, after));
              if (run.strategy === "readonly" && run.delivery === "report") {
                if (bound.length === 0) {
                  const anyFreshFinal = run.reviews.some((entry) => entry.stageId === finalReview.id && entry.fresh);
                  return this.repairOrBlock(run, anyFreshFinal ? "FINAL_REVIEW_SNAPSHOT_DRIFT" : "REVIEW_MISSING");
                }
              } else {
                if (bound.length === 0) {
                  const anyFreshFinal = run.reviews.some((entry) => entry.stageId === finalReview.id && entry.fresh);
                  return this.repairOrBlock(run, anyFreshFinal ? "FINAL_REVIEW_SNAPSHOT_DRIFT" : "REVIEW_MISSING");
                }
                if (!bound.some((entry) => entry.report.verdict === "pass"))
                  return this.repairOrBlock(run, "REVIEW_MISSING");
              }
            }
            const acceptanceResult = this.verifyAcceptanceEvidence(run, after.digest);
            if (!acceptanceResult.ok)
              return this.repairOrBlock(run, acceptanceResult.reason);
            run.acceptanceEvidence = acceptanceResult.records;
            this.persist(run, { type: "ACCEPTANCE_VERIFIED", runId: run.id, acceptanceIds: acceptanceResult.records.map((entry) => entry.acceptanceId), snapshotDigest: after.digest });
            run.status = "finalizing";
            run.cursor = { ...run.cursor, step: "complete" };
            run.finalize = { snapshotDigest: after.digest, changedPaths, beganAt: Date.now() };
            this.persist(run, { type: "BEGIN_FINALIZE", runId: run.id, snapshotDigest: after.digest });
            const workspaceResult = await this.closeWorkspace(run, "finalize");
            if (!workspaceResult.ok) {
              this.persist(run, { type: "WORKSPACE_CLOSE_UNKNOWN", runId: run.id, reason: workspaceResult.reason });
              return this.block(run, workspaceResult.reason);
            }
            run.status = "completed";
            run.terminal = { snapshotDigest: after.digest, changedPaths, completedAt: Date.now() };
            delete run.finalize;
            this.persist(run, { type: "FINALIZE_RECEIPT", runId: run.id, snapshotDigest: after.digest, changedPaths, ...run.workspaceClosed === undefined ? {} : { workspaceClosed: run.workspaceClosed } });
            return { run, action: "completed" };
          } finally {
            try {
              closeSync2(lockFd);
            } catch {}
            try {
              unlinkSync2(lockPath);
            } catch {}
          }
        }
        return this.block(run, "UNKNOWN_STAGE");
      }
      return { run, action: "awaiting-submit", prompt: `continue ${stage.id}` };
    }
  }
  structuredRetention(content) {
    const result = new Set;
    if (!isRecord2(content))
      return result;
    if (Array.isArray(content.coverage)) {
      for (const entry of content.coverage)
        if (typeof entry === "string")
          result.add(entry);
    }
    if (Array.isArray(content.dispositions)) {
      for (const entry of content.dispositions)
        if (isRecord2(entry) && typeof entry.id === "string")
          result.add(entry.id);
    }
    return result;
  }
  async submit(run, payload) {
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    const submitLeaseError = await this.reconcilePendingLease(run);
    if (submitLeaseError !== undefined)
      return { run, action: "blocked", reason: submitLeaseError };
    const stage = this.currentStage(run);
    if (run.status === "blocked" || run.status === "completed")
      return { run, action: run.status === "completed" ? "completed" : "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    if (stage.kind === "agent" && stage.agent === "main") {
      try {
        const inputs = (stage.inputs ?? []).map((id) => this.findArtifact(run, id)).filter((entry) => entry !== undefined);
        const retained = this.structuredRetention(payload.content);
        for (const input of inputs) {
          if (input.type === "findings" && isRecord2(input.content)) {
            const confirmed = Array.isArray(input.content.confirmedIds) ? input.content.confirmedIds : Array.isArray(input.content.globalIds) ? input.content.globalIds : [];
            for (const globalId of confirmed) {
              if (typeof globalId === "string" && !retained.has(globalId))
                throw new Error(`FINDING_RETENTION_MISSING:${globalId}`);
            }
          }
          if (input.type === "review" && isRecord2(input.content) && Array.isArray(input.content.findings)) {
            for (const finding of input.content.findings) {
              if (isRecord2(finding) && typeof finding.id === "string" && !retained.has(finding.id))
                throw new Error(`REVIEW_FINDING_RETENTION_MISSING:${finding.id}`);
            }
          }
        }
        const reviewInputs = inputs.filter((input) => input.type === "review");
        if (reviewInputs.length > 1) {
          for (const input of reviewInputs)
            if (!retained.has(input.id))
              throw new Error(`REVIEW_RECONCILIATION_MISSING:${input.id}`);
        }
        this.storeArtifact(run, stage.id, stage.output, payload.content);
      } catch (error) {
        return this.block(run, error instanceof Error ? error.message : String(error));
      }
      this.nextStage(run);
      return this.advance(run);
    }
    if (stage.kind === "task-loop" && stage.strategy === "inline") {
      if (run.cursor.step === "red") {
        if (payload.phase !== "red" && payload.phase !== undefined)
          return { run, action: "awaiting-submit", reason: "expected phase=red", prompt: "write a failing test and submit phase=red" };
        const result = await this.runChecks(run, "red", stage.id);
        if (!result.ok)
          return this.repairOrBlock(run, result.reason ?? "RED_FAILED", "red");
        run.cursor = { ...run.cursor, step: "green" };
        this.persist(run, { type: "STEP", runId: run.id, stageId: stage.id, step: "green" });
        return { run, action: "awaiting-submit", prompt: "implement the fix and submit phase=green" };
      }
      if (run.cursor.step === "green") {
        if (payload.phase !== "green" && payload.phase !== undefined)
          return { run, action: "awaiting-submit", reason: "expected phase=green", prompt: "implement the fix and submit phase=green" };
        const result = await this.runChecks(run, "green", stage.id);
        if (!result.ok)
          return this.repairOrBlock(run, result.reason ?? "GREEN_FAILED", result.reason?.startsWith("REGRESSION_INPUT_CHANGED:") === true ? "red" : "green");
        const review = await this.runReview(run, stage.id, "changeset", stage.reviewer ?? "reviewer", { changeset: true });
        if (!review.ok)
          return this.repairOrBlock(run, review.reason ?? "REVIEW_FAILED");
        this.nextStage(run);
        this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
        return this.advance(run);
      }
    }
    return this.advance(run);
  }
}

// src/workflow/runtime.ts
class RuntimeContractError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "RuntimeContractError";
    this.code = code;
  }
}
var SHA256 = /^[0-9a-f]{64}$/u;
function record(value, what) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new RuntimeContractError("INVALID_RESPONSE", `${what} must be an object`);
  return value;
}
function text2(value, what) {
  if (typeof value !== "string" || value.length === 0)
    throw new RuntimeContractError("INVALID_RESPONSE", `${what} must be a non-empty string`);
  return value;
}
function manifest(value, what) {
  if (!Array.isArray(value))
    throw new RuntimeContractError("INVALID_RESPONSE", `${what} must be an array`);
  return value.map((item, index) => {
    const entry = record(item, `${what}[${index}]`);
    if (entry.source !== "global" && entry.source !== "project")
      throw new RuntimeContractError("INVALID_RESPONSE", `${what}[${index}].source is invalid`);
    if (typeof entry.optional !== "boolean")
      throw new RuntimeContractError("INVALID_RESPONSE", `${what}[${index}].optional is invalid`);
    const digest = text2(entry.digest, `${what}[${index}].digest`);
    if (!SHA256.test(digest))
      throw new RuntimeContractError("INVALID_RESPONSE", `${what}[${index}].digest is invalid`);
    return { id: text2(entry.id, `${what}[${index}].id`), source: entry.source, digest, optional: entry.optional };
  });
}
function parseAgentBinding(value) {
  const binding = record(value, "AgentBinding");
  const capabilities = record(binding.effectiveToolCapabilities, "AgentBinding.effectiveToolCapabilities");
  if (!Array.isArray(capabilities.tools) || capabilities.tools.some((tool) => typeof tool !== "string"))
    throw new RuntimeContractError("INVALID_RESPONSE", "AgentBinding.effectiveToolCapabilities.tools is invalid");
  if (typeof capabilities.write !== "boolean")
    throw new RuntimeContractError("INVALID_RESPONSE", "AgentBinding.effectiveToolCapabilities.write is invalid");
  const digest = text2(binding.agentDigest, "AgentBinding.agentDigest");
  const resourceManifestDigest = text2(binding.resourceManifestDigest, "AgentBinding.resourceManifestDigest");
  if (!SHA256.test(digest) || !SHA256.test(resourceManifestDigest))
    throw new RuntimeContractError("INVALID_RESPONSE", "AgentBinding digest is invalid");
  const required = manifest(binding.requiredSkillManifest, "AgentBinding.requiredSkillManifest");
  const optional = manifest(binding.allowedOptionalSkillManifest, "AgentBinding.allowedOptionalSkillManifest");
  if (required.some((entry) => entry.optional) || optional.some((entry) => !entry.optional))
    throw new RuntimeContractError("INVALID_RESPONSE", "AgentBinding skill manifest optional flags mixed");
  return {
    agentId: text2(binding.agentId, "AgentBinding.agentId"),
    source: text2(binding.source, "AgentBinding.source"),
    agentDigest: digest,
    model: binding.model === null ? null : text2(binding.model, "AgentBinding.model"),
    thinking: binding.thinking === null ? null : text2(binding.thinking, "AgentBinding.thinking"),
    effectiveToolCapabilities: { tools: capabilities.tools, write: capabilities.write },
    requiredSkillManifest: required,
    allowedOptionalSkillManifest: optional,
    resourceManifestDigest
  };
}
function parseReceipt(value, expectedOperationId, expectedMembers) {
  const receipt = record(value, "Receipt");
  const operationId = text2(receipt.operationId, "Receipt.operationId");
  if (expectedOperationId !== undefined && operationId !== expectedOperationId)
    throw new RuntimeContractError("CONFLICT", `receipt operationId mismatch: ${operationId}`);
  if (!Array.isArray(receipt.members) || receipt.members.length === 0)
    throw new RuntimeContractError("INVALID_RESPONSE", "Receipt.members is required");
  if (expectedMembers !== undefined && receipt.members.length !== expectedMembers)
    throw new RuntimeContractError("CONFLICT", `receipt member count mismatch: ${receipt.members.length} !== ${expectedMembers}`);
  const requestDigest = text2(receipt.requestDigest, "Receipt.requestDigest");
  if (!SHA256.test(requestDigest))
    throw new RuntimeContractError("INVALID_RESPONSE", "Receipt.requestDigest is invalid");
  return {
    operationId,
    delegationId: text2(receipt.delegationId, "Receipt.delegationId"),
    requestDigest,
    members: receipt.members.map((item, position) => {
      const member = record(item, `Receipt.members[${position}]`);
      if (member.index !== position)
        throw new RuntimeContractError("INVALID_RESPONSE", "Receipt member index is not contiguous");
      const ref = record(member.ref, `Receipt.members[${position}].ref`);
      return { index: member.index, ref: { runId: text2(ref.runId, "runId"), attemptId: text2(ref.attemptId, "attemptId") } };
    })
  };
}

class WorkflowRuntimeClient {
  transport;
  constructor(transport) {
    this.transport = transport;
  }
  async hello() {
    const reply = await this.transport.request("hello", {});
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "hello failed");
    const result = record(reply.result, "hello");
    if (!Array.isArray(result.methods) || result.methods.some((method) => typeof method !== "string"))
      throw new RuntimeContractError("INVALID_RESPONSE", "hello.methods is invalid");
    return {
      epoch: text2(result.epoch, "hello.epoch"),
      methods: result.methods,
      capabilities: record(result.capabilities, "hello.capabilities")
    };
  }
  async listAgents(id) {
    const reply = await this.transport.request("listAgents", id === undefined ? {} : { id });
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "listAgents failed");
    if (!Array.isArray(reply.result))
      throw new RuntimeContractError("INVALID_RESPONSE", "listAgents result must be an array");
    return reply.result.map(parseAgentBinding);
  }
  async delegate(request) {
    if (request.tasks.length < 1 || request.tasks.length > 4)
      throw new RuntimeContractError("INVALID_REQUEST", "delegate requires 1..4 tasks");
    if (request.tasks.filter((task) => task.access === "write").length > 1)
      throw new RuntimeContractError("CONFLICT", "delegate accepts at most one writer");
    if (request.tasks.some((task) => task.access === "write") && request.workspace === undefined)
      throw new RuntimeContractError("INVALID_REQUEST", "write delegation requires workspace");
    const reply = await this.transport.request("delegate", request);
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "delegate failed");
    const result = record(reply.result, "delegate");
    return parseReceipt(result.receipt, request.operationId, request.tasks.length);
  }
  async workspaceOpen(input) {
    const reply = await this.transport.request("workspace.open", { operationId: input.operationId, baseOid: input.baseOid });
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "workspace.open failed");
    const result = record(reply.result, "workspace.open");
    const ref = record(result.workspaceRef, "workspace.open.workspaceRef");
    if (typeof ref.workspaceId !== "string" || !Number.isInteger(ref.generation))
      throw new RuntimeContractError("INVALID_RESPONSE", "workspaceRef is invalid");
    return { workspaceRef: { workspaceId: ref.workspaceId, generation: ref.generation }, root: text2(result.root, "workspace.open.root"), created: result.created === true };
  }
  async workspaceClose(input) {
    const reply = await this.transport.request("workspace.close", { operationId: input.operationId, workspaceId: input.ref.workspaceId, generation: input.ref.generation, disposition: input.disposition });
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "workspace.close failed");
    const result = record(reply.result, "workspace.close");
    if (typeof result.workspaceId !== "string" || !Number.isInteger(result.generation))
      throw new RuntimeContractError("INVALID_RESPONSE", "workspace.close result is invalid");
    return { workspaceId: result.workspaceId, generation: result.generation, state: text2(result.state, "workspace.close.state") };
  }
  async wait(ref) {
    const reply = await this.transport.request("wait", { runId: ref.runId, attemptId: ref.attemptId });
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "wait failed");
    return reply.result;
  }
  async getByOperation(operationId, ownerRef) {
    const reply = await this.transport.request("getByOperation", { operationId, ...ownerRef === undefined ? {} : { ownerRef } });
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "getByOperation failed");
    const result = record(reply.result, "getByOperation");
    if (result.state === "found")
      return { state: "found", receipt: parseReceipt(result.receipt, operationId) };
    if (result.state === "proven_absent")
      return { state: "proven_absent" };
    if (result.state === "unknown")
      return { state: "unknown", ...typeof result.reason === "string" ? { reason: result.reason } : {} };
    throw new RuntimeContractError("INVALID_RESPONSE", `unknown operation state: ${String(result.state)}`);
  }
}

// src/workflow/projection.ts
function projectRun(run, revision = 0, context = {}) {
  const stage = run.stages.find((entry) => entry.id === run.cursor.stageId);
  const approvalStage = stage?.kind === "approval" ? stage : undefined;
  const approvalArtifact = approvalStage === undefined ? undefined : [...run.artifacts].reverse().find((entry) => entry.id === approvalStage.target);
  return {
    version: 2,
    sessionId: run.sessionId,
    runId: run.id,
    workflowId: run.workflowId,
    ...context.selection === undefined ? {} : { selection: context.selection },
    ...context.executionConstraint === undefined ? {} : { executionConstraint: context.executionConstraint },
    ...context.definitionSource === undefined ? {} : { definitionSource: context.definitionSource },
    goal: run.goal,
    tasks: { completed: run.taskBindings.length, current: run.cursor.taskIndex },
    generation: 1,
    revision,
    risk: run.risk,
    strategy: run.strategy,
    status: run.status,
    stageId: run.cursor.stageId,
    step: run.cursor.step,
    taskIndex: run.cursor.taskIndex,
    round: run.cursor.round,
    ...approvalStage === undefined ? {} : { approval: { stageId: approvalStage.id, target: approvalStage.target, ...approvalArtifact === undefined ? {} : { digest: approvalArtifact.digest } } },
    ...run.cancelReason !== undefined ? { gate: `cancelled:${run.cancelReason}` } : run.blockReason !== undefined ? { gate: `blocked:${run.blockReason}` } : run.inflight !== undefined ? { gate: `inflight:${run.inflight.kind}` } : approvalStage !== undefined ? { gate: `approval:${approvalStage.id}` } : {},
    ...run.blockReason === undefined ? {} : { blockReason: run.blockReason },
    ...run.terminal === undefined ? {} : { terminal: { snapshotDigest: run.terminal.snapshotDigest, completedAt: run.terminal.completedAt } }
  };
}
function widthOf(codepoint) {
  if (codepoint === 0)
    return 0;
  if (codepoint < 32 || codepoint >= 127 && codepoint < 160)
    return 0;
  if (codepoint >= 4352 && codepoint <= 4447 || codepoint >= 11904 && codepoint <= 42191 || codepoint >= 44032 && codepoint <= 55203 || codepoint >= 63744 && codepoint <= 64255 || codepoint >= 65072 && codepoint <= 65135 || codepoint >= 65280 && codepoint <= 65376 || codepoint >= 65504 && codepoint <= 65510 || codepoint >= 127744 && codepoint <= 129791 || codepoint >= 131072 && codepoint <= 262141)
    return 2;
  return 1;
}
function wrapLine(text3, width) {
  const limit = Math.max(1, Math.floor(width));
  const lines = [];
  let current = "";
  let currentWidth = 0;
  for (const char of text3.replace(/\n/gu, " ")) {
    const charWidth = widthOf(char.codePointAt(0) ?? 0);
    if (currentWidth + charWidth > limit && current.length > 0) {
      lines.push(current);
      current = "";
      currentWidth = 0;
    }
    current += char;
    currentWidth += charWidth;
  }
  if (current.length > 0 || lines.length === 0)
    lines.push(current);
  return lines;
}
function renderProjectionLines(projection, width) {
  if (projection === undefined)
    return [];
  const lines = [
    `Workflow ${projection.workflowId} (${projection.status}) risk=${projection.risk}${projection.selection === undefined ? "" : ` selection=${projection.selection}`}${projection.executionConstraint === undefined ? "" : ` plan=${projection.executionConstraint}`}`,
    `goal=${projection.goal}`,
    `stage=${projection.stageId} step=${projection.step} task=${projection.taskIndex} round=${projection.round}`
  ];
  if (projection.approval !== undefined)
    lines.push(`approval required: ${projection.approval.stageId} target=${projection.approval.target}${projection.approval.digest === undefined ? "" : ` digest=${projection.approval.digest}`}`);
  if (projection.blockReason !== undefined)
    lines.push(`blocked: ${projection.blockReason}`);
  if (projection.terminal !== undefined)
    lines.push(`completed snapshot=${projection.terminal.snapshotDigest}`);
  return lines.flatMap((line) => wrapLine(line, width));
}
function acceptanceSummary(run) {
  const artifact = [...run.artifacts].reverse().find((entry) => entry.type === "requirements" || entry.type === "spec");
  if (artifact === undefined || artifact.content === null || typeof artifact.content !== "object" || Array.isArray(artifact.content))
    return "none";
  const value = artifact.content.acceptance;
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") && value.length > 0 ? value.join(",") : "none";
}
function buildContextSummary(run, maxBytes = 8192, width = 120) {
  const projection = projectRun(run);
  const findings = [...run.reviews].reverse().flatMap((entry) => entry.report.findings).slice(0, 5).map((finding) => `${finding.id}:${finding.severity}:${finding.message.slice(0, 120)}`);
  const checks = run.checkRecords.slice(-4).map((record2) => `${record2.phase}:${record2.checkId}:${record2.passed ? "pass" : "fail"}`);
  const reviews = run.reviews.slice(-3).map((entry) => `${entry.stageId}:${entry.report.verdict}:${entry.fresh ? "fresh" : "stale"}`);
  const artifacts = run.artifacts.slice(-4).map((entry) => `${entry.id}:${entry.type}`);
  const extra = [
    ...wrapLine(`acceptance=${acceptanceSummary(run)}`, width),
    ...wrapLine(`evidence=${checks.join(",") || "no-checks"}; reviews=${reviews.join(",") || "no-reviews"}; artifacts=${artifacts.join(",") || "no-artifacts"}`, width),
    ...wrapLine(`findings=${findings.join("; ") || "none"}`, width)
  ];
  const boundedProjection = { ...projection, goal: projection.goal.length > 240 ? `${projection.goal.slice(0, 240)}…` : projection.goal };
  const lines = [...renderProjectionLines(boundedProjection, width), ...extra];
  let text3 = "";
  for (const line of lines) {
    const candidate = text3.length === 0 ? line : `${text3}
${line}`;
    if (Buffer.byteLength(candidate, "utf8") > maxBytes)
      break;
    text3 = candidate;
  }
  if (Buffer.byteLength(text3, "utf8") > maxBytes) {
    let truncated = text3;
    while (Buffer.byteLength(truncated, "utf8") > maxBytes)
      truncated = truncated.slice(0, -1);
    text3 = truncated;
  }
  return { text: text3, bytes: Buffer.byteLength(text3, "utf8"), lines: text3.split(`
`) };
}

// src/workflow/host.ts
var READ_ONLY_TOOLS = new Set(["read", "grep", "find", "glob", "ls", "web_search"]);
var RESEARCH_TOOLS = new Set(["surf_read", "surf_oracle_status", "surf_oracle_result", "surf_oracle_ask"]);
var WORKFLOW_TOOLS = new Set(["workflow"]);
var RESEARCH_READ_TOOL = "research_read";
var SURF_ORACLE_ALLOWED_KEYS = new Set(["prompt", "model", "effort", "follow"]);
var SIDE_EFFECT_TOOLS = new Set(["write", "edit", "hashline", "apply_edit", "bash", "powershell", "task", "debug", "subagent", "subagent_task", "sdd_run"]);
function settings(agentDir) {
  try {
    const raw = JSON.parse(readFileSync7(path8.join(agentDir, "workflows", "settings.json"), "utf8"));
    const projectRoots = Array.isArray(raw.projectRoots) ? raw.projectRoots.filter((root) => typeof root === "string") : [];
    const mode = raw.mode === "native" || raw.mode === "auto" || raw.mode === "pinned" ? raw.mode : undefined;
    const pinnedId = typeof raw.pinnedId === "string" ? raw.pinnedId : typeof raw.pinnedWorkflowId === "string" ? raw.pinnedWorkflowId : undefined;
    const preauthorizedScopes = Array.isArray(raw.preauthorizedScopes) ? raw.preauthorizedScopes.flatMap((entry) => {
      if (entry === null || typeof entry !== "object")
        return [];
      const value = entry;
      if (typeof value.root !== "string" || !Array.isArray(value.allowedPaths) || value.allowedPaths.some((item) => typeof item !== "string"))
        return [];
      const maxRisk = value.maxRisk === "simple" || value.maxRisk === "standard" || value.maxRisk === "complex" ? value.maxRisk : undefined;
      return [{ root: value.root, allowedPaths: value.allowedPaths, ...maxRisk === undefined ? {} : { maxRisk } }];
    }) : [];
    return { projectRoots, preauthorizedScopes, ...mode === undefined ? {} : { mode }, ...pinnedId === undefined ? {} : { pinnedId } };
  } catch {
    return { projectRoots: [], preauthorizedScopes: [] };
  }
}
function canonical(value) {
  try {
    return realpathSync2(value);
  } catch {
    return;
  }
}
function isPublicResearchUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/u, "");
  if (host.length === 0 || host === "::" || host === "::1" || host === "0.0.0.0" || host === "localhost" || host.endsWith(".localhost"))
    return false;
  if (host.startsWith("::ffff:"))
    return false;
  if (host.includes(":") && (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")))
    return false;
  if (/^127\./u.test(host) || /^10\./u.test(host) || /^192\.168\./u.test(host) || /^169\.254\./u.test(host) || /^172\.(1[6-9]|2\d|3[01])\./u.test(host) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./u.test(host))
    return false;
  return true;
}
function appendDebug(text3) {
  if (process.env.R4_WORKSPACE_DEBUG) {
    try {
      appendFileSync(process.env.R4_WORKSPACE_DEBUG, text3);
    } catch {}
  }
}
function writeWorkspaceIntent(agentDir, intent) {
  const dir = path8.join(agentDir, "workflows", "v3", "workspace-intents");
  mkdirSync3(dir, { recursive: true, mode: 448 });
  writeFileSync2(path8.join(dir, `${intent.operationId}.json`), `${JSON.stringify(intent, null, 2)}
`, { mode: 384 });
}
function createEventTransport(pi) {
  if (pi.events?.emit === undefined || pi.events?.on === undefined)
    return;
  let epoch = "";
  return {
    request(method, params) {
      return new Promise((resolve) => {
        const callId = randomUUID3();
        const topic = `jackice:subagents:v2:reply:${callId}`;
        let settled = false;
        const finish = (reply) => {
          if (settled)
            return;
          settled = true;
          const value = reply;
          if (typeof value.epoch === "string" && value.epoch.length > 0)
            epoch = value.epoch;
          resolve({
            ok: value.ok === true,
            ...value.result === undefined ? {} : { result: value.result },
            ...value.error === undefined ? {} : { error: { code: value.error.code ?? "UNKNOWN", message: value.error.message ?? "runtime error" } }
          });
        };
        pi.events.on(topic, (data) => finish(data));
        const timer = setTimeout(() => finish({ ok: false, error: { code: "UNAVAILABLE", message: `runtime timeout: ${method}` } }), 120000);
        timer.unref?.();
        const envelope = {
          v: 2,
          callId,
          ...epoch === "" || method === "hello" ? {} : { epoch },
          method,
          params
        };
        try {
          pi.events.emit(`jackice:subagents:v2:request`, envelope);
        } catch (error) {
          finish({ ok: false, error: { code: "UNAVAILABLE", message: String(error) } });
        }
      });
    }
  };
}
function createGateLeasePort(pi) {
  if (pi.events?.emit === undefined || pi.events?.on === undefined)
    return;
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = randomUUID3();
    let settled = false;
    const finish = (done) => {
      if (settled)
        return;
      settled = true;
      done();
    };
    pi.events.on(`jackice:approval-gate:activity:v1:reply:${id}`, (data) => {
      finish(() => {
        const reply = data;
        if (reply.ok === true)
          resolve(reply.result);
        else
          reject(new Error(`${reply.error?.code ?? "GATE_LEASE_ERROR"}: ${reply.error?.message ?? method}`));
      });
    });
    const timer = setTimeout(() => finish(() => reject(new Error("GATE_LEASE_TIMEOUT"))), 1e4);
    timer.unref?.();
    try {
      pi.events.emit("jackice:approval-gate:activity:v1:request", { v: 1, id, method, params });
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(String(error))));
    }
  });
  return {
    async tryAcquire(input) {
      const result = await request("tryAcquire", { ownerRef: input.ownerRef, requestId: input.requestId });
      return { granted: result.granted === true, ...result.leaseId === undefined ? {} : { leaseId: result.leaseId }, ...result.token === undefined ? {} : { token: result.token }, ...result.reason === undefined ? {} : { reason: result.reason } };
    },
    async release(input) {
      const result = await request("release", { leaseId: input.leaseId, token: input.token });
      return { released: result.released === true };
    },
    async recoverRelease(input) {
      const result = await request("recoverRelease", { leaseId: input.leaseId, requestId: input.requestId });
      return { ...result.state === undefined ? {} : { state: result.state } };
    }
  };
}
function createRuntimeWorkspace(pi) {
  const transport = createEventTransport(pi);
  if (transport === undefined)
    return;
  const client = new WorkflowRuntimeClient(transport);
  return {
    async open(_root, baseOid) {
      const opened = await client.workspaceOpen({ operationId: randomUUID3(), baseOid });
      return { path: opened.root, baseOid, workspaceRef: opened.workspaceRef };
    },
    async close(input) {
      return client.workspaceClose({ operationId: input.operationId, ref: input.ref, disposition: input.disposition });
    }
  };
}
function createRuntimeAgentPort(pi) {
  const transport = createEventTransport(pi);
  if (transport === undefined)
    return;
  const client = new WorkflowRuntimeClient(transport);
  return {
    async run(input) {
      const agents = await client.listAgents(input.agent);
      const binding = agents[0];
      if (binding === undefined)
        throw new RuntimeContractError("NOT_FOUND", `agent role not available: ${input.agent}`);
      if (input.agent === "main")
        throw new RuntimeContractError("INVALID_REQUEST", "main must not be delegated");
      const operationId = randomUUID3();
      const availableChecks = Object.keys(input.run.checks).join(", ");
      const editRequirement = input.task.includes("implement green") ? `
You MUST modify the scoped source files in the current workspace directory using the edit or write tool so the named checks pass before returning the report. Do not return the report without making the required edit.` : input.task.includes("write failing test") ? `
This is the RED phase: do NOT modify implementation source files. Only ensure a failing test exists (or confirm the existing test fails) and report red. If the test already exists and fails, make no file edits.` : "";
      const prompt = `${input.task}${editRequirement}
Return only a JSON object for artifact type ${input.output.type} with shape ${artifactShape(input.output.type)}${availableChecks.length === 0 ? "" : `. Available checkIds: ${availableChecks}`}${input.inputs.length === 0 ? "" : `. Inputs: ${JSON.stringify(input.inputs)}`}. Do not add markdown fences.`;
      if (input.access === "write" && input.run.workspaceRef === undefined)
        throw new RuntimeContractError("INVALID_REQUEST", "write delegation requires managed workspaceRef");
      const receipt = await client.delegate({
        operationId,
        goal: `${input.run.workflowId} ${input.stageId}`,
        mode: "foreground",
        ...input.run.workspaceRef === undefined ? {} : { workspace: input.run.workspaceRef },
        tasks: [{ agent: input.agent, task: prompt, access: input.access, expectedAgentDigest: binding.agentDigest }]
      });
      const member = receipt.members[0];
      if (member === undefined)
        throw new RuntimeContractError("INVALID_RESPONSE", "agent delegation receipt missing member");
      const run = await client.wait(member.ref);
      if (run.runId !== member.ref.runId || run.attemptId !== member.ref.attemptId || run.agentId !== input.agent || run.state !== "succeeded") {
        throw new RuntimeContractError("INVALID_RESPONSE", `agent attempt not exact/succeeded: ${String(run.error ?? run.state)}`);
      }
      if (run.agentDigest !== undefined && run.agentDigest !== binding.agentDigest)
        throw new RuntimeContractError("CONFLICT", "agent digest drifted");
      let content = run.structured;
      if (content === undefined && typeof run.output === "string")
        content = parseJsonOutput(run.output);
      return { content, attempt: member.ref };
    }
  };
}
function createRuntimeReviewer(pi) {
  const transport = createEventTransport(pi);
  if (transport === undefined)
    return;
  const client = new WorkflowRuntimeClient(transport);
  return {
    async review(input) {
      const reviewerId = input.agent;
      const agents = await client.listAgents(reviewerId);
      const reviewer = agents[0];
      if (reviewer === undefined)
        throw new RuntimeContractError("NOT_FOUND", `reviewer role not available: ${reviewerId}`);
      const operationId = randomUUID3();
      const targetArtifact = input.run.artifacts.find((entry) => entry.id === input.target);
      const targetBytes = targetArtifact === undefined ? "" : ` targetArtifact=${JSON.stringify({ id: targetArtifact.id, type: targetArtifact.type, digest: targetArtifact.digest, content: targetArtifact.content })}`;
      const prompt = `Independently review ${input.target} at ${input.run.root}. packageDigest=${input.packageDigest}. changedPaths=${input.changedPaths.join(", ")}.${targetBytes} Return only JSON: {"version":1,"verdict":"pass|fail|blocked","dimensions":{"spec":"pass|fail|not_applicable","quality":"pass|fail|not_applicable"},"summary":"...","findings":[],"coverage":[${input.changedPaths.map((entry) => JSON.stringify(entry)).join(",")}${input.changedPaths.length === 0 ? "" : ","}"${input.target.split("@")[0]}"],"reviewedPackageDigest":"${input.packageDigest}"}. coverage must contain the target id and every changed path; if there are no problems use verdict pass, both dimensions pass (quality may be not_applicable only for document review), and findings MUST be exactly []. If you include any finding, every finding object MUST contain non-empty string id, severity, message, evidenceRefs array; findings without id are invalid.`;
      const receipt = await client.delegate({
        operationId,
        goal: `independent review ${input.stageId}`,
        mode: "foreground",
        ...input.run.workspaceRef === undefined ? {} : { workspace: input.run.workspaceRef },
        tasks: [{ agent: reviewerId, task: prompt, access: "read", expectedAgentDigest: reviewer.agentDigest }]
      });
      const member = receipt.members[0];
      if (member === undefined)
        throw new RuntimeContractError("INVALID_RESPONSE", "review delegation receipt missing member");
      const run = await client.wait(member.ref);
      if (run.runId !== member.ref.runId || run.attemptId !== member.ref.attemptId || run.agentId !== reviewerId || run.state !== "succeeded") {
        throw new RuntimeContractError("INVALID_RESPONSE", `review attempt not exact/succeeded: ${String(run.error ?? run.state)}`);
      }
      if (run.agentDigest !== undefined && run.agentDigest !== reviewer.agentDigest) {
        throw new RuntimeContractError("CONFLICT", "reviewer agent digest drifted");
      }
      let raw = run.structured;
      if (raw === undefined && typeof run.output === "string")
        raw = parseJsonOutput(run.output);
      return { raw, attempt: member.ref, fresh: true };
    }
  };
}
function text3(value, details = null, isError = false) {
  return { content: [{ type: "text", text: value }], details, isError };
}
function parseJsonOutput(value) {
  const text4 = value.trim();
  const candidates = [text4];
  const withoutThinking = text4.replace(/<thinking>[\s\S]*?<\/thinking>/giu, "").trim();
  if (withoutThinking !== text4)
    candidates.push(withoutThinking);
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(withoutThinking);
  if (fenced?.[1] !== undefined)
    candidates.push(fenced[1].trim());
  const start = withoutThinking.indexOf("{");
  const end = withoutThinking.lastIndexOf("}");
  if (start >= 0 && end > start)
    candidates.push(withoutThinking.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {}
  }
  return;
}
function artifactShape(type) {
  if (type === "requirements")
    return '{"goal":"string","acceptance":["string"],"scopeProposal":["path"]}';
  if (type === "spec")
    return '{"summary":"string","design":"string","acceptance":["string"],"risks":["string"]}';
  if (type === "plan")
    return '{"tasks":[{"id":"string","title":"string","brief":"string","dependencies":["taskId"],"ownedPaths":["path"],"acceptance":["string"],"checkIds":["checkId"]}]}';
  if (type === "report" || type === "document")
    return '{"body":"string","coverage":["string"],"evidenceRefs":["string"]}';
  if (type === "findings")
    return '{"findings":[{"id":"string","severity":"low|medium|high|critical","message":"string","evidenceRefs":["string"]}]}';
  return "JSON object";
}
function createV3WorkflowHost(pi, deps) {
  const moduleDir = path8.dirname(fileURLToPath(import.meta.url));
  const candidates = [path8.resolve(moduleDir, "..", "..", "workflows"), path8.resolve(moduleDir, "..", "workflows"), path8.resolve(moduleDir, "workflows")];
  const defaultPackageWorkflows = candidates.find((candidate) => existsSync7(candidate)) ?? candidates[0];
  const packageWorkflows = deps.packageWorkflows ?? defaultPackageWorkflows;
  let snapshot = buildRegistrySnapshot({ layers: [{ source: "bundled", directory: packageWorkflows }, { source: "global", directory: path8.join(deps.agentDir, "workflows") }], projectTrusted: false });
  let executionConstraint = "default";
  let explicitlyOff = false;
  let sessionSettings = settings(deps.agentDir);
  const initialMode = sessionSettings.mode ?? deps.mode ?? "native";
  const initialPinned = sessionSettings.pinnedId ?? deps.pinnedId;
  let selection = initialMode === "pinned" ? { kind: "pinned", workflowId: initialPinned ?? "" } : initialMode === "auto" ? { kind: "auto" } : { kind: "native" };
  let modeBeforePin = initialMode === "auto" ? "auto" : "native";
  let pendingUse;
  let autoNativeRequest;
  let explicitUseGuard = false;
  let currentRequest;
  let requestSequence = 0;
  let sessionGeneration = 0;
  const seenRequestIdentities = new Set;
  let batchHasSelect = false;
  let sessionId = "unknown-session";
  let activeRun;
  let stagePrompt;
  let pendingGoal;
  let selectedRisk;
  let selectedTarget = "response";
  const reviewer = deps.reviewer ?? createRuntimeReviewer(pi);
  const agentPort = deps.agentPort ?? createRuntimeAgentPort(pi);
  const workspacePort = deps.workspacePort ?? createRuntimeWorkspace(pi);
  const gateLease = deps.gateLease ?? createGateLeasePort(pi);
  const engine = deps.engine ?? new WorkflowEngine({
    agentDir: deps.agentDir,
    ...reviewer === undefined ? {} : { reviewer },
    ...agentPort === undefined ? {} : { agentPort },
    ...gateLease === undefined ? {} : { gateLease },
    ...workspacePort?.close === undefined ? {} : { workspaceClose: { close: workspacePort.close.bind(workspacePort) } }
  });
  const riskAllowed = (preauth, risk) => {
    const order = ["simple", "standard", "complex"];
    const max = preauth.maxRisk ?? "simple";
    return order.indexOf(risk) <= order.indexOf(max);
  };
  const stagePromptOf = (run) => {
    const stage = run.stages.find((entry) => entry.id === run.cursor.stageId);
    if (stage === undefined)
      return "workflow stage unavailable";
    if (stage.kind === "task-loop")
      return `stage ${stage.id}: task-loop ${stage.strategy}. Inline main must use edit/write tools as needed, then call workflow submit with phase=red when the failing test exists, and phase=green after implementation; non-main stages run automatically.`;
    if (stage.kind === "agent" && stage.agent === "main") {
      const inputs = (stage.inputs ?? []).map((id) => ({ id, content: run.artifacts.find((a) => a.id === id)?.content }));
      return `stage ${stage.id}: ${stage.task}${inputs.length === 0 ? "" : ` INPUTS:${JSON.stringify(inputs)}`}. Call workflow tool action=submit with content matching ${artifactShape(stage.output.type)}.`;
    }
    if (stage.kind === "review")
      return `stage ${stage.id}: independent review (runs automatically)`;
    if (stage.kind === "approval")
      return `stage ${stage.id}: approval required for ${stage.target}; wait for /workflow approve ${stage.id}`;
    return `stage ${stage.id}: ${stage.kind}`;
  };
  const canWriteInline = () => activeRun !== undefined && activeRun.strategy === "inline" && (activeRun.status === "running" || activeRun.status === "repairing") && activeRun.stages.find((stage) => stage.id === activeRun?.cursor.stageId)?.kind === "task-loop" && executionConstraint !== "plan";
  const inlineWriteBlocked = (input) => {
    if (activeRun === undefined)
      return { block: true, reason: "v3 workflow guard: inline write requires an active run" };
    let rawPath;
    if (input !== null && typeof input === "object" && !Array.isArray(input)) {
      const record2 = input;
      for (const key of ["path", "filePath", "file_path", "target", "filename", "file"]) {
        const value = record2[key];
        if (typeof value === "string" && value.trim().length > 0) {
          rawPath = value;
          break;
        }
      }
    }
    if (rawPath === undefined)
      return { block: true, reason: "v3 workflow guard: inline write path missing" };
    const absolute = path8.resolve(activeRun.root, rawPath);
    const relative = path8.relative(activeRun.root, absolute).split(path8.sep).join("/");
    if (relative.length === 0 || relative === ".." || relative.startsWith("../") || path8.isAbsolute(relative)) {
      return { block: true, reason: `v3 workflow guard: inline write path outside approved root: ${rawPath}` };
    }
    const scope = validateScope({ allowedPaths: activeRun.allowedPaths, changedPaths: [relative] });
    if (!scope.ok)
      return { block: true, reason: `v3 workflow guard: inline write path not in G0 allowedPaths: ${relative}` };
    return;
  };
  const rebuild = (ctx) => {
    const trusted = typeof ctx.isProjectTrusted === "function" ? ctx.isProjectTrusted() : false;
    sessionSettings = settings(deps.agentDir);
    const projectRoots = deps.projectRoots ?? sessionSettings.projectRoots;
    let projectDirectory;
    if (trusted) {
      const cwd = canonical(ctx.cwd);
      if (cwd !== undefined && projectRoots.some((root) => canonical(root) === cwd))
        projectDirectory = path8.join(ctx.cwd, ".pi", "workflows");
    }
    snapshot = buildRegistrySnapshot({
      layers: [
        { source: "bundled", directory: packageWorkflows },
        { source: "global", directory: path8.join(deps.agentDir, "workflows") },
        ...projectDirectory === undefined ? [] : [{ source: "project", directory: projectDirectory }]
      ],
      projectTrusted: trusted,
      revision: snapshot.revision + 1
    });
  };
  const activeSelection = () => {
    if (pendingUse !== undefined) {
      const id = pendingUse.workflowId;
      pendingUse = undefined;
      return snapshot.select({ selection: { kind: "explicit", workflowId: id } });
    }
    if (selection.kind === "pinned")
      return snapshot.select({ selection });
    return;
  };
  const emitProjection = (ctx) => {
    if (activeRun === undefined)
      return;
    const projection = projectRun(activeRun, snapshot.revision, {
      selection: selection.kind === "pinned" ? `pinned:${selection.workflowId}` : selection.kind,
      executionConstraint,
      definitionSource: activeRun.workflowId
    });
    pi.events?.emit?.("workflow:projection:v2", projection);
    ctx.ui?.setStatus?.("workflow", renderProjectionLines(projection, 120).join(" | "));
  };
  const statusLine = (ctx) => {
    const base = `workflow: mode=${selection.kind}${selection.kind === "pinned" ? `(${selection.workflowId})` : ""} plan=${executionConstraint} revision=${snapshot.revision}`;
    if (activeRun === undefined)
      return base;
    const projection = projectRun(activeRun, snapshot.revision, { selection: selection.kind, executionConstraint });
    return `${base} ${renderProjectionLines(projection, 120)[0] ?? ""}`;
  };
  const riskFloorFromGoal = (goal) => {
    if (/(complex|architecture|migration|refactor across|architecture-wide|system-wide|multi-module|系统级|跨模块重构|迁移|并发|安全审计|公开\s*api|public\s*api)/iu.test(goal))
      return "complex";
    if (/(multiple files|integration|cross-module|多文件|集成|模块间)/iu.test(goal))
      return "standard";
    return "simple";
  };
  const maxRisk = (a, b) => {
    const order = ["simple", "standard", "complex"];
    return order.indexOf(a) >= order.indexOf(b) ? a : b;
  };
  const autoNativeBlockReason = (goal) => {
    const risk = riskFloorFromGoal(goal);
    if (risk !== "simple")
      return `risk=${risk}`;
    if (selectedRisk !== undefined && selectedRisk !== "simple")
      return `selected_risk=${selectedRisk}`;
    const writeIntent = /(?:\b(?:add|update|remove|change|improve|modify|rename|patch|build|configure|deploy|install|upgrade|downgrade|setup|create|delete|implement|fix|refactor|optimi[sz]e|feature|api|endpoint|component|page|script|config|file|test|code|write|edit|migrate|replace|integrate|support|draft|generate|develop|enhance|extend|make|adjust|tweak|insert|move|copy|put|set|apply|run|execute|launch|rewrite|rework|restructure|simplify|cleanup|clean\s+up|tidy|organize|organise|polish)\b)|(?:添加|新增|更新|修改|删除|移除|创建|写入|实现|修复|重构|迁移|改造|优化|配置|部署|安装|升级|接入|替换|支持|构建|开发|增强|扩展|生成|起草|编写|补丁|功能|接口|端点|页面|组件|脚本|测试|代码|文件|写|加|改|删|做|画|建|移|装|修|跑|调整|去掉|清理|补充|完善|合并|拆分|改写|整理|简化|格式化|复制|重命名|减少|导入|导出)/iu;
    if (writeIntent.test(goal))
      return "write_intent_requires_managed_workflow";
    const clauseParts = goal.split(/(?:并(?:且)?|然后|同时|接着|顺便|再|[,，;；]|\b(?:and|then)\b)/iu);
    if (clauseParts.slice(1).some((part) => writeIntent.test(part)))
      return "mixed_intent_requires_managed_workflow";
    const readOnlyIntent = /^\s*(?:(?:please|请帮我|麻烦你|可以帮我|请问|请|麻烦|你能|能否|可以|帮我)\s*)*(?:(?:(?:can|could|would|will)\s+you\s+)?(?:what|why|how|explain|describe|summari[sz]e|compare|clarify|answer|question|hello|hi|thanks?|thank\s+you|ordinary|tell|show|list|read|is|are|does|do|can|could|should|would|who|when|where|which)\b|(?:问|解释|说明|介绍|总结|分析|查看|看看|什么|为什么|怎么|如何|是否|能否|你好|谢谢|回答|列出|比较|多少|哪里|哪个|是什么))/iu;
    if (!readOnlyIntent.test(goal))
      return "uncertain_intent_requires_managed_workflow";
    return;
  };
  const activateManagedSelection = async (chosen, goal, ctx, trustedGoal = goal, requestRisk) => {
    const root = canonical(ctx.cwd) ?? ctx.cwd;
    const definition = chosen.loaded.definition;
    const riskOrder = ["simple", "standard", "complex"];
    const baseRisk = maxRisk(definition.risk.minimum, maxRisk(selectedRisk ?? definition.risk.minimum, requestRisk ?? definition.risk.minimum));
    const requestedRisk = maxRisk(maxRisk(baseRisk, riskFloorFromGoal(trustedGoal)), riskFloorFromGoal(goal));
    const chosenRisk = riskOrder.includes(requestedRisk) ? requestedRisk : definition.risk.minimum;
    const scopes = deps.preauthorizedScopes ?? sessionSettings.preauthorizedScopes;
    const rootScopes = scopes.filter((scope) => canonical(scope.root) === root);
    let preauth = rootScopes.find((scope) => riskAllowed(scope, chosenRisk));
    if (preauth === undefined) {
      const proposedPaths = rootScopes.length === 0 ? ["."] : [...new Set(rootScopes.flatMap((scope) => scope.allowedPaths))];
      const hasUI = ctx.hasUI !== false;
      const prompt = `G0 approval required: workflow=${definition.id} risk=${chosenRisk} root=${root} allowedPaths=${JSON.stringify(proposedPaths)} target=${selectedTarget} goal=${goal.slice(0, 200)}`;
      let approved = false;
      if (hasUI && typeof ctx.ui?.select === "function") {
        const answer = await ctx.ui.select(prompt, ["approve", "reject"]);
        if (answer === "reject")
          return { ok: false, reason: "G0 approval rejected" };
        approved = answer === "approve";
      } else if (hasUI && typeof ctx.ui?.confirm === "function") {
        approved = await ctx.ui.confirm(prompt, "Approve this workflow scope?");
      }
      if (!approved)
        return { ok: false, reason: `Managed workflow requires G0 scope authorization for ${root} risk=${chosenRisk}` };
      preauth = { root, allowedPaths: [...proposedPaths], maxRisk: chosenRisk };
    }
    const compiledPreview = compileVariant(definition, chosenRisk, selectedTarget);
    const createRun = (worktree, workspaceRef) => {
      activeRun = engine.create({
        sessionId,
        goal,
        loaded: { id: chosen.loaded.id, definition },
        risk: chosenRisk,
        root,
        allowedPaths: preauth.allowedPaths,
        ...selectedTarget === "project-file" ? { target: "project-file" } : {},
        ...worktree === undefined ? {} : { worktree },
        ...workspaceRef === undefined ? {} : { workspaceRef }
      });
      const firstStage = activeRun.stages.find((entry) => entry.id === activeRun?.cursor.stageId);
      const requiresAdvance = firstStage !== undefined && !(firstStage.kind === "agent" && firstStage.agent === "main") && !(firstStage.kind === "task-loop" && firstStage.strategy === "inline");
      const finish = () => {
        emitProjection(ctx);
        return { ok: true, run: activeRun, stagePrompt: stagePrompt ?? "" };
      };
      if (!requiresAdvance) {
        stagePrompt = stagePromptOf(activeRun);
        return finish();
      }
      return engine.advance(activeRun).then((advanced) => {
        activeRun = advanced.run;
        stagePrompt = advanced.prompt ?? stagePromptOf(activeRun);
        return finish();
      });
    };
    const needsWorkspace = compiledPreview.effectiveStrategy === "serial-sdd";
    if (!needsWorkspace)
      return createRun();
    if (workspacePort === undefined)
      return { ok: false, reason: "managed workspace unavailable for serial-sdd workflow" };
    try {
      const head = execFileSync3("git", ["-C", root, "rev-parse", "--verify", "HEAD"], { encoding: "utf8" }).trim();
      const operationId = randomUUID3();
      const intent = { operationId, root, head, state: "opening", createdAt: new Date().toISOString() };
      writeWorkspaceIntent(deps.agentDir, intent);
      if (process.env.R4_WORKSPACE_DEBUG)
        appendDebug(`${JSON.stringify({ opening: root, head, operationId })}
`);
      return workspacePort.open(root, head).then(async (ws) => {
        intent.state = "opened";
        intent.path = ws.path;
        intent.workspaceRef = ws.workspaceRef;
        writeWorkspaceIntent(deps.agentDir, intent);
        if (process.env.R4_WORKSPACE_DEBUG)
          appendDebug(`${JSON.stringify({ opened: ws })}
`);
        try {
          const created = await Promise.resolve(createRun({ path: ws.path, baseOid: ws.baseOid }, ws.workspaceRef));
          intent.state = "active";
          intent.runId = activeRun?.id;
          writeWorkspaceIntent(deps.agentDir, intent);
          return created;
        } catch (error) {
          intent.state = "cleanup_pending";
          intent.reason = error instanceof Error ? error.message : String(error);
          writeWorkspaceIntent(deps.agentDir, intent);
          throw error;
        }
      }).catch((error) => {
        if (intent.state !== "cleanup_pending") {
          intent.state = "cleanup_pending";
          intent.reason = error instanceof Error ? error.message : String(error);
          writeWorkspaceIntent(deps.agentDir, intent);
        }
        return { ok: false, reason: `managed workspace unavailable: ${error instanceof Error ? error.message : String(error)}` };
      });
    } catch (error) {
      return { ok: false, reason: `G0 git/workspace error: ${error instanceof Error ? error.message : String(error)}` };
    }
  };
  const isReconcileBlocked = (run) => run !== undefined && run.status === "blocked" && (run.inflight !== undefined || run.pendingLease !== undefined || /RECONCILE_REQUIRED|LEASE_RECONCILE_REQUIRED|FINALIZE_RECONCILE_REQUIRED|FINALIZE_LEASE_BUSY/u.test(run.blockReason ?? ""));
  const runIsUnresolved = (run) => {
    if (run === undefined)
      return false;
    if (run.status === "completed" || run.status === "cancelled")
      return false;
    if (run.status === "blocked")
      return isReconcileBlocked(run);
    return true;
  };
  const latestUnresolvedRun = () => {
    let latest;
    for (const id of engine.runIds()) {
      try {
        const run = engine.load(id);
        if (run === undefined || run.sessionId !== sessionId || !runIsUnresolved(run))
          continue;
        if (latest === undefined || run.updatedAt > latest.updatedAt)
          latest = run;
      } catch {}
    }
    return latest;
  };
  const activeRunIsOpen = () => runIsUnresolved(activeRun);
  const autoNativeRouted = () => selection.kind === "auto" && currentRequest !== undefined && autoNativeRequest === currentRequest.id && !activeRunIsOpen();
  const guardActive = () => executionConstraint === "plan" || explicitUseGuard || (selection.kind === "auto" || selection.kind === "pinned") && !autoNativeRouted() || activeRunIsOpen();
  const needsWorkflowTool = () => selection.kind !== "native" || activeRunIsOpen();
  const syncToolVisibility = async () => {
    if (typeof pi.getActiveTools !== "function" || typeof pi.setActiveTools !== "function")
      return;
    const active = pi.getActiveTools();
    const next = new Set(active);
    const setTool = (name, need) => {
      if (need)
        next.add(name);
      else
        next.delete(name);
    };
    setTool("workflow", needsWorkflowTool());
    setTool(RESEARCH_READ_TOOL, guardActive() && (selection.kind !== "native" || executionConstraint === "plan" || activeRunIsOpen()));
    const nextList = [...next];
    if (nextList.length !== active.length || nextList.some((name, index) => name !== active[index]))
      await pi.setActiveTools(nextList);
  };
  const pinnedMismatchReason = (definition, goal) => {
    const text4 = goal.toLowerCase();
    const codeIntent = /(implement|fix|bug|refactor|optimi[sz]e|code change|feature|feature work|api|修复|实现|重构|性能|缺陷|代码|新功能|功能开发)/iu.test(text4);
    const docIntent = /(write|article|essay|document|draft|文章|写作|文档|稿件)/iu.test(text4);
    const investigationIntent = /(investigat|research|调查|排查|研究|核实事实)/iu.test(text4);
    const reviewIntent = /(review|audit|审查|评审)/iu.test(text4);
    if (definition.delivery === "code" && docIntent && !codeIntent)
      return "pinned code workflow does not match document intent";
    if (definition.delivery === "code" && investigationIntent && !codeIntent)
      return "pinned code workflow does not match investigation intent";
    if (definition.delivery === "document" && codeIntent && !docIntent)
      return "pinned document workflow does not match code change intent";
    if (definition.delivery === "report" && definition.access === "read-only" && codeIntent && !reviewIntent && !investigationIntent)
      return "pinned read-only workflow does not match code change intent";
    if (definition.id === "investigation" && docIntent && !investigationIntent && !reviewIntent)
      return "pinned investigation workflow does not match document intent";
    if (definition.id === "review" && docIntent && !reviewIntent)
      return "pinned review workflow does not match document intent";
    return;
  };
  pi.on("session_start", async (_event, ctx) => {
    sessionId = ctx.sessionManager?.getSessionId?.() ?? sessionId;
    sessionGeneration += 1;
    seenRequestIdentities.clear();
    currentRequest = undefined;
    autoNativeRequest = undefined;
    pendingGoal = undefined;
    explicitUseGuard = false;
    rebuild(ctx);
    if (activeRun === undefined) {
      const candidate = latestUnresolvedRun();
      if (candidate !== undefined) {
        activeRun = candidate;
        stagePrompt = stagePromptOf(candidate);
      }
    }
    ctx.ui?.setStatus?.("workflow", statusLine(ctx));
    await syncToolVisibility();
    return;
  });
  pi.on("session_tree", async () => {
    sessionGeneration += 1;
    currentRequest = undefined;
    autoNativeRequest = undefined;
    pendingGoal = undefined;
    explicitUseGuard = false;
    await syncToolVisibility();
    return;
  });
  pi.on("input", (event, ctx) => {
    const source = String(event?.source ?? "unknown");
    const streaming = event?.streamingBehavior;
    if (source !== "interactive" && source !== "rpc") {
      currentRequest = undefined;
      return;
    }
    if (streaming === "steer" || streaming === "followUp") {
      currentRequest = { id: currentRequest?.id ?? requestSequence, source, streaming: true };
      return;
    }
    const explicitIdentityRaw = event?.requestId ?? event?.id ?? event?.messageId ?? event?.message?.id;
    let identity;
    if (typeof explicitIdentityRaw === "string" && explicitIdentityRaw.length > 0) {
      identity = `explicit:${explicitIdentityRaw}`;
    } else if (typeof ctx?.sessionManager?.getLeafId === "function") {
      let leafRaw;
      try {
        leafRaw = ctx.sessionManager.getLeafId();
      } catch {
        leafRaw = undefined;
      }
      if (leafRaw === null || typeof leafRaw === "string") {
        const leafKey = typeof leafRaw === "string" && leafRaw.length > 0 ? leafRaw : "root";
        identity = `leaf:${sessionGeneration}:${leafKey}`;
      }
    }
    if (identity !== undefined) {
      const key = `${sessionId}:${identity}`;
      if (seenRequestIdentities.has(key)) {
        if (currentRequest !== undefined && currentRequest.consumed !== true && currentRequest.streaming !== true && currentRequest.identity === identity) {
          currentRequest = { ...currentRequest, source, text: typeof event?.text === "string" ? event.text : undefined };
        }
        return;
      }
      seenRequestIdentities.add(key);
      if (seenRequestIdentities.size > 256) {
        const first = seenRequestIdentities.values().next().value;
        if (first !== undefined)
          seenRequestIdentities.delete(first);
      }
    }
    requestSequence += 1;
    autoNativeRequest = undefined;
    explicitUseGuard = false;
    pendingGoal = undefined;
    currentRequest = { id: requestSequence, ...identity === undefined ? {} : { identity }, source, consumed: false, trusted: identity !== undefined, text: typeof event?.text === "string" ? event.text : undefined };
    return;
  });
  pi.on("before_agent_start", (event, ctx) => {
    if (event?.messageType !== "user")
      return;
    if (currentRequest === undefined || currentRequest.consumed === true || currentRequest.streaming === true || currentRequest.source !== "interactive" && currentRequest.source !== "rpc")
      return;
    if (executionConstraint !== "plan" && selection.kind === "native" && pendingUse === undefined && !activeRunIsOpen())
      return;
    currentRequest.consumed = true;
    const base = typeof event?.systemPrompt === "string" ? event.systemPrompt : "";
    try {
      if (executionConstraint === "plan") {
        pendingUse = undefined;
        pendingGoal = undefined;
        return { systemPrompt: `${base}

## Workflow Plan (read-only)
Only read-only inspection is allowed; writes and side effects are blocked.` };
      }
      if (activeRunIsOpen()) {
        pendingUse = undefined;
        pendingGoal = undefined;
        const context = buildContextSummary(activeRun, 4096, 120).text;
        return { systemPrompt: `${base}

## Workflow: ${activeRun.workflowId} (active)
run=${activeRun.id} stage=${activeRun.cursor.stageId} step=${activeRun.cursor.step}
${context}
${stagePrompt ?? ""}` };
      }
      if (currentRequest.trusted !== true) {
        const requestedUse = pendingUse !== undefined;
        pendingUse = undefined;
        pendingGoal = undefined;
        if (requestedUse)
          explicitUseGuard = true;
        if (selection.kind === "native" && !requestedUse)
          return;
        return { systemPrompt: `${base}

## Workflow identity unavailable
Host request identity is unavailable; workflow activation is blocked for this request. No run or write was started.` };
      }
      if (pendingUse?.goal !== undefined)
        pendingGoal = pendingUse.goal;
      else if (currentRequest.text !== undefined && !currentRequest.text.startsWith("/"))
        pendingGoal = currentRequest.text;
      if (selection.kind === "pinned" && pendingUse === undefined) {
        const pinned = snapshot.get(selection.workflowId);
        const goalText = pendingGoal ?? String(event.prompt ?? "");
        if (pinned !== undefined) {
          const mismatch = pinnedMismatchReason(pinned.definition, goalText);
          if (mismatch !== undefined) {
            pendingGoal = undefined;
            return { systemPrompt: `${base}

## Workflow pinned mismatch
${mismatch}. Clarify the task or run /workflow pin <id>; no run or write was started.` };
          }
        }
      }
      if (pendingUse !== undefined)
        explicitUseGuard = true;
      const trustedGoal = pendingUse?.goal ?? currentRequest.text;
      const chosen = activeSelection();
      if (chosen === undefined) {
        if (selection.kind !== "auto") {
          pendingGoal = undefined;
          return { systemPrompt: `${base}

## Workflow: ${selection.kind}
No runnable selection; no managed workflow started.` };
        }
        const catalog = snapshot.catalog().map((entry) => `${entry.id}:${entry.access}:${entry.name}:${entry.description}`).join(", ").slice(0, 2000);
        pendingGoal = undefined;
        return { systemPrompt: `${base}

## Workflow Auto routing
Read-only inspection may proceed before selection. Before any write, bash, task, debug, or external side effect, select a managed workflow with workflow.select. Only explicit ordinary non-write requests may select workflowId=native; complex or write-intent goals must select a managed workflow. Available workflows: ${catalog}` };
      }
      const goal = pendingGoal ?? String(event.prompt ?? "workflow goal");
      pendingGoal = undefined;
      const outcome = activateManagedSelection(chosen, goal, ctx, trustedGoal ?? goal);
      const render = async (result) => {
        if (result.ok) {
          explicitUseGuard = false;
          await syncToolVisibility();
          return { systemPrompt: `${base}

## Workflow: ${chosen.definition.id} (${chosen.source})
run=${result.run.id} stage=${result.run.cursor.stageId} step=${result.run.cursor.step}
${result.stagePrompt}` };
        }
        return { systemPrompt: `${base}

## Workflow: ${chosen.definition.id}
${result.reason}` };
      };
      return outcome.then(render);
    } catch (error) {
      return { systemPrompt: `${base}

## Workflow: blocked
${error instanceof Error ? error.message : String(error)}` };
    }
  });
  pi.on("message_end", (event) => {
    const message = event?.message;
    if (message?.role === "assistant" && Array.isArray(message.content)) {
      const calls = message.content.filter((part) => part?.type === "toolCall" || part?.type === "tool_call");
      batchHasSelect = calls.some((call) => call?.name === "workflow" && (call.arguments?.action === "select" || call.arguments?.action === "submit"));
    }
    return;
  });
  pi.on("agent_settled", () => {
    batchHasSelect = false;
    return;
  });
  pi.on("tool_call", (event) => {
    const name = String(event?.toolName ?? "");
    if (WORKFLOW_TOOLS.has(name) || READ_ONLY_TOOLS.has(name))
      return;
    if (batchHasSelect && (guardActive() || selection.kind !== "native"))
      return { block: true, reason: `v3 workflow guard: same-batch workflow select barrier blocks ${name}` };
    if (!guardActive())
      return;
    if (name === RESEARCH_READ_TOOL) {
      const input = event?.input;
      const url = input !== null && typeof input === "object" ? input.url : undefined;
      if (typeof url !== "string" || !isPublicResearchUrl(url))
        return { block: true, reason: "v3 workflow guard: research_read requires a public http(s) URL" };
      return;
    }
    if (RESEARCH_TOOLS.has(name)) {
      if (name === "surf_oracle_ask") {
        const input = event?.input;
        if (input === null || typeof input !== "object" || Array.isArray(input)) {
          return { block: true, reason: "v3 workflow guard: surf_oracle_ask requires an object input" };
        }
        const record2 = input;
        if (typeof record2.prompt !== "string" || record2.prompt.trim().length === 0) {
          return { block: true, reason: "v3 workflow guard: surf_oracle_ask requires a prompt" };
        }
        for (const key of Object.keys(record2)) {
          if (!SURF_ORACLE_ALLOWED_KEYS.has(key)) {
            return { block: true, reason: `v3 workflow guard: surf_oracle_ask does not allow field ${key} in research mode` };
          }
        }
      }
      return;
    }
    if (canWriteInline()) {
      if (name === "bash")
        return { block: true, reason: "v3 workflow guard: bash is blocked during inline scoped writes; use scoped write/edit tools" };
      if (name === "write" || name === "edit" || name === "hashline" || name === "apply_edit") {
        const blocked = inlineWriteBlocked(event?.input);
        if (blocked !== undefined)
          return blocked;
        return;
      }
    }
    if (SIDE_EFFECT_TOOLS.has(name) || !READ_ONLY_TOOLS.has(name)) {
      return { block: true, reason: `v3 workflow guard: tool ${name} is not allowed in current workflow state` };
    }
    return;
  });
  pi.on("user_bash", (event) => {
    if (!guardActive())
      return;
    return { result: { output: "Blocked: workflow guard is active; bash is not allowed in the current state.", exitCode: 1, cancelled: true, truncated: false } };
  });
  const notify = (ctx, message, type = "info") => {
    ctx.ui?.notify?.(message, type);
  };
  const cancelRunWithDisposition = async (ctx, reason) => {
    if (activeRun === undefined)
      return false;
    const result = await engine.cancelWithWorkspace(activeRun, reason);
    activeRun = result.run;
    stagePrompt = undefined;
    if (result.action !== "cancelled") {
      notify(ctx, `cancel blocked run=${activeRun.id} reason=${result.reason ?? activeRun.blockReason ?? "reconcile_required"}`, "error");
      emitProjection(ctx);
      return false;
    }
    if (activeRun.workspaceRef !== undefined) {
      const dir = path8.join(deps.agentDir, "workflows", "v3", "workspace-dispositions");
      mkdirSync3(dir, { recursive: true, mode: 448 });
      writeFileSync2(path8.join(dir, `${activeRun.id}.json`), JSON.stringify({ runId: activeRun.id, workspaceRef: activeRun.workspaceRef, workspaceClosed: activeRun.workspaceClosed, root: activeRun.root, disposition: activeRun.workspaceClosed?.disposition ?? "retain", reason, recordedAt: new Date().toISOString() }, null, 2));
    }
    emitProjection(ctx);
    return true;
  };
  const confirmModeSwitch = async (ctx, action) => {
    if (!activeRunIsOpen())
      return true;
    const message = `Active run ${activeRun.id} (${activeRun.workflowId}) must be paused/cancelled before ${action}`;
    const cancelAndContinue = async () => {
      const cancelled = await cancelRunWithDisposition(ctx, "user_mode_switch");
      if (!cancelled)
        return false;
      await syncToolVisibility();
      return true;
    };
    const hasUI = ctx.hasUI !== false;
    if (hasUI && typeof ctx.ui?.select === "function") {
      const choice = await ctx.ui.select(message, ["cancel active run and continue", "keep current mode"]);
      if (choice !== "cancel active run and continue") {
        notify(ctx, `${message}; kept current mode.`, "error");
        return false;
      }
      return cancelAndContinue();
    }
    if (hasUI && typeof ctx.ui?.confirm === "function") {
      const ok = await ctx.ui.confirm(message, "Cancel the active run and continue?");
      if (!ok) {
        notify(ctx, `${message}; kept current mode.`, "error");
        return false;
      }
      return cancelAndContinue();
    }
    notify(ctx, `${message}; run /workflow cancel first.`, "error");
    return false;
  };
  pi.registerCommand("workflow", {
    description: "v3 workflow selector/status/use/pin/auto/plan/off/on/reload/inspect/doctor",
    async handler(rawArgs, ctx) {
      const [command = "status", ...rest] = String(rawArgs ?? "").trim().split(/\s+/u).filter(Boolean);
      try {
        if (command === "status" || command === "selector") {
          notify(ctx, statusLine(ctx));
          return;
        }
        if (command === "use") {
          const id = rest[0];
          if (id === undefined)
            throw new Error("usage: /workflow use <id> [goal]");
          if (snapshot.get(id) === undefined)
            throw new Error(`unknown or unavailable workflow: ${id}`);
          if (!await confirmModeSwitch(ctx, "use"))
            return;
          explicitlyOff = false;
          pendingUse = { workflowId: id, ...rest.length > 1 ? { goal: rest.slice(1).join(" ") } : {} };
          await syncToolVisibility();
          notify(ctx, `next request will use ${id} (single-use)`);
          return;
        }
        if (command === "pin") {
          const id = rest[0];
          if (id === undefined)
            throw new Error("usage: /workflow pin <id>");
          if (snapshot.get(id) === undefined)
            throw new Error(`unknown or unavailable workflow: ${id}`);
          if (!await confirmModeSwitch(ctx, "pin"))
            return;
          explicitlyOff = false;
          modeBeforePin = selection.kind === "auto" ? "auto" : modeBeforePin;
          selection = { kind: "pinned", workflowId: id };
          await syncToolVisibility();
          notify(ctx, `pinned ${id}`);
          return;
        }
        if (command === "unpin") {
          if (!await confirmModeSwitch(ctx, "unpin"))
            return;
          selection = { kind: modeBeforePin };
          await syncToolVisibility();
          notify(ctx, `mode: ${modeBeforePin}`);
          return;
        }
        if (command === "auto") {
          explicitlyOff = false;
          selection = { kind: "auto" };
          modeBeforePin = "auto";
          await syncToolVisibility();
          notify(ctx, "mode: auto");
          return;
        }
        if (command === "plan") {
          const value = rest[0];
          if (value === "on" || value === "off") {
            executionConstraint = value === "on" ? "plan" : "default";
            await syncToolVisibility();
            notify(ctx, `plan: ${value}`);
            return;
          }
          notify(ctx, "PLAN_UNAVAILABLE: trusted read-only Plan execution is not available in R1; no workflow was started", "error");
          return;
        }
        if (command === "risk") {
          const value = rest[0];
          if (value !== "simple" && value !== "standard" && value !== "complex")
            throw new Error("usage: /workflow risk <simple|standard|complex>");
          selectedRisk = value;
          notify(ctx, `risk selection: ${value}`);
          return;
        }
        if (command === "target") {
          const value = rest[0];
          if (value !== "response" && value !== "project-file")
            throw new Error("usage: /workflow target <response|project-file>");
          selectedTarget = value;
          notify(ctx, `target selection: ${value}`);
          return;
        }
        if (command === "revise") {
          if (activeRun === undefined) {
            let latest;
            for (const id of engine.runIds()) {
              try {
                const candidate = engine.load(id);
                if (candidate === undefined || candidate.sessionId !== sessionId || candidate.status === "completed" || candidate.status === "cancelled")
                  continue;
                if (latest === undefined || candidate.updatedAt > latest.updatedAt)
                  latest = candidate;
              } catch {}
            }
            activeRun = latest;
          }
          if (activeRun === undefined)
            throw new Error("no active managed workflow run");
          const goal = rest.join(" ").trim();
          if (goal.length === 0)
            throw new Error("usage: /workflow revise <new goal>");
          if (activeRun.status === "completed" || activeRun.status === "cancelled") {
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_NOT_ALLOWED`, "error");
            return;
          }
          if (activeRun.inflight !== undefined) {
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_RECONCILE_REQUIRED:${activeRun.inflight.kind}:${activeRun.inflight.operationId}`, "error");
            return;
          }
          if (activeRun.pendingLease !== undefined) {
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_RECONCILE_REQUIRED:${activeRun.pendingLease.leaseId}`, "error");
            return;
          }
          const currentRisk = activeRun.risk;
          let proposedRisk = maxRisk(currentRisk, riskFloorFromGoal(goal));
          if (activeRun.definition !== undefined)
            proposedRisk = maxRisk(proposedRisk, activeRun.definition.risk.minimum);
          if (proposedRisk !== currentRisk) {
            const root = canonical(activeRun.originRoot) ?? activeRun.originRoot;
            const scopes = deps.preauthorizedScopes ?? sessionSettings.preauthorizedScopes;
            const preauthorized = scopes.some((scope) => canonical(scope.root) === root && riskAllowed(scope, proposedRisk));
            const prompt = `G0 approval required: workflow=${activeRun.workflowId} risk=${proposedRisk} root=${root} allowedPaths=${JSON.stringify(activeRun.allowedPaths)} target=${activeRun.target} goal=${goal.slice(0, 200)}`;
            let approved = preauthorized;
            const hasUI = ctx.hasUI !== false;
            if (hasUI && typeof ctx.ui?.select === "function") {
              approved = await ctx.ui.select(prompt, ["approve", "reject"]) === "approve";
            } else if (hasUI && typeof ctx.ui?.confirm === "function") {
              approved = await ctx.ui.confirm(prompt, "Approve this workflow scope?");
            }
            if (!approved) {
              notify(ctx, `goal revision blocked run=${activeRun.id} reason=G0 approval rejected`, "error");
              return;
            }
          }
          let revisionWorktree;
          let revisionWorkspaceRef;
          let revisionIntent;
          if (activeRun.definition !== undefined) {
            const preview = compileVariant(activeRun.definition, proposedRisk, activeRun.target);
            const needsWorkspace = preview.effectiveStrategy === "serial-sdd" && activeRun.strategy !== "serial-sdd" && activeRun.workspaceRef === undefined;
            if (needsWorkspace) {
              if (workspacePort === undefined) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=managed workspace unavailable for serial-sdd workflow`, "error");
                return;
              }
              const root = canonical(activeRun.originRoot) ?? activeRun.originRoot;
              const originBase = captureGitBaseline(root);
              if (originBase.head === null) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_GIT_REQUIRED`, "error");
                return;
              }
              if (originBase.statusZ.length > 0) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_ORIGIN_DIRTY`, "error");
                return;
              }
              try {
                const head = originBase.head;
                const operationId = randomUUID3();
                const intent = { operationId, root, head, state: "opening", createdAt: new Date().toISOString(), runId: activeRun.id };
                writeWorkspaceIntent(deps.agentDir, intent);
                const ws = await workspacePort.open(root, head);
                revisionWorktree = { path: ws.path, baseOid: ws.baseOid };
                revisionWorkspaceRef = ws.workspaceRef;
                revisionIntent = intent;
                intent.state = "opened";
                intent.path = ws.path;
                intent.workspaceRef = ws.workspaceRef;
                writeWorkspaceIntent(deps.agentDir, intent);
                intent.state = "active";
                writeWorkspaceIntent(deps.agentDir, intent);
              } catch (error) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=managed workspace unavailable: ${error instanceof Error ? error.message : String(error)}`, "error");
                return;
              }
            }
          }
          const result = await engine.reviseGoal(activeRun, {
            goal,
            reason: "user_revision",
            ...revisionWorktree === undefined || revisionWorkspaceRef === undefined ? {} : { worktree: revisionWorktree, workspaceRef: revisionWorkspaceRef }
          });
          activeRun = result.run;
          if (result.action === "blocked") {
            if (revisionWorkspaceRef !== undefined) {
              if (workspacePort?.close !== undefined) {
                try {
                  const receipt = await workspacePort.close({ operationId: randomUUID3(), ref: revisionWorkspaceRef, disposition: "retain" });
                  if (revisionIntent !== undefined) {
                    revisionIntent.state = "cleanup_complete";
                    revisionIntent.closeReceipt = receipt;
                    writeWorkspaceIntent(deps.agentDir, revisionIntent);
                  }
                } catch (error) {
                  if (revisionIntent !== undefined) {
                    revisionIntent.state = "cleanup_pending";
                    revisionIntent.reason = error instanceof Error ? error.message : String(error);
                    writeWorkspaceIntent(deps.agentDir, revisionIntent);
                  }
                }
              } else if (revisionIntent !== undefined) {
                revisionIntent.state = "cleanup_pending";
                revisionIntent.reason = "workspace close port unavailable";
                writeWorkspaceIntent(deps.agentDir, revisionIntent);
              }
            }
            notify(ctx, `goal revision blocked run=${activeRun.id} reason=${result.reason ?? "blocked"}`, "error");
            return;
          }
          stagePrompt = result.prompt ?? stagePromptOf(activeRun);
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `goal revised run=${activeRun.id} revision=${activeRun.goalRevision ?? 1} stage=${activeRun.cursor.stageId} status=${activeRun.status} action=${result.action}`);
          return;
        }
        if (command === "cancel") {
          if (activeRun === undefined)
            throw new Error("no active managed workflow run");
          const reason = rest.length > 0 ? rest.join(" ") : "user_cancelled";
          const cancelled = await cancelRunWithDisposition(ctx, reason);
          await syncToolVisibility();
          if (cancelled)
            notify(ctx, `cancelled run=${activeRun.id} reason=${reason}`);
          return;
        }
        if (command === "recover" || command === "resume") {
          const requested = rest[0];
          const runId = requested ?? engine.latestRunId(sessionId, true) ?? (activeRun === undefined ? undefined : activeRun.id);
          if (runId === undefined)
            throw new Error("no run to recover");
          const recovered = await engine.recover(runId, { repairTail: true });
          activeRun = recovered.run;
          let finalResult = recovered;
          if (command === "resume" && (activeRun.status === "running" || activeRun.status === "repairing")) {
            const stage = activeRun.stages.find((entry) => entry.id === activeRun?.cursor.stageId);
            const needsAdvance = stage !== undefined && !(stage.kind === "agent" && stage.agent === "main") && !(stage.kind === "task-loop" && stage.strategy === "inline") && !(stage.kind === "approval");
            if (needsAdvance)
              finalResult = await engine.advance(activeRun);
          }
          activeRun = finalResult.run;
          stagePrompt = finalResult.prompt ?? stagePromptOf(activeRun);
          explicitlyOff = false;
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `recovered run=${activeRun.id} action=${finalResult.action} status=${activeRun.status} stage=${activeRun.cursor.stageId} step=${activeRun.cursor.step}`);
          return;
        }
        if (command === "reject") {
          if (activeRun === undefined)
            throw new Error("no active managed workflow run");
          const stageId = rest[0] ?? activeRun.cursor.stageId;
          const result = await engine.reject(activeRun, stageId);
          activeRun = result.run;
          stagePrompt = result.prompt;
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `approval rejected: ${stageId} run=${activeRun.id} status=${activeRun.status}`);
          return;
        }
        if (command === "approve") {
          if (activeRun === undefined)
            throw new Error("no active managed workflow run");
          const stageId = rest[0] ?? activeRun.cursor.stageId;
          const stage = activeRun.stages.find((entry) => entry.id === stageId);
          if (stage?.kind === "approval") {
            const artifact = [...activeRun.artifacts].reverse().find((entry) => entry.id === stage.target);
            notify(ctx, `approval ${stageId} target=${stage.target} digest=${artifact?.digest ?? "missing"} bytes=${JSON.stringify(artifact?.content ?? null)}`);
          }
          const result = await engine.approve(activeRun, stageId);
          activeRun = result.run;
          stagePrompt = result.prompt;
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `approval ${result.action}: ${stageId} run=${activeRun.id} status=${activeRun.status}`);
          return;
        }
        if (command === "off") {
          if (!await confirmModeSwitch(ctx, "off"))
            return;
          explicitlyOff = true;
          selection = { kind: "native" };
          modeBeforePin = "native";
          pendingUse = undefined;
          rebuild(ctx);
          await syncToolVisibility();
          notify(ctx, "mode: native");
          return;
        }
        if (command === "on") {
          explicitlyOff = false;
          selection = { kind: "auto" };
          modeBeforePin = "auto";
          rebuild(ctx);
          await syncToolVisibility();
          notify(ctx, "mode: auto");
          return;
        }
        if (command === "reload") {
          rebuild(ctx);
          notify(ctx, `registry reloaded: revision ${snapshot.revision} digest ${snapshot.digest.slice(0, 12)}`);
          return;
        }
        if (command === "inspect") {
          const id = rest[0] ?? (selection.kind === "pinned" ? selection.workflowId : undefined);
          if (id === undefined) {
            notify(ctx, "usage: /workflow inspect <id>", "error");
            return;
          }
          const loaded = snapshot.get(id);
          notify(ctx, loaded === undefined ? `unavailable: ${id}` : JSON.stringify({ id: loaded.id, execution: loaded.definition.execution, access: loaded.definition.access, sourcePath: loaded.sourcePath, digest: loaded.definitionDigest }));
          return;
        }
        if (command === "doctor") {
          notify(ctx, JSON.stringify({ revision: snapshot.revision, digest: snapshot.digest, definitions: snapshot.catalog().map((entry) => entry.id), diagnostics: snapshot.diagnostics, blocked: [...snapshot.blockedIds] }));
          return;
        }
        notify(ctx, "usage: /workflow [status|selector|use <id> [goal]|pin <id>|unpin|auto|plan on|off|approve <stageId>|reject [stageId]|revise <goal>|cancel [reason]|recover [runId]|resume [runId]|off|on|reload|inspect <id>|doctor]", "error");
      } catch (error) {
        notify(ctx, error instanceof Error ? error.message : String(error), "error");
      }
    }
  });
  pi.registerTool({
    name: "workflow",
    label: "Workflow",
    description: "v3 workflow catalog/select/status/inspect tool",
    defaultActive: false,
    defaultInactive: true,
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["catalog", "select", "status", "inspect", "submit", "request_handoff"] },
        workflowId: { type: "string" },
        goal: { type: "string" },
        risk: { type: "string" },
        cursor: { type: "string" },
        phase: { type: "string" },
        content: { type: "object" },
        target: { type: "string", description: "select: response or project-file (use project-file when writing project files)" }
      },
      required: ["action"],
      additionalProperties: false
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const action = String(params.action ?? "");
      if (action === "catalog")
        return text3(JSON.stringify({ revision: snapshot.revision, digest: snapshot.digest, workflows: snapshot.catalog() }), { workflows: snapshot.catalog() });
      if (action === "status")
        return text3(JSON.stringify({ mode: selection.kind, selection, executionConstraint, revision: snapshot.revision, digest: snapshot.digest }), { mode: selection.kind, selection, executionConstraint });
      if (action === "inspect") {
        const id = String(params.workflowId ?? "");
        const loaded = snapshot.get(id);
        if (loaded === undefined)
          return text3(`unknown or unavailable workflow: ${id}`, null, true);
        return text3(JSON.stringify({ id: loaded.id, execution: loaded.definition.execution, access: loaded.definition.access, sourcePath: loaded.sourcePath, definitionDigest: loaded.definitionDigest }), { id: loaded.id });
      }
      if (action === "select") {
        if (executionConstraint === "plan")
          return text3("workflow plan mode is read-only; select is blocked", null, true);
        if (selection.kind !== "auto")
          return text3(`workflow mode is ${selection.kind}; model selection is disabled`, null, true);
        if (currentRequest === undefined || currentRequest.streaming === true || currentRequest.source !== "interactive" && currentRequest.source !== "rpc")
          return text3("no trusted real user request for workflow.select", null, true);
        if (currentRequest.trusted !== true)
          return text3("no trusted host request identity for workflow.select", null, true);
        if (activeRunIsOpen())
          return text3(`active managed workflow run already exists: ${activeRun.id}`, null, true);
        if (params.workflowId === "native") {
          const trustedGoal = pendingUse?.goal ?? currentRequest.text ?? "";
          const blockedReason = autoNativeBlockReason(trustedGoal);
          if (blockedReason !== undefined)
            return text3(`workflow native fallback blocked: ${blockedReason}; select a managed workflow or use explicit user Native mode`, null, true);
          autoNativeRequest = currentRequest.id;
          return text3(JSON.stringify({ action: "native", workflowId: "native", requestId: currentRequest.id }), { action: "native", workflowId: "native" });
        }
        if (autoNativeRouted())
          return text3("native fallback is terminal for this request; start a new request to select a managed workflow", null, true);
        const workflowId = String(params.workflowId ?? "");
        const loaded = snapshot.get(workflowId);
        if (loaded === undefined)
          return text3(`unknown or unavailable workflow: ${workflowId}`, null, true);
        const requestRisk = typeof params.risk === "string" && ["simple", "standard", "complex"].includes(params.risk) ? params.risk : undefined;
        if (params.target === "response")
          selectedTarget = "response";
        else if (params.target === "project-file" || typeof params.target === "string" && path8.isAbsolute(params.target))
          selectedTarget = "project-file";
        const goal = typeof params.goal === "string" && params.goal.length > 0 ? params.goal : currentRequest.text ?? "workflow goal";
        pendingGoal = undefined;
        const chosen = snapshot.select({
          selection: { kind: "auto" },
          proposal: { workflowId, goal }
        });
        if (chosen === undefined)
          return text3(`workflow ${workflowId} could not start: no selection`, null, true);
        let outcome;
        try {
          outcome = await activateManagedSelection(chosen, goal, ctx, currentRequest.text ?? goal, requestRisk);
        } catch (error) {
          return text3(`workflow ${workflowId} could not start: ${error instanceof Error ? error.message : String(error)}`, null, true);
        }
        if (!outcome.ok)
          return text3(`workflow ${workflowId} could not start: ${outcome.reason}`, null, true);
        await syncToolVisibility();
        return text3(JSON.stringify({ action: "started", workflowId, runId: outcome.run.id, status: outcome.run.status, risk: outcome.run.risk, cursor: outcome.run.cursor, prompt: outcome.stagePrompt }), { workflowId, runId: outcome.run.id, status: outcome.run.status, risk: outcome.run.risk, action: "started" });
      }
      if (action === "submit") {
        if (executionConstraint === "plan")
          return text3("workflow plan mode is read-only; submit is blocked", null, true);
        if (explicitlyOff && activeRunIsOpen())
          return text3("workflow is off; active run submit is blocked until explicit resume", null, true);
        if (activeRun === undefined)
          return text3("no active managed workflow run", null, true);
        const result = await engine.submit(activeRun, {
          ...typeof params.phase === "string" ? { phase: params.phase } : {},
          ...params.content !== undefined ? { content: params.content } : {}
        });
        activeRun = result.run;
        stagePrompt = result.prompt;
        emitProjection(ctx);
        await syncToolVisibility();
        return text3(JSON.stringify({ runId: activeRun.id, status: activeRun.status, action: result.action, cursor: activeRun.cursor, ...result.reason === undefined ? {} : { reason: result.reason }, ...result.prompt === undefined ? {} : { prompt: result.prompt } }), { runId: activeRun.id, status: activeRun.status, action: result.action }, result.action === "blocked");
      }
      if (action === "cancel" || action === "recover" || action === "resume") {
        return text3(`workflow ${action} is user-only; use /workflow ${action}`, null, true);
      }
      if (action === "request_handoff")
        return text3("request_handoff is handled by the stage handoff controller", null, true);
      return text3(`unsupported action: ${action}`, null, true);
    }
  });
  pi.registerTool({
    name: RESEARCH_READ_TOOL,
    label: "Research Read",
    description: "Read a public http(s) page through the verified external Surf research service.",
    defaultActive: false,
    defaultInactive: true,
    parameters: {
      type: "object",
      properties: { url: { type: "string", description: "Public http(s) URL to read" } },
      required: ["url"],
      additionalProperties: false
    },
    async execute(_toolCallId, params) {
      const url = String(params.url ?? "");
      if (!isPublicResearchUrl(url))
        return text3("research_read requires a public http(s) URL", null, true);
      const wrapper = process.env.PI_SOURCES_SURF_WRAPPER ?? path8.join(homedir(), ".pi", "agent", "npm", "node_modules", "@jackice", "pi-sources", "bin", "pi-sources-surf.mjs");
      if (!existsSync7(wrapper))
        return text3("research_read unavailable: pi-sources-surf wrapper missing", null, true);
      const dir = mkdtempSync(path8.join(tmpdir(), "pi-workflow-research-"));
      try {
        const out = spawnSync("node", [wrapper, "read", url, "--timeout-ms", "60000"], { cwd: dir, encoding: "utf8", timeout: 90000, shell: false, env: process.env });
        if (out.error !== undefined)
          return text3(`research_read failed: ${out.error.message}`, null, true);
        let payload;
        try {
          payload = JSON.parse(out.stdout.trim().split(`
`).pop() ?? "");
        } catch {
          return text3("research_read failed: invalid wrapper output", null, true);
        }
        if (out.status !== 0 || payload?.ok !== true)
          return text3(`research_read failed: ${payload?.error?.code ?? out.status}: ${payload?.error?.message ?? "unknown error"}`, null, true);
        const data = payload.data ?? {};
        const content = String(data.content ?? "");
        const resolvedUrl = typeof data.url === "string" ? data.url : url;
        return text3(JSON.stringify({
          url: resolvedUrl,
          title: typeof data.title === "string" ? data.title : null,
          contentBytes: Buffer.byteLength(content, "utf8"),
          contentSha256: createHash9("sha256").update(content).digest("hex"),
          content: content.slice(0, 20000)
        }), { url: resolvedUrl, title: typeof data.title === "string" ? data.title : null });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
}

// index.ts
function piWorkflowExtension(pi) {
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? path9.join(homedir2(), ".pi", "agent");
  createV3WorkflowHost(pi, { agentDir });
}
export {
  piWorkflowExtension as default
};
