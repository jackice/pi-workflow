// index.ts
import path12 from "node:path";
import { homedir as homedir2 } from "node:os";

// src/workflow/host.ts
import { appendFileSync, existsSync as existsSync9, linkSync as linkSync2, mkdirSync as mkdirSync3, mkdtempSync, readFileSync as readFileSync10, realpathSync as realpathSync4, renameSync as renameSync2, rmSync, unlinkSync as unlinkSync3, writeFileSync as writeFileSync2 } from "node:fs";
import { execFileSync as execFileSync3, spawnSync } from "node:child_process";
import path11 from "node:path";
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
var WORKFLOW_ICONS = ["code", "bug", "branch", "gauge", "pen", "search", "shield", "workflow"];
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
      exactKeys(raw, ["id", "kind", "agent", "target", "output", "inputs", "when"], where);
      const agent = text(raw.agent, `${where}.agent`);
      if (agent === "main")
        fail(`${where}.agent: main cannot perform independent review`);
      const target = text(raw.target, `${where}.target`);
      if (!["changeset", "review-input"].includes(target) && !prevOutputs.has(target))
        fail(`${where}.target: unknown or forward artifact ${target}`);
      const inputs = parseInputs(raw.inputs, "inputs");
      if (raw.output === undefined)
        return { ...base, kind, agent, target, ...inputs === undefined ? {} : { inputs } };
      const output = parseOutput(raw.output, `${where}.output`);
      if (output.type !== "review")
        fail(`${where}.output.type: review required`);
      registerOutput(output, "output");
      return { ...base, kind, agent, target, output, ...inputs === undefined ? {} : { inputs } };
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
  const effectiveStrategy = isWriteDocument ? target === "response" ? "readonly" : "inline" : variant.strategy;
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
      if (stage.inputs !== undefined) {
        for (const input of stage.inputs)
          if (!visibleOutputs.has(input))
            fail(`${where}: ${stage.id}.inputs references artifact unavailable after target filter: ${input}`);
      }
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
      if ((definition.delivery === "code" || complex) && definition.delivery === "code") {
        if (!["changeset", "review-input"].includes(finalReview.target))
          fail(`${where}: final review must target changeset or review-input`);
      }
    }
    if (complex && definition.delivery === "code") {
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
  const reviewStages = effectiveStages.filter((stage) => stage.kind === "review" && stage.agent !== "main");
  for (const requirement of variant.requires) {
    if (requirement === "independent-review") {
      if (reviewStages.length === 0)
        fail(`${where}: requirement independent-review requires a review stage`);
    } else if (requirement === "dual-pass-review") {
      const counts = new Map;
      for (const stage of reviewStages)
        counts.set(stage.target, (counts.get(stage.target) ?? 0) + 1);
      if (![...counts.values()].some((count) => count >= 2))
        fail(`${where}: requirement dual-pass-review requires two reviews on the same target`);
    } else if (requirement === "regression" || requirement === "equivalence" || requirement === "benchmark") {
      const hasLoop = effectiveStages.some((stage) => stage.kind === "task-loop");
      const hasVerify = effectiveStages.some((stage) => stage.kind === "verify" && stage.scope === "integration");
      if (!hasLoop || !hasVerify)
        fail(`${where}: requirement ${requirement} requires task-loop and integration verify`);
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
  writing: { simple: ["independent-review"], standard: ["independent-review"], complex: ["independent-review"] }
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
  exactKeys(input, ["version", "id", "name", "description", "execution", "access", "delivery", "risk", "variants", "targets", "ui"], "managed");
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
  let ui;
  if (input.ui !== undefined) {
    if (!isRecord(input.ui))
      fail("managed.ui: object required");
    exactKeys(input.ui, ["icon"], "managed.ui");
    const icon = input.ui.icon === undefined ? "workflow" : input.ui.icon;
    if (typeof icon !== "string" || !WORKFLOW_ICONS.includes(icon))
      fail(`managed.ui.icon: must be one of ${WORKFLOW_ICONS.join("|")}`);
    ui = { icon };
  }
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
  const definition = { version: 3, id, name, description, execution: "managed", access, delivery, risk: { minimum }, variants, ...targets === undefined ? {} : { targets }, ...ui === undefined ? {} : { ui } };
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
  const effectiveStrategy = definition.delivery === "document" && definition.access === "write" && target === "project-file" ? "inline" : target === "response" ? "readonly" : variant.strategy;
  validateBranch(definition, risk, variant, target);
  return { definition, variant, effectiveStrategy, stages: effectiveStages };
}
function digestWorkflowDefinition(definition) {
  validateWorkflowDefinition(definition);
  return createHash("sha256").update(canonicalJson(definition)).digest("hex");
}
function variantRequires(definition, risk) {
  return definition.variants[risk]?.requires ?? [];
}
function rolesUsedByStages(stages) {
  const roles = new Set;
  const add = (role) => {
    if (role !== undefined && role !== "main")
      roles.add(role);
  };
  for (const stage of stages) {
    if (stage.kind === "agent" || stage.kind === "review" || stage.kind === "task-loop")
      add(stage.agent);
    if (stage.kind === "task-loop")
      add(stage.reviewer);
    if (stage.kind === "fanout") {
      for (const agent of stage.agents)
        add(agent);
      add(stage.verifier);
    }
  }
  return [...roles].sort();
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
  return { definition: Object.freeze({ id: definition.id, definition, sourcePath: filePath, sourceDigest: sha256(source), definitionDigest: digestWorkflowDefinition(definition), fileName: path.basename(filePath) }) };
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
        access: definition.access,
        icon: definition.ui?.icon ?? "workflow"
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
import { createHash as createHash12, randomUUID as randomUUID3 } from "node:crypto";

// src/workflow/engine.ts
import { createHash as createHash11, randomUUID as randomUUID2 } from "node:crypto";
import { execFileSync as execFileSync2 } from "node:child_process";
import { closeSync as closeSync2, existsSync as existsSync8, linkSync, mkdirSync as mkdirSync2, openSync as openSync2, readFileSync as readFileSync9, readdirSync as readdirSync3, statSync as statSync4, unlinkSync as unlinkSync2, writeFileSync } from "node:fs";
import path10 from "node:path";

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
    const last = this.last ?? (() => {
      const records = this.replay();
      const tail = records.at(-1);
      return tail === undefined ? undefined : { seq: tail.seq, hash: tail.hash };
    })();
    if (last === undefined)
      throw new JournalError("JOURNAL_CORRUPT", "cannot checkpoint an empty journal");
    const stateHash = createHash4("sha256").update(canonicalJson(state)).digest("hex");
    const record = { v: 1, lastSeq: last.seq, lastHash: last.hash, state, stateHash };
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
    if (checkpoint.stateHash !== undefined) {
      if (typeof checkpoint.stateHash !== "string" || !/^[0-9a-f]{64}$/u.test(checkpoint.stateHash))
        throw new JournalError("JOURNAL_CHECKPOINT_MISMATCH", "JOURNAL_CHECKPOINT_MISMATCH: checkpoint stateHash invalid");
      const actualHash = createHash4("sha256").update(canonicalJson(checkpoint.state)).digest("hex");
      if (actualHash !== checkpoint.stateHash)
        throw new JournalError("JOURNAL_CHECKPOINT_MISMATCH", "JOURNAL_CHECKPOINT_MISMATCH: checkpoint stateHash mismatch");
    }
    if (atCheckpoint.state !== undefined) {
      const sameState = canonicalJson(checkpoint.state) === canonicalJson(atCheckpoint.state);
      const stateWithoutTime = (value) => {
        if (value === null || typeof value !== "object" || Array.isArray(value))
          return value;
        const { updatedAt: _updatedAt, ...rest } = value;
        return rest;
      };
      const legacyTimestampOnly = checkpoint.stateHash === undefined && canonicalJson(stateWithoutTime(checkpoint.state)) === canonicalJson(stateWithoutTime(atCheckpoint.state));
      if (!sameState && !legacyTimestampOnly) {
        throw new JournalError("JOURNAL_CHECKPOINT_MISMATCH", "JOURNAL_CHECKPOINT_MISMATCH: checkpoint state does not match journal state");
      }
    }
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
  if (input.purpose === "benchmark") {
    if (input.benchmark === undefined)
      fail3("benchmark checks require benchmark metric contract");
    const benchmark = input.benchmark;
    if (typeof benchmark.metric !== "string" || benchmark.metric.trim().length === 0)
      fail3("benchmark.metric is required");
    if (typeof benchmark.unit !== "string" || benchmark.unit.trim().length === 0)
      fail3("benchmark.unit is required");
    if (benchmark.direction !== "lower" && benchmark.direction !== "higher")
      fail3("benchmark.direction must be lower or higher");
    if (typeof benchmark.threshold !== "number" || !Number.isFinite(benchmark.threshold))
      fail3("benchmark.threshold must be finite");
    if (benchmark.baseline !== undefined && (typeof benchmark.baseline !== "number" || !Number.isFinite(benchmark.baseline)))
      fail3("benchmark.baseline must be finite");
    if (input.report?.format !== "json")
      fail3("benchmark checks require a json report");
  } else if (input.benchmark !== undefined) {
    fail3("benchmark contract only allowed for benchmark purpose");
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
    let metrics;
    if (input.contract.format === "json") {
      try {
        const parsed = JSON.parse(input.content);
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          const rawMetrics = parsed.metrics ?? parsed.measurements;
          if (rawMetrics !== null && typeof rawMetrics === "object" && !Array.isArray(rawMetrics)) {
            const values = {};
            for (const [key, value] of Object.entries(rawMetrics)) {
              if (typeof value === "number" && Number.isFinite(value))
                values[key] = value;
            }
            if (Object.keys(values).length > 0)
              metrics = values;
          }
        }
      } catch {}
    }
    if (cases.length === 0 && metrics === undefined)
      return { ...base, cases, parseError: "REPORT_EMPTY" };
    return { ...base, cases, ...metrics === undefined ? {} : { metrics } };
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
function secretValues(env) {
  if (env === undefined)
    return [];
  return Object.entries(env).filter(([key, value]) => key !== "PATH" && value.length >= 3).map(([, value]) => value).sort((left, right) => right.length - left.length);
}
function redact(value, secrets) {
  let text2 = value;
  let changed = false;
  for (const secret of secrets) {
    if (text2.includes(secret)) {
      text2 = text2.split(secret).join("[REDACTED]");
      changed = true;
    }
  }
  return { text: text2, changed };
}
function redactReport(report, secrets) {
  let changed = false;
  const cases = report.cases.map((entry) => {
    const name = redact(entry.name, secrets);
    const message = entry.message === undefined ? undefined : redact(entry.message, secrets);
    if (name.changed || message?.changed === true)
      changed = true;
    return {
      ...entry,
      name: name.text,
      ...message === undefined ? {} : { message: message.text }
    };
  });
  const parseError = report.parseError === undefined ? undefined : redact(report.parseError, secrets);
  if (parseError?.changed === true)
    changed = true;
  return {
    report: {
      ...report,
      cases,
      ...parseError === undefined ? {} : { parseError: parseError.text }
    },
    changed
  };
}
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
  const commandDigest = hash(JSON.stringify({ executable, args: argv.slice(1), cwd }));
  const secrets = secretValues(input.env);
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
      const rawReport = definition.report === undefined ? undefined : readCheckReport({ root: cwd, contract: definition.report, startedAt, existedBefore: reportExistedBefore, beforeMtimeMs: reportBeforeMtimeMs });
      const redactedStdout = redact(stdout, secrets);
      const redactedStderr = redact(stderr, secrets);
      const redactedReport = rawReport === undefined ? undefined : redactReport(rawReport, secrets);
      const report = redactedReport?.report;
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
        stdout: redactedStdout.text,
        stderr: redactedStderr.text,
        stdoutHash: hash(redactedStdout.text),
        stderrHash: hash(redactedStderr.text),
        commandDigest,
        redactionApplied: redactedStdout.changed || redactedStderr.changed || redactedReport?.changed === true,
        ...report === undefined ? {} : { report }
      });
    });
  });
}

// src/workflow/scope.ts
import { execFileSync } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
import { existsSync as existsSync6, lstatSync as lstatSync3, readdirSync as readdirSync2, readFileSync as readFileSync5, readlinkSync, realpathSync as realpathSync2 } from "node:fs";
import path6 from "node:path";
function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}
function safeEntryState(absolute) {
  try {
    const stat = lstatSync3(absolute);
    const mode = stat.mode & 511;
    if (stat.isSymbolicLink()) {
      const link = readlinkSync(absolute);
      let realpath;
      try {
        realpath = realpathSync2(absolute);
      } catch {
        realpath = undefined;
      }
      return {
        exists: true,
        type: "symlink",
        mode,
        size: Buffer.byteLength(link),
        sha256: createHash7("sha256").update(link).digest("hex"),
        ...realpath === undefined ? {} : { realpath }
      };
    }
    if (stat.isFile()) {
      const content = readFileSync5(absolute);
      let realpath;
      try {
        realpath = realpathSync2(absolute);
      } catch {
        realpath = undefined;
      }
      return {
        exists: true,
        type: "file",
        mode,
        size: content.length,
        sha256: createHash7("sha256").update(content).digest("hex"),
        ...realpath === undefined ? {} : { realpath }
      };
    }
    return { exists: true, type: "other", mode, size: stat.size, sha256: `SPECIAL:${stat.mode}` };
  } catch {
    return { exists: false, size: 0, sha256: "MISSING" };
  }
}
function untrackedContentDigest(root, statusZ) {
  const records = statusZ.split("\x00").filter((entry) => entry.length > 0);
  const files = records.filter((record) => record.startsWith("?? ")).map((record) => record.slice(3)).filter((relative) => relative.length > 0).sort();
  return files.map((relative) => ({ path: relative, sha256: safeEntryState(path6.join(root, relative)).sha256 }));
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
var SKIP_DIRS = new Set([".git", "node_modules", ".pnpm-store", ".cache"]);
function listScopedFiles(root, relative = "") {
  const dir = path6.join(root, relative);
  const entries = readdirSync2(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = relative.length === 0 ? entry.name : `${relative}/${entry.name}`;
    if (SKIP_DIRS.has(entry.name))
      continue;
    if (entry.isDirectory()) {
      files.push(...listScopedFiles(root, rel));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      files.push(rel.replace(/\\/gu, "/"));
    }
  }
  return files;
}
function captureFileEntries(root, listedFiles) {
  const files = [...listedFiles ?? listScopedFiles(root)].sort();
  const entries = {};
  for (const rel of files) {
    entries[rel] = safeEntryState(path6.join(root, rel));
  }
  return entries;
}
function captureNonGitBaseline(root, excludePaths = []) {
  const allEntries = captureFileEntries(root);
  const excluded = new Set(excludePaths);
  const entries = excluded.size === 0 ? allEntries : Object.fromEntries(Object.entries(allEntries).filter(([key]) => !excluded.has(key)));
  const changedPaths = Object.keys(entries).sort();
  const digest = createHash7("sha256").update(JSON.stringify({ kind: "non-git", entries })).digest("hex");
  return { head: null, statusZ: "", changedPaths, digest, kind: "non-git", entries };
}
function listAllowedEntryFiles(root, patterns) {
  const collected = new Set;
  for (const rawPattern of patterns) {
    let base = rawPattern.replace(/^\.\//u, "");
    if (base.length === 0 || base === "." || base === "**") {
      for (const relative of listScopedFiles(root))
        collected.add(relative);
      continue;
    }
    if (base.endsWith("/**"))
      base = base.slice(0, -3);
    else if (base.includes("*") || base.includes("?")) {
      const slash = base.lastIndexOf("/");
      base = slash < 0 ? "" : base.slice(0, slash);
    }
    base = base.replace(/^\/+/u, "").replace(/\/+$/u, "");
    if (base.length === 0) {
      for (const relative of listScopedFiles(root))
        collected.add(relative);
      continue;
    }
    const absolute = path6.join(root, base);
    if (!existsSync6(absolute))
      continue;
    try {
      const stat = lstatSync3(absolute);
      if (stat.isDirectory()) {
        for (const relative of listScopedFiles(root, base))
          collected.add(relative);
      } else {
        collected.add(base.replace(/\\/gu, "/"));
      }
    } catch {
      continue;
    }
  }
  return [...collected].filter((relative) => validateScope({ allowedPaths: patterns, changedPaths: [relative] }).ok);
}
function captureGitBaseline(root, options = {}) {
  let inside;
  try {
    inside = git(root, ["rev-parse", "--is-inside-work-tree"]).trim();
  } catch {
    try {
      readdirSync2(root);
      return captureNonGitBaseline(root, options.excludePaths);
    } catch {
      throw new Error(`PROJECT_ROOT_UNREADABLE:${root}`);
    }
  }
  if (inside !== "true") {
    try {
      readdirSync2(root);
      return captureNonGitBaseline(root, options.excludePaths);
    } catch {
      throw new Error(`PROJECT_ROOT_UNREADABLE:${root}`);
    }
  }
  let head = null;
  try {
    head = git(root, ["rev-parse", "--verify", "HEAD"]).trim();
  } catch {
    head = null;
  }
  const rawStatusZ = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const excluded = new Set(options.excludePaths ?? []);
  const statusZ = excluded.size === 0 ? rawStatusZ : rawStatusZ.split("\x00").filter((record) => record.length === 0 || !excluded.has(record.slice(3))).join("\x00");
  const excludeArgs = (options.excludePaths ?? []).map((entry) => `:(exclude)${entry}`);
  const diff = head === null ? git(root, ["diff", "--binary", "--", ...excludeArgs]) : git(root, ["diff", "--binary", "HEAD", "--", ...excludeArgs]);
  const untracked = untrackedContentDigest(root, statusZ);
  const rawEntries = options.includeEntries === true ? captureFileEntries(root, [...new Set([
    ...git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\x00").filter((entry) => entry.length > 0),
    ...listAllowedEntryFiles(root, options.entryPaths ?? [])
  ])]) : undefined;
  const entries = rawEntries === undefined ? undefined : excluded.size === 0 ? rawEntries : Object.fromEntries(Object.entries(rawEntries).filter(([key]) => !excluded.has(key)));
  const digest = createHash7("sha256").update(JSON.stringify({ head, statusZ, diff, untracked })).digest("hex");
  return { head, statusZ, changedPaths: parseStatus(statusZ), digest, kind: "git", ...entries === undefined ? {} : { entries }, ...options.entryPaths === undefined ? {} : { entryPaths: options.entryPaths } };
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
  if (options.kind !== "document" && dimensions.quality === "not_applicable") {
    throw new ReviewReportError("DIMENSION_REQUIRED", "code review requires the quality dimension");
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
    if (dimensions.spec === "fail")
      throw new ReviewReportError("VERDICT_CONTRADICTION", "pass verdict requires spec pass or not_applicable");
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

// src/workflow/workspace-baseline.ts
import { createHash as createHash8 } from "node:crypto";
import { existsSync as existsSync7, lstatSync as lstatSync4, readFileSync as readFileSync6, readlinkSync as readlinkSync2, realpathSync as realpathSync3 } from "node:fs";
import path7 from "node:path";
function canonicalRoot(root) {
  try {
    return realpathSync3(root);
  } catch {
    return path7.resolve(root);
  }
}
function relativeInside(root, candidate) {
  const relative = path7.relative(root, candidate);
  if (relative.length === 0)
    return "";
  if (relative === ".." || relative.startsWith(`..${path7.sep}`) || path7.isAbsolute(relative))
    return;
  return relative.split(path7.sep).join("/");
}
function normalizeProjectPath(root, raw) {
  const cleaned = raw.trim().replace(/\\/gu, "/");
  if (cleaned.length === 0 || cleaned.includes("\x00"))
    return;
  const rootAbs = path7.resolve(root);
  const absolute = path7.isAbsolute(cleaned) ? path7.resolve(cleaned) : path7.resolve(rootAbs, cleaned);
  const relative = relativeInside(rootAbs, absolute);
  return relative === undefined || relative.length === 0 ? undefined : relative;
}
function resolveTreePath(root, relative) {
  const rootReal = canonicalRoot(root);
  const resolveSegments = (segments2, depth) => {
    if (depth > 40)
      return { ok: false };
    let current = rootReal;
    let realpath;
    for (let index = 0;index < segments2.length; index += 1) {
      const segment = segments2[index];
      const candidate = path7.join(current, segment);
      let stat;
      try {
        stat = lstatSync4(candidate);
      } catch (error) {
        const code = error.code;
        if (code === "ENOENT" || code === "ENOTDIR") {
          const rest = segments2.slice(index);
          const target = path7.resolve(current, ...rest);
          const rel = relativeInside(rootReal, target);
          if (rel === undefined)
            return { ok: false };
          return { ok: true, path: target, ...realpath === undefined ? {} : { realpath } };
        }
        return { ok: false };
      }
      if (stat.isSymbolicLink()) {
        const link = readlinkSync2(candidate);
        const target = path7.isAbsolute(link) ? path7.resolve(link) : path7.resolve(path7.dirname(candidate), link);
        const relTarget = relativeInside(rootReal, target);
        if (relTarget === undefined)
          return { ok: false };
        const targetSegments = relTarget.split("/").filter((entry) => entry.length > 0);
        const resolvedTarget = resolveSegments(targetSegments, depth + 1);
        if (!resolvedTarget.ok || resolvedTarget.path === undefined)
          return { ok: false };
        const remaining = segments2.slice(index + 1);
        const combined = path7.resolve(resolvedTarget.path, ...remaining);
        const rel = relativeInside(rootReal, combined);
        if (rel === undefined)
          return { ok: false };
        const resolvedRemaining = resolveSegments(rel.split("/").filter((entry) => entry.length > 0), depth + 1);
        if (!resolvedRemaining.ok || resolvedRemaining.path === undefined)
          return { ok: false };
        const resolved2 = path7.resolve(resolvedRemaining.path);
        if (relativeInside(rootReal, resolved2) === undefined)
          return { ok: false };
        return { ok: true, path: resolved2, ...resolvedRemaining.realpath === undefined ? {} : { realpath: resolvedRemaining.realpath } };
      }
      realpath = candidate;
      current = candidate;
    }
    let final = current;
    if (existsSync7(current)) {
      try {
        final = realpathSync3(current);
      } catch {
        final = current;
      }
    }
    if (relativeInside(rootReal, final) === undefined)
      return { ok: false };
    return { ok: true, path: final, realpath: final };
  };
  const segments = relative.split("/").filter((segment) => segment.length > 0);
  const resolved = resolveSegments(segments, 0);
  if (!resolved.ok || resolved.path === undefined)
    return { ok: false };
  const canonical = relativeInside(rootReal, resolved.path);
  if (canonical === undefined)
    return { ok: false };
  return { ok: true, ...resolved.realpath === undefined ? {} : { realpath: resolved.realpath }, canonicalRelative: canonical };
}
function resolveProjectPathStrict(root, raw) {
  const relative = normalizeProjectPath(root, raw);
  if (relative === undefined)
    return { ok: false, reason: `PATH_OUTSIDE_ROOT:${raw}` };
  const checked = resolveTreePath(root, relative);
  if (!checked.ok || checked.canonicalRelative === undefined)
    return { ok: false, reason: `SYMLINK_OUTSIDE_ROOT:${raw}` };
  return {
    ok: true,
    value: {
      relative,
      absolute: path7.resolve(root, relative),
      canonicalRelative: checked.canonicalRelative,
      ...checked.realpath === undefined ? {} : { realpath: checked.realpath }
    }
  };
}
function normalizeAllowedPattern(root, pattern) {
  if (pattern === "." || pattern === "**")
    return pattern;
  if (pattern.endsWith("/**")) {
    const base = normalizeProjectPath(root, pattern.slice(0, -3));
    return base === undefined ? pattern : `${base}/**`;
  }
  return normalizeProjectPath(root, pattern) ?? pattern;
}
function validateFormalWritePaths(input) {
  const normalized = [];
  const canonical = [];
  for (const candidate of input.paths) {
    const resolved = resolveProjectPathStrict(input.root, candidate);
    if (!resolved.ok)
      return { ok: false, reason: resolved.reason };
    normalized.push(resolved.value.relative);
    canonical.push(resolved.value.canonicalRelative);
  }
  if (normalized.length === 0)
    return { ok: false, reason: "FORMAL_PATH_REQUIRED" };
  const allowed = input.allowedPaths.map((pattern) => normalizeAllowedPattern(input.root, pattern));
  for (const paths of [normalized, canonical]) {
    const scope = validateScope({ allowedPaths: allowed, changedPaths: paths });
    if (!scope.ok)
      return { ok: false, reason: `PATH_OUT_OF_SCOPE:${scope.outOfScope.join(",")}` };
    if (input.requestedPaths !== undefined && input.requestedPaths.length > 0) {
      const requested = input.requestedPaths.map((pattern) => normalizeAllowedPattern(input.root, pattern));
      const requestedScope = validateScope({ allowedPaths: requested, changedPaths: paths });
      if (!requestedScope.ok)
        return { ok: false, reason: `PATH_NOT_REQUESTED:${requestedScope.outOfScope.join(",")}` };
    }
  }
  return { ok: true, normalizedPaths: [...new Set(normalized)].sort() };
}
function captureFileState(root, relative) {
  const resolved = resolveProjectPathStrict(root, relative);
  if (!resolved.ok)
    return { exists: false, size: 0, sha256: "MISSING", regular: false, symlink: false };
  try {
    const stat = lstatSync4(resolved.value.absolute);
    const mode = stat.mode & 511;
    if (stat.isSymbolicLink())
      return { exists: false, type: "symlink", mode, size: 0, sha256: "MISSING", regular: false, symlink: true };
    if (!stat.isFile())
      return { exists: false, type: "other", mode, size: stat.size, sha256: `SPECIAL:${stat.mode}`, regular: false, symlink: false };
    const content = readFileSync6(resolved.value.absolute);
    return {
      exists: true,
      type: "file",
      mode,
      size: content.length,
      sha256: createHash8("sha256").update(content).digest("hex"),
      ...resolved.value.realpath === undefined ? {} : { realpath: resolved.value.realpath },
      regular: true,
      symlink: false
    };
  } catch {
    return { exists: false, size: 0, sha256: "MISSING", regular: false, symlink: false };
  }
}
function diffWorkspaceBaseline(before, after) {
  if (before.entries !== undefined && after.entries !== undefined) {
    const left = before.entries;
    const right = after.entries;
    const changed = new Set;
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const a = left[key];
      const b = right[key];
      if (a === undefined || b === undefined || a.exists !== b.exists || a.type !== b.type || a.mode !== b.mode || a.size !== b.size || a.sha256 !== b.sha256 || a.realpath !== b.realpath)
        changed.add(key);
    }
    return [...changed].sort();
  }
  return [...after.changedPaths].sort();
}

// src/workflow/document-validator.ts
import { createHash as createHash10 } from "node:crypto";
import { readFileSync as readFileSync8 } from "node:fs";
import path9 from "node:path";

// node_modules/parse5/dist/common/unicode.js
var UNDEFINED_CODE_POINTS = new Set([
  65534,
  65535,
  131070,
  131071,
  196606,
  196607,
  262142,
  262143,
  327678,
  327679,
  393214,
  393215,
  458750,
  458751,
  524286,
  524287,
  589822,
  589823,
  655358,
  655359,
  720894,
  720895,
  786430,
  786431,
  851966,
  851967,
  917502,
  917503,
  983038,
  983039,
  1048574,
  1048575,
  1114110,
  1114111
]);
var REPLACEMENT_CHARACTER = "�";
var CODE_POINTS;
(function(CODE_POINTS2) {
  CODE_POINTS2[CODE_POINTS2["EOF"] = -1] = "EOF";
  CODE_POINTS2[CODE_POINTS2["NULL"] = 0] = "NULL";
  CODE_POINTS2[CODE_POINTS2["TABULATION"] = 9] = "TABULATION";
  CODE_POINTS2[CODE_POINTS2["CARRIAGE_RETURN"] = 13] = "CARRIAGE_RETURN";
  CODE_POINTS2[CODE_POINTS2["LINE_FEED"] = 10] = "LINE_FEED";
  CODE_POINTS2[CODE_POINTS2["FORM_FEED"] = 12] = "FORM_FEED";
  CODE_POINTS2[CODE_POINTS2["SPACE"] = 32] = "SPACE";
  CODE_POINTS2[CODE_POINTS2["EXCLAMATION_MARK"] = 33] = "EXCLAMATION_MARK";
  CODE_POINTS2[CODE_POINTS2["QUOTATION_MARK"] = 34] = "QUOTATION_MARK";
  CODE_POINTS2[CODE_POINTS2["AMPERSAND"] = 38] = "AMPERSAND";
  CODE_POINTS2[CODE_POINTS2["APOSTROPHE"] = 39] = "APOSTROPHE";
  CODE_POINTS2[CODE_POINTS2["HYPHEN_MINUS"] = 45] = "HYPHEN_MINUS";
  CODE_POINTS2[CODE_POINTS2["SOLIDUS"] = 47] = "SOLIDUS";
  CODE_POINTS2[CODE_POINTS2["DIGIT_0"] = 48] = "DIGIT_0";
  CODE_POINTS2[CODE_POINTS2["DIGIT_9"] = 57] = "DIGIT_9";
  CODE_POINTS2[CODE_POINTS2["SEMICOLON"] = 59] = "SEMICOLON";
  CODE_POINTS2[CODE_POINTS2["LESS_THAN_SIGN"] = 60] = "LESS_THAN_SIGN";
  CODE_POINTS2[CODE_POINTS2["EQUALS_SIGN"] = 61] = "EQUALS_SIGN";
  CODE_POINTS2[CODE_POINTS2["GREATER_THAN_SIGN"] = 62] = "GREATER_THAN_SIGN";
  CODE_POINTS2[CODE_POINTS2["QUESTION_MARK"] = 63] = "QUESTION_MARK";
  CODE_POINTS2[CODE_POINTS2["LATIN_CAPITAL_A"] = 65] = "LATIN_CAPITAL_A";
  CODE_POINTS2[CODE_POINTS2["LATIN_CAPITAL_Z"] = 90] = "LATIN_CAPITAL_Z";
  CODE_POINTS2[CODE_POINTS2["RIGHT_SQUARE_BRACKET"] = 93] = "RIGHT_SQUARE_BRACKET";
  CODE_POINTS2[CODE_POINTS2["GRAVE_ACCENT"] = 96] = "GRAVE_ACCENT";
  CODE_POINTS2[CODE_POINTS2["LATIN_SMALL_A"] = 97] = "LATIN_SMALL_A";
  CODE_POINTS2[CODE_POINTS2["LATIN_SMALL_Z"] = 122] = "LATIN_SMALL_Z";
})(CODE_POINTS || (CODE_POINTS = {}));
var SEQUENCES = {
  DASH_DASH: "--",
  CDATA_START: "[CDATA[",
  DOCTYPE: "doctype",
  SCRIPT: "script",
  PUBLIC: "public",
  SYSTEM: "system"
};
function isSurrogate(cp) {
  return cp >= 55296 && cp <= 57343;
}
function isSurrogatePair(cp) {
  return cp >= 56320 && cp <= 57343;
}
function getSurrogatePairCodePoint(cp1, cp2) {
  return (cp1 - 55296) * 1024 + 9216 + cp2;
}
function isControlCodePoint(cp) {
  return cp !== 32 && cp !== 10 && cp !== 13 && cp !== 9 && cp !== 12 && cp >= 1 && cp <= 31 || cp >= 127 && cp <= 159;
}
function isUndefinedCodePoint(cp) {
  return cp >= 64976 && cp <= 65007 || UNDEFINED_CODE_POINTS.has(cp);
}

// node_modules/parse5/dist/common/error-codes.js
var ERR;
(function(ERR2) {
  ERR2["controlCharacterInInputStream"] = "control-character-in-input-stream";
  ERR2["noncharacterInInputStream"] = "noncharacter-in-input-stream";
  ERR2["surrogateInInputStream"] = "surrogate-in-input-stream";
  ERR2["nonVoidHtmlElementStartTagWithTrailingSolidus"] = "non-void-html-element-start-tag-with-trailing-solidus";
  ERR2["endTagWithAttributes"] = "end-tag-with-attributes";
  ERR2["endTagWithTrailingSolidus"] = "end-tag-with-trailing-solidus";
  ERR2["unexpectedSolidusInTag"] = "unexpected-solidus-in-tag";
  ERR2["unexpectedNullCharacter"] = "unexpected-null-character";
  ERR2["unexpectedQuestionMarkInsteadOfTagName"] = "unexpected-question-mark-instead-of-tag-name";
  ERR2["invalidFirstCharacterOfTagName"] = "invalid-first-character-of-tag-name";
  ERR2["unexpectedEqualsSignBeforeAttributeName"] = "unexpected-equals-sign-before-attribute-name";
  ERR2["missingEndTagName"] = "missing-end-tag-name";
  ERR2["unexpectedCharacterInAttributeName"] = "unexpected-character-in-attribute-name";
  ERR2["unknownNamedCharacterReference"] = "unknown-named-character-reference";
  ERR2["missingSemicolonAfterCharacterReference"] = "missing-semicolon-after-character-reference";
  ERR2["unexpectedCharacterAfterDoctypeSystemIdentifier"] = "unexpected-character-after-doctype-system-identifier";
  ERR2["unexpectedCharacterInUnquotedAttributeValue"] = "unexpected-character-in-unquoted-attribute-value";
  ERR2["eofBeforeTagName"] = "eof-before-tag-name";
  ERR2["eofInTag"] = "eof-in-tag";
  ERR2["missingAttributeValue"] = "missing-attribute-value";
  ERR2["missingWhitespaceBetweenAttributes"] = "missing-whitespace-between-attributes";
  ERR2["missingWhitespaceAfterDoctypePublicKeyword"] = "missing-whitespace-after-doctype-public-keyword";
  ERR2["missingWhitespaceBetweenDoctypePublicAndSystemIdentifiers"] = "missing-whitespace-between-doctype-public-and-system-identifiers";
  ERR2["missingWhitespaceAfterDoctypeSystemKeyword"] = "missing-whitespace-after-doctype-system-keyword";
  ERR2["missingQuoteBeforeDoctypePublicIdentifier"] = "missing-quote-before-doctype-public-identifier";
  ERR2["missingQuoteBeforeDoctypeSystemIdentifier"] = "missing-quote-before-doctype-system-identifier";
  ERR2["missingDoctypePublicIdentifier"] = "missing-doctype-public-identifier";
  ERR2["missingDoctypeSystemIdentifier"] = "missing-doctype-system-identifier";
  ERR2["abruptDoctypePublicIdentifier"] = "abrupt-doctype-public-identifier";
  ERR2["abruptDoctypeSystemIdentifier"] = "abrupt-doctype-system-identifier";
  ERR2["cdataInHtmlContent"] = "cdata-in-html-content";
  ERR2["incorrectlyOpenedComment"] = "incorrectly-opened-comment";
  ERR2["eofInScriptHtmlCommentLikeText"] = "eof-in-script-html-comment-like-text";
  ERR2["eofInDoctype"] = "eof-in-doctype";
  ERR2["nestedComment"] = "nested-comment";
  ERR2["abruptClosingOfEmptyComment"] = "abrupt-closing-of-empty-comment";
  ERR2["eofInComment"] = "eof-in-comment";
  ERR2["incorrectlyClosedComment"] = "incorrectly-closed-comment";
  ERR2["eofInCdata"] = "eof-in-cdata";
  ERR2["absenceOfDigitsInNumericCharacterReference"] = "absence-of-digits-in-numeric-character-reference";
  ERR2["nullCharacterReference"] = "null-character-reference";
  ERR2["surrogateCharacterReference"] = "surrogate-character-reference";
  ERR2["characterReferenceOutsideUnicodeRange"] = "character-reference-outside-unicode-range";
  ERR2["controlCharacterReference"] = "control-character-reference";
  ERR2["noncharacterCharacterReference"] = "noncharacter-character-reference";
  ERR2["missingWhitespaceBeforeDoctypeName"] = "missing-whitespace-before-doctype-name";
  ERR2["missingDoctypeName"] = "missing-doctype-name";
  ERR2["invalidCharacterSequenceAfterDoctypeName"] = "invalid-character-sequence-after-doctype-name";
  ERR2["duplicateAttribute"] = "duplicate-attribute";
  ERR2["nonConformingDoctype"] = "non-conforming-doctype";
  ERR2["missingDoctype"] = "missing-doctype";
  ERR2["misplacedDoctype"] = "misplaced-doctype";
  ERR2["endTagWithoutMatchingOpenElement"] = "end-tag-without-matching-open-element";
  ERR2["closingOfElementWithOpenChildElements"] = "closing-of-element-with-open-child-elements";
  ERR2["disallowedContentInNoscriptInHead"] = "disallowed-content-in-noscript-in-head";
  ERR2["openElementsLeftAfterEof"] = "open-elements-left-after-eof";
  ERR2["abandonedHeadElementChild"] = "abandoned-head-element-child";
  ERR2["misplacedStartTagForHeadElement"] = "misplaced-start-tag-for-head-element";
  ERR2["nestedNoscriptInHead"] = "nested-noscript-in-head";
  ERR2["eofInElementThatCanContainOnlyText"] = "eof-in-element-that-can-contain-only-text";
})(ERR || (ERR = {}));

// node_modules/parse5/dist/tokenizer/preprocessor.js
var DEFAULT_BUFFER_WATERLINE = 1 << 16;

class Preprocessor {
  constructor(handler) {
    this.handler = handler;
    this.html = "";
    this.pos = -1;
    this.lastGapPos = -2;
    this.gapStack = [];
    this.skipNextNewLine = false;
    this.lastChunkWritten = false;
    this.endOfChunkHit = false;
    this.bufferWaterline = DEFAULT_BUFFER_WATERLINE;
    this.isEol = false;
    this.lineStartPos = 0;
    this.droppedBufferSize = 0;
    this.line = 1;
    this.lastErrOffset = -1;
  }
  get col() {
    return this.pos - this.lineStartPos + Number(this.lastGapPos !== this.pos);
  }
  get codePointStart() {
    return this.pos - Number(this.lastGapPos === this.pos);
  }
  get offset() {
    return this.droppedBufferSize + this.codePointStart;
  }
  getError(code, cpOffset) {
    const { line, col, offset } = this;
    const startCol = col + cpOffset;
    const startOffset = offset + cpOffset;
    return {
      code,
      startLine: line,
      endLine: line,
      startCol,
      endCol: startCol,
      startOffset,
      endOffset: startOffset
    };
  }
  _err(code) {
    if (this.handler.onParseError && this.lastErrOffset !== this.offset) {
      this.lastErrOffset = this.offset;
      this.handler.onParseError(this.getError(code, 0));
    }
  }
  _addGap() {
    this.gapStack.push(this.lastGapPos);
    this.lastGapPos = this.pos;
  }
  _processSurrogate(cp) {
    if (this.pos !== this.html.length - 1) {
      const nextCp = this.html.charCodeAt(this.pos + 1);
      if (!isSurrogatePair(cp) && isSurrogatePair(nextCp)) {
        this.pos++;
        this._addGap();
        return getSurrogatePairCodePoint(cp, nextCp);
      }
    } else if (!this.lastChunkWritten) {
      this.endOfChunkHit = true;
      return CODE_POINTS.EOF;
    }
    this._err(ERR.surrogateInInputStream);
    return cp;
  }
  willDropParsedChunk() {
    return this.pos > this.bufferWaterline;
  }
  dropParsedChunk(keep = 0) {
    if (this.willDropParsedChunk()) {
      const droppedSize = this.offset - this.droppedBufferSize - keep;
      this.html = this.html.substring(droppedSize);
      this.lineStartPos -= droppedSize;
      this.droppedBufferSize += droppedSize;
      this.pos -= droppedSize;
      this.lastGapPos = -2;
      this.gapStack.length = 0;
      if (this.pos > keep)
        this._addGap();
    }
  }
  write(chunk, isLastChunk) {
    if (this.html.length > 0) {
      this.html += chunk;
    } else {
      this.html = chunk;
    }
    this.endOfChunkHit = false;
    this.lastChunkWritten = isLastChunk;
  }
  insertHtmlAtCurrentPos(chunk) {
    this.html = this.html.substring(0, this.pos + 1) + chunk + this.html.substring(this.pos + 1);
    this.endOfChunkHit = false;
  }
  startsWith(pattern, caseSensitive) {
    if (this.pos + pattern.length > this.html.length) {
      this.endOfChunkHit = !this.lastChunkWritten;
      return false;
    }
    if (caseSensitive) {
      return this.html.startsWith(pattern, this.pos);
    }
    for (let i = 0;i < pattern.length; i++) {
      const cp = this.html.charCodeAt(this.pos + i) | 32;
      if (cp !== pattern.charCodeAt(i)) {
        return false;
      }
    }
    return true;
  }
  peek(offset) {
    const pos = this.pos + offset;
    if (pos >= this.html.length) {
      this.endOfChunkHit = !this.lastChunkWritten;
      return CODE_POINTS.EOF;
    }
    const code = this.html.charCodeAt(pos);
    return code === CODE_POINTS.CARRIAGE_RETURN ? CODE_POINTS.LINE_FEED : code;
  }
  advance() {
    this.pos++;
    if (this.isEol) {
      this.isEol = false;
      this.line++;
      this.lineStartPos = this.pos;
    }
    if (this.pos >= this.html.length) {
      this.endOfChunkHit = !this.lastChunkWritten;
      return CODE_POINTS.EOF;
    }
    let cp = this.html.charCodeAt(this.pos);
    if (cp === CODE_POINTS.CARRIAGE_RETURN) {
      this.isEol = true;
      this.skipNextNewLine = true;
      return CODE_POINTS.LINE_FEED;
    }
    if (cp === CODE_POINTS.LINE_FEED) {
      this.isEol = true;
      if (this.skipNextNewLine) {
        this.line--;
        this.skipNextNewLine = false;
        this._addGap();
        return this.advance();
      }
    }
    this.skipNextNewLine = false;
    if (isSurrogate(cp)) {
      cp = this._processSurrogate(cp);
    }
    const isCommonValidRange = this.handler.onParseError === null || cp > 31 && cp < 127 || cp === CODE_POINTS.LINE_FEED || cp === CODE_POINTS.CARRIAGE_RETURN || cp > 159 && cp < 64976;
    if (!isCommonValidRange) {
      this._checkForProblematicCharacters(cp);
    }
    return cp;
  }
  _checkForProblematicCharacters(cp) {
    if (isControlCodePoint(cp)) {
      this._err(ERR.controlCharacterInInputStream);
    } else if (isUndefinedCodePoint(cp)) {
      this._err(ERR.noncharacterInInputStream);
    }
  }
  retreat(count) {
    this.pos -= count;
    while (this.pos < this.lastGapPos) {
      this.lastGapPos = this.gapStack.pop();
      this.pos--;
    }
    this.isEol = false;
  }
}

// node_modules/parse5/dist/common/token.js
var TokenType;
(function(TokenType2) {
  TokenType2[TokenType2["CHARACTER"] = 0] = "CHARACTER";
  TokenType2[TokenType2["NULL_CHARACTER"] = 1] = "NULL_CHARACTER";
  TokenType2[TokenType2["WHITESPACE_CHARACTER"] = 2] = "WHITESPACE_CHARACTER";
  TokenType2[TokenType2["START_TAG"] = 3] = "START_TAG";
  TokenType2[TokenType2["END_TAG"] = 4] = "END_TAG";
  TokenType2[TokenType2["COMMENT"] = 5] = "COMMENT";
  TokenType2[TokenType2["DOCTYPE"] = 6] = "DOCTYPE";
  TokenType2[TokenType2["EOF"] = 7] = "EOF";
  TokenType2[TokenType2["HIBERNATION"] = 8] = "HIBERNATION";
})(TokenType || (TokenType = {}));
function getTokenAttr(token, attrName) {
  for (let i = token.attrs.length - 1;i >= 0; i--) {
    if (token.attrs[i].name === attrName) {
      return token.attrs[i].value;
    }
  }
  return null;
}

// node_modules/entities/dist/decode-codepoint.js
var c1 = [
  8364,
  0,
  8218,
  402,
  8222,
  8230,
  8224,
  8225,
  710,
  8240,
  352,
  8249,
  338,
  0,
  381,
  0,
  0,
  8216,
  8217,
  8220,
  8221,
  8226,
  8211,
  8212,
  732,
  8482,
  353,
  8250,
  339,
  0,
  382,
  376
];
function isInvalidCodePoint(codePoint) {
  return codePoint === 0 || codePoint >= 55296 && codePoint <= 57343 || codePoint > 1114111;
}
function replaceCodePoint(codePoint) {
  if (isInvalidCodePoint(codePoint)) {
    return 65533;
  }
  if (codePoint >= 128 && codePoint <= 159) {
    return c1[codePoint - 128] || codePoint;
  }
  return codePoint;
}

// node_modules/entities/dist/generated/decode-data-html.js
var htmlDecodeData = ["Q=¨`p0AEligMPacutebrevecircyfrgravelphamacrndogonpfpplyFunctionringscrsigntildeumlBackslashrvwedcyecausernoullistafropfrevescrumpeqCHcyOPYacutepitalDifferentialDyleyscaronedilirconintdotedillanterDotfrhiircleDotMinusPlusTimeslockwiseContourIntegralseCurlyDoubleQuoteQuoteolonengruentinttourIntegralpfroductunterClockwiseContourIntegralrossscrupCapDDotrahdJcyScyZcyaggerrrshvcaronyeltafriacriticalAcuteDotubleAcuteGraveTildemondfferentialDopftDotEqualubleContourIntegralDotwnArrowLeftArrowRightArrowTeeongLeftArrowRightArrowRightArrowRightArrowTeeUpArrowDownArrowVerticalBarwnArrowBarUpArrowBreveLeftRightVectorTeeVectorVectorBarRightTeeVectorVectorBarTeeArrowarrowscrtrokENGTHacutecaronircydotfrgravelementmacrptySmallSquareVerySmallSquareogonpfpsilonqualTildeilibriumscrimtaumlxistsponentialEFcyfrilledSmallSquareVerySmallSquareopfrAlluriertrfscrGJcyTammadbrevecedilircydotfrgopfreaterEqualLessFullEqualGreaterLessSlantEqualTildescrtHARDcyacektcircfrilbertSpaceopfrizontalLinescrtrokumpDownHumpEqualIEcyJligOcyacutecircydotfrgravemacrginaryIpliesntegralrsectionvisibleCommaTimesogonpftascrtildeukcymlJcircyfropfscrercyukcyKHcyJcyappacedilyfropfscrLJcyTacutembdangplacetrfrrcaronedilyeftAngleBracketrrowBarRightArrowCeilingDoubleBracketwnTeeVectorVectorBarFloorRightArrowVectorTeeArrowVectorriangleBarEqualUpDownVectorTeeVectorVectorBarVectorBararrowrightarrowssEqualGreaterFullEqualGreaterLessSlantEqualTildefrleftarrowmidotongLeftArrowRightArrowRightArrowleftarrowrightarrowrightarrowpfwerLeftArrowRightArrowscrhtroktMapcyediumSpacellintrffrinusPlusopfscruNJcyacutecaronedilyegativeMediumSpaceThickSpacenSpaceVeryThinSpacestedGreaterGreaterLessLesswLinefroBreaknBreakingSpacepftCongruentupCapDoubleVerticalBarElementqualTildexistsGreaterEqualFullEqualGreaterLessSlantEqualTildeHumpDownHumpEqualLeftTriangleBarEqualssEqualGreaterLessSlantEqualTildeNestedGreaterGreaterLessLessPrecedesEqualSlantEqualReverseElementightTriangleBarEqualSquareSubsetEqualpersetEqualubsetEqualcceedsEqualSlantEqualTildepersetEqualTildeEqualFullEqualTildeVerticalBarscrtildeuOEligacutecircydblacfrgravemacregaicronopfpenCurlyDoubleQuoteQuoterscrlashtildemesumlverBarraceketParenthesisPartialDcyfrhiilusMinusoincareplanepfrecedesEqualSlantEqualTildeimeoductportionalscriQUOTfropfscrRBarrEGacutengrrtlcaronedilyeverseElementquilibriumUpEquilibriumfrhoightAngleBracketrrowBarLeftArrowCeilingDoubleBracketwnTeeVectorVectorBarFloorTeeArrowVectorriangleBarEqualUpDownVectorTeeVectorVectorBarVectorBararrowopfundImpliesrightarrowscrhuleDelayedSHCHcycyOFTcyacutecaronedilircyfrhortDownArrowLeftArrowRightArrowUpArrowigmamallCircleopfqrtuareIntersectionSubsetEqualpersetEqualUnionscrtarubsetEqualcceedsEqualSlantEqualTildehThatmpersetEqualsetTHORNRADESHcycyabucaronedilyfrhereforetaickSpacenSpaceildeEqualFullEqualTildeopfripleDotscrtrokUacuterrocirbrcyevecircydblacfrgravemacrnderBarraceketParenthesisionPlusogonpfpArrowBarDownArrowDownArrowEquilibriumTeeArrowarrowdownarrowperLeftArrowRightArrowsilonringscrtildeumlVDashbarcydashleerbarticalBarLineSeparatorTildeyThinSpacefropfscrvdashWcircedgefropfscrXfriopfscrYAcyIcyUcyacutecircyfropfscrumlZHcyacutecaronydoteroWidthSpacetafropfscraacutebrevecEdircuteyeligfrgravelefsymphphamacrlgpndanddslopevgelemsdaabcdefghrtvbdsphtzarrogonpfpEacireidosproxeqringscrtympeqtildeumlwconintintbNotackcongepsilonprimesimeqrveewedgebrktbrkcongydquoecausemptyvpsirnoutahweenfrigcapircupodotplustimessqcuptartriangledownupuplusveewedgekarowlacklozengesquaretriangledownleftrightnkk12434ocknequivotopfttomwtiexDLRlrHDUduULRlrVHLRhlrboxdLRlrhDUduminusplustimesuLRlrvHLRhlrprimerevevbarscremiimeolbhsubulletmpEeqcacutepandbrcupcapupdotsretoncapsronedilircupssmdotedilmptyvnterdotfrhcyeckmarkiirEceqlearrowleftrightdRSastcircdashefnintmidscirlubsuitoloneqmmatpfnlementxesngdotintpfrodysrrarrossscrubepetdotudarrlreprsclarrppbrcapcapupdotorsrarrmlyeqprecsuccveewedgerenvearrowleftrightveewedwconintintylctydArrHaraggerlethrrshvbkarowlaccaronydaggerrrotseqegltamptyvfishtrharlriamondsuitsegammasinvideontimesonxjcylcornropollarpfteqdotminusplussquareublebarwedgewnarrowdownarrowsharpoonleftrightrbkarowcornropscryoltroktdotrifuarrharwanglezcyigrarreDDototacutestercaronircolonydotefDotrgravesdotlinterslsdotmacrptysetvsp134ngspogonpfparsllussilonvqcircolonsimlantgtrlessualsestivDDvparslrDotarrscrdotimtahumlroxclistpectationonentialefallingdotseqcyemalefiligligligriligjliglatligtnsnofopfrallkvpartintrac123456823534584556878slownscrgElacutemmadpbrevecircydotelqqslantsccdotollesfrggimeljcylEajnEapproxeqqsimopfravescrimeltccirdotlParquestrapproxrrdoteqlessqlesslesssimvertneqqnEhArrairsplfmiltrdcyrcirwbarcirceartsuitlliprconfrksearowwarowoarrmthtokleftarrowrightarrowpfrbarscrlashtrokybullpheniacutecircyecyxclffrgraveiiintntnfinotajligmacrgelinepartthofpedncarefintieodottcalegersrcallarhkprodocygonpftaprodquestscrinEdotsvvtildeukcymljcircyfrmathopfscrercyukcykappavcedilyfrgreenhcyjcyopfscrlAarrrrtailBarrEgHaracuteemptyvgranmbdangdlepquorrbfsfshklpplsimtltailesbarrbrkracekkeslducaronedililubydcaquorrdharusharsheftarrowtailharpoondownupleftarrowsrightarrowsharpoonssquigarrowthreetimesgqqslantsccdotorgessapproxdoteqgtrqgtrgtrsimfishtloorrgEhardulblkjcylarrcornerhardtrimidotoustachenEapproxeqqsimoangrrbrkngleftarrowrightarrowmapstorightarrowoparrowleftrightparflustimeswastbarzengefparltrarrcornerhardmtrisaquocrhimegqbuortroktccirdothreeimeslarrquestrPariefurdsharuharvertneqqnEmDDotacrletesepstodownleftuprkercommaydasheasuredanglefrhoicrodastcirdotnusbdulcpdrnplusodelspfpscrtposultimapmapnGgtvLeftarrowrightarrowltvRightarrowVDashdashablacutengpEidosproxturalsbspumpecapronedilongdotupydasheArrarhkrowdotquivsearimxistsfrgEeqqslantssimtrhArrarrparisdvjcylArrEarrdreftarrowrightarrowqqslantsssimtriemidopftinEdotvabcnivabcparallelsltolintrcueeceqrArrarrcwightarrowtriesccueerhortmidparallelimeqmidparqsubepeubEeseteqqcceqpEeseteqqtglildelgrianglelefteqrightequmerospvDashHarrapdashgetinfinlArretrierArrtriesimwArrarhkrownearoSacutestcircydashblacivotsoldeligfcirrgonravethbarmintlarrcirrossinetmacregaicrondnusopfparerplusrarrderoffmigoforslopevscrlasholtildemesasumlvbarparallelsimltcyercntiodmilptenkfrhivmmatoneitchforkvlanckhkvusacirbcirdouemnsimtwomointintpfundrEapcueecapproxcurlyeqeqnapproxeqqsimsimimesnEapsimodfalarlinesurfptosimurelscriuncspqfrintopfprimescruaternionsintesteqotrAarrrrtailBarrHaraceutedicemptyvngdelequorrapbfscfshklpplsimtlwtailionalsbarrbrkracekkeslducaronedililubydcaldharquorshealinepartsctgfishtloorrhardulovightarrowtailharpoondownupleftarrowsharpoonsrightarrowssquigarrowthreetimesngsingdotseqlarrharmmoustachenmidoangrrbrkparflustimespargtpolintrarrsaquocrhqbuorthreeimesriefltriuluharxsacutebquocEaproncueedilircnEapsimpolintsimydotbeeArrarhkrowctmiswartminusnxtfrownharpchcyyortmidparallelyigmafvmdoteqgElEneplusrarrlarrmallsetminusshpeparslidletesoftcylbarpfpadesuitrqcapsupssubeseteqpesetequareffrarrscretmnmiletarftarfraightepsilonphinsubEdotedotmultnEeplusrarrseteqqneqqimubpccapproxcurlyeqeqnapproxeqqsimsimmngp123EdotsubedothsolublarrmultnEeplusseteqqneqqimubpwArrarhkrownwarzligtargetubrkcaronedilydotelrecfrhere4foretasymvickapproxsimnspkapsimornildemesbardntoeapbotcirforksaprimeradeiangledownlefteqqrighteqdoteminusplussbtimepeziumscryhcytrokwixtoheadleftarrowrightarrowuArrHaracuterrbrcyevecircydarrblacharfishtrgraveharlrblklcornerroptrimacrlogonpfparrowdownarrowharpoonleftrightlussihlonuparrowsrcornerropingtriscrtdotilderifuarrmlwanglevArrBarvDashangrtrepsilonkappanothingphiiroptorhosigmaubsetneqqpsetneqqthetariangleleftrightcydasheebareqlliprbartfrltrinsubpopfproprtriscrubnEepnEezigzagwcircedbargeqierpfropfpreathscrxcapircupdtrifrhArrarrilArrarrmapnisodotpflustimerArrarrscrqcupuplustriveewedgeyacuteycircyenfricyopfscrucymlzacutecaronydoteetrftafrhcyigrarropfscrwjnjC(D%D($(D'%$$ED($'$'$%$'%E$/D'$F%'D(D&#,%%&&$%$)%+%%$E$F$'$&$(#'D&$(%$&4%($(E'%&%($&$)%*$%$%$+)()')($:&5-($'($%*&&&/%%&)%@$'$F$%&&#%%)$&$&$&$(%%%&$(%$$%&%$E$2.&0,.(.(&'%.$F%$&&&(%6)&+*),---&*/1---)-.&)*+,).%*,&,*'('2+,+)1&'1,)2&'&*('($F%'#&D%D($(E&%$$&$ED($)$'%1(2$'%E$)$'((&+$&%%$%D&$(%-#&$E$3)2$F%'%+$&#'D$$'($$($(%&%$$&$E$$$F$./'*,***'*-*($F$$#)$'%$$'$%$.$&%/$&%'$.'(#'$'$&D(D'%$$&$%D($$%&&*%($%&('+%/,($'%E%%$&$($'E%#(%$$E$F$F%'$'#'$&$'$(%$$E$F$F#'D$$(%'%%%+%%$(%'%$$2(',&,-'*'0).+)1&'('-,)'&*(*)(*/&/('/),))/&')-&'('-%1','*'''-'($E$$%+$($/+-'-',+-'-%E%/(-$&%$%'$$#&$%$-%*$E$+$F$&$$#'$($(%'%$$5+-.)+0%5)+%($E$)%1%%%$&,'(&4&*''+H'(&*-(-L-J-'-M-(&O*H&/2F2((%*(***G*M*(&W,K&+.H.-&1'/3F3(&O2(.I4('H,(().H.-.H(I.(&(+(+,+(&.$FD($$#(D(D'%$$($ED($'%&%($F$6,($$$FE'D(&&D&$)('+&'.#+$%$E$%$$$+$/%%$$%)+(+-+(%&%(&*-%$F%$C'$E$&$F#(D%$(%%%%'%$(%'%$$$%/+-*0$%$%$3)'-&-,(*(0*.,)2&(((&+(+))*0&0((/*,*)0&().&(($&%-$-$&%$$-#)%%$($($$%'%'%&%$$E$0(,(-(*$'$-$F$&%')/))/(+)1()($F$&$%&&)(%)+(+-+(&(%$%$&(+(&&C($'$'%%$%%$$(%'%$$E$+&%%K&)$'(((,(($F$+$F%'C)%%''$'&&D'%$$($ED($'$*)',&(.%&('$'%E$)*&*,%,%.%&((%(%,%/(-%%'&$'$F$(D&#($&$%$'($$%%'&$'*+'+,+(&-$E$F$F$(#($'$E$F$F#F$$$F$F#'$&$&D($'%$$E$F$F$&#'$($(%$$&$0%%$%$&$FC)$($$%D%$E&E&%$D'$$%DD($)&%%&$'&%E$$%&&&$&(&$%$&$&%&&)%*$*$*$*$*$*$*$&%(%*$&&'$&'$'%E$$%$%'%$%%%%%')%D'$F%$%&(%D(D&$*%&#'$*'*'('&*%%'&&)%$&''$'%$$'$()$%(%&%'%%&$&'$E$('&'%&''''(&('&&/.%&(&&&($($.()(+0'0'0(&%%&'$&%%&$E&G%%$F%$&&%'%&'$'$'$&$'$'$'$'$&%'$'$'$&$'$'$'$'$'$'$&&&%'$'$'$&$'$'$'$'$&(&'&(&%'$'$'$&$'$'$'$'$'$'$$($'E'$F%&%%'$%%'$''$&'%%%'$'$($#)%$&&&(&&'%&&&D%&&%$'&&E'%&%&(%$&D'%(E%'($E$&%&('%$$%&$&$'%'..()%*$*&*'*'&$&(&&&'$'(&$'($)$%&($&$'%'))&%%'&&&%E&&F$'%$'%&$F%%'$&$'$$'$))$%&&%%')$%$&(&&'%&&&%&D%')$&+*'(&((F&&.-(%&%&$*%&$(#'$&$(%'%%%%'$$)%&$(%$$$%(&%%(D%%&%($(%D$''$$&'&*''$%$%(%&%$F&)*&&$&$(&&$(%E%$&%(&&(&'&)%/%*'-'..($*%'&&$F&$%%%'$'%%'$$'%&$)$&%)#(%%D(%'$(%%G$%'%$$&$$$'%D$$E'%$&&$$%)%$%$&&$'%&(&($%%'%($$%%%$'%E$&'%%&%%'&'$$(&'%&&**'%'&&&%(%%)$'%&$&%&%%$%E$D&%%$&%&%,&,#0$%$($(%&&&%D$'$G$&%&%&$&$F%'&$'$$*D(($H$($($($'%($G%($($'%'%($'%&%%&$F#%%$$(%&($%$$($'%$$&$$%$%$&$&(%$&%&&)$*$&D'%$E$$%$$'$&$$%$%$%$$%%%''%$&$'$%&$F$'$&%%'$'$D$%%&%%&%'%(%*'%&&&)((&'&&$K%E#'$(%%%'%'&$'&'$$&$'$()&%'%'$E$*&($'%'%.'-%E%'$F%'%'$(%'C)$$E&%$$&E&$%%DD($$%'&%%'%&$'$'&%''''&%%%%&$$%'%&(&%'%$&&&(''&(&'$&%&%E%%$'D($F%%'$'&'$($'$$$%'$'E%#(%$$E$'$F$F%'$'#(($$(%$$E$($&$&$F$F#(%%%'$'$$%$$&$(%)%'%'%%'$'%%$E&%%'$(%'%'%'%'%'&'%%$&&&$'D$'%&%'($&%'&)$$(%'&%%%%$$&%&($%(&(%%$$%*,''..%'-'-1$,+,-'-%$%$&$&(%$&%&&)$*$&D'%&*'&'()''&'&$(%'%D$$%$$''$($%&$&$$%&%)%'%&$(%')'$%%%''%$&$'$%&$'&%%&%.+-')'-%.,(%&&D&&%(%'&&%$&'&$$&'%$'%)%&($%$%&$(%E%$%%'$'$%%&%($%'D$%%&%%&%'%'%'%(%'&$'$'$$*&'$K%E#(D&%%&$'&%$&&)')')%%'$(%$$'$/$E$%D'%$&&&&F&%&($($)$$&%%$($(%E$$$F%'$$%)%&#F%D&D$,(-%D%D&D$-$(%'$'%'%E%$&D&E&%&'%&(%*$D&%F(D$&&&%'%&(F%%%$$'$$%&%''$(%%F%'%'&E%')$$E$E%$&$'D'H&D%&%$&$$'%&%&$$%$&$%$$&$'%D%&%%%$&*(-&$'D'H&D'$%&%$&%($$&$FE$&%(D(F(%)$)$&%(%)$)$$&'('E'D%(%$&&&D'$(E$'%&(D(D%,%&($$%&&&D&D%*)+%%'$($%&%&%((%%%'D'$'F*%,D&%(E&$'D'$'F*%,D$&E'%%%.0%,(1%$$%$&&&%$(%'%E%'%E&D%(%'&D&D'F%'&G%F$'%''$(%%'#%D(%%$&G$%$$'%'%%%%%'$'$'%D$&E'%$$'%$$&$'%&&'%&%$$'%&%(&$&&$F$&%&%&$$%&%$&%(%F$F$%'%%%(%$$&E'%%D(&&)%D&$'#&F$''&&'$&$$%$(&&&&&$&'$E$%&$%'%&$$%*%$$()$'%%%'''$'&'%($'$G%'&'&$$$*%EE&$$%$%%%&%$&$')'*'%'*(&(&'&%&($%%&%&&%%&(''''&$'%%&%'$F%$$(#F$&$F$($F$-'&%&(%E%#(%%%'$'$&$F&&%&%)%%'$'$'%E&%%'%'$(%'$'%'%'%'%'&'%'$%'&%('$'%&%'($&%'&)$$(%'&%%%%$$&%(%&($%%$&'&'''$%%E$$(%'%D$''$($%$&$$,-'(./%(-,+(.(-(-%%%-$'%&%$$()'$'$'&%%&%&&D&&%($&'%%)$'$(%E%$%%&%($$(%'%%'$'$''$)$$#)$'$$%$%%&&%&%$&&%&%%&%&&%)%&%$$&'$'$$'%''$(%E%%%%'%)'$%%$E&&$'%'&$%)(+E$$'($($%$&&&$'$&$'$&$'$&%&'&'$'$/&&%)%%&%%$&$'D$(%$&$'%%E$()&&$$'(D&%(D%&($(&+%'$($(&+%%$&&($&$$'$F%'%'%'$&'$%0+&&%$%&$&&&$'&&'&%'$&'&'&&)%+$)&,$'%'%($%%')'*'%'*(&(&'&%$%%%$F$F$F$&$&&'&&$'&&'(%&'&'&%'$&'&&)%+$)&,$'%'%($$'%''$(%%'D'#)%$$&$(%'%$$&$($E$(('&%(&($%,(&&&%&&&E&$'E&($)%($%%$&%$&&&&&D'&%%$($'%)+'+'/%+$+(0%&&&$&(&'&%&'%)$F&$%&%'$'%1*-#'$&D(%%$'&&D'%$$'%'%&$(%DD($''$%&$()%&&%&$'E$$'%E$)%,%.,(%&%%'$'&%+$()%&&%&%&$F$'%'%%'$$'E%$)#'$&'$$'$(%+&(&*&&'$'(&$'%&('K/D(J/D&('..($%$'$%&&&%%'%'&$$E$'$G'D$F$'$'$F%G(D&F(D$)#($(&%($%'$E$F$$$$%'$F#'%&%%$'$E$'%&$$$'%&$&$&$'%E&&%'$'%&$F%'$(%&$&$(C)&$$'%$D%$E$&$F$F$&E%#)$(%$$&$(%%$E$&$)$F$F$%%%0@0000H8H40H000047P00P@001000@0B0HP@:H9T8P000LB8d@800@I0<110000QQ8400P10030005940@410020000Q02000@0200000@P0101@8000440400000000808000000000@00000000P`0000000040400@0004<000000000008000030000000000P020T400020@0@00000000000000000000000000P0000000400400000400220080000100000000000000000P000000000000P000000@00402000000000@00000000000000000000040000000000000", `Æ&ÁĂÂА\uD835\uDD04ÀΑĀ⩓Ą\uD835\uDD38⁡Å\uD835\uDC9C≔ÃÄ∖⫧⌆Б∵ℬΒ\uD835\uDD05\uD835\uDD39˘ℬ≎Ч©Ć⋒ⅅℭČÇĈ∰Ċ¸·ℭΧ⊙⊖⊕⊗∲”’∷⩴≡∯∮ℂ∐∳⨯\uD835\uDC9E⋓≍ⅅ⤑ЂЅЏ‡↡⫤ĎД∇Δ\uD835\uDD07´˙˝\`˜⋄ⅆ\uD835\uDD3B¨⃜≐∯¨⇓⇐⇔⫤⟸⟺⟹⇒⊨⇑⇕∥↓⤓⇵̑⥐⥞↽⥖⥟⇁⥗⊤↧⇓\uD835\uDC9FĐŊÐÉĚÊЭĖ\uD835\uDD08È∈Ē◻▫Ę\uD835\uDD3CΕ⩵≂⇌ℰ⩳ΗË∃ⅇФ\uD835\uDD09◼▪\uD835\uDD3D∀ℱℱЃ>ΓϜĞĢĜГĠ\uD835\uDD0A⋙\uD835\uDD3E≥⋛≧⪢≷⩾≳\uD835\uDCA2≫Ъˇ^Ĥℌℋℍ─ℋĦ≎≏ЕĲЁÍÎИİℑÌℑĪⅈ⇒∬∫⋂⁣⁢Į\uD835\uDD40ΙℐĨІÏĴЙ\uD835\uDD0D\uD835\uDD41\uD835\uDCA5ЈЄХЌΚĶК\uD835\uDD0E\uD835\uDD42\uD835\uDCA6Љ<ĹΛ⟪ℒ↞ĽĻЛ⟨←⇤⇆⌈⟦⥡⇃⥙⌊↔⥎⊣↤⥚⊲⧏⊴⥑⥠↿⥘↼⥒⇐⇔⋚≦≶⪡⩽≲\uD835\uDD0F⋘⇚Ŀ⟵⟷⟶⟸⟺⟹\uD835\uDD43↙↘ℒ↰Ł≪⤅М ℳ\uD835\uDD10∓\uD835\uDD44ℳΜЊŃŇŅН​​​​≫≪
\uD835\uDD11⁠ ℕ⫬≢≭∦∉≠≂̸∄≯≱≧̸≫̸≹⩾̸≵≎̸≏̸⋪⧏̸⋬≮≰≸≪̸⩽̸≴⪢̸⪡̸⊀⪯̸⋠∌⋫⧐̸⋭⊏̸⋢⊐̸⋣⊂⃒⊈⊁⪰̸⋡≿̸⊃⃒⊉≁≄≇≉∤\uD835\uDCA9ÑΝŒÓÔОŐ\uD835\uDD12ÒŌΩΟ\uD835\uDD46“‘⩔\uD835\uDCAAØÕ⨷Ö‾⏞⎴⏜∂П\uD835\uDD13ΦΠ±ℌℙ⪻≺⪯≼≾″∏∷∝\uD835\uDCABΨ"\uD835\uDD14ℚ\uD835\uDCAC⤐®Ŕ⟫↠⤖ŘŖРℜ∋⇋⥯ℜΡ⟩→⇥⇄⌉⟧⥝⇂⥕⌋⊢↦⥛⊳⧐⊵⥏⥜↾⥔⇀⥓⇒ℝ⥰⇛ℛ↱⧴ЩШЬŚ⪼ŠŞŜС\uD835\uDD16↓←→↑Σ∘\uD835\uDD4A√□⊓⊏⊑⊐⊒⊔\uD835\uDCAE⋆⋐⋐⊆≻⪰≽≿∋∑⋑⊃⊇⋑Þ™ЋЦ	ΤŤŢТ\uD835\uDD17∴Θ   ∼≃≅≈\uD835\uDD4B⃛\uD835\uDCAFŦÚ↟⥉ЎŬÛУŰ\uD835\uDD18ÙŪ_⏟⎵⏝⋃⊎Ų\uD835\uDD4C↑⤒⇅↕⥮⊥↥⇑⇕↖↗ϒΥŮ\uD835\uDCB0ŨÜ⊫⫫В⊩⫦⋁‖‖∣|❘≀ \uD835\uDD19\uD835\uDD4D\uD835\uDCB1⊪Ŵ⋀\uD835\uDD1A\uD835\uDD4E\uD835\uDCB2\uD835\uDD1BΞ\uD835\uDD4F\uD835\uDCB3ЯЇЮÝŶЫ\uD835\uDD1C\uD835\uDD50\uD835\uDCB4ŸЖŹŽЗŻ​Ζℨℤ\uD835\uDCB5áă∾∾̳∿â´аæ⁡\uD835\uDD1Eàℵℵαā⨿&∧⩕⩜⩘⩚∠⦤∠∡⦨⦩⦪⦫⦬⦭⦮⦯∟⊾⦝∢Å⍼ą\uD835\uDD52≈⩰⩯≊≋'≈≊å\uD835\uDCB6*≈≍ãä∳⨑⫭≌϶‵∽⋍⊽⌅⌅⎵⎶≌б„∵∵⦰϶ℬβℶ≬\uD835\uDD1F⋂◯⋃⨀⨁⨂⨆★▽△⨄⋁⋀⤍⧫▪▴▾◂▸␣▒░▓█=⃥≡⃥⌐\uD835\uDD53⊥⊥⋈╗╔╖╓═╦╩╤╧╝╚╜╙║╬╣╠╫╢╟⧉╕╒┐┌─╥╨┬┴⊟⊞⊠╛╘┘└│╪╡╞┼┤├‵˘¦\uD835\uDCB7⁏∽⋍\\⧅⟈••≎⪮≏≏ć∩⩄⩉⩋⩇⩀∩︀⁁ˇ⩍čçĉ⩌⩐ċ¸⦲¢·\uD835\uDD20ч✓✓χ○⧃ˆ≗↺↻®Ⓢ⊛⊚⊝≗⨐⫯⧂♣♣:≔≔,@∁∘∁ℂ≅⩭∮\uD835\uDD54∐©℗↵✗\uD835\uDCB8⫏⫑⫐⫒⋯⤸⤵⋞⋟↶⤽∪⩈⩆⩊⊍⩅∪︀↷⤼⋞⋟⋎⋏¤↶↷⋎⋏∲∱⌭⇓⥥†ℸ↓‐⊣⤏˝ďдⅆ‡⇊⩷°δ⦱⥿\uD835\uDD21⇃⇂⋄⋄♦♦¨ϝ⋲÷÷⋇⋇ђ⌞⌍$\uD835\uDD55˙≐≑∸∔⊡⌆↓⇊⇃⇂⤐⌟⌌\uD835\uDCB9ѕ⧶đ⋱▿▾⇵⥯⦦џ⟿⩷≑é⩮ě≖ê≕эėⅇ≒\uD835\uDD22⪚è⪖⪘⪙⏧ℓ⪕⪗ē∅∅∅   ŋ ę\uD835\uDD56⋕⧣⩱εεϵ≖≕≂⪖⪕=≟≡⩸⧥≓⥱ℯ≐≂ηðë€!∃ℰⅇ≒ф♀ﬃﬀﬄ\uD835\uDD23ﬁfj♭ﬂ▱ƒ\uD835\uDD57∀⋔⫙⨍½⅓¼⅕⅙⅛⅔⅖¾⅗⅜⅘⅚⅝⅞⁄⌢\uD835\uDCBB≧⪌ǵγϝ⪆ğĝгġ≥⋛≥≧⩾⩾⪩⪀⪂⪄⋛︀⪔\uD835\uDD24≫⋙ℷѓ≷⪒⪥⪤≩⪊⪊⪈⪈≩⋧\uD835\uDD58\`ℊ≳⪎⪐>⪧⩺⋗⦕⩼⪆⥸⋗⋛⪌≷≳≩︀≩︀⇔ ½ℋъ↔⥈↭ℏĥ♥♥…⊹\uD835\uDD25⤥⤦⇿∻↩↪\uD835\uDD59―\uD835\uDCBDℏħ⁃‐í⁣îие¡⇔\uD835\uDD26ìⅈ⨌∭⧜℩ĳīℑℐℑı⊷Ƶ∈℅∞⧝ı∫⊺ℤ⊺⨗⨼ёį\uD835\uDD5Aι⨼¿\uD835\uDCBE∈⋹⋵⋴⋳∈⁢ĩіïĵй\uD835\uDD27ȷ\uD835\uDD5B\uD835\uDCBFјєκϰķк\uD835\uDD28ĸхќ\uD835\uDD5C\uD835\uDCC0⇚⇐⤛⤎≦⪋⥢ĺ⦴ℒλ⟨⦑⟨⪅«←⇤⤟⤝↩↫⤹⥳↢⪫⤙⪭⪭︀⤌❲{[⦋⦏⦍ľļ⌈{л⤶“„⥧⥋↲≤←↢↽↼⇇↔⇆⇋↭⋋⋚≤≦⩽⩽⪨⩿⪁⪃⋚︀⪓⪅⋖⋚⪋≶≲⥼⌊\uD835\uDD29≶⪑↽↼⥪▄љ≪⇇⌞⥫◺ŀ⎰⎰≨⪉⪉⪇⪇≨⋦⟬⇽⟦⟵⟷⟼⟶↫↬⦅\uD835\uDD5D⨭⨴∗_◊◊⧫(⦓⇆⌟⇋⥭‎⊿‹\uD835\uDCC1↰≲⪍⪏[‘‚ł<⪦⩹⋖⋋⋉⥶⩻⦖◃⊴◂⥊⥦≨︀≨︀∺¯♂✠✠↦↦↧↤↥▮⨩м—∡\uD835\uDD2A℧µ∣*⫰·−⊟∸⨪⫛…∓⊧\uD835\uDD5E∓\uD835\uDCC2∾μ⊸⊸⋙̸≫⃒≫̸⇍⇎⋘̸≪⃒≪̸⇏⊯⊮∇ń∠⃒≉⩰̸≋̸ŉ≉♮♮ℕ ≎̸≏̸⩃ňņ≇⩭̸⩂н–≠⇗⤤↗↗≐̸≢⤨≂̸∄∄\uD835\uDD2B≧̸≱≱≧̸⩾̸⩾̸≵≯≯⇎↮⫲∋⋼⋺∋њ⇍≦̸↚‥≰↚↮≰≦̸⩽̸⩽̸≮≴≮⋪⋬∤\uD835\uDD5F¬∉⋹̸⋵̸∉⋷⋶∌∌⋾⋽∦∦⫽⃥∂̸⨔⊀⋠⪯̸⊀⪯̸⇏↛⤳̸↝̸↛⋫⋭⊁⋡⪰̸\uD835\uDCC3∤∦≁≄≄∤∦⋢⋣⊄⫅̸⊈⊂⃒⊈⫅̸⊁⪰̸⊅⫆̸⊉⊃⃒⊉⫆̸≹ñ≸⋪⋬⋫⋭ν#№ ⊭⤄≍⃒⊬≥⃒>⃒⧞⤂≤⃒<⃒⊴⃒⤃⊵⃒∼⃒⇖⤣↖↖⤧Ⓢó⊛⊚ôо⊝ő⨸⊙⦼œ⦿\uD835\uDD2C˛ò⧁⦵Ω∮↺⦾⦻‾⧀ōωο⦶⊖\uD835\uDD60⦷⦹⊕∨↻⩝ℴℴªº⊶⩖⩗⩛ℴø⊘õ⊗⨶ö⌽∥¶∥⫳⫽∂п%.‰⊥‱\uD835\uDD2Dφϕℳ☎π⋔ϖℏℎℏ+⨣⊞⨢∔⨥⩲±⨦⨧±⨕\uD835\uDD61£≺⪳⪷≼⪯≺⪷≼⪯⪹⪵⋨≾′ℙ⪵⪹⋨∏⌮⌒⌓∝∝≾⊰\uD835\uDCC5ψ \uD835\uDD2E⨌\uD835\uDD62⁗\uD835\uDCC6ℍ⨖?≟"⇛⇒⤜⤏⥤∽̱ŕ√⦳⟩⦒⦥⟩»→⥵⇥⤠⤳⤞↪↬⥅⥴↣↝⤚∶ℚ⤍❳}]⦌⦎⦐řŗ⌉}р⤷⥩””↳ℜℛℜℝ▭®⥽⌋\uD835\uDD2F⇁⇀⥬ρϱ→↣⇁⇀⇄⇌⇉↝⋌˚≓⇄⇌‏⎱⎱⫮⟭⇾⟧⦆\uD835\uDD63⨮⨵)⦔⨒⇉›\uD835\uDCC7↱]’’⋌⋊▹⊵▸⧎⥨℞ś‚≻⪴⪸š≽⪰şŝ⪶⪺⋩⨓≿с⋅⊡⩦⇘⤥↘↘§;⤩∖∖✶\uD835\uDD30⌢♯щш∣∥­σςς∼⩪≃≃⪞⪠⪝⪟≆⨤⥲←∖⨳⧤∣⌣⪪⪬⪬︀ь/⧄⌿\uD835\uDD64♠♠∥⊓⊓︀⊔⊔︀⊏⊑⊏⊑⊐⊒⊐⊒□□▪▪→\uD835\uDCC8∖⌣⋆☆★ϵϕ¯⊂⫅⪽⊆⫃⫁⫋⊊⪿⥹⊂⊆⫅⊊⫋⫇⫕⫓≻⪸≽⪰⪺⪶⋩≿∑♪⊃¹²³⫆⪾⫘⊇⫄⟉⫗⥻⫂⫌⊋⫀⊃⊇⫆⊋⫌⫈⫔⫖⇙⤦↙↙⤪ß⌖τ⎴ťţт⃛⌕\uD835\uDD31∴∴θϑϑ≈∼ ≈∼þ˜×⊠⨱⨰∭⤨⊤⌶⫱\uD835\uDD65⫚⤩‴™▵▿◃⊴≜▹⊵◬≜⨺⨹⧍⨻⏢\uD835\uDCC9цћŧ≬↞↠⇑⥣ú↑ўŭûу⇅ű⥮⥾\uD835\uDD32ù↿↾▀⌜⌜⌏◸ū¨ų\uD835\uDD66↑↕↿↾⊎υϒυ⇈⌝⌝⌎ů◹\uD835\uDCCA⋰ũ▵▴⇈ü⦧⇕⫨⫩⊨⦜ϵϰ∅ϕϖ∝↕ϱς⊊︀⫋︀⊋︀⫌︀ϑ⊲⊳в⊢∨⊻≚⋮||\uD835\uDD33⊲⊂⃒⊃⃒\uD835\uDD67∝⊳\uD835\uDCCB⫋︀⊊︀⫌︀⊋︀⦚ŵ⩟∧≙℘\uD835\uDD34\uD835\uDD68℘≀≀\uD835\uDCCC⋂◯⋃▽\uD835\uDD35⟺⟷ξ⟸⟵⟼⋻⨀\uD835\uDD69⨁⨂⟹⟶\uD835\uDCCD⨆⨄△⋁⋀ýяŷы¥\uD835\uDD36ї\uD835\uDD6A\uD835\uDCCEюÿźžзżℨζ\uD835\uDD37ж⇝\uD835\uDD6B\uD835\uDCCF‍‌`];

// node_modules/entities/dist/internal/decode-data-format.js
var META_BIAS = 35;
var HEADER_BIAS = 48;
var HEADER_LENGTH = 6;
var CHOICE_BITS_PER_CHAR = 6;
var BUCKET_HASH_1 = 2654435761;
var BUCKET_HASH_2 = 2246822507;
var PAIR_TABLE_SIZE = 1024;
var CHAR_REMAP = (() => {
  const remap = new Uint8Array(128);
  for (let code = 48;code <= 57; code++)
    remap[code] = code - 47;
  for (let code = 65;code <= 90; code++)
    remap[code] = code - 54;
  for (let code = 97;code <= 122; code++)
    remap[code] = code - 60;
  return remap;
})();
function exactKey(text2, nameStart, length) {
  return text2.charCodeAt(nameStart) << 25 | text2.charCodeAt(nameStart + 1) << 18 | text2.charCodeAt(nameStart + length - 2) << 11 | CHAR_REMAP[text2.charCodeAt(nameStart + length - 1)] << 5 | length;
}
function pairIndex(c0, c12) {
  return (c0 * 3 << 3 ^ c12) & PAIR_TABLE_SIZE - 1;
}
function bucketOne(key, buckets) {
  return (Math.imul(key, BUCKET_HASH_1) >>> 16) * buckets >>> 16;
}
function bucketTwo(key, buckets) {
  return (Math.imul(key, BUCKET_HASH_2) >>> 16) * buckets >>> 16;
}
function initDecodeData(packed) {
  const [data, values] = packed;
  const nameCount = data.charCodeAt(0) - HEADER_BIAS << 6 | data.charCodeAt(1) - HEADER_BIAS;
  const suffixesLength = data.charCodeAt(2) - HEADER_BIAS << 6 | data.charCodeAt(3) - HEADER_BIAS;
  const buckets = data.charCodeAt(4) - HEADER_BIAS << 6 | data.charCodeAt(5) - HEADER_BIAS;
  const metaStart = HEADER_LENGTH + suffixesLength;
  const choicesStart = metaStart + 2 * nameCount;
  const slotCount = 2 * buckets;
  const keys = new Int32Array(slotCount);
  const slotMidOff = new Uint16Array(slotCount);
  const slotValue = new Uint16Array(slotCount);
  const lengthBits = new Uint32Array(PAIR_TABLE_SIZE);
  const middleOffsets = new Map;
  const middles = [];
  let name = "";
  let suffixOffset = HEADER_LENGTH;
  let valueOffset = 0;
  for (let index = 0;index < nameCount; index++) {
    const meta0 = data.charCodeAt(metaStart + 2 * index) - META_BIAS;
    const meta1 = data.charCodeAt(metaStart + 2 * index + 1) - META_BIAS;
    const prefixLength = meta0 & 31;
    const length = prefixLength + (meta1 & 31);
    const valueLength = (meta1 >> 5) + 1;
    name = name.slice(0, prefixLength) + data.slice(suffixOffset, suffixOffset + length - prefixLength);
    suffixOffset += length - prefixLength;
    const key = exactKey(name, 0, length);
    const choice = data.charCodeAt(choicesStart + Math.floor(index / CHOICE_BITS_PER_CHAR)) - HEADER_BIAS & 1 << index % CHOICE_BITS_PER_CHAR;
    let slot = 2 * (choice === 0 ? bucketOne : bucketTwo)(key, buckets);
    if (keys[slot] !== 0)
      slot += 1;
    keys[slot] = key;
    if (length > 4) {
      const middle = name.slice(2, length - 2);
      const existing = middleOffsets.get(middle);
      if (existing === undefined) {
        middleOffsets.set(middle, middles.length);
        slotMidOff[slot] = middles.length;
        for (let middleIndex = 0;middleIndex < middle.length; middleIndex += 2) {
          middles.push(middle.charCodeAt(middleIndex) | middle.charCodeAt(middleIndex + 1) << 16);
        }
      } else {
        slotMidOff[slot] = existing;
      }
    }
    const pair = pairIndex(name.charCodeAt(0), name.charCodeAt(1));
    lengthBits[pair] |= length <= 16 ? 1 << length - 2 : 32768;
    if ((meta0 & 32) !== 0) {
      lengthBits[pair] |= 1 << length - 2 + 16;
    }
    slotValue[slot] = valueOffset << 2 | valueLength - 1 | (meta0 & 32) >> 4;
    valueOffset += valueLength;
  }
  return {
    keys,
    buckets,
    slotMidOff,
    slotValue,
    values,
    lengthBits,
    middles: new Uint32Array(middles)
  };
}

// node_modules/entities/dist/decode.js
var CHAR_NUM = 35;
var CHAR_SEMI = 59;
var CHAR_EQUALS = 61;
var CHAR_ZERO = 48;
var CHAR_LOWER_A = 97;
var CHAR_LOWER_X = 120;
var CHAR_UPPER_A = 65;
var TO_LOWER_BIT = 32;
function isNumber(code) {
  return code - CHAR_ZERO >>> 0 <= 9;
}
function isAlphaNumeric(code) {
  return isNumber(code) || (code | TO_LOWER_BIT) - CHAR_LOWER_A >>> 0 <= 25;
}
function isEntityInAttributeInvalidEnd(code) {
  return code === CHAR_EQUALS || isAlphaNumeric(code);
}
var DecodingMode;
(function(DecodingMode2) {
  DecodingMode2[DecodingMode2["Legacy"] = 0] = "Legacy";
  DecodingMode2[DecodingMode2["Strict"] = 1] = "Strict";
  DecodingMode2[DecodingMode2["Attribute"] = 2] = "Attribute";
})(DecodingMode || (DecodingMode = {}));
var htmlDecode = /* @__PURE__ */ initDecodeData(htmlDecodeData);
var htmlKeys = /* @__PURE__ */ (() => htmlDecode.keys)();
var htmlBuckets = /* @__PURE__ */ (() => htmlDecode.buckets)();
var htmlSlotMidOff = /* @__PURE__ */ (() => htmlDecode.slotMidOff)();
var htmlLengthBits = /* @__PURE__ */ (() => htmlDecode.lengthBits)();
var htmlMiddles = /* @__PURE__ */ (() => htmlDecode.middles)();
var htmlSlotValue = /* @__PURE__ */ (() => htmlDecode.slotValue)();
var htmlValues = /* @__PURE__ */ (() => htmlDecode.values)();
function findSlotHtml(text2, start, length) {
  const c0 = text2.charCodeAt(start);
  const c12 = text2.charCodeAt(start + 1);
  const c2 = text2.charCodeAt(start + length - 2);
  const c3 = text2.charCodeAt(start + length - 1);
  if ((c0 | c12 | c2 | c3) > 127)
    return -1;
  const key = c0 << 25 | c12 << 18 | c2 << 11 | CHAR_REMAP[c3] << 5 | length;
  let slot = 2 * ((Math.imul(key, BUCKET_HASH_1) >>> 16) * htmlBuckets >>> 16);
  for (let attempt = 0;; attempt++) {
    if (htmlKeys[slot] === key && (length <= 4 || isMidMatchHtml(slot, text2, start, length))) {
      return slot;
    }
    if (htmlKeys[slot + 1] === key && (length <= 4 || isMidMatchHtml(slot + 1, text2, start, length))) {
      return slot + 1;
    }
    if (attempt === 1)
      return -1;
    slot = 2 * ((Math.imul(key, BUCKET_HASH_2) >>> 16) * htmlBuckets >>> 16);
  }
}
function isMidMatchHtml(slot, text2, start, length) {
  let wordIndex = htmlSlotMidOff[slot];
  let index = start + 2;
  const end = start + length - 2;
  while (index + 1 < end) {
    if ((text2.charCodeAt(index) | text2.charCodeAt(index + 1) << 16) !== htmlMiddles[wordIndex++])
      return false;
    index += 2;
  }
  return index === end || text2.charCodeAt(index) === (htmlMiddles[wordIndex] & 65535);
}
var numericDigits = /* @__PURE__ */ (() => {
  const digits = new Uint8Array(128).fill(255);
  for (let digit = 0;digit < 10; digit++) {
    digits[CHAR_ZERO + digit] = digit;
  }
  for (let digit = 0;digit < 6; digit++) {
    digits[CHAR_UPPER_A + digit] = digit + 10;
    digits[CHAR_LOWER_A + digit] = digit + 10;
  }
  return digits;
})();
function findLegacySlot(input, start, maxLength) {
  let legacy = htmlLengthBits[pairIndex(input.charCodeAt(start), input.charCodeAt(start + 1))] >>> 16 & 31;
  while (legacy !== 0) {
    const top = 31 - Math.clz32(legacy);
    legacy ^= 1 << top;
    if (top + 2 > maxLength)
      continue;
    const slot = findSlotHtml(input, start, top + 2);
    if (slot >= 0 && (htmlSlotValue[slot] & 2) !== 0) {
      return slot << 3 | top + 2;
    }
  }
  return -1;
}
function findLongClassMatch(input, start, mode) {
  const length = input.slice(start, start + 32).indexOf(";");
  if (length - 2 >>> 0 <= 29) {
    const slot = findSlotHtml(input, start, length);
    if (slot >= 0)
      return slot << 6 | length + 1;
  }
  if (mode !== DecodingMode.Strict) {
    const packed = findLegacySlot(input, start, Math.min(31, input.length - start));
    if (packed >= 0) {
      const length2 = packed & 7;
      if (mode !== DecodingMode.Attribute || start + length2 >= input.length || !isEntityInAttributeInvalidEnd(input.charCodeAt(start + length2)))
        return packed >> 3 << 6 | length2;
    }
  }
  return -1;
}
var STATE_ENTITY_START = 0;
var STATE_NUMERIC_START = 1;
var STATE_NUMERIC_DECIMAL = 2;
var STATE_NUMERIC_HEX = 3;
var STATE_NAMED_ENTITY = 4;

class EntityDecoderBase {
  emitCodePoint;
  errors;
  state = STATE_ENTITY_START;
  consumed = 1;
  result = 0;
  decodeMode = DecodingMode.Strict;
  replaceNumericCodePoint = replaceCodePoint;
  constructor(emitCodePoint, errors) {
    this.emitCodePoint = emitCodePoint;
    this.errors = errors;
  }
  stateNumericStart(input, offset) {
    if (offset >= input.length) {
      return -1;
    }
    if ((input.charCodeAt(offset) | TO_LOWER_BIT) === CHAR_LOWER_X) {
      this.state = STATE_NUMERIC_HEX;
      this.consumed += 1;
      return this.stateNumericHex(input, offset + 1);
    }
    this.state = STATE_NUMERIC_DECIMAL;
    return this.stateNumericDecimal(input, offset);
  }
  stateNumericHex(input, offset) {
    const inputLength = input.length;
    let { result, consumed } = this;
    let index = offset;
    while (index < inputLength) {
      const char = input.charCodeAt(index);
      const digit = numericDigits[char];
      if (digit <= 15) {
        result = result * 16 + digit;
      } else {
        this.result = result;
        this.consumed = consumed;
        return this.emitNumericEntity(char, 3);
      }
      consumed += 1;
      index += 1;
    }
    this.result = result;
    this.consumed = consumed;
    return -1;
  }
  stateNumericDecimal(input, offset) {
    const inputLength = input.length;
    let { result, consumed } = this;
    let index = offset;
    while (index < inputLength) {
      const digit = input.charCodeAt(index) - CHAR_ZERO;
      if (digit >>> 0 > 9) {
        this.result = result;
        this.consumed = consumed;
        return this.emitNumericEntity(digit + CHAR_ZERO, 2);
      }
      result = result * 10 + digit;
      consumed += 1;
      index += 1;
    }
    this.result = result;
    this.consumed = consumed;
    return -1;
  }
  emitNumericEntity(lastCp, expectedLength) {
    if (this.consumed <= expectedLength) {
      this.errors?.absenceOfDigitsInNumericCharacterReference(this.consumed);
      return 0;
    }
    if (lastCp === CHAR_SEMI) {
      this.consumed += 1;
    } else if (this.decodeMode === DecodingMode.Strict) {
      return 0;
    }
    this.emitCodePoint(this.replaceNumericCodePoint(this.result), this.consumed);
    if (this.errors) {
      if (lastCp !== CHAR_SEMI) {
        this.errors.missingSemicolonAfterCharacterReference();
      }
      this.errors.validateNumericCharacterReference(this.result);
    }
    return this.consumed;
  }
  startEntity(decodeMode) {
    this.decodeMode = decodeMode;
    this.state = STATE_ENTITY_START;
    this.result = 0;
    this.consumed = 1;
  }
  write(input, offset) {
    switch (this.state) {
      case STATE_ENTITY_START: {
        if (input.charCodeAt(offset) === CHAR_NUM) {
          this.state = STATE_NUMERIC_START;
          this.consumed += 1;
          return this.stateNumericStart(input, offset + 1);
        }
        this.state = STATE_NAMED_ENTITY;
        return this.stateNamedEntity(input, offset);
      }
      case STATE_NUMERIC_START: {
        return this.stateNumericStart(input, offset);
      }
      case STATE_NUMERIC_DECIMAL: {
        return this.stateNumericDecimal(input, offset);
      }
      case STATE_NUMERIC_HEX: {
        return this.stateNumericHex(input, offset);
      }
      default: {
        return this.stateNamedEntity(input, offset);
      }
    }
  }
  end() {
    switch (this.state) {
      case STATE_NAMED_ENTITY: {
        return this.endNamedEntity();
      }
      case STATE_NUMERIC_DECIMAL: {
        return this.emitNumericEntity(0, 2);
      }
      case STATE_NUMERIC_HEX: {
        return this.emitNumericEntity(0, 3);
      }
      case STATE_NUMERIC_START: {
        this.errors?.absenceOfDigitsInNumericCharacterReference(this.consumed);
        return 0;
      }
      default: {
        return 0;
      }
    }
  }
}

class HtmlEntityDecoder extends EntityDecoderBase {
  runLength = 0;
  nameBuffer = new Uint8Array(32);
  emitSlot(slot) {
    const packed = htmlSlotValue[slot];
    const off = packed >> 2;
    this.emitCodePoint(htmlValues.charCodeAt(off), this.consumed);
    if ((packed & 1) !== 0) {
      this.emitCodePoint(htmlValues.charCodeAt(off + 1), this.consumed);
    }
  }
  startEntity(decodeMode) {
    super.startEntity(decodeMode);
    this.runLength = 0;
  }
  stateNamedEntity(input, offset) {
    const inputLength = input.length;
    if (this.runLength === 0 && offset + 17 <= inputLength) {
      const c0 = input.charCodeAt(offset);
      const pair = pairIndex(c0, input.charCodeAt(offset + 1));
      const bits = htmlLengthBits[pair];
      if ((bits & 32768) !== 0 && offset + 32 <= inputLength) {
        const packed = findLongClassMatch(input, offset, this.decodeMode);
        if (packed >= 0) {
          const length = packed & 63;
          this.consumed = length + 1;
          this.emitSlot(packed >> 6);
          if (input.charCodeAt(offset + length - 1) !== CHAR_SEMI) {
            this.errors?.missingSemicolonAfterCharacterReference();
          }
          return this.consumed;
        }
        return 0;
      }
      let probed = bits & 32767;
      while (probed !== 0) {
        const low = probed & -probed;
        probed ^= low;
        const length = 33 - Math.clz32(low);
        if (input.charCodeAt(offset + length) === CHAR_SEMI) {
          const slot = findSlotHtml(input, offset, length);
          if (slot >= 0) {
            this.consumed = length + 2;
            this.emitSlot(slot);
            return this.consumed;
          }
        }
      }
      if ((bits & 32768) === 0) {
        if (this.decodeMode !== DecodingMode.Strict) {
          const packed = findLegacySlot(input, offset, 31);
          if (packed >= 0) {
            const matchLength = packed & 7;
            const next = input.charCodeAt(offset + matchLength);
            if (this.decodeMode === DecodingMode.Attribute && isEntityInAttributeInvalidEnd(next)) {
              return 0;
            }
            this.consumed = matchLength + 1;
            this.emitSlot(packed >> 3);
            this.errors?.missingSemicolonAfterCharacterReference();
            return this.consumed;
          }
        }
        return 0;
      }
    }
    let index = offset;
    let { runLength } = this;
    let terminator = -1;
    const scanEnd = Math.min(inputLength, offset + 32 - runLength);
    while (index < scanEnd) {
      const char = input.charCodeAt(index);
      if (!isAlphaNumeric(char)) {
        terminator = char;
        break;
      }
      this.nameBuffer[runLength++] = char;
      index++;
    }
    if (terminator < 0 && runLength < 32) {
      this.runLength = runLength;
      return -1;
    }
    if (terminator === CHAR_SEMI && runLength - 2 >>> 0 <= 29) {
      const slot = findBufferedHtmlSlot(this.nameBuffer, runLength);
      if (slot >= 0) {
        this.consumed = runLength + 2;
        this.emitSlot(slot);
        return this.consumed;
      }
    }
    if (this.decodeMode !== DecodingMode.Strict && runLength >= 2) {
      const packed = findBufferedLegacySlot(this.nameBuffer, runLength);
      if (packed >= 0) {
        const length = packed & 7;
        const next = length < runLength ? this.nameBuffer[length] : terminator;
        if (this.decodeMode === DecodingMode.Attribute && isEntityInAttributeInvalidEnd(next))
          return 0;
        this.consumed = length + 1;
        this.emitSlot(packed >> 3);
        this.errors?.missingSemicolonAfterCharacterReference();
        return this.consumed;
      }
    }
    return 0;
  }
  endNamedEntity() {
    if (this.decodeMode === DecodingMode.Strict || this.runLength < 2) {
      return 0;
    }
    const packed = findBufferedLegacySlot(this.nameBuffer, this.runLength);
    if (packed < 0)
      return 0;
    if (this.decodeMode === DecodingMode.Attribute && (packed & 7) < this.runLength) {
      return 0;
    }
    this.consumed = (packed & 7) + 1;
    this.emitSlot(packed >> 3);
    this.errors?.missingSemicolonAfterCharacterReference();
    return this.consumed;
  }
}
function findBufferedHtmlSlot(buffer, length) {
  const key = buffer[0] << 25 | buffer[1] << 18 | buffer[length - 2] << 11 | CHAR_REMAP[buffer[length - 1]] << 5 | length;
  let slot = 2 * ((Math.imul(key, BUCKET_HASH_1) >>> 16) * htmlBuckets >>> 16);
  for (let attempt = 0;; attempt++) {
    if (htmlKeys[slot] === key && (length <= 4 || isBufferedMiddle(slot, buffer, length)))
      return slot;
    if (htmlKeys[slot + 1] === key && (length <= 4 || isBufferedMiddle(slot + 1, buffer, length)))
      return slot + 1;
    if (attempt === 1)
      return -1;
    slot = 2 * ((Math.imul(key, BUCKET_HASH_2) >>> 16) * htmlBuckets >>> 16);
  }
}
function isBufferedMiddle(slot, buffer, length) {
  let wordIndex = htmlSlotMidOff[slot];
  let index = 2;
  const end = length - 2;
  while (index + 1 < end) {
    if ((buffer[index] | buffer[index + 1] << 16) !== htmlMiddles[wordIndex++])
      return false;
    index += 2;
  }
  return index === end || buffer[index] === (htmlMiddles[wordIndex] & 65535);
}
function findBufferedLegacySlot(buffer, length) {
  let legacy = htmlLengthBits[pairIndex(buffer[0], buffer[1])] >>> 16 & 31;
  while (legacy !== 0) {
    const top = 31 - Math.clz32(legacy);
    legacy ^= 1 << top;
    if (top + 2 > length)
      continue;
    const slot = findBufferedHtmlSlot(buffer, top + 2);
    if (slot >= 0 && (htmlSlotValue[slot] & 2) !== 0)
      return slot << 3 | top + 2;
  }
  return -1;
}

// node_modules/parse5/dist/common/html.js
var NS;
(function(NS2) {
  NS2["HTML"] = "http://www.w3.org/1999/xhtml";
  NS2["MATHML"] = "http://www.w3.org/1998/Math/MathML";
  NS2["SVG"] = "http://www.w3.org/2000/svg";
  NS2["XLINK"] = "http://www.w3.org/1999/xlink";
  NS2["XML"] = "http://www.w3.org/XML/1998/namespace";
  NS2["XMLNS"] = "http://www.w3.org/2000/xmlns/";
})(NS || (NS = {}));
var ATTRS;
(function(ATTRS2) {
  ATTRS2["TYPE"] = "type";
  ATTRS2["ACTION"] = "action";
  ATTRS2["ENCODING"] = "encoding";
  ATTRS2["PROMPT"] = "prompt";
  ATTRS2["NAME"] = "name";
  ATTRS2["COLOR"] = "color";
  ATTRS2["FACE"] = "face";
  ATTRS2["SIZE"] = "size";
})(ATTRS || (ATTRS = {}));
var DOCUMENT_MODE;
(function(DOCUMENT_MODE2) {
  DOCUMENT_MODE2["NO_QUIRKS"] = "no-quirks";
  DOCUMENT_MODE2["QUIRKS"] = "quirks";
  DOCUMENT_MODE2["LIMITED_QUIRKS"] = "limited-quirks";
})(DOCUMENT_MODE || (DOCUMENT_MODE = {}));
var TAG_NAMES;
(function(TAG_NAMES2) {
  TAG_NAMES2["A"] = "a";
  TAG_NAMES2["ADDRESS"] = "address";
  TAG_NAMES2["ANNOTATION_XML"] = "annotation-xml";
  TAG_NAMES2["APPLET"] = "applet";
  TAG_NAMES2["AREA"] = "area";
  TAG_NAMES2["ARTICLE"] = "article";
  TAG_NAMES2["ASIDE"] = "aside";
  TAG_NAMES2["B"] = "b";
  TAG_NAMES2["BASE"] = "base";
  TAG_NAMES2["BASEFONT"] = "basefont";
  TAG_NAMES2["BGSOUND"] = "bgsound";
  TAG_NAMES2["BIG"] = "big";
  TAG_NAMES2["BLOCKQUOTE"] = "blockquote";
  TAG_NAMES2["BODY"] = "body";
  TAG_NAMES2["BR"] = "br";
  TAG_NAMES2["BUTTON"] = "button";
  TAG_NAMES2["CAPTION"] = "caption";
  TAG_NAMES2["CENTER"] = "center";
  TAG_NAMES2["CODE"] = "code";
  TAG_NAMES2["COL"] = "col";
  TAG_NAMES2["COLGROUP"] = "colgroup";
  TAG_NAMES2["DD"] = "dd";
  TAG_NAMES2["DESC"] = "desc";
  TAG_NAMES2["DETAILS"] = "details";
  TAG_NAMES2["DIALOG"] = "dialog";
  TAG_NAMES2["DIR"] = "dir";
  TAG_NAMES2["DIV"] = "div";
  TAG_NAMES2["DL"] = "dl";
  TAG_NAMES2["DT"] = "dt";
  TAG_NAMES2["EM"] = "em";
  TAG_NAMES2["EMBED"] = "embed";
  TAG_NAMES2["FIELDSET"] = "fieldset";
  TAG_NAMES2["FIGCAPTION"] = "figcaption";
  TAG_NAMES2["FIGURE"] = "figure";
  TAG_NAMES2["FONT"] = "font";
  TAG_NAMES2["FOOTER"] = "footer";
  TAG_NAMES2["FOREIGN_OBJECT"] = "foreignObject";
  TAG_NAMES2["FORM"] = "form";
  TAG_NAMES2["FRAME"] = "frame";
  TAG_NAMES2["FRAMESET"] = "frameset";
  TAG_NAMES2["H1"] = "h1";
  TAG_NAMES2["H2"] = "h2";
  TAG_NAMES2["H3"] = "h3";
  TAG_NAMES2["H4"] = "h4";
  TAG_NAMES2["H5"] = "h5";
  TAG_NAMES2["H6"] = "h6";
  TAG_NAMES2["HEAD"] = "head";
  TAG_NAMES2["HEADER"] = "header";
  TAG_NAMES2["HGROUP"] = "hgroup";
  TAG_NAMES2["HR"] = "hr";
  TAG_NAMES2["HTML"] = "html";
  TAG_NAMES2["I"] = "i";
  TAG_NAMES2["IMG"] = "img";
  TAG_NAMES2["IMAGE"] = "image";
  TAG_NAMES2["INPUT"] = "input";
  TAG_NAMES2["IFRAME"] = "iframe";
  TAG_NAMES2["KEYGEN"] = "keygen";
  TAG_NAMES2["LABEL"] = "label";
  TAG_NAMES2["LI"] = "li";
  TAG_NAMES2["LINK"] = "link";
  TAG_NAMES2["LISTING"] = "listing";
  TAG_NAMES2["MAIN"] = "main";
  TAG_NAMES2["MALIGNMARK"] = "malignmark";
  TAG_NAMES2["MARQUEE"] = "marquee";
  TAG_NAMES2["MATH"] = "math";
  TAG_NAMES2["MENU"] = "menu";
  TAG_NAMES2["META"] = "meta";
  TAG_NAMES2["MGLYPH"] = "mglyph";
  TAG_NAMES2["MI"] = "mi";
  TAG_NAMES2["MO"] = "mo";
  TAG_NAMES2["MN"] = "mn";
  TAG_NAMES2["MS"] = "ms";
  TAG_NAMES2["MTEXT"] = "mtext";
  TAG_NAMES2["NAV"] = "nav";
  TAG_NAMES2["NOBR"] = "nobr";
  TAG_NAMES2["NOFRAMES"] = "noframes";
  TAG_NAMES2["NOEMBED"] = "noembed";
  TAG_NAMES2["NOSCRIPT"] = "noscript";
  TAG_NAMES2["OBJECT"] = "object";
  TAG_NAMES2["OL"] = "ol";
  TAG_NAMES2["OPTGROUP"] = "optgroup";
  TAG_NAMES2["OPTION"] = "option";
  TAG_NAMES2["P"] = "p";
  TAG_NAMES2["PARAM"] = "param";
  TAG_NAMES2["PLAINTEXT"] = "plaintext";
  TAG_NAMES2["PRE"] = "pre";
  TAG_NAMES2["RB"] = "rb";
  TAG_NAMES2["RP"] = "rp";
  TAG_NAMES2["RT"] = "rt";
  TAG_NAMES2["RTC"] = "rtc";
  TAG_NAMES2["RUBY"] = "ruby";
  TAG_NAMES2["S"] = "s";
  TAG_NAMES2["SCRIPT"] = "script";
  TAG_NAMES2["SEARCH"] = "search";
  TAG_NAMES2["SECTION"] = "section";
  TAG_NAMES2["SELECT"] = "select";
  TAG_NAMES2["SOURCE"] = "source";
  TAG_NAMES2["SMALL"] = "small";
  TAG_NAMES2["SPAN"] = "span";
  TAG_NAMES2["STRIKE"] = "strike";
  TAG_NAMES2["STRONG"] = "strong";
  TAG_NAMES2["STYLE"] = "style";
  TAG_NAMES2["SUB"] = "sub";
  TAG_NAMES2["SUMMARY"] = "summary";
  TAG_NAMES2["SUP"] = "sup";
  TAG_NAMES2["TABLE"] = "table";
  TAG_NAMES2["TBODY"] = "tbody";
  TAG_NAMES2["TEMPLATE"] = "template";
  TAG_NAMES2["TEXTAREA"] = "textarea";
  TAG_NAMES2["TFOOT"] = "tfoot";
  TAG_NAMES2["TD"] = "td";
  TAG_NAMES2["TH"] = "th";
  TAG_NAMES2["THEAD"] = "thead";
  TAG_NAMES2["TITLE"] = "title";
  TAG_NAMES2["TR"] = "tr";
  TAG_NAMES2["TRACK"] = "track";
  TAG_NAMES2["TT"] = "tt";
  TAG_NAMES2["U"] = "u";
  TAG_NAMES2["UL"] = "ul";
  TAG_NAMES2["SVG"] = "svg";
  TAG_NAMES2["VAR"] = "var";
  TAG_NAMES2["WBR"] = "wbr";
  TAG_NAMES2["XMP"] = "xmp";
})(TAG_NAMES || (TAG_NAMES = {}));
var TAG_ID;
(function(TAG_ID2) {
  TAG_ID2[TAG_ID2["UNKNOWN"] = 0] = "UNKNOWN";
  TAG_ID2[TAG_ID2["A"] = 1] = "A";
  TAG_ID2[TAG_ID2["ADDRESS"] = 2] = "ADDRESS";
  TAG_ID2[TAG_ID2["ANNOTATION_XML"] = 3] = "ANNOTATION_XML";
  TAG_ID2[TAG_ID2["APPLET"] = 4] = "APPLET";
  TAG_ID2[TAG_ID2["AREA"] = 5] = "AREA";
  TAG_ID2[TAG_ID2["ARTICLE"] = 6] = "ARTICLE";
  TAG_ID2[TAG_ID2["ASIDE"] = 7] = "ASIDE";
  TAG_ID2[TAG_ID2["B"] = 8] = "B";
  TAG_ID2[TAG_ID2["BASE"] = 9] = "BASE";
  TAG_ID2[TAG_ID2["BASEFONT"] = 10] = "BASEFONT";
  TAG_ID2[TAG_ID2["BGSOUND"] = 11] = "BGSOUND";
  TAG_ID2[TAG_ID2["BIG"] = 12] = "BIG";
  TAG_ID2[TAG_ID2["BLOCKQUOTE"] = 13] = "BLOCKQUOTE";
  TAG_ID2[TAG_ID2["BODY"] = 14] = "BODY";
  TAG_ID2[TAG_ID2["BR"] = 15] = "BR";
  TAG_ID2[TAG_ID2["BUTTON"] = 16] = "BUTTON";
  TAG_ID2[TAG_ID2["CAPTION"] = 17] = "CAPTION";
  TAG_ID2[TAG_ID2["CENTER"] = 18] = "CENTER";
  TAG_ID2[TAG_ID2["CODE"] = 19] = "CODE";
  TAG_ID2[TAG_ID2["COL"] = 20] = "COL";
  TAG_ID2[TAG_ID2["COLGROUP"] = 21] = "COLGROUP";
  TAG_ID2[TAG_ID2["DD"] = 22] = "DD";
  TAG_ID2[TAG_ID2["DESC"] = 23] = "DESC";
  TAG_ID2[TAG_ID2["DETAILS"] = 24] = "DETAILS";
  TAG_ID2[TAG_ID2["DIALOG"] = 25] = "DIALOG";
  TAG_ID2[TAG_ID2["DIR"] = 26] = "DIR";
  TAG_ID2[TAG_ID2["DIV"] = 27] = "DIV";
  TAG_ID2[TAG_ID2["DL"] = 28] = "DL";
  TAG_ID2[TAG_ID2["DT"] = 29] = "DT";
  TAG_ID2[TAG_ID2["EM"] = 30] = "EM";
  TAG_ID2[TAG_ID2["EMBED"] = 31] = "EMBED";
  TAG_ID2[TAG_ID2["FIELDSET"] = 32] = "FIELDSET";
  TAG_ID2[TAG_ID2["FIGCAPTION"] = 33] = "FIGCAPTION";
  TAG_ID2[TAG_ID2["FIGURE"] = 34] = "FIGURE";
  TAG_ID2[TAG_ID2["FONT"] = 35] = "FONT";
  TAG_ID2[TAG_ID2["FOOTER"] = 36] = "FOOTER";
  TAG_ID2[TAG_ID2["FOREIGN_OBJECT"] = 37] = "FOREIGN_OBJECT";
  TAG_ID2[TAG_ID2["FORM"] = 38] = "FORM";
  TAG_ID2[TAG_ID2["FRAME"] = 39] = "FRAME";
  TAG_ID2[TAG_ID2["FRAMESET"] = 40] = "FRAMESET";
  TAG_ID2[TAG_ID2["H1"] = 41] = "H1";
  TAG_ID2[TAG_ID2["H2"] = 42] = "H2";
  TAG_ID2[TAG_ID2["H3"] = 43] = "H3";
  TAG_ID2[TAG_ID2["H4"] = 44] = "H4";
  TAG_ID2[TAG_ID2["H5"] = 45] = "H5";
  TAG_ID2[TAG_ID2["H6"] = 46] = "H6";
  TAG_ID2[TAG_ID2["HEAD"] = 47] = "HEAD";
  TAG_ID2[TAG_ID2["HEADER"] = 48] = "HEADER";
  TAG_ID2[TAG_ID2["HGROUP"] = 49] = "HGROUP";
  TAG_ID2[TAG_ID2["HR"] = 50] = "HR";
  TAG_ID2[TAG_ID2["HTML"] = 51] = "HTML";
  TAG_ID2[TAG_ID2["I"] = 52] = "I";
  TAG_ID2[TAG_ID2["IMG"] = 53] = "IMG";
  TAG_ID2[TAG_ID2["IMAGE"] = 54] = "IMAGE";
  TAG_ID2[TAG_ID2["INPUT"] = 55] = "INPUT";
  TAG_ID2[TAG_ID2["IFRAME"] = 56] = "IFRAME";
  TAG_ID2[TAG_ID2["KEYGEN"] = 57] = "KEYGEN";
  TAG_ID2[TAG_ID2["LABEL"] = 58] = "LABEL";
  TAG_ID2[TAG_ID2["LI"] = 59] = "LI";
  TAG_ID2[TAG_ID2["LINK"] = 60] = "LINK";
  TAG_ID2[TAG_ID2["LISTING"] = 61] = "LISTING";
  TAG_ID2[TAG_ID2["MAIN"] = 62] = "MAIN";
  TAG_ID2[TAG_ID2["MALIGNMARK"] = 63] = "MALIGNMARK";
  TAG_ID2[TAG_ID2["MARQUEE"] = 64] = "MARQUEE";
  TAG_ID2[TAG_ID2["MATH"] = 65] = "MATH";
  TAG_ID2[TAG_ID2["MENU"] = 66] = "MENU";
  TAG_ID2[TAG_ID2["META"] = 67] = "META";
  TAG_ID2[TAG_ID2["MGLYPH"] = 68] = "MGLYPH";
  TAG_ID2[TAG_ID2["MI"] = 69] = "MI";
  TAG_ID2[TAG_ID2["MO"] = 70] = "MO";
  TAG_ID2[TAG_ID2["MN"] = 71] = "MN";
  TAG_ID2[TAG_ID2["MS"] = 72] = "MS";
  TAG_ID2[TAG_ID2["MTEXT"] = 73] = "MTEXT";
  TAG_ID2[TAG_ID2["NAV"] = 74] = "NAV";
  TAG_ID2[TAG_ID2["NOBR"] = 75] = "NOBR";
  TAG_ID2[TAG_ID2["NOFRAMES"] = 76] = "NOFRAMES";
  TAG_ID2[TAG_ID2["NOEMBED"] = 77] = "NOEMBED";
  TAG_ID2[TAG_ID2["NOSCRIPT"] = 78] = "NOSCRIPT";
  TAG_ID2[TAG_ID2["OBJECT"] = 79] = "OBJECT";
  TAG_ID2[TAG_ID2["OL"] = 80] = "OL";
  TAG_ID2[TAG_ID2["OPTGROUP"] = 81] = "OPTGROUP";
  TAG_ID2[TAG_ID2["OPTION"] = 82] = "OPTION";
  TAG_ID2[TAG_ID2["P"] = 83] = "P";
  TAG_ID2[TAG_ID2["PARAM"] = 84] = "PARAM";
  TAG_ID2[TAG_ID2["PLAINTEXT"] = 85] = "PLAINTEXT";
  TAG_ID2[TAG_ID2["PRE"] = 86] = "PRE";
  TAG_ID2[TAG_ID2["RB"] = 87] = "RB";
  TAG_ID2[TAG_ID2["RP"] = 88] = "RP";
  TAG_ID2[TAG_ID2["RT"] = 89] = "RT";
  TAG_ID2[TAG_ID2["RTC"] = 90] = "RTC";
  TAG_ID2[TAG_ID2["RUBY"] = 91] = "RUBY";
  TAG_ID2[TAG_ID2["S"] = 92] = "S";
  TAG_ID2[TAG_ID2["SCRIPT"] = 93] = "SCRIPT";
  TAG_ID2[TAG_ID2["SEARCH"] = 94] = "SEARCH";
  TAG_ID2[TAG_ID2["SECTION"] = 95] = "SECTION";
  TAG_ID2[TAG_ID2["SELECT"] = 96] = "SELECT";
  TAG_ID2[TAG_ID2["SOURCE"] = 97] = "SOURCE";
  TAG_ID2[TAG_ID2["SMALL"] = 98] = "SMALL";
  TAG_ID2[TAG_ID2["SPAN"] = 99] = "SPAN";
  TAG_ID2[TAG_ID2["STRIKE"] = 100] = "STRIKE";
  TAG_ID2[TAG_ID2["STRONG"] = 101] = "STRONG";
  TAG_ID2[TAG_ID2["STYLE"] = 102] = "STYLE";
  TAG_ID2[TAG_ID2["SUB"] = 103] = "SUB";
  TAG_ID2[TAG_ID2["SUMMARY"] = 104] = "SUMMARY";
  TAG_ID2[TAG_ID2["SUP"] = 105] = "SUP";
  TAG_ID2[TAG_ID2["TABLE"] = 106] = "TABLE";
  TAG_ID2[TAG_ID2["TBODY"] = 107] = "TBODY";
  TAG_ID2[TAG_ID2["TEMPLATE"] = 108] = "TEMPLATE";
  TAG_ID2[TAG_ID2["TEXTAREA"] = 109] = "TEXTAREA";
  TAG_ID2[TAG_ID2["TFOOT"] = 110] = "TFOOT";
  TAG_ID2[TAG_ID2["TD"] = 111] = "TD";
  TAG_ID2[TAG_ID2["TH"] = 112] = "TH";
  TAG_ID2[TAG_ID2["THEAD"] = 113] = "THEAD";
  TAG_ID2[TAG_ID2["TITLE"] = 114] = "TITLE";
  TAG_ID2[TAG_ID2["TR"] = 115] = "TR";
  TAG_ID2[TAG_ID2["TRACK"] = 116] = "TRACK";
  TAG_ID2[TAG_ID2["TT"] = 117] = "TT";
  TAG_ID2[TAG_ID2["U"] = 118] = "U";
  TAG_ID2[TAG_ID2["UL"] = 119] = "UL";
  TAG_ID2[TAG_ID2["SVG"] = 120] = "SVG";
  TAG_ID2[TAG_ID2["VAR"] = 121] = "VAR";
  TAG_ID2[TAG_ID2["WBR"] = 122] = "WBR";
  TAG_ID2[TAG_ID2["XMP"] = 123] = "XMP";
})(TAG_ID || (TAG_ID = {}));
var TAG_NAME_TO_ID = new Map([
  [TAG_NAMES.A, TAG_ID.A],
  [TAG_NAMES.ADDRESS, TAG_ID.ADDRESS],
  [TAG_NAMES.ANNOTATION_XML, TAG_ID.ANNOTATION_XML],
  [TAG_NAMES.APPLET, TAG_ID.APPLET],
  [TAG_NAMES.AREA, TAG_ID.AREA],
  [TAG_NAMES.ARTICLE, TAG_ID.ARTICLE],
  [TAG_NAMES.ASIDE, TAG_ID.ASIDE],
  [TAG_NAMES.B, TAG_ID.B],
  [TAG_NAMES.BASE, TAG_ID.BASE],
  [TAG_NAMES.BASEFONT, TAG_ID.BASEFONT],
  [TAG_NAMES.BGSOUND, TAG_ID.BGSOUND],
  [TAG_NAMES.BIG, TAG_ID.BIG],
  [TAG_NAMES.BLOCKQUOTE, TAG_ID.BLOCKQUOTE],
  [TAG_NAMES.BODY, TAG_ID.BODY],
  [TAG_NAMES.BR, TAG_ID.BR],
  [TAG_NAMES.BUTTON, TAG_ID.BUTTON],
  [TAG_NAMES.CAPTION, TAG_ID.CAPTION],
  [TAG_NAMES.CENTER, TAG_ID.CENTER],
  [TAG_NAMES.CODE, TAG_ID.CODE],
  [TAG_NAMES.COL, TAG_ID.COL],
  [TAG_NAMES.COLGROUP, TAG_ID.COLGROUP],
  [TAG_NAMES.DD, TAG_ID.DD],
  [TAG_NAMES.DESC, TAG_ID.DESC],
  [TAG_NAMES.DETAILS, TAG_ID.DETAILS],
  [TAG_NAMES.DIALOG, TAG_ID.DIALOG],
  [TAG_NAMES.DIR, TAG_ID.DIR],
  [TAG_NAMES.DIV, TAG_ID.DIV],
  [TAG_NAMES.DL, TAG_ID.DL],
  [TAG_NAMES.DT, TAG_ID.DT],
  [TAG_NAMES.EM, TAG_ID.EM],
  [TAG_NAMES.EMBED, TAG_ID.EMBED],
  [TAG_NAMES.FIELDSET, TAG_ID.FIELDSET],
  [TAG_NAMES.FIGCAPTION, TAG_ID.FIGCAPTION],
  [TAG_NAMES.FIGURE, TAG_ID.FIGURE],
  [TAG_NAMES.FONT, TAG_ID.FONT],
  [TAG_NAMES.FOOTER, TAG_ID.FOOTER],
  [TAG_NAMES.FOREIGN_OBJECT, TAG_ID.FOREIGN_OBJECT],
  [TAG_NAMES.FORM, TAG_ID.FORM],
  [TAG_NAMES.FRAME, TAG_ID.FRAME],
  [TAG_NAMES.FRAMESET, TAG_ID.FRAMESET],
  [TAG_NAMES.H1, TAG_ID.H1],
  [TAG_NAMES.H2, TAG_ID.H2],
  [TAG_NAMES.H3, TAG_ID.H3],
  [TAG_NAMES.H4, TAG_ID.H4],
  [TAG_NAMES.H5, TAG_ID.H5],
  [TAG_NAMES.H6, TAG_ID.H6],
  [TAG_NAMES.HEAD, TAG_ID.HEAD],
  [TAG_NAMES.HEADER, TAG_ID.HEADER],
  [TAG_NAMES.HGROUP, TAG_ID.HGROUP],
  [TAG_NAMES.HR, TAG_ID.HR],
  [TAG_NAMES.HTML, TAG_ID.HTML],
  [TAG_NAMES.I, TAG_ID.I],
  [TAG_NAMES.IMG, TAG_ID.IMG],
  [TAG_NAMES.IMAGE, TAG_ID.IMAGE],
  [TAG_NAMES.INPUT, TAG_ID.INPUT],
  [TAG_NAMES.IFRAME, TAG_ID.IFRAME],
  [TAG_NAMES.KEYGEN, TAG_ID.KEYGEN],
  [TAG_NAMES.LABEL, TAG_ID.LABEL],
  [TAG_NAMES.LI, TAG_ID.LI],
  [TAG_NAMES.LINK, TAG_ID.LINK],
  [TAG_NAMES.LISTING, TAG_ID.LISTING],
  [TAG_NAMES.MAIN, TAG_ID.MAIN],
  [TAG_NAMES.MALIGNMARK, TAG_ID.MALIGNMARK],
  [TAG_NAMES.MARQUEE, TAG_ID.MARQUEE],
  [TAG_NAMES.MATH, TAG_ID.MATH],
  [TAG_NAMES.MENU, TAG_ID.MENU],
  [TAG_NAMES.META, TAG_ID.META],
  [TAG_NAMES.MGLYPH, TAG_ID.MGLYPH],
  [TAG_NAMES.MI, TAG_ID.MI],
  [TAG_NAMES.MO, TAG_ID.MO],
  [TAG_NAMES.MN, TAG_ID.MN],
  [TAG_NAMES.MS, TAG_ID.MS],
  [TAG_NAMES.MTEXT, TAG_ID.MTEXT],
  [TAG_NAMES.NAV, TAG_ID.NAV],
  [TAG_NAMES.NOBR, TAG_ID.NOBR],
  [TAG_NAMES.NOFRAMES, TAG_ID.NOFRAMES],
  [TAG_NAMES.NOEMBED, TAG_ID.NOEMBED],
  [TAG_NAMES.NOSCRIPT, TAG_ID.NOSCRIPT],
  [TAG_NAMES.OBJECT, TAG_ID.OBJECT],
  [TAG_NAMES.OL, TAG_ID.OL],
  [TAG_NAMES.OPTGROUP, TAG_ID.OPTGROUP],
  [TAG_NAMES.OPTION, TAG_ID.OPTION],
  [TAG_NAMES.P, TAG_ID.P],
  [TAG_NAMES.PARAM, TAG_ID.PARAM],
  [TAG_NAMES.PLAINTEXT, TAG_ID.PLAINTEXT],
  [TAG_NAMES.PRE, TAG_ID.PRE],
  [TAG_NAMES.RB, TAG_ID.RB],
  [TAG_NAMES.RP, TAG_ID.RP],
  [TAG_NAMES.RT, TAG_ID.RT],
  [TAG_NAMES.RTC, TAG_ID.RTC],
  [TAG_NAMES.RUBY, TAG_ID.RUBY],
  [TAG_NAMES.S, TAG_ID.S],
  [TAG_NAMES.SCRIPT, TAG_ID.SCRIPT],
  [TAG_NAMES.SEARCH, TAG_ID.SEARCH],
  [TAG_NAMES.SECTION, TAG_ID.SECTION],
  [TAG_NAMES.SELECT, TAG_ID.SELECT],
  [TAG_NAMES.SOURCE, TAG_ID.SOURCE],
  [TAG_NAMES.SMALL, TAG_ID.SMALL],
  [TAG_NAMES.SPAN, TAG_ID.SPAN],
  [TAG_NAMES.STRIKE, TAG_ID.STRIKE],
  [TAG_NAMES.STRONG, TAG_ID.STRONG],
  [TAG_NAMES.STYLE, TAG_ID.STYLE],
  [TAG_NAMES.SUB, TAG_ID.SUB],
  [TAG_NAMES.SUMMARY, TAG_ID.SUMMARY],
  [TAG_NAMES.SUP, TAG_ID.SUP],
  [TAG_NAMES.TABLE, TAG_ID.TABLE],
  [TAG_NAMES.TBODY, TAG_ID.TBODY],
  [TAG_NAMES.TEMPLATE, TAG_ID.TEMPLATE],
  [TAG_NAMES.TEXTAREA, TAG_ID.TEXTAREA],
  [TAG_NAMES.TFOOT, TAG_ID.TFOOT],
  [TAG_NAMES.TD, TAG_ID.TD],
  [TAG_NAMES.TH, TAG_ID.TH],
  [TAG_NAMES.THEAD, TAG_ID.THEAD],
  [TAG_NAMES.TITLE, TAG_ID.TITLE],
  [TAG_NAMES.TR, TAG_ID.TR],
  [TAG_NAMES.TRACK, TAG_ID.TRACK],
  [TAG_NAMES.TT, TAG_ID.TT],
  [TAG_NAMES.U, TAG_ID.U],
  [TAG_NAMES.UL, TAG_ID.UL],
  [TAG_NAMES.SVG, TAG_ID.SVG],
  [TAG_NAMES.VAR, TAG_ID.VAR],
  [TAG_NAMES.WBR, TAG_ID.WBR],
  [TAG_NAMES.XMP, TAG_ID.XMP]
]);
function getTagID(tagName) {
  var _a;
  return (_a = TAG_NAME_TO_ID.get(tagName)) !== null && _a !== undefined ? _a : TAG_ID.UNKNOWN;
}
var $ = TAG_ID;
var SPECIAL_ELEMENTS = {
  [NS.HTML]: new Set([
    $.ADDRESS,
    $.APPLET,
    $.AREA,
    $.ARTICLE,
    $.ASIDE,
    $.BASE,
    $.BASEFONT,
    $.BGSOUND,
    $.BLOCKQUOTE,
    $.BODY,
    $.BR,
    $.BUTTON,
    $.CAPTION,
    $.CENTER,
    $.COL,
    $.COLGROUP,
    $.DD,
    $.DETAILS,
    $.DIR,
    $.DIV,
    $.DL,
    $.DT,
    $.EMBED,
    $.FIELDSET,
    $.FIGCAPTION,
    $.FIGURE,
    $.FOOTER,
    $.FORM,
    $.FRAME,
    $.FRAMESET,
    $.H1,
    $.H2,
    $.H3,
    $.H4,
    $.H5,
    $.H6,
    $.HEAD,
    $.HEADER,
    $.HGROUP,
    $.HR,
    $.HTML,
    $.IFRAME,
    $.IMG,
    $.INPUT,
    $.LI,
    $.LINK,
    $.LISTING,
    $.MAIN,
    $.MARQUEE,
    $.MENU,
    $.META,
    $.NAV,
    $.NOEMBED,
    $.NOFRAMES,
    $.NOSCRIPT,
    $.OBJECT,
    $.OL,
    $.P,
    $.PARAM,
    $.PLAINTEXT,
    $.PRE,
    $.SCRIPT,
    $.SECTION,
    $.SELECT,
    $.SOURCE,
    $.STYLE,
    $.SUMMARY,
    $.TABLE,
    $.TBODY,
    $.TD,
    $.TEMPLATE,
    $.TEXTAREA,
    $.TFOOT,
    $.TH,
    $.THEAD,
    $.TITLE,
    $.TR,
    $.TRACK,
    $.UL,
    $.WBR,
    $.XMP
  ]),
  [NS.MATHML]: new Set([$.MI, $.MO, $.MN, $.MS, $.MTEXT, $.ANNOTATION_XML]),
  [NS.SVG]: new Set([$.TITLE, $.FOREIGN_OBJECT, $.DESC]),
  [NS.XLINK]: new Set,
  [NS.XML]: new Set,
  [NS.XMLNS]: new Set
};
var NUMBERED_HEADERS = new Set([$.H1, $.H2, $.H3, $.H4, $.H5, $.H6]);
var UNESCAPED_TEXT = new Set([
  TAG_NAMES.STYLE,
  TAG_NAMES.SCRIPT,
  TAG_NAMES.XMP,
  TAG_NAMES.IFRAME,
  TAG_NAMES.NOEMBED,
  TAG_NAMES.NOFRAMES,
  TAG_NAMES.PLAINTEXT
]);

// node_modules/parse5/dist/tokenizer/index.js
var ATTR_NAME_SET_THRESHOLD = 64;
var State;
(function(State2) {
  State2[State2["DATA"] = 0] = "DATA";
  State2[State2["RCDATA"] = 1] = "RCDATA";
  State2[State2["RAWTEXT"] = 2] = "RAWTEXT";
  State2[State2["SCRIPT_DATA"] = 3] = "SCRIPT_DATA";
  State2[State2["PLAINTEXT"] = 4] = "PLAINTEXT";
  State2[State2["TAG_OPEN"] = 5] = "TAG_OPEN";
  State2[State2["END_TAG_OPEN"] = 6] = "END_TAG_OPEN";
  State2[State2["TAG_NAME"] = 7] = "TAG_NAME";
  State2[State2["RCDATA_LESS_THAN_SIGN"] = 8] = "RCDATA_LESS_THAN_SIGN";
  State2[State2["RCDATA_END_TAG_OPEN"] = 9] = "RCDATA_END_TAG_OPEN";
  State2[State2["RCDATA_END_TAG_NAME"] = 10] = "RCDATA_END_TAG_NAME";
  State2[State2["RAWTEXT_LESS_THAN_SIGN"] = 11] = "RAWTEXT_LESS_THAN_SIGN";
  State2[State2["RAWTEXT_END_TAG_OPEN"] = 12] = "RAWTEXT_END_TAG_OPEN";
  State2[State2["RAWTEXT_END_TAG_NAME"] = 13] = "RAWTEXT_END_TAG_NAME";
  State2[State2["SCRIPT_DATA_LESS_THAN_SIGN"] = 14] = "SCRIPT_DATA_LESS_THAN_SIGN";
  State2[State2["SCRIPT_DATA_END_TAG_OPEN"] = 15] = "SCRIPT_DATA_END_TAG_OPEN";
  State2[State2["SCRIPT_DATA_END_TAG_NAME"] = 16] = "SCRIPT_DATA_END_TAG_NAME";
  State2[State2["SCRIPT_DATA_ESCAPE_START"] = 17] = "SCRIPT_DATA_ESCAPE_START";
  State2[State2["SCRIPT_DATA_ESCAPE_START_DASH"] = 18] = "SCRIPT_DATA_ESCAPE_START_DASH";
  State2[State2["SCRIPT_DATA_ESCAPED"] = 19] = "SCRIPT_DATA_ESCAPED";
  State2[State2["SCRIPT_DATA_ESCAPED_DASH"] = 20] = "SCRIPT_DATA_ESCAPED_DASH";
  State2[State2["SCRIPT_DATA_ESCAPED_DASH_DASH"] = 21] = "SCRIPT_DATA_ESCAPED_DASH_DASH";
  State2[State2["SCRIPT_DATA_ESCAPED_LESS_THAN_SIGN"] = 22] = "SCRIPT_DATA_ESCAPED_LESS_THAN_SIGN";
  State2[State2["SCRIPT_DATA_ESCAPED_END_TAG_OPEN"] = 23] = "SCRIPT_DATA_ESCAPED_END_TAG_OPEN";
  State2[State2["SCRIPT_DATA_ESCAPED_END_TAG_NAME"] = 24] = "SCRIPT_DATA_ESCAPED_END_TAG_NAME";
  State2[State2["SCRIPT_DATA_DOUBLE_ESCAPE_START"] = 25] = "SCRIPT_DATA_DOUBLE_ESCAPE_START";
  State2[State2["SCRIPT_DATA_DOUBLE_ESCAPED"] = 26] = "SCRIPT_DATA_DOUBLE_ESCAPED";
  State2[State2["SCRIPT_DATA_DOUBLE_ESCAPED_DASH"] = 27] = "SCRIPT_DATA_DOUBLE_ESCAPED_DASH";
  State2[State2["SCRIPT_DATA_DOUBLE_ESCAPED_DASH_DASH"] = 28] = "SCRIPT_DATA_DOUBLE_ESCAPED_DASH_DASH";
  State2[State2["SCRIPT_DATA_DOUBLE_ESCAPED_LESS_THAN_SIGN"] = 29] = "SCRIPT_DATA_DOUBLE_ESCAPED_LESS_THAN_SIGN";
  State2[State2["SCRIPT_DATA_DOUBLE_ESCAPE_END"] = 30] = "SCRIPT_DATA_DOUBLE_ESCAPE_END";
  State2[State2["BEFORE_ATTRIBUTE_NAME"] = 31] = "BEFORE_ATTRIBUTE_NAME";
  State2[State2["ATTRIBUTE_NAME"] = 32] = "ATTRIBUTE_NAME";
  State2[State2["AFTER_ATTRIBUTE_NAME"] = 33] = "AFTER_ATTRIBUTE_NAME";
  State2[State2["BEFORE_ATTRIBUTE_VALUE"] = 34] = "BEFORE_ATTRIBUTE_VALUE";
  State2[State2["ATTRIBUTE_VALUE_DOUBLE_QUOTED"] = 35] = "ATTRIBUTE_VALUE_DOUBLE_QUOTED";
  State2[State2["ATTRIBUTE_VALUE_SINGLE_QUOTED"] = 36] = "ATTRIBUTE_VALUE_SINGLE_QUOTED";
  State2[State2["ATTRIBUTE_VALUE_UNQUOTED"] = 37] = "ATTRIBUTE_VALUE_UNQUOTED";
  State2[State2["AFTER_ATTRIBUTE_VALUE_QUOTED"] = 38] = "AFTER_ATTRIBUTE_VALUE_QUOTED";
  State2[State2["SELF_CLOSING_START_TAG"] = 39] = "SELF_CLOSING_START_TAG";
  State2[State2["BOGUS_COMMENT"] = 40] = "BOGUS_COMMENT";
  State2[State2["MARKUP_DECLARATION_OPEN"] = 41] = "MARKUP_DECLARATION_OPEN";
  State2[State2["COMMENT_START"] = 42] = "COMMENT_START";
  State2[State2["COMMENT_START_DASH"] = 43] = "COMMENT_START_DASH";
  State2[State2["COMMENT"] = 44] = "COMMENT";
  State2[State2["COMMENT_LESS_THAN_SIGN"] = 45] = "COMMENT_LESS_THAN_SIGN";
  State2[State2["COMMENT_LESS_THAN_SIGN_BANG"] = 46] = "COMMENT_LESS_THAN_SIGN_BANG";
  State2[State2["COMMENT_LESS_THAN_SIGN_BANG_DASH"] = 47] = "COMMENT_LESS_THAN_SIGN_BANG_DASH";
  State2[State2["COMMENT_LESS_THAN_SIGN_BANG_DASH_DASH"] = 48] = "COMMENT_LESS_THAN_SIGN_BANG_DASH_DASH";
  State2[State2["COMMENT_END_DASH"] = 49] = "COMMENT_END_DASH";
  State2[State2["COMMENT_END"] = 50] = "COMMENT_END";
  State2[State2["COMMENT_END_BANG"] = 51] = "COMMENT_END_BANG";
  State2[State2["DOCTYPE"] = 52] = "DOCTYPE";
  State2[State2["BEFORE_DOCTYPE_NAME"] = 53] = "BEFORE_DOCTYPE_NAME";
  State2[State2["DOCTYPE_NAME"] = 54] = "DOCTYPE_NAME";
  State2[State2["AFTER_DOCTYPE_NAME"] = 55] = "AFTER_DOCTYPE_NAME";
  State2[State2["AFTER_DOCTYPE_PUBLIC_KEYWORD"] = 56] = "AFTER_DOCTYPE_PUBLIC_KEYWORD";
  State2[State2["BEFORE_DOCTYPE_PUBLIC_IDENTIFIER"] = 57] = "BEFORE_DOCTYPE_PUBLIC_IDENTIFIER";
  State2[State2["DOCTYPE_PUBLIC_IDENTIFIER_DOUBLE_QUOTED"] = 58] = "DOCTYPE_PUBLIC_IDENTIFIER_DOUBLE_QUOTED";
  State2[State2["DOCTYPE_PUBLIC_IDENTIFIER_SINGLE_QUOTED"] = 59] = "DOCTYPE_PUBLIC_IDENTIFIER_SINGLE_QUOTED";
  State2[State2["AFTER_DOCTYPE_PUBLIC_IDENTIFIER"] = 60] = "AFTER_DOCTYPE_PUBLIC_IDENTIFIER";
  State2[State2["BETWEEN_DOCTYPE_PUBLIC_AND_SYSTEM_IDENTIFIERS"] = 61] = "BETWEEN_DOCTYPE_PUBLIC_AND_SYSTEM_IDENTIFIERS";
  State2[State2["AFTER_DOCTYPE_SYSTEM_KEYWORD"] = 62] = "AFTER_DOCTYPE_SYSTEM_KEYWORD";
  State2[State2["BEFORE_DOCTYPE_SYSTEM_IDENTIFIER"] = 63] = "BEFORE_DOCTYPE_SYSTEM_IDENTIFIER";
  State2[State2["DOCTYPE_SYSTEM_IDENTIFIER_DOUBLE_QUOTED"] = 64] = "DOCTYPE_SYSTEM_IDENTIFIER_DOUBLE_QUOTED";
  State2[State2["DOCTYPE_SYSTEM_IDENTIFIER_SINGLE_QUOTED"] = 65] = "DOCTYPE_SYSTEM_IDENTIFIER_SINGLE_QUOTED";
  State2[State2["AFTER_DOCTYPE_SYSTEM_IDENTIFIER"] = 66] = "AFTER_DOCTYPE_SYSTEM_IDENTIFIER";
  State2[State2["BOGUS_DOCTYPE"] = 67] = "BOGUS_DOCTYPE";
  State2[State2["CDATA_SECTION"] = 68] = "CDATA_SECTION";
  State2[State2["CDATA_SECTION_BRACKET"] = 69] = "CDATA_SECTION_BRACKET";
  State2[State2["CDATA_SECTION_END"] = 70] = "CDATA_SECTION_END";
  State2[State2["CHARACTER_REFERENCE"] = 71] = "CHARACTER_REFERENCE";
  State2[State2["AMBIGUOUS_AMPERSAND"] = 72] = "AMBIGUOUS_AMPERSAND";
})(State || (State = {}));
var TokenizerMode = {
  DATA: State.DATA,
  RCDATA: State.RCDATA,
  RAWTEXT: State.RAWTEXT,
  SCRIPT_DATA: State.SCRIPT_DATA,
  PLAINTEXT: State.PLAINTEXT,
  CDATA_SECTION: State.CDATA_SECTION
};
function isAsciiDigit(cp) {
  return cp >= CODE_POINTS.DIGIT_0 && cp <= CODE_POINTS.DIGIT_9;
}
function isAsciiUpper(cp) {
  return cp >= CODE_POINTS.LATIN_CAPITAL_A && cp <= CODE_POINTS.LATIN_CAPITAL_Z;
}
function isAsciiLower(cp) {
  return cp >= CODE_POINTS.LATIN_SMALL_A && cp <= CODE_POINTS.LATIN_SMALL_Z;
}
function isAsciiLetter(cp) {
  return isAsciiLower(cp) || isAsciiUpper(cp);
}
function isAsciiAlphaNumeric(cp) {
  return isAsciiLetter(cp) || isAsciiDigit(cp);
}
function toAsciiLower(cp) {
  return cp + 32;
}
function isWhitespace(cp) {
  return cp === CODE_POINTS.SPACE || cp === CODE_POINTS.LINE_FEED || cp === CODE_POINTS.TABULATION || cp === CODE_POINTS.FORM_FEED || cp === CODE_POINTS.CARRIAGE_RETURN;
}
function isScriptDataDoubleEscapeSequenceEnd(cp) {
  return isWhitespace(cp) || cp === CODE_POINTS.SOLIDUS || cp === CODE_POINTS.GREATER_THAN_SIGN;
}
function getErrorForNumericCharacterReference(code) {
  if (code === CODE_POINTS.NULL) {
    return ERR.nullCharacterReference;
  } else if (code > 1114111) {
    return ERR.characterReferenceOutsideUnicodeRange;
  } else if (isSurrogate(code)) {
    return ERR.surrogateCharacterReference;
  } else if (isUndefinedCodePoint(code)) {
    return ERR.noncharacterCharacterReference;
  } else if (isControlCodePoint(code) || code === CODE_POINTS.CARRIAGE_RETURN) {
    return ERR.controlCharacterReference;
  }
  return null;
}

class Tokenizer {
  constructor(options, handler) {
    this.options = options;
    this.handler = handler;
    this.paused = false;
    this.inLoop = false;
    this.inForeignNode = false;
    this.lastStartTagName = "";
    this.active = false;
    this.state = State.DATA;
    this.returnState = State.DATA;
    this.entityStartPos = 0;
    this.consumedAfterSnapshot = -1;
    this.currentCharacterToken = null;
    this.currentToken = null;
    this.currentAttr = { name: "", value: "" };
    this.currentAttrLocation = null;
    this.currentAttrNames = null;
    this.runStart = 0;
    this.runEnd = 0;
    this.preprocessor = new Preprocessor(handler);
    this.currentLocation = this.getCurrentLocation(-1);
    this.entityDecoder = new HtmlEntityDecoder((cp, consumed) => {
      this.preprocessor.pos = this.entityStartPos + consumed - 1;
      if (!this._isCharacterReferenceInAttribute()) {
        this._ensureCharacterToken(isWhitespace(cp) ? TokenType.WHITESPACE_CHARACTER : cp === CODE_POINTS.NULL ? TokenType.NULL_CHARACTER : TokenType.CHARACTER);
      }
      this._extendRunWith(String.fromCodePoint(cp), 0);
      this.entityStartPos = this.preprocessor.pos - consumed + 1;
    }, handler.onParseError ? {
      missingSemicolonAfterCharacterReference: () => {
        this._err(ERR.missingSemicolonAfterCharacterReference, 1);
      },
      absenceOfDigitsInNumericCharacterReference: (consumed) => {
        this._err(ERR.absenceOfDigitsInNumericCharacterReference, this.entityStartPos - this.preprocessor.pos + consumed);
      },
      validateNumericCharacterReference: (code) => {
        const error = getErrorForNumericCharacterReference(code);
        if (error)
          this._err(error, 1);
      }
    } : undefined);
  }
  _err(code, cpOffset = 0) {
    var _a, _b;
    (_b = (_a = this.handler).onParseError) === null || _b === undefined || _b.call(_a, this.preprocessor.getError(code, cpOffset));
  }
  getCurrentLocation(offset) {
    if (!this.options.sourceCodeLocationInfo) {
      return null;
    }
    return {
      startLine: this.preprocessor.line,
      startCol: this.preprocessor.col - offset,
      startOffset: this.preprocessor.offset - offset,
      endLine: -1,
      endCol: -1,
      endOffset: -1
    };
  }
  _runParsingLoop() {
    if (this.inLoop)
      return;
    this.inLoop = true;
    while (this.active && !this.paused) {
      this.consumedAfterSnapshot = 0;
      const cp = this._consume();
      if (!this._ensureHibernation()) {
        this._callState(cp);
      }
    }
    this.inLoop = false;
  }
  flushCharacters() {
    var _a;
    if (this.inLoop) {
      throw new Error("Cannot flush characters from a tokenizer callback");
    }
    const location = (_a = this.currentCharacterToken) === null || _a === undefined ? undefined : _a.location;
    let nextLocation = null;
    if (location) {
      nextLocation = this.getCharacterTokenEndLocation(location);
      this.currentLocation = nextLocation;
    }
    this.inLoop = true;
    try {
      this._emitCurrentCharacterToken(nextLocation);
    } finally {
      this.inLoop = false;
    }
    this._runParsingLoop();
  }
  getCharacterTokenEndLocation(location) {
    const endOffset = this.getCharacterTokenEndOffset();
    const html = this.preprocessor.html.slice(location.startOffset - this.preprocessor.droppedBufferSize, endOffset - this.preprocessor.droppedBufferSize);
    let line = location.startLine;
    let lastLineBreak = -1;
    for (let i = html.indexOf(`
`);i !== -1; i = html.indexOf(`
`, i + 1)) {
      line++;
      lastLineBreak = i;
    }
    for (let i = html.indexOf("\r");i !== -1; i = html.indexOf("\r", i + 1)) {
      if (html.charCodeAt(i + 1) !== CODE_POINTS.LINE_FEED) {
        line++;
        lastLineBreak = Math.max(lastLineBreak, i);
      }
    }
    return {
      startLine: line,
      startCol: lastLineBreak === -1 ? location.startCol + html.length : html.length - lastLineBreak,
      startOffset: endOffset,
      endLine: -1,
      endCol: -1,
      endOffset: -1
    };
  }
  getCharacterTokenEndOffset() {
    var _a;
    const end = this.preprocessor.droppedBufferSize + this.preprocessor.pos + 1;
    const tokenLocation = (_a = this.currentToken) === null || _a === undefined ? undefined : _a.location;
    switch (this.state) {
      case State.TAG_OPEN:
      case State.RCDATA_LESS_THAN_SIGN:
      case State.RAWTEXT_LESS_THAN_SIGN:
      case State.SCRIPT_DATA_LESS_THAN_SIGN:
      case State.SCRIPT_DATA_ESCAPED_LESS_THAN_SIGN:
      case State.CDATA_SECTION_BRACKET: {
        return end - 1;
      }
      case State.END_TAG_OPEN:
      case State.MARKUP_DECLARATION_OPEN:
      case State.RCDATA_END_TAG_OPEN:
      case State.RCDATA_END_TAG_NAME:
      case State.RAWTEXT_END_TAG_OPEN:
      case State.RAWTEXT_END_TAG_NAME:
      case State.SCRIPT_DATA_END_TAG_OPEN:
      case State.SCRIPT_DATA_END_TAG_NAME:
      case State.SCRIPT_DATA_ESCAPED_END_TAG_OPEN:
      case State.SCRIPT_DATA_ESCAPED_END_TAG_NAME:
      case State.CDATA_SECTION_END: {
        return end - 2;
      }
      case State.CHARACTER_REFERENCE: {
        return this._isCharacterReferenceInAttribute() && tokenLocation ? tokenLocation.startOffset : this.preprocessor.droppedBufferSize + this.entityStartPos;
      }
      case State.DOCTYPE:
      case State.BEFORE_DOCTYPE_NAME: {
        return this.currentLocation.startOffset;
      }
      default: {
        if (tokenLocation && (this.state === State.TAG_NAME || this.state >= State.BEFORE_ATTRIBUTE_NAME && this.state <= State.BOGUS_COMMENT || this.state >= State.COMMENT_START && this.state <= State.BOGUS_DOCTYPE)) {
          return tokenLocation.startOffset;
        }
        return end;
      }
    }
  }
  pause() {
    this.paused = true;
  }
  resume(writeCallback) {
    if (!this.paused) {
      throw new Error("Parser was already resumed");
    }
    this.paused = false;
    if (this.inLoop)
      return;
    this._runParsingLoop();
    if (!this.paused) {
      writeCallback === null || writeCallback === undefined || writeCallback();
    }
  }
  write(chunk, isLastChunk, writeCallback) {
    this.active = true;
    this.preprocessor.write(chunk, isLastChunk);
    this._runParsingLoop();
    if (!this.paused) {
      writeCallback === null || writeCallback === undefined || writeCallback();
    }
  }
  insertHtmlAtCurrentPos(chunk) {
    this.active = true;
    this.preprocessor.insertHtmlAtCurrentPos(chunk);
    this._runParsingLoop();
  }
  flushCurrentCharacterToken() {
    if (this.paused || this.active || !this.currentCharacterToken || this.currentToken || this.state === State.DOCTYPE || this.state === State.BEFORE_DOCTYPE_NAME || !this.preprocessor.willDropParsedChunk()) {
      return;
    }
    const pending = this.preprocessor.droppedBufferSize + this.preprocessor.pos + 1 - this.getCharacterTokenEndOffset();
    this.preprocessor.advance();
    this.currentLocation = this.getCurrentLocation(pending);
    this.preprocessor.retreat(1);
    this._emitCurrentCharacterToken(this.currentLocation);
    this._createCharacterToken(TokenType.CHARACTER);
    this.preprocessor.dropParsedChunk(Math.max(pending - 1, 0));
    this.entityStartPos = this.preprocessor.pos + 1 - pending;
  }
  _ensureHibernation() {
    if (this.preprocessor.endOfChunkHit) {
      this.preprocessor.retreat(this.consumedAfterSnapshot);
      this.consumedAfterSnapshot = 0;
      this.active = false;
      return true;
    }
    return false;
  }
  _consume() {
    this.consumedAfterSnapshot++;
    return this.preprocessor.advance();
  }
  _advanceBy(count) {
    this.consumedAfterSnapshot += count;
    for (let i = 0;i < count; i++) {
      this.preprocessor.advance();
    }
  }
  _consumeSequenceIfMatch(pattern, caseSensitive) {
    if (this.preprocessor.startsWith(pattern, caseSensitive)) {
      this._advanceBy(pattern.length - 1);
      return true;
    }
    return false;
  }
  _createStartTagToken() {
    this._flushRun("");
    this.currentToken = {
      type: TokenType.START_TAG,
      tagName: "",
      tagID: TAG_ID.UNKNOWN,
      selfClosing: false,
      ackSelfClosing: false,
      attrs: [],
      location: this.getCurrentLocation(1)
    };
  }
  _createEndTagToken() {
    this._flushRun("");
    this.currentToken = {
      type: TokenType.END_TAG,
      tagName: "",
      tagID: TAG_ID.UNKNOWN,
      selfClosing: false,
      ackSelfClosing: false,
      attrs: [],
      location: this.getCurrentLocation(2)
    };
  }
  _createCommentToken(offset) {
    this._flushRun("");
    this.currentToken = {
      type: TokenType.COMMENT,
      data: "",
      location: this.getCurrentLocation(offset)
    };
  }
  _createDoctypeToken(initialName) {
    this._flushRun("");
    this.currentToken = {
      type: TokenType.DOCTYPE,
      name: initialName,
      forceQuirks: false,
      publicId: null,
      systemId: null,
      location: this.currentLocation
    };
  }
  _createCharacterToken(type) {
    if (this.currentLocation) {
      const start = this.currentLocation.startOffset - this.preprocessor.droppedBufferSize;
      if (this.preprocessor.html[start] === `
` && this.preprocessor.html[start - 1] === "\r") {
        this.currentLocation.startOffset++;
      }
    }
    this.currentCharacterToken = {
      type,
      chars: "",
      location: this.currentLocation
    };
  }
  _createAttr(attrNameFirstCh) {
    this._flushRun("");
    this.currentAttr = {
      name: attrNameFirstCh,
      value: ""
    };
    this.currentAttrLocation = this.getCurrentLocation(0);
  }
  _leaveAttrName() {
    var _a;
    var _b;
    const token = this.currentToken;
    const { name } = this.currentAttr;
    const names = this.currentAttrNames;
    let duplicate;
    if (names === null) {
      duplicate = getTokenAttr(token, name) !== null;
      if (!duplicate && token.attrs.length === ATTR_NAME_SET_THRESHOLD) {
        this.currentAttrNames = new Set(token.attrs.map((attr2) => attr2.name)).add(name);
      }
    } else {
      duplicate = names.has(name);
      if (!duplicate)
        names.add(name);
    }
    if (duplicate) {
      this._err(ERR.duplicateAttribute);
    } else {
      token.attrs.push(this.currentAttr);
      if (token.location && this.currentAttrLocation) {
        const attrLocations = (_a = (_b = token.location).attrs) !== null && _a !== undefined ? _a : _b.attrs = Object.create(null);
        attrLocations[this.currentAttr.name] = this.currentAttrLocation;
        this._leaveAttrValue();
      }
    }
  }
  _leaveAttrValue() {
    if (this.currentAttrLocation) {
      this.currentAttrLocation.endLine = this.preprocessor.line;
      this.currentAttrLocation.endCol = this.preprocessor.col;
      this.currentAttrLocation.endOffset = this.preprocessor.offset;
    }
  }
  _flushRun(text2) {
    if (this.runEnd === this.runStart && text2.length === 0) {
      return;
    }
    const slice = this.preprocessor.html.slice(this.runStart, this.runEnd);
    const run = (slice.length < 13 ? slice : ` ${slice}`.slice(1)) + text2;
    const token = this.currentToken;
    this.runStart = this.runEnd;
    if (token === null) {
      this.currentCharacterToken.chars += run;
    } else if (token.type === TokenType.COMMENT) {
      token.data += run;
    } else {
      this.currentAttr.value += run;
    }
  }
  _extendRun(cp) {
    const { preprocessor } = this;
    if (cp === CODE_POINTS.LINE_FEED && preprocessor.html.charCodeAt(preprocessor.pos) !== CODE_POINTS.LINE_FEED) {
      this._flushRun(`
`);
      this.runStart = preprocessor.pos + 1;
    } else {
      const start = preprocessor.pos - Number(cp > 65535);
      if (start !== this.runEnd) {
        this._flushRun("");
        this.runStart = start;
      }
    }
    this.runEnd = preprocessor.pos + 1;
  }
  _extendRunWith(text2, cpOffset) {
    const { preprocessor } = this;
    const start = preprocessor.codePointStart + 1 + cpOffset - text2.length;
    if (start >= 0 && preprocessor.html.startsWith(text2, start)) {
      if (start !== this.runEnd) {
        this._flushRun("");
        this.runStart = start;
      }
    } else {
      this._flushRun(text2);
      this.runStart = start + text2.length;
    }
    this.runEnd = start + text2.length;
  }
  prepareToken(ct) {
    this._emitCurrentCharacterToken(ct.location);
    this.currentToken = null;
    if (ct.location) {
      ct.location.endLine = this.preprocessor.line;
      ct.location.endCol = this.preprocessor.col + 1;
      ct.location.endOffset = this.preprocessor.offset + 1;
    }
    this.currentLocation = this.getCurrentLocation(-1);
  }
  emitCurrentTagToken() {
    const ct = this.currentToken;
    this.currentAttrNames = null;
    this.prepareToken(ct);
    ct.tagID = getTagID(ct.tagName);
    if (ct.type === TokenType.START_TAG) {
      this.lastStartTagName = ct.tagName;
      this.handler.onStartTag(ct);
    } else {
      if (ct.attrs.length > 0) {
        this._err(ERR.endTagWithAttributes);
      }
      if (ct.selfClosing) {
        this._err(ERR.endTagWithTrailingSolidus);
      }
      this.handler.onEndTag(ct);
    }
    this.preprocessor.dropParsedChunk();
  }
  emitCurrentComment(ct) {
    this.prepareToken(ct);
    this.handler.onComment(ct);
    this.preprocessor.dropParsedChunk();
  }
  emitCurrentDoctype(ct) {
    this.prepareToken(ct);
    this.handler.onDoctype(ct);
    this.preprocessor.dropParsedChunk();
  }
  _emitCurrentCharacterToken(nextLocation) {
    this._flushRun("");
    if (this.currentCharacterToken) {
      if (nextLocation && this.currentCharacterToken.location) {
        this.currentCharacterToken.location.endLine = nextLocation.startLine;
        this.currentCharacterToken.location.endCol = nextLocation.startCol;
        this.currentCharacterToken.location.endOffset = nextLocation.startOffset;
      }
      switch (this.currentCharacterToken.type) {
        case TokenType.CHARACTER: {
          this.handler.onCharacter(this.currentCharacterToken);
          break;
        }
        case TokenType.NULL_CHARACTER: {
          this.handler.onNullCharacter(this.currentCharacterToken);
          break;
        }
        case TokenType.WHITESPACE_CHARACTER: {
          this.handler.onWhitespaceCharacter(this.currentCharacterToken);
          break;
        }
      }
      this.currentCharacterToken = null;
    }
  }
  _emitEOFToken() {
    var _a, _b;
    const location = this.getCurrentLocation(0);
    if (location) {
      location.endLine = location.startLine;
      location.endCol = location.startCol;
      location.endOffset = location.startOffset;
    }
    this._emitCurrentCharacterToken((_b = (_a = this.currentToken) === null || _a === undefined ? undefined : _a.location) !== null && _b !== undefined ? _b : location);
    this.handler.onEof({ type: TokenType.EOF, location });
    this.active = false;
  }
  _ensureCharacterToken(type) {
    if (this.currentCharacterToken) {
      if (this.currentCharacterToken.type === type) {
        return;
      }
      this.currentLocation = this.getCurrentLocation(0);
      this._emitCurrentCharacterToken(this.currentLocation);
      this.preprocessor.dropParsedChunk();
    }
    this._createCharacterToken(type);
  }
  _emitCodePoint(cp) {
    const type = isWhitespace(cp) ? TokenType.WHITESPACE_CHARACTER : cp === CODE_POINTS.NULL ? TokenType.NULL_CHARACTER : TokenType.CHARACTER;
    const token = this.currentCharacterToken;
    if (token === null || token.type !== type) {
      this._ensureCharacterToken(type);
    }
    this._extendRun(cp);
  }
  _emitChars(ch, cpOffset = 0) {
    if (this.options.sourceCodeLocationInfo && cpOffset !== 0 && this.currentCharacterToken && this.currentCharacterToken.type !== TokenType.CHARACTER) {
      this.currentLocation = this.getCurrentLocation(ch.length - 1 - cpOffset);
      this._emitCurrentCharacterToken(this.currentLocation);
      this._createCharacterToken(TokenType.CHARACTER);
    } else {
      this._ensureCharacterToken(TokenType.CHARACTER);
    }
    this._extendRunWith(ch, cpOffset);
  }
  _startCharacterReference() {
    this.returnState = this.state;
    this.state = State.CHARACTER_REFERENCE;
    this.entityStartPos = this.preprocessor.pos;
    this.entityDecoder.startEntity(this._isCharacterReferenceInAttribute() ? DecodingMode.Attribute : DecodingMode.Legacy);
  }
  _isCharacterReferenceInAttribute() {
    return this.returnState === State.ATTRIBUTE_VALUE_DOUBLE_QUOTED || this.returnState === State.ATTRIBUTE_VALUE_SINGLE_QUOTED || this.returnState === State.ATTRIBUTE_VALUE_UNQUOTED;
  }
  _flushCodePointConsumedAsCharacterReference(cp) {
    if (this._isCharacterReferenceInAttribute()) {
      this._extendRun(cp);
    } else {
      this._emitCodePoint(cp);
    }
  }
  _callState(cp) {
    switch (this.state) {
      case State.DATA: {
        this._stateData(cp);
        break;
      }
      case State.RCDATA: {
        this._stateRcdata(cp);
        break;
      }
      case State.RAWTEXT: {
        this._stateRawtext(cp);
        break;
      }
      case State.SCRIPT_DATA: {
        this._stateScriptData(cp);
        break;
      }
      case State.PLAINTEXT: {
        this._statePlaintext(cp);
        break;
      }
      case State.TAG_OPEN: {
        this._stateTagOpen(cp);
        break;
      }
      case State.END_TAG_OPEN: {
        this._stateEndTagOpen(cp);
        break;
      }
      case State.TAG_NAME: {
        this._stateTagName(cp);
        break;
      }
      case State.RCDATA_LESS_THAN_SIGN: {
        this._stateRcdataLessThanSign(cp);
        break;
      }
      case State.RCDATA_END_TAG_OPEN: {
        this._stateRcdataEndTagOpen(cp);
        break;
      }
      case State.RCDATA_END_TAG_NAME: {
        this._stateRcdataEndTagName(cp);
        break;
      }
      case State.RAWTEXT_LESS_THAN_SIGN: {
        this._stateRawtextLessThanSign(cp);
        break;
      }
      case State.RAWTEXT_END_TAG_OPEN: {
        this._stateRawtextEndTagOpen(cp);
        break;
      }
      case State.RAWTEXT_END_TAG_NAME: {
        this._stateRawtextEndTagName(cp);
        break;
      }
      case State.SCRIPT_DATA_LESS_THAN_SIGN: {
        this._stateScriptDataLessThanSign(cp);
        break;
      }
      case State.SCRIPT_DATA_END_TAG_OPEN: {
        this._stateScriptDataEndTagOpen(cp);
        break;
      }
      case State.SCRIPT_DATA_END_TAG_NAME: {
        this._stateScriptDataEndTagName(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPE_START: {
        this._stateScriptDataEscapeStart(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPE_START_DASH: {
        this._stateScriptDataEscapeStartDash(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPED: {
        this._stateScriptDataEscaped(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPED_DASH: {
        this._stateScriptDataEscapedDash(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPED_DASH_DASH: {
        this._stateScriptDataEscapedDashDash(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPED_LESS_THAN_SIGN: {
        this._stateScriptDataEscapedLessThanSign(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPED_END_TAG_OPEN: {
        this._stateScriptDataEscapedEndTagOpen(cp);
        break;
      }
      case State.SCRIPT_DATA_ESCAPED_END_TAG_NAME: {
        this._stateScriptDataEscapedEndTagName(cp);
        break;
      }
      case State.SCRIPT_DATA_DOUBLE_ESCAPE_START: {
        this._stateScriptDataDoubleEscapeStart(cp);
        break;
      }
      case State.SCRIPT_DATA_DOUBLE_ESCAPED: {
        this._stateScriptDataDoubleEscaped(cp);
        break;
      }
      case State.SCRIPT_DATA_DOUBLE_ESCAPED_DASH: {
        this._stateScriptDataDoubleEscapedDash(cp);
        break;
      }
      case State.SCRIPT_DATA_DOUBLE_ESCAPED_DASH_DASH: {
        this._stateScriptDataDoubleEscapedDashDash(cp);
        break;
      }
      case State.SCRIPT_DATA_DOUBLE_ESCAPED_LESS_THAN_SIGN: {
        this._stateScriptDataDoubleEscapedLessThanSign(cp);
        break;
      }
      case State.SCRIPT_DATA_DOUBLE_ESCAPE_END: {
        this._stateScriptDataDoubleEscapeEnd(cp);
        break;
      }
      case State.BEFORE_ATTRIBUTE_NAME: {
        this._stateBeforeAttributeName(cp);
        break;
      }
      case State.ATTRIBUTE_NAME: {
        this._stateAttributeName(cp);
        break;
      }
      case State.AFTER_ATTRIBUTE_NAME: {
        this._stateAfterAttributeName(cp);
        break;
      }
      case State.BEFORE_ATTRIBUTE_VALUE: {
        this._stateBeforeAttributeValue(cp);
        break;
      }
      case State.ATTRIBUTE_VALUE_DOUBLE_QUOTED: {
        this._stateAttributeValueDoubleQuoted(cp);
        break;
      }
      case State.ATTRIBUTE_VALUE_SINGLE_QUOTED: {
        this._stateAttributeValueSingleQuoted(cp);
        break;
      }
      case State.ATTRIBUTE_VALUE_UNQUOTED: {
        this._stateAttributeValueUnquoted(cp);
        break;
      }
      case State.AFTER_ATTRIBUTE_VALUE_QUOTED: {
        this._stateAfterAttributeValueQuoted(cp);
        break;
      }
      case State.SELF_CLOSING_START_TAG: {
        this._stateSelfClosingStartTag(cp);
        break;
      }
      case State.BOGUS_COMMENT: {
        this._stateBogusComment(cp);
        break;
      }
      case State.MARKUP_DECLARATION_OPEN: {
        this._stateMarkupDeclarationOpen(cp);
        break;
      }
      case State.COMMENT_START: {
        this._stateCommentStart(cp);
        break;
      }
      case State.COMMENT_START_DASH: {
        this._stateCommentStartDash(cp);
        break;
      }
      case State.COMMENT: {
        this._stateComment(cp);
        break;
      }
      case State.COMMENT_LESS_THAN_SIGN: {
        this._stateCommentLessThanSign(cp);
        break;
      }
      case State.COMMENT_LESS_THAN_SIGN_BANG: {
        this._stateCommentLessThanSignBang(cp);
        break;
      }
      case State.COMMENT_LESS_THAN_SIGN_BANG_DASH: {
        this._stateCommentLessThanSignBangDash(cp);
        break;
      }
      case State.COMMENT_LESS_THAN_SIGN_BANG_DASH_DASH: {
        this._stateCommentLessThanSignBangDashDash(cp);
        break;
      }
      case State.COMMENT_END_DASH: {
        this._stateCommentEndDash(cp);
        break;
      }
      case State.COMMENT_END: {
        this._stateCommentEnd(cp);
        break;
      }
      case State.COMMENT_END_BANG: {
        this._stateCommentEndBang(cp);
        break;
      }
      case State.DOCTYPE: {
        this._stateDoctype(cp);
        break;
      }
      case State.BEFORE_DOCTYPE_NAME: {
        this._stateBeforeDoctypeName(cp);
        break;
      }
      case State.DOCTYPE_NAME: {
        this._stateDoctypeName(cp);
        break;
      }
      case State.AFTER_DOCTYPE_NAME: {
        this._stateAfterDoctypeName(cp);
        break;
      }
      case State.AFTER_DOCTYPE_PUBLIC_KEYWORD: {
        this._stateAfterDoctypePublicKeyword(cp);
        break;
      }
      case State.BEFORE_DOCTYPE_PUBLIC_IDENTIFIER: {
        this._stateBeforeDoctypePublicIdentifier(cp);
        break;
      }
      case State.DOCTYPE_PUBLIC_IDENTIFIER_DOUBLE_QUOTED: {
        this._stateDoctypePublicIdentifierDoubleQuoted(cp);
        break;
      }
      case State.DOCTYPE_PUBLIC_IDENTIFIER_SINGLE_QUOTED: {
        this._stateDoctypePublicIdentifierSingleQuoted(cp);
        break;
      }
      case State.AFTER_DOCTYPE_PUBLIC_IDENTIFIER: {
        this._stateAfterDoctypePublicIdentifier(cp);
        break;
      }
      case State.BETWEEN_DOCTYPE_PUBLIC_AND_SYSTEM_IDENTIFIERS: {
        this._stateBetweenDoctypePublicAndSystemIdentifiers(cp);
        break;
      }
      case State.AFTER_DOCTYPE_SYSTEM_KEYWORD: {
        this._stateAfterDoctypeSystemKeyword(cp);
        break;
      }
      case State.BEFORE_DOCTYPE_SYSTEM_IDENTIFIER: {
        this._stateBeforeDoctypeSystemIdentifier(cp);
        break;
      }
      case State.DOCTYPE_SYSTEM_IDENTIFIER_DOUBLE_QUOTED: {
        this._stateDoctypeSystemIdentifierDoubleQuoted(cp);
        break;
      }
      case State.DOCTYPE_SYSTEM_IDENTIFIER_SINGLE_QUOTED: {
        this._stateDoctypeSystemIdentifierSingleQuoted(cp);
        break;
      }
      case State.AFTER_DOCTYPE_SYSTEM_IDENTIFIER: {
        this._stateAfterDoctypeSystemIdentifier(cp);
        break;
      }
      case State.BOGUS_DOCTYPE: {
        this._stateBogusDoctype(cp);
        break;
      }
      case State.CDATA_SECTION: {
        this._stateCdataSection(cp);
        break;
      }
      case State.CDATA_SECTION_BRACKET: {
        this._stateCdataSectionBracket(cp);
        break;
      }
      case State.CDATA_SECTION_END: {
        this._stateCdataSectionEnd(cp);
        break;
      }
      case State.CHARACTER_REFERENCE: {
        this._stateCharacterReference();
        break;
      }
      case State.AMBIGUOUS_AMPERSAND: {
        this._stateAmbiguousAmpersand(cp);
        break;
      }
      default: {
        throw new Error("Unknown state");
      }
    }
  }
  _stateData(cp) {
    switch (cp) {
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.TAG_OPEN;
        break;
      }
      case CODE_POINTS.AMPERSAND: {
        this._startCharacterReference();
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._emitCodePoint(cp);
        break;
      }
      case CODE_POINTS.EOF: {
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _stateRcdata(cp) {
    switch (cp) {
      case CODE_POINTS.AMPERSAND: {
        this._startCharacterReference();
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.RCDATA_LESS_THAN_SIGN;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _stateRawtext(cp) {
    switch (cp) {
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.RAWTEXT_LESS_THAN_SIGN;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _stateScriptData(cp) {
    switch (cp) {
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.SCRIPT_DATA_LESS_THAN_SIGN;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _statePlaintext(cp) {
    switch (cp) {
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _stateTagOpen(cp) {
    if (isAsciiLetter(cp)) {
      this._createStartTagToken();
      this.state = State.TAG_NAME;
      this._stateTagName(cp);
    } else
      switch (cp) {
        case CODE_POINTS.EXCLAMATION_MARK: {
          this.state = State.MARKUP_DECLARATION_OPEN;
          break;
        }
        case CODE_POINTS.SOLIDUS: {
          this.state = State.END_TAG_OPEN;
          break;
        }
        case CODE_POINTS.QUESTION_MARK: {
          this._err(ERR.unexpectedQuestionMarkInsteadOfTagName);
          this._createCommentToken(1);
          this.state = State.BOGUS_COMMENT;
          this._stateBogusComment(cp);
          break;
        }
        case CODE_POINTS.EOF: {
          this._err(ERR.eofBeforeTagName);
          this._emitChars("<", -1);
          this._emitEOFToken();
          break;
        }
        default: {
          this._err(ERR.invalidFirstCharacterOfTagName);
          this._emitChars("<", -1);
          this.state = State.DATA;
          this._stateData(cp);
        }
      }
  }
  _stateEndTagOpen(cp) {
    if (isAsciiLetter(cp)) {
      this._createEndTagToken();
      this.state = State.TAG_NAME;
      this._stateTagName(cp);
    } else
      switch (cp) {
        case CODE_POINTS.GREATER_THAN_SIGN: {
          this._err(ERR.missingEndTagName);
          this.state = State.DATA;
          break;
        }
        case CODE_POINTS.EOF: {
          this._err(ERR.eofBeforeTagName);
          this._emitChars("</", -1);
          this._emitEOFToken();
          break;
        }
        default: {
          this._err(ERR.invalidFirstCharacterOfTagName);
          this._createCommentToken(2);
          this.state = State.BOGUS_COMMENT;
          this._stateBogusComment(cp);
        }
      }
  }
  _stateTagName(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this.state = State.BEFORE_ATTRIBUTE_NAME;
        break;
      }
      case CODE_POINTS.SOLIDUS: {
        this.state = State.SELF_CLOSING_START_TAG;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        this.emitCurrentTagToken();
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        token.tagName += REPLACEMENT_CHARACTER;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInTag);
        this._emitEOFToken();
        break;
      }
      default: {
        token.tagName += String.fromCodePoint(isAsciiUpper(cp) ? toAsciiLower(cp) : cp);
      }
    }
  }
  _stateRcdataLessThanSign(cp) {
    if (cp === CODE_POINTS.SOLIDUS) {
      this.state = State.RCDATA_END_TAG_OPEN;
    } else {
      this._emitChars("<", -1);
      this.state = State.RCDATA;
      this._stateRcdata(cp);
    }
  }
  _stateRcdataEndTagOpen(cp) {
    if (isAsciiLetter(cp)) {
      this.state = State.RCDATA_END_TAG_NAME;
      this._stateRcdataEndTagName(cp);
    } else {
      this._emitChars("</", -1);
      this.state = State.RCDATA;
      this._stateRcdata(cp);
    }
  }
  handleSpecialEndTag(_cp) {
    if (!this.preprocessor.startsWith(this.lastStartTagName, false)) {
      return !this._ensureHibernation();
    }
    this._createEndTagToken();
    const token = this.currentToken;
    token.tagName = this.lastStartTagName;
    const cp = this.preprocessor.peek(this.lastStartTagName.length);
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this._advanceBy(this.lastStartTagName.length);
        this.state = State.BEFORE_ATTRIBUTE_NAME;
        return false;
      }
      case CODE_POINTS.SOLIDUS: {
        this._advanceBy(this.lastStartTagName.length);
        this.state = State.SELF_CLOSING_START_TAG;
        return false;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._advanceBy(this.lastStartTagName.length);
        this.emitCurrentTagToken();
        this.state = State.DATA;
        return false;
      }
      default: {
        this.currentToken = null;
        return !this._ensureHibernation();
      }
    }
  }
  _stateRcdataEndTagName(cp) {
    if (this.handleSpecialEndTag(cp)) {
      this._emitChars("</", -1);
      this.state = State.RCDATA;
      this._stateRcdata(cp);
    }
  }
  _stateRawtextLessThanSign(cp) {
    if (cp === CODE_POINTS.SOLIDUS) {
      this.state = State.RAWTEXT_END_TAG_OPEN;
    } else {
      this._emitChars("<", -1);
      this.state = State.RAWTEXT;
      this._stateRawtext(cp);
    }
  }
  _stateRawtextEndTagOpen(cp) {
    if (isAsciiLetter(cp)) {
      this.state = State.RAWTEXT_END_TAG_NAME;
      this._stateRawtextEndTagName(cp);
    } else {
      this._emitChars("</", -1);
      this.state = State.RAWTEXT;
      this._stateRawtext(cp);
    }
  }
  _stateRawtextEndTagName(cp) {
    if (this.handleSpecialEndTag(cp)) {
      this._emitChars("</", -1);
      this.state = State.RAWTEXT;
      this._stateRawtext(cp);
    }
  }
  _stateScriptDataLessThanSign(cp) {
    switch (cp) {
      case CODE_POINTS.SOLIDUS: {
        this.state = State.SCRIPT_DATA_END_TAG_OPEN;
        break;
      }
      case CODE_POINTS.EXCLAMATION_MARK: {
        this.state = State.SCRIPT_DATA_ESCAPE_START;
        this._emitChars("<!");
        break;
      }
      default: {
        this._emitChars("<", -1);
        this.state = State.SCRIPT_DATA;
        this._stateScriptData(cp);
      }
    }
  }
  _stateScriptDataEndTagOpen(cp) {
    if (isAsciiLetter(cp)) {
      this.state = State.SCRIPT_DATA_END_TAG_NAME;
      this._stateScriptDataEndTagName(cp);
    } else {
      this._emitChars("</", -1);
      this.state = State.SCRIPT_DATA;
      this._stateScriptData(cp);
    }
  }
  _stateScriptDataEndTagName(cp) {
    if (this.handleSpecialEndTag(cp)) {
      this._emitChars("</", -1);
      this.state = State.SCRIPT_DATA;
      this._stateScriptData(cp);
    }
  }
  _stateScriptDataEscapeStart(cp) {
    if (cp === CODE_POINTS.HYPHEN_MINUS) {
      this.state = State.SCRIPT_DATA_ESCAPE_START_DASH;
      this._emitChars("-");
    } else {
      this.state = State.SCRIPT_DATA;
      this._stateScriptData(cp);
    }
  }
  _stateScriptDataEscapeStartDash(cp) {
    if (cp === CODE_POINTS.HYPHEN_MINUS) {
      this.state = State.SCRIPT_DATA_ESCAPED_DASH_DASH;
      this._emitChars("-");
    } else {
      this.state = State.SCRIPT_DATA;
      this._stateScriptData(cp);
    }
  }
  _stateScriptDataEscaped(cp) {
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.SCRIPT_DATA_ESCAPED_DASH;
        this._emitChars("-");
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.SCRIPT_DATA_ESCAPED_LESS_THAN_SIGN;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInScriptHtmlCommentLikeText);
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _stateScriptDataEscapedDash(cp) {
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.SCRIPT_DATA_ESCAPED_DASH_DASH;
        this._emitChars("-");
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.SCRIPT_DATA_ESCAPED_LESS_THAN_SIGN;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this.state = State.SCRIPT_DATA_ESCAPED;
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInScriptHtmlCommentLikeText);
        this._emitEOFToken();
        break;
      }
      default: {
        this.state = State.SCRIPT_DATA_ESCAPED;
        this._emitCodePoint(cp);
      }
    }
  }
  _stateScriptDataEscapedDashDash(cp) {
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this._emitChars("-");
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.SCRIPT_DATA_ESCAPED_LESS_THAN_SIGN;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.SCRIPT_DATA;
        this._emitChars(">");
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this.state = State.SCRIPT_DATA_ESCAPED;
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInScriptHtmlCommentLikeText);
        this._emitEOFToken();
        break;
      }
      default: {
        this.state = State.SCRIPT_DATA_ESCAPED;
        this._emitCodePoint(cp);
      }
    }
  }
  _stateScriptDataEscapedLessThanSign(cp) {
    if (cp === CODE_POINTS.SOLIDUS) {
      this.state = State.SCRIPT_DATA_ESCAPED_END_TAG_OPEN;
    } else if (isAsciiLetter(cp)) {
      this._emitChars("<", -1);
      this.state = State.SCRIPT_DATA_DOUBLE_ESCAPE_START;
      this._stateScriptDataDoubleEscapeStart(cp);
    } else {
      this._emitChars("<", -1);
      this.state = State.SCRIPT_DATA_ESCAPED;
      this._stateScriptDataEscaped(cp);
    }
  }
  _stateScriptDataEscapedEndTagOpen(cp) {
    if (isAsciiLetter(cp)) {
      this.state = State.SCRIPT_DATA_ESCAPED_END_TAG_NAME;
      this._stateScriptDataEscapedEndTagName(cp);
    } else {
      this._emitChars("</", -1);
      this.state = State.SCRIPT_DATA_ESCAPED;
      this._stateScriptDataEscaped(cp);
    }
  }
  _stateScriptDataEscapedEndTagName(cp) {
    if (this.handleSpecialEndTag(cp)) {
      this._emitChars("</", -1);
      this.state = State.SCRIPT_DATA_ESCAPED;
      this._stateScriptDataEscaped(cp);
    }
  }
  _stateScriptDataDoubleEscapeStart(cp) {
    if (this.preprocessor.startsWith(SEQUENCES.SCRIPT, false) && isScriptDataDoubleEscapeSequenceEnd(this.preprocessor.peek(SEQUENCES.SCRIPT.length))) {
      this._emitCodePoint(cp);
      for (let i = 0;i < SEQUENCES.SCRIPT.length; i++) {
        this._emitCodePoint(this._consume());
      }
      this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED;
    } else if (!this._ensureHibernation()) {
      this.state = State.SCRIPT_DATA_ESCAPED;
      this._stateScriptDataEscaped(cp);
    }
  }
  _stateScriptDataDoubleEscaped(cp) {
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED_DASH;
        this._emitChars("-");
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED_LESS_THAN_SIGN;
        this._emitChars("<");
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInScriptHtmlCommentLikeText);
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _stateScriptDataDoubleEscapedDash(cp) {
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED_DASH_DASH;
        this._emitChars("-");
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED_LESS_THAN_SIGN;
        this._emitChars("<");
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED;
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInScriptHtmlCommentLikeText);
        this._emitEOFToken();
        break;
      }
      default: {
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED;
        this._emitCodePoint(cp);
      }
    }
  }
  _stateScriptDataDoubleEscapedDashDash(cp) {
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this._emitChars("-");
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED_LESS_THAN_SIGN;
        this._emitChars("<");
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.SCRIPT_DATA;
        this._emitChars(">");
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED;
        this._emitChars(REPLACEMENT_CHARACTER);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInScriptHtmlCommentLikeText);
        this._emitEOFToken();
        break;
      }
      default: {
        this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED;
        this._emitCodePoint(cp);
      }
    }
  }
  _stateScriptDataDoubleEscapedLessThanSign(cp) {
    if (cp === CODE_POINTS.SOLIDUS) {
      this.state = State.SCRIPT_DATA_DOUBLE_ESCAPE_END;
      this._emitChars("/");
    } else {
      this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED;
      this._stateScriptDataDoubleEscaped(cp);
    }
  }
  _stateScriptDataDoubleEscapeEnd(cp) {
    if (this.preprocessor.startsWith(SEQUENCES.SCRIPT, false) && isScriptDataDoubleEscapeSequenceEnd(this.preprocessor.peek(SEQUENCES.SCRIPT.length))) {
      this._emitCodePoint(cp);
      for (let i = 0;i < SEQUENCES.SCRIPT.length; i++) {
        this._emitCodePoint(this._consume());
      }
      this.state = State.SCRIPT_DATA_ESCAPED;
    } else if (!this._ensureHibernation()) {
      this.state = State.SCRIPT_DATA_DOUBLE_ESCAPED;
      this._stateScriptDataDoubleEscaped(cp);
    }
  }
  _stateBeforeAttributeName(cp) {
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.SOLIDUS:
      case CODE_POINTS.GREATER_THAN_SIGN:
      case CODE_POINTS.EOF: {
        this.state = State.AFTER_ATTRIBUTE_NAME;
        this._stateAfterAttributeName(cp);
        break;
      }
      case CODE_POINTS.EQUALS_SIGN: {
        this._err(ERR.unexpectedEqualsSignBeforeAttributeName);
        this._createAttr("=");
        this.state = State.ATTRIBUTE_NAME;
        break;
      }
      default: {
        this._createAttr("");
        this.state = State.ATTRIBUTE_NAME;
        this._stateAttributeName(cp);
      }
    }
  }
  _stateAttributeName(cp) {
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED:
      case CODE_POINTS.SOLIDUS:
      case CODE_POINTS.GREATER_THAN_SIGN:
      case CODE_POINTS.EOF: {
        this._leaveAttrName();
        this.state = State.AFTER_ATTRIBUTE_NAME;
        this._stateAfterAttributeName(cp);
        break;
      }
      case CODE_POINTS.EQUALS_SIGN: {
        this._leaveAttrName();
        this.state = State.BEFORE_ATTRIBUTE_VALUE;
        break;
      }
      case CODE_POINTS.QUOTATION_MARK:
      case CODE_POINTS.APOSTROPHE:
      case CODE_POINTS.LESS_THAN_SIGN: {
        this._err(ERR.unexpectedCharacterInAttributeName);
        this.currentAttr.name += String.fromCodePoint(cp);
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this.currentAttr.name += REPLACEMENT_CHARACTER;
        break;
      }
      default: {
        this.currentAttr.name += String.fromCodePoint(isAsciiUpper(cp) ? toAsciiLower(cp) : cp);
      }
    }
  }
  _stateAfterAttributeName(cp) {
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.SOLIDUS: {
        this.state = State.SELF_CLOSING_START_TAG;
        break;
      }
      case CODE_POINTS.EQUALS_SIGN: {
        this.state = State.BEFORE_ATTRIBUTE_VALUE;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        this.emitCurrentTagToken();
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInTag);
        this._emitEOFToken();
        break;
      }
      default: {
        this._createAttr("");
        this.state = State.ATTRIBUTE_NAME;
        this._stateAttributeName(cp);
      }
    }
  }
  _stateBeforeAttributeValue(cp) {
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.QUOTATION_MARK: {
        this.state = State.ATTRIBUTE_VALUE_DOUBLE_QUOTED;
        break;
      }
      case CODE_POINTS.APOSTROPHE: {
        this.state = State.ATTRIBUTE_VALUE_SINGLE_QUOTED;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.missingAttributeValue);
        this.state = State.DATA;
        this.emitCurrentTagToken();
        break;
      }
      default: {
        this.state = State.ATTRIBUTE_VALUE_UNQUOTED;
        this._stateAttributeValueUnquoted(cp);
      }
    }
  }
  _stateAttributeValueDoubleQuoted(cp) {
    switch (cp) {
      case CODE_POINTS.QUOTATION_MARK: {
        this.state = State.AFTER_ATTRIBUTE_VALUE_QUOTED;
        break;
      }
      case CODE_POINTS.AMPERSAND: {
        this._startCharacterReference();
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._extendRunWith(REPLACEMENT_CHARACTER, 0);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInTag);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRun(cp);
      }
    }
  }
  _stateAttributeValueSingleQuoted(cp) {
    switch (cp) {
      case CODE_POINTS.APOSTROPHE: {
        this.state = State.AFTER_ATTRIBUTE_VALUE_QUOTED;
        break;
      }
      case CODE_POINTS.AMPERSAND: {
        this._startCharacterReference();
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._extendRunWith(REPLACEMENT_CHARACTER, 0);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInTag);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRun(cp);
      }
    }
  }
  _stateAttributeValueUnquoted(cp) {
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this._leaveAttrValue();
        this.state = State.BEFORE_ATTRIBUTE_NAME;
        break;
      }
      case CODE_POINTS.AMPERSAND: {
        this._startCharacterReference();
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._leaveAttrValue();
        this.state = State.DATA;
        this.emitCurrentTagToken();
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._extendRunWith(REPLACEMENT_CHARACTER, 0);
        break;
      }
      case CODE_POINTS.QUOTATION_MARK:
      case CODE_POINTS.APOSTROPHE:
      case CODE_POINTS.LESS_THAN_SIGN:
      case CODE_POINTS.EQUALS_SIGN:
      case CODE_POINTS.GRAVE_ACCENT: {
        this._err(ERR.unexpectedCharacterInUnquotedAttributeValue);
        this._extendRun(cp);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInTag);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRun(cp);
      }
    }
  }
  _stateAfterAttributeValueQuoted(cp) {
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this._leaveAttrValue();
        this.state = State.BEFORE_ATTRIBUTE_NAME;
        break;
      }
      case CODE_POINTS.SOLIDUS: {
        this._leaveAttrValue();
        this.state = State.SELF_CLOSING_START_TAG;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._leaveAttrValue();
        this.state = State.DATA;
        this.emitCurrentTagToken();
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInTag);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingWhitespaceBetweenAttributes);
        this._leaveAttrValue();
        this.state = State.BEFORE_ATTRIBUTE_NAME;
        this._stateBeforeAttributeName(cp);
      }
    }
  }
  _stateSelfClosingStartTag(cp) {
    switch (cp) {
      case CODE_POINTS.GREATER_THAN_SIGN: {
        const token = this.currentToken;
        token.selfClosing = true;
        this.state = State.DATA;
        this.emitCurrentTagToken();
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInTag);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.unexpectedSolidusInTag);
        this.state = State.BEFORE_ATTRIBUTE_NAME;
        this._stateBeforeAttributeName(cp);
      }
    }
  }
  _stateBogusComment(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        this.emitCurrentComment(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this.emitCurrentComment(token);
        this._emitEOFToken();
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._extendRunWith(REPLACEMENT_CHARACTER, 0);
        break;
      }
      default: {
        this._extendRun(cp);
      }
    }
  }
  _stateMarkupDeclarationOpen(cp) {
    if (this._consumeSequenceIfMatch(SEQUENCES.DASH_DASH, true)) {
      this._createCommentToken(SEQUENCES.DASH_DASH.length + 1);
      this.state = State.COMMENT_START;
    } else if (this._consumeSequenceIfMatch(SEQUENCES.DOCTYPE, false)) {
      this.currentLocation = this.getCurrentLocation(SEQUENCES.DOCTYPE.length + 1);
      this.state = State.DOCTYPE;
    } else if (this._consumeSequenceIfMatch(SEQUENCES.CDATA_START, true)) {
      if (this.inForeignNode) {
        this.state = State.CDATA_SECTION;
      } else {
        this._err(ERR.cdataInHtmlContent);
        this._createCommentToken(SEQUENCES.CDATA_START.length + 1);
        this.currentToken.data = "[CDATA[";
        this.state = State.BOGUS_COMMENT;
      }
    } else if (!this._ensureHibernation()) {
      this._err(ERR.incorrectlyOpenedComment);
      this._createCommentToken(2);
      this.state = State.BOGUS_COMMENT;
      this._stateBogusComment(cp);
    }
  }
  _stateCommentStart(cp) {
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.COMMENT_START_DASH;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.abruptClosingOfEmptyComment);
        this.state = State.DATA;
        const token = this.currentToken;
        this.emitCurrentComment(token);
        break;
      }
      default: {
        this.state = State.COMMENT;
        this._stateComment(cp);
      }
    }
  }
  _stateCommentStartDash(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.COMMENT_END;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.abruptClosingOfEmptyComment);
        this.state = State.DATA;
        this.emitCurrentComment(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInComment);
        this.emitCurrentComment(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRunWith("-", -1);
        this.state = State.COMMENT;
        this._stateComment(cp);
      }
    }
  }
  _stateComment(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.COMMENT_END_DASH;
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this._extendRunWith("<", 0);
        this.state = State.COMMENT_LESS_THAN_SIGN;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        this._extendRunWith(REPLACEMENT_CHARACTER, 0);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInComment);
        this.emitCurrentComment(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRun(cp);
      }
    }
  }
  _stateCommentLessThanSign(cp) {
    switch (cp) {
      case CODE_POINTS.EXCLAMATION_MARK: {
        this._extendRunWith("!", 0);
        this.state = State.COMMENT_LESS_THAN_SIGN_BANG;
        break;
      }
      case CODE_POINTS.LESS_THAN_SIGN: {
        this._extendRunWith("<", 0);
        break;
      }
      default: {
        this.state = State.COMMENT;
        this._stateComment(cp);
      }
    }
  }
  _stateCommentLessThanSignBang(cp) {
    if (cp === CODE_POINTS.HYPHEN_MINUS) {
      this.state = State.COMMENT_LESS_THAN_SIGN_BANG_DASH;
    } else {
      this.state = State.COMMENT;
      this._stateComment(cp);
    }
  }
  _stateCommentLessThanSignBangDash(cp) {
    if (cp === CODE_POINTS.HYPHEN_MINUS) {
      this.state = State.COMMENT_LESS_THAN_SIGN_BANG_DASH_DASH;
    } else {
      this.state = State.COMMENT_END_DASH;
      this._stateCommentEndDash(cp);
    }
  }
  _stateCommentLessThanSignBangDashDash(cp) {
    if (cp !== CODE_POINTS.GREATER_THAN_SIGN && cp !== CODE_POINTS.EOF) {
      this._err(ERR.nestedComment);
    }
    this.state = State.COMMENT_END;
    this._stateCommentEnd(cp);
  }
  _stateCommentEndDash(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this.state = State.COMMENT_END;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInComment);
        this.emitCurrentComment(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRunWith("-", -1);
        this.state = State.COMMENT;
        this._stateComment(cp);
      }
    }
  }
  _stateCommentEnd(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        this.emitCurrentComment(token);
        break;
      }
      case CODE_POINTS.EXCLAMATION_MARK: {
        this.state = State.COMMENT_END_BANG;
        break;
      }
      case CODE_POINTS.HYPHEN_MINUS: {
        this._extendRunWith("-", -2);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInComment);
        this.emitCurrentComment(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRunWith("--", -1);
        this.state = State.COMMENT;
        this._stateComment(cp);
      }
    }
  }
  _stateCommentEndBang(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.HYPHEN_MINUS: {
        this._extendRunWith("--!", -1);
        this.state = State.COMMENT_END_DASH;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.incorrectlyClosedComment);
        this.state = State.DATA;
        this.emitCurrentComment(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInComment);
        this.emitCurrentComment(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._extendRunWith("--!", -1);
        this.state = State.COMMENT;
        this._stateComment(cp);
      }
    }
  }
  _stateDoctype(cp) {
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this.state = State.BEFORE_DOCTYPE_NAME;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.BEFORE_DOCTYPE_NAME;
        this._stateBeforeDoctypeName(cp);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        this._createDoctypeToken(null);
        const token = this.currentToken;
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingWhitespaceBeforeDoctypeName);
        this.state = State.BEFORE_DOCTYPE_NAME;
        this._stateBeforeDoctypeName(cp);
      }
    }
  }
  _stateBeforeDoctypeName(cp) {
    if (isAsciiUpper(cp)) {
      this._createDoctypeToken(String.fromCharCode(toAsciiLower(cp)));
      this.state = State.DOCTYPE_NAME;
    } else
      switch (cp) {
        case CODE_POINTS.SPACE:
        case CODE_POINTS.LINE_FEED:
        case CODE_POINTS.TABULATION:
        case CODE_POINTS.FORM_FEED: {
          break;
        }
        case CODE_POINTS.NULL: {
          this._err(ERR.unexpectedNullCharacter);
          this._createDoctypeToken(REPLACEMENT_CHARACTER);
          this.state = State.DOCTYPE_NAME;
          break;
        }
        case CODE_POINTS.GREATER_THAN_SIGN: {
          this._err(ERR.missingDoctypeName);
          this._createDoctypeToken(null);
          const token = this.currentToken;
          token.forceQuirks = true;
          this.emitCurrentDoctype(token);
          this.state = State.DATA;
          break;
        }
        case CODE_POINTS.EOF: {
          this._err(ERR.eofInDoctype);
          this._createDoctypeToken(null);
          const token = this.currentToken;
          token.forceQuirks = true;
          this.emitCurrentDoctype(token);
          this._emitEOFToken();
          break;
        }
        default: {
          this._createDoctypeToken(String.fromCodePoint(cp));
          this.state = State.DOCTYPE_NAME;
        }
      }
  }
  _stateDoctypeName(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this.state = State.AFTER_DOCTYPE_NAME;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        this.emitCurrentDoctype(token);
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        token.name += REPLACEMENT_CHARACTER;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        token.name += String.fromCodePoint(isAsciiUpper(cp) ? toAsciiLower(cp) : cp);
      }
    }
  }
  _stateAfterDoctypeName(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        this.emitCurrentDoctype(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        if (this._consumeSequenceIfMatch(SEQUENCES.PUBLIC, false)) {
          this.state = State.AFTER_DOCTYPE_PUBLIC_KEYWORD;
        } else if (this._consumeSequenceIfMatch(SEQUENCES.SYSTEM, false)) {
          this.state = State.AFTER_DOCTYPE_SYSTEM_KEYWORD;
        } else if (!this._ensureHibernation()) {
          this._err(ERR.invalidCharacterSequenceAfterDoctypeName);
          token.forceQuirks = true;
          this.state = State.BOGUS_DOCTYPE;
          this._stateBogusDoctype(cp);
        }
      }
    }
  }
  _stateAfterDoctypePublicKeyword(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this.state = State.BEFORE_DOCTYPE_PUBLIC_IDENTIFIER;
        break;
      }
      case CODE_POINTS.QUOTATION_MARK: {
        this._err(ERR.missingWhitespaceAfterDoctypePublicKeyword);
        token.publicId = "";
        this.state = State.DOCTYPE_PUBLIC_IDENTIFIER_DOUBLE_QUOTED;
        break;
      }
      case CODE_POINTS.APOSTROPHE: {
        this._err(ERR.missingWhitespaceAfterDoctypePublicKeyword);
        token.publicId = "";
        this.state = State.DOCTYPE_PUBLIC_IDENTIFIER_SINGLE_QUOTED;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.missingDoctypePublicIdentifier);
        token.forceQuirks = true;
        this.state = State.DATA;
        this.emitCurrentDoctype(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingQuoteBeforeDoctypePublicIdentifier);
        token.forceQuirks = true;
        this.state = State.BOGUS_DOCTYPE;
        this._stateBogusDoctype(cp);
      }
    }
  }
  _stateBeforeDoctypePublicIdentifier(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.QUOTATION_MARK: {
        token.publicId = "";
        this.state = State.DOCTYPE_PUBLIC_IDENTIFIER_DOUBLE_QUOTED;
        break;
      }
      case CODE_POINTS.APOSTROPHE: {
        token.publicId = "";
        this.state = State.DOCTYPE_PUBLIC_IDENTIFIER_SINGLE_QUOTED;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.missingDoctypePublicIdentifier);
        token.forceQuirks = true;
        this.state = State.DATA;
        this.emitCurrentDoctype(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingQuoteBeforeDoctypePublicIdentifier);
        token.forceQuirks = true;
        this.state = State.BOGUS_DOCTYPE;
        this._stateBogusDoctype(cp);
      }
    }
  }
  _stateDoctypePublicIdentifierDoubleQuoted(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.QUOTATION_MARK: {
        this.state = State.AFTER_DOCTYPE_PUBLIC_IDENTIFIER;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        token.publicId += REPLACEMENT_CHARACTER;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.abruptDoctypePublicIdentifier);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        token.publicId += String.fromCodePoint(cp);
      }
    }
  }
  _stateDoctypePublicIdentifierSingleQuoted(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.APOSTROPHE: {
        this.state = State.AFTER_DOCTYPE_PUBLIC_IDENTIFIER;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        token.publicId += REPLACEMENT_CHARACTER;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.abruptDoctypePublicIdentifier);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        token.publicId += String.fromCodePoint(cp);
      }
    }
  }
  _stateAfterDoctypePublicIdentifier(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this.state = State.BETWEEN_DOCTYPE_PUBLIC_AND_SYSTEM_IDENTIFIERS;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        this.emitCurrentDoctype(token);
        break;
      }
      case CODE_POINTS.QUOTATION_MARK: {
        this._err(ERR.missingWhitespaceBetweenDoctypePublicAndSystemIdentifiers);
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_DOUBLE_QUOTED;
        break;
      }
      case CODE_POINTS.APOSTROPHE: {
        this._err(ERR.missingWhitespaceBetweenDoctypePublicAndSystemIdentifiers);
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_SINGLE_QUOTED;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingQuoteBeforeDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.state = State.BOGUS_DOCTYPE;
        this._stateBogusDoctype(cp);
      }
    }
  }
  _stateBetweenDoctypePublicAndSystemIdentifiers(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.emitCurrentDoctype(token);
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.QUOTATION_MARK: {
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_DOUBLE_QUOTED;
        break;
      }
      case CODE_POINTS.APOSTROPHE: {
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_SINGLE_QUOTED;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingQuoteBeforeDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.state = State.BOGUS_DOCTYPE;
        this._stateBogusDoctype(cp);
      }
    }
  }
  _stateAfterDoctypeSystemKeyword(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        this.state = State.BEFORE_DOCTYPE_SYSTEM_IDENTIFIER;
        break;
      }
      case CODE_POINTS.QUOTATION_MARK: {
        this._err(ERR.missingWhitespaceAfterDoctypeSystemKeyword);
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_DOUBLE_QUOTED;
        break;
      }
      case CODE_POINTS.APOSTROPHE: {
        this._err(ERR.missingWhitespaceAfterDoctypeSystemKeyword);
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_SINGLE_QUOTED;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.missingDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.state = State.DATA;
        this.emitCurrentDoctype(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingQuoteBeforeDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.state = State.BOGUS_DOCTYPE;
        this._stateBogusDoctype(cp);
      }
    }
  }
  _stateBeforeDoctypeSystemIdentifier(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.QUOTATION_MARK: {
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_DOUBLE_QUOTED;
        break;
      }
      case CODE_POINTS.APOSTROPHE: {
        token.systemId = "";
        this.state = State.DOCTYPE_SYSTEM_IDENTIFIER_SINGLE_QUOTED;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.missingDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.state = State.DATA;
        this.emitCurrentDoctype(token);
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.missingQuoteBeforeDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.state = State.BOGUS_DOCTYPE;
        this._stateBogusDoctype(cp);
      }
    }
  }
  _stateDoctypeSystemIdentifierDoubleQuoted(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.QUOTATION_MARK: {
        this.state = State.AFTER_DOCTYPE_SYSTEM_IDENTIFIER;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        token.systemId += REPLACEMENT_CHARACTER;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.abruptDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        token.systemId += String.fromCodePoint(cp);
      }
    }
  }
  _stateDoctypeSystemIdentifierSingleQuoted(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.APOSTROPHE: {
        this.state = State.AFTER_DOCTYPE_SYSTEM_IDENTIFIER;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        token.systemId += REPLACEMENT_CHARACTER;
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this._err(ERR.abruptDoctypeSystemIdentifier);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        token.systemId += String.fromCodePoint(cp);
      }
    }
  }
  _stateAfterDoctypeSystemIdentifier(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.SPACE:
      case CODE_POINTS.LINE_FEED:
      case CODE_POINTS.TABULATION:
      case CODE_POINTS.FORM_FEED: {
        break;
      }
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.emitCurrentDoctype(token);
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInDoctype);
        token.forceQuirks = true;
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default: {
        this._err(ERR.unexpectedCharacterAfterDoctypeSystemIdentifier);
        this.state = State.BOGUS_DOCTYPE;
        this._stateBogusDoctype(cp);
      }
    }
  }
  _stateBogusDoctype(cp) {
    const token = this.currentToken;
    switch (cp) {
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.emitCurrentDoctype(token);
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.NULL: {
        this._err(ERR.unexpectedNullCharacter);
        break;
      }
      case CODE_POINTS.EOF: {
        this.emitCurrentDoctype(token);
        this._emitEOFToken();
        break;
      }
      default:
    }
  }
  _stateCdataSection(cp) {
    switch (cp) {
      case CODE_POINTS.RIGHT_SQUARE_BRACKET: {
        this.state = State.CDATA_SECTION_BRACKET;
        break;
      }
      case CODE_POINTS.EOF: {
        this._err(ERR.eofInCdata);
        this._emitEOFToken();
        break;
      }
      default: {
        this._emitCodePoint(cp);
      }
    }
  }
  _stateCdataSectionBracket(cp) {
    if (cp === CODE_POINTS.RIGHT_SQUARE_BRACKET) {
      this.state = State.CDATA_SECTION_END;
    } else {
      this._emitChars("]", -1);
      this.state = State.CDATA_SECTION;
      this._stateCdataSection(cp);
    }
  }
  _stateCdataSectionEnd(cp) {
    switch (cp) {
      case CODE_POINTS.GREATER_THAN_SIGN: {
        this.state = State.DATA;
        break;
      }
      case CODE_POINTS.RIGHT_SQUARE_BRACKET: {
        this._emitChars("]", -2);
        break;
      }
      default: {
        this._emitChars("]]", -1);
        this.state = State.CDATA_SECTION;
        this._stateCdataSection(cp);
      }
    }
  }
  _stateCharacterReference() {
    let length = this.entityDecoder.write(this.preprocessor.html, this.preprocessor.pos);
    if (length < 0) {
      if (this.preprocessor.lastChunkWritten) {
        length = this.entityDecoder.end();
      } else {
        this.active = false;
        this.preprocessor.pos = this.preprocessor.html.length - 1;
        this.consumedAfterSnapshot = 0;
        this.preprocessor.endOfChunkHit = true;
        return;
      }
    }
    if (length === 0) {
      this.preprocessor.pos = this.entityStartPos;
      this._flushCodePointConsumedAsCharacterReference(CODE_POINTS.AMPERSAND);
      this.state = !this._isCharacterReferenceInAttribute() && isAsciiAlphaNumeric(this.preprocessor.peek(1)) ? State.AMBIGUOUS_AMPERSAND : this.returnState;
    } else {
      this.state = this.returnState;
    }
  }
  _stateAmbiguousAmpersand(cp) {
    if (isAsciiAlphaNumeric(cp)) {
      this._flushCodePointConsumedAsCharacterReference(cp);
    } else {
      if (cp === CODE_POINTS.SEMICOLON) {
        this._err(ERR.unknownNamedCharacterReference);
      }
      this.state = this.returnState;
      this._callState(cp);
    }
  }
}

// node_modules/parse5/dist/parser/open-element-stack.js
var IMPLICIT_END_TAG_REQUIRED = new Set([TAG_ID.DD, TAG_ID.DT, TAG_ID.LI, TAG_ID.OPTGROUP, TAG_ID.OPTION, TAG_ID.P, TAG_ID.RB, TAG_ID.RP, TAG_ID.RT, TAG_ID.RTC]);
var IMPLICIT_END_TAG_REQUIRED_THOROUGHLY = new Set([
  ...IMPLICIT_END_TAG_REQUIRED,
  TAG_ID.CAPTION,
  TAG_ID.COLGROUP,
  TAG_ID.TBODY,
  TAG_ID.TD,
  TAG_ID.TFOOT,
  TAG_ID.TH,
  TAG_ID.THEAD,
  TAG_ID.TR
]);
var INDEX_DEPTH = 64;
var SVG_KEYS = 256;
var MATHML_KEYS = 512;
var NAME_KEYS = 768;
var NUMBERED_HEADERS2 = [TAG_ID.H1, TAG_ID.H2, TAG_ID.H3, TAG_ID.H4, TAG_ID.H5, TAG_ID.H6];
var TABLE_BODIES = [TAG_ID.TBODY, TAG_ID.TFOOT, TAG_ID.THEAD];
var TABLE_ROW_CONTEXT = [TAG_ID.TR, TAG_ID.TEMPLATE, TAG_ID.HTML];
var TABLE_BODY_CONTEXT = [...TABLE_BODIES, TAG_ID.TEMPLATE, TAG_ID.HTML];
var TABLE_CONTEXT = [TAG_ID.TABLE, TAG_ID.TEMPLATE, TAG_ID.HTML];
var TABLE_CELLS = [TAG_ID.TD, TAG_ID.TH];
var SPECIAL = 1;
var LIST_ITEM_BOUNDARY = 2;
var SCOPE = 4;
var LIST_ITEM_SCOPE = 8;
var BUTTON_SCOPE = 16;
var TABLE_SCOPE = 32;
var KEY_CLASSES = new Uint8Array(NAME_KEYS);
for (const [ns, offset] of [
  [NS.HTML, 0],
  [NS.SVG, SVG_KEYS],
  [NS.MATHML, MATHML_KEYS]
]) {
  for (const tn of SPECIAL_ELEMENTS[ns]) {
    KEY_CLASSES[offset + tn] = ns === NS.HTML && (tn === TAG_ID.ADDRESS || tn === TAG_ID.DIV || tn === TAG_ID.P) ? SPECIAL : SPECIAL | LIST_ITEM_BOUNDARY;
  }
}
for (const key of [
  TAG_ID.APPLET,
  TAG_ID.CAPTION,
  TAG_ID.HTML,
  TAG_ID.MARQUEE,
  TAG_ID.OBJECT,
  TAG_ID.TABLE,
  TAG_ID.TD,
  TAG_ID.TEMPLATE,
  TAG_ID.TH,
  SVG_KEYS + TAG_ID.DESC,
  SVG_KEYS + TAG_ID.FOREIGN_OBJECT,
  SVG_KEYS + TAG_ID.TITLE,
  MATHML_KEYS + TAG_ID.ANNOTATION_XML,
  MATHML_KEYS + TAG_ID.MI,
  MATHML_KEYS + TAG_ID.MN,
  MATHML_KEYS + TAG_ID.MO,
  MATHML_KEYS + TAG_ID.MS,
  MATHML_KEYS + TAG_ID.MTEXT
]) {
  KEY_CLASSES[key] |= SCOPE | LIST_ITEM_SCOPE | BUTTON_SCOPE;
}
KEY_CLASSES[TAG_ID.OL] |= LIST_ITEM_SCOPE;
KEY_CLASSES[TAG_ID.UL] |= LIST_ITEM_SCOPE;
KEY_CLASSES[TAG_ID.BUTTON] |= BUTTON_SCOPE;
KEY_CLASSES[TAG_ID.TABLE] |= TABLE_SCOPE;
KEY_CLASSES[TAG_ID.HTML] |= TABLE_SCOPE;
var FORMATTING_TAGS = new Uint8Array(NAME_KEYS);
for (const tn of [TAG_ID.A, TAG_ID.B, TAG_ID.BIG, TAG_ID.CODE, TAG_ID.EM, TAG_ID.FONT, TAG_ID.I, TAG_ID.NOBR, TAG_ID.S, TAG_ID.SMALL, TAG_ID.STRIKE, TAG_ID.STRONG, TAG_ID.TT, TAG_ID.U]) {
  FORMATTING_TAGS[tn] = 1;
}
function tagKey(ns, tagID) {
  if (tagID === TAG_ID.UNKNOWN)
    return -1;
  switch (ns) {
    case NS.HTML: {
      return tagID;
    }
    case NS.SVG: {
      return SVG_KEYS + tagID;
    }
    case NS.MATHML: {
      return MATHML_KEYS + tagID;
    }
    default: {
      return -1;
    }
  }
}

class OpenElementStack {
  get currentTmplContentOrNode() {
    return this._isInTemplate() ? this.treeAdapter.getTemplateContent(this.current) : this.current;
  }
  constructor(document, treeAdapter, handler) {
    this.treeAdapter = treeAdapter;
    this.handler = handler;
    this.items = [];
    this.tagIDs = [];
    this.stackTop = -1;
    this.depth = 0;
    this.tmplCount = 0;
    this.currentTagId = TAG_ID.UNKNOWN;
    this.indexed = false;
    this.below = [];
    this.above = [];
    this.keys = [];
    this.keyPrev = [];
    this.keyNext = [];
    this.keyTops = new Int32Array(0);
    this.specials = [];
    this.listItemBoundaries = [];
    this.scopeBoundaries = [];
    this.htmlSlots = [];
    this.formattingSlots = new Map;
    this.current = document;
  }
  _indexOf(element) {
    if (this.indexed) {
      const idx = this.formattingSlots.get(element);
      if (idx !== undefined)
        return idx;
      if (FORMATTING_TAGS[getTagID(this.treeAdapter.getTagName(element))])
        return -1;
    }
    return this.items.lastIndexOf(element, this.stackTop);
  }
  slotBelow(idx) {
    return this.indexed ? this.below[idx] : idx - 1;
  }
  slotAbove(idx) {
    if (this.indexed)
      return this.above[idx];
    return idx === this.stackTop ? -1 : idx + 1;
  }
  _isInTemplate() {
    return this.currentTagId === TAG_ID.TEMPLATE && this.treeAdapter.getNamespaceURI(this.current) === NS.HTML;
  }
  _updateCurrentElement() {
    this.current = this.items[this.stackTop];
    this.currentTagId = this.tagIDs[this.stackTop];
  }
  _nameKey(ns, tagName, create) {
    var _a, _b;
    const name = `${ns} ${tagName}`;
    let key = (_a = this.nameKeys) === null || _a === undefined ? undefined : _a.get(name);
    if (key === undefined && create) {
      (_b = this.nameKeys) !== null && _b !== undefined || (this.nameKeys = new Map);
      key = NAME_KEYS + this.nameKeys.size;
      this.nameKeys.set(name, key);
      if (key === this.keyTops.length) {
        const keyTops = new Int32Array(2 * key).fill(-1);
        keyTops.set(this.keyTops);
        this.keyTops = keyTops;
      }
    }
    return key !== null && key !== undefined ? key : -1;
  }
  _indexAll() {
    this.indexed = true;
    this.keyTops = new Int32Array(NAME_KEYS).fill(-1);
    for (let i = 0;i <= this.stackTop; i++)
      this._index(i, i - 1);
  }
  _index(slot, belowIdx) {
    const element = this.items[slot];
    const tagID = this.tagIDs[slot];
    const ns = this.treeAdapter.getNamespaceURI(element);
    let key = tagKey(ns, tagID);
    if (key === -1)
      key = this._nameKey(ns, this.treeAdapter.getTagName(element), true);
    const keyPrev = this.keyTops[key];
    this.keys[slot] = key;
    this.keyPrev[slot] = keyPrev;
    this.keyNext[slot] = -1;
    if (keyPrev !== -1)
      this.keyNext[keyPrev] = slot;
    this.keyTops[key] = slot;
    this.above[slot] = -1;
    this._link(slot, belowIdx, ns === NS.HTML);
    if (FORMATTING_TAGS[tagID])
      this.formattingSlots.set(element, slot);
  }
  _link(slot, belowIdx, isHtml) {
    const key = this.keys[slot];
    const classes = key < NAME_KEYS ? KEY_CLASSES[key] : 0;
    this.below[slot] = belowIdx;
    if (belowIdx === -1) {
      this.specials[slot] = classes & SPECIAL;
      this.listItemBoundaries[slot] = (classes & LIST_ITEM_BOUNDARY) >> 1;
      this.scopeBoundaries[slot] = (classes & SCOPE) >> 2;
      this.htmlSlots[slot] = isHtml ? slot : -1;
    } else {
      this.above[belowIdx] = slot;
      this.specials[slot] = this.specials[belowIdx] + (classes & SPECIAL);
      this.listItemBoundaries[slot] = this.listItemBoundaries[belowIdx] + ((classes & LIST_ITEM_BOUNDARY) >> 1);
      this.scopeBoundaries[slot] = this.scopeBoundaries[belowIdx] + ((classes & SCOPE) >> 2);
      this.htmlSlots[slot] = isHtml ? slot : this.htmlSlots[belowIdx];
    }
  }
  _unindex(slot) {
    const key = this.keys[slot];
    const keyPrev = this.keyPrev[slot];
    const keyNext = this.keyNext[slot];
    if (keyPrev !== -1)
      this.keyNext[keyPrev] = keyNext;
    if (keyNext === -1)
      this.keyTops[key] = keyPrev;
    else
      this.keyPrev[keyNext] = keyPrev;
    if (FORMATTING_TAGS[this.tagIDs[slot]])
      this.formattingSlots.delete(this.items[slot]);
  }
  _move(from, to) {
    const element = this.items[from];
    const key = this.keys[from];
    const keyPrev = this.keyPrev[from];
    const keyNext = this.keyNext[from];
    this.items[to] = element;
    this.tagIDs[to] = this.tagIDs[from];
    this.keys[to] = key;
    this.keyPrev[to] = keyPrev;
    this.keyNext[to] = keyNext;
    if (keyPrev !== -1)
      this.keyNext[keyPrev] = to;
    if (keyNext === -1)
      this.keyTops[key] = to;
    else
      this.keyPrev[keyNext] = to;
    if (FORMATTING_TAGS[this.tagIDs[to]])
      this.formattingSlots.set(element, to);
  }
  indexOfTopmost(tagID) {
    if (this.indexed)
      return this.keyTops[tagID];
    for (let i = this.stackTop;i >= 0; i--) {
      if (this.tagIDs[i] === tagID && this.treeAdapter.getNamespaceURI(this.items[i]) === NS.HTML)
        return i;
    }
    return -1;
  }
  indexOfTopmostOf(tagIDs) {
    if (this.indexed) {
      let top = -1;
      for (const tagID of tagIDs) {
        if (this.keyTops[tagID] > top)
          top = this.keyTops[tagID];
      }
      return top;
    }
    for (let i = this.stackTop;i >= 0; i--) {
      if (tagIDs.includes(this.tagIDs[i]) && this.treeAdapter.getNamespaceURI(this.items[i]) === NS.HTML)
        return i;
    }
    return -1;
  }
  indexOfTopmostByName(ns, tagName) {
    if (this.indexed) {
      let key = tagKey(ns, getTagID(tagName));
      if (key === -1)
        key = this._nameKey(ns, tagName, false);
      return key === -1 ? -1 : this.keyTops[key];
    }
    for (let i = this.stackTop;i >= 0; i--) {
      const element = this.items[i];
      if (this.treeAdapter.getTagName(element) === tagName && this.treeAdapter.getNamespaceURI(element) === ns) {
        return i;
      }
    }
    return -1;
  }
  indexOfTopmostHtmlElement() {
    if (this.indexed)
      return this.stackTop === -1 ? -1 : this.htmlSlots[this.stackTop];
    let i = this.stackTop;
    while (i >= 0 && this.treeAdapter.getNamespaceURI(this.items[i]) !== NS.HTML)
      i--;
    return i;
  }
  _hasAbove(idx, classes) {
    for (let i = this.stackTop;i > idx; i--) {
      const key = tagKey(this.treeAdapter.getNamespaceURI(this.items[i]), this.tagIDs[i]);
      if (key !== -1 && KEY_CLASSES[key] & classes)
        return true;
    }
    return false;
  }
  hasSpecialElementAbove(idx) {
    return this.indexed ? this.specials[this.stackTop] !== this.specials[idx] : this._hasAbove(idx, SPECIAL);
  }
  hasListItemBoundaryAbove(idx) {
    return this.indexed ? this.listItemBoundaries[this.stackTop] !== this.listItemBoundaries[idx] : this._hasAbove(idx, LIST_ITEM_BOUNDARY);
  }
  push(element, tagID) {
    const belowIdx = this.stackTop;
    this.stackTop++;
    this.depth++;
    this.items[this.stackTop] = element;
    this.current = element;
    this.tagIDs[this.stackTop] = tagID;
    this.currentTagId = tagID;
    if (this.indexed)
      this._index(this.stackTop, belowIdx);
    else if (this.depth === INDEX_DEPTH)
      this._indexAll();
    if (this._isInTemplate()) {
      this.tmplCount++;
    }
    this.handler.onItemPush(element, tagID, true);
  }
  _popCurrent() {
    if (this.tmplCount > 0 && this._isInTemplate()) {
      this.tmplCount--;
    }
    if (this.indexed) {
      this._unindex(this.stackTop);
      this.stackTop = this.below[this.stackTop];
      if (this.stackTop !== -1)
        this.above[this.stackTop] = -1;
    } else {
      this.stackTop--;
    }
    this.depth--;
    this._updateCurrentElement();
  }
  pop() {
    const popped = this.current;
    this._popCurrent();
    this.handler.onItemPop(popped, true);
  }
  replace(oldElement, newElement) {
    const idx = this._indexOf(oldElement);
    this.items[idx] = newElement;
    if (this.indexed && FORMATTING_TAGS[this.tagIDs[idx]]) {
      this.formattingSlots.delete(oldElement);
      this.formattingSlots.set(newElement, idx);
    }
    if (idx === this.stackTop) {
      this.current = newElement;
    }
  }
  replaceFormattingElement(formattingIdx, furthestBlockIdx, element, tagID) {
    const formattingElement = this.items[formattingIdx];
    if (!this.indexed) {
      this.items.splice(formattingIdx, 1);
      this.tagIDs.splice(formattingIdx, 1);
      this.handler.onItemPop(formattingElement, false);
      this.items.splice(furthestBlockIdx, 0, element);
      this.tagIDs.splice(furthestBlockIdx, 0, tagID);
      if (furthestBlockIdx === this.stackTop)
        this._updateCurrentElement();
      if (this.current && this.currentTagId !== undefined) {
        this.handler.onItemPush(this.current, this.currentTagId, furthestBlockIdx === this.stackTop);
      }
      return;
    }
    const key = this.keys[formattingIdx];
    const belowIdx = this.below[formattingIdx];
    const aboveIdx = this.above[furthestBlockIdx];
    const kept = [];
    for (let i = this.above[formattingIdx];i !== furthestBlockIdx; i = this.above[i])
      kept.push(i);
    const keyNext = this.keyNext[formattingIdx];
    this._unindex(formattingIdx);
    this.items[formattingIdx] = undefined;
    this.handler.onItemPop(formattingElement, false);
    let free = furthestBlockIdx - 1;
    while (kept.length > 0 && kept[kept.length - 1] === free) {
      kept.pop();
      free--;
    }
    for (let i = free + 1;i <= furthestBlockIdx; i++)
      this._move(i, i - 1);
    const keyPrev = keyNext === -1 ? this.keyTops[key] : this.keyPrev[keyNext];
    this.items[furthestBlockIdx] = element;
    this.tagIDs[furthestBlockIdx] = tagID;
    this.keys[furthestBlockIdx] = key;
    this.keyPrev[furthestBlockIdx] = keyPrev;
    this.keyNext[furthestBlockIdx] = keyNext;
    if (keyPrev !== -1)
      this.keyNext[keyPrev] = furthestBlockIdx;
    if (keyNext === -1)
      this.keyTops[key] = furthestBlockIdx;
    else
      this.keyPrev[keyNext] = furthestBlockIdx;
    if (FORMATTING_TAGS[tagID])
      this.formattingSlots.set(element, furthestBlockIdx);
    let prev = belowIdx;
    for (const i of kept) {
      this._link(i, prev, true);
      prev = i;
    }
    for (let i = free;i < furthestBlockIdx; i++) {
      this._link(i, prev, true);
      prev = i;
    }
    this._link(furthestBlockIdx, prev, true);
    if (aboveIdx === -1)
      this._updateCurrentElement();
    if (this.current && this.currentTagId !== undefined) {
      this.handler.onItemPush(this.current, this.currentTagId, aboveIdx === -1);
    }
  }
  popUntilTagNamePopped(tagName) {
    this.shortenToLength(Math.max(this.indexOfTopmost(tagName), 0));
  }
  shortenToLength(idx) {
    while (this.stackTop >= idx) {
      const popped = this.current;
      this._popCurrent();
      this.handler.onItemPop(popped, this.stackTop < idx);
    }
  }
  popUntilElementPopped(element) {
    const idx = this._indexOf(element);
    this.shortenToLength(Math.max(idx, 0));
  }
  popUntilNumberedHeaderPopped() {
    this.shortenToLength(Math.max(this.indexOfTopmostOf(NUMBERED_HEADERS2), 0));
  }
  popUntilTableCellPopped() {
    this.shortenToLength(Math.max(this.indexOfTopmostOf(TABLE_CELLS), 0));
  }
  popAllUpToHtmlElement() {
    this.tmplCount = 0;
    this.shortenToLength(1);
  }
  clearBackToTableContext() {
    this.shortenToLength(this.indexOfTopmostOf(TABLE_CONTEXT) + 1);
  }
  clearBackToTableBodyContext() {
    this.shortenToLength(this.indexOfTopmostOf(TABLE_BODY_CONTEXT) + 1);
  }
  clearBackToTableRowContext() {
    this.shortenToLength(this.indexOfTopmostOf(TABLE_ROW_CONTEXT) + 1);
  }
  remove(element) {
    const idx = this._indexOf(element);
    if (idx !== -1)
      this.removeAt(idx);
  }
  removeAt(idx) {
    if (idx === this.stackTop) {
      this.pop();
      return;
    }
    const element = this.items[idx];
    this.depth--;
    if (this.indexed) {
      const classes = this.keys[idx] < NAME_KEYS ? KEY_CLASSES[this.keys[idx]] : 0;
      const belowIdx = this.below[idx];
      const aboveIdx = this.above[idx];
      this._unindex(idx);
      this.items[idx] = undefined;
      this.below[aboveIdx] = belowIdx;
      if (belowIdx !== -1)
        this.above[belowIdx] = aboveIdx;
      if (classes !== 0) {
        for (let i = aboveIdx;i !== -1; i = this.above[i]) {
          this.specials[i] -= classes & SPECIAL;
          this.listItemBoundaries[i] -= (classes & LIST_ITEM_BOUNDARY) >> 1;
          this.scopeBoundaries[i] -= (classes & SCOPE) >> 2;
        }
      }
      const html = belowIdx === -1 ? -1 : this.htmlSlots[belowIdx];
      for (let i = aboveIdx;i !== -1 && this.htmlSlots[i] === idx; i = this.above[i]) {
        this.htmlSlots[i] = html;
      }
    } else {
      this.items.splice(idx, 1);
      this.tagIDs.splice(idx, 1);
      this.stackTop--;
      this._updateCurrentElement();
    }
    this.handler.onItemPop(element, false);
  }
  tryPeekProperlyNestedBodyElement() {
    return this.stackTop >= 1 && this.tagIDs[1] === TAG_ID.BODY ? this.items[1] : null;
  }
  contains(element) {
    return this._indexOf(element) > -1;
  }
  getCommonAncestor(element) {
    const idx = this._indexOf(element);
    const belowIdx = idx === -1 ? -1 : this.slotBelow(idx);
    return belowIdx === -1 ? null : this.items[belowIdx];
  }
  isRootHtmlElementCurrent() {
    return this.stackTop === 0 && this.tagIDs[0] === TAG_ID.HTML;
  }
  _isInScope(target, scope) {
    let boundary = -1;
    switch (scope) {
      case LIST_ITEM_SCOPE: {
        boundary = Math.max(this.keyTops[TAG_ID.OL], this.keyTops[TAG_ID.UL]);
        break;
      }
      case BUTTON_SCOPE: {
        boundary = this.keyTops[TAG_ID.BUTTON];
        break;
      }
      case TABLE_SCOPE: {
        boundary = Math.max(this.keyTops[TAG_ID.TABLE], this.keyTops[TAG_ID.HTML]);
        return target === -1 ? boundary === -1 : target >= boundary;
      }
      default:
    }
    return target === -1 ? boundary === -1 && (this.stackTop === -1 || this.scopeBoundaries[this.stackTop] === 0) : target >= boundary && this.scopeBoundaries[this.stackTop] === this.scopeBoundaries[target];
  }
  _scanScope(tagID, tagIDs, scope, element) {
    for (let i = this.stackTop;i >= 0; i--) {
      const key = tagKey(this.treeAdapter.getNamespaceURI(this.items[i]), this.tagIDs[i]);
      if (key === -1)
        continue;
      if ((tagIDs ? tagIDs.includes(key) : key === tagID) && (!element || this.items[i] === element))
        return true;
      if (KEY_CLASSES[key] & scope)
        return false;
    }
    return true;
  }
  hasInScope(tagName, element) {
    if (!this.indexed)
      return this._scanScope(tagName, null, SCOPE, element);
    return this._isInScope(element ? this._indexOf(element) : this.keyTops[tagName], SCOPE);
  }
  hasInListItemScope(tagName) {
    return this.indexed ? this._isInScope(this.keyTops[tagName], LIST_ITEM_SCOPE) : this._scanScope(tagName, null, LIST_ITEM_SCOPE);
  }
  hasInButtonScope(tagName) {
    return this.indexed ? this._isInScope(this.keyTops[tagName], BUTTON_SCOPE) : this._scanScope(tagName, null, BUTTON_SCOPE);
  }
  hasNumberedHeaderInScope() {
    return this.indexed ? this._isInScope(this.indexOfTopmostOf(NUMBERED_HEADERS2), SCOPE) : this._scanScope(TAG_ID.UNKNOWN, NUMBERED_HEADERS2, SCOPE);
  }
  hasInTableScope(tagName) {
    return this.indexed ? this._isInScope(this.keyTops[tagName], TABLE_SCOPE) : this._scanScope(tagName, null, TABLE_SCOPE);
  }
  hasTableBodyContextInTableScope() {
    return this.indexed ? this._isInScope(this.indexOfTopmostOf(TABLE_BODIES), TABLE_SCOPE) : this._scanScope(TAG_ID.UNKNOWN, TABLE_BODIES, TABLE_SCOPE);
  }
  hasInSelectScope(tagName) {
    for (let i = this.stackTop;i >= 0; i = this.slotBelow(i)) {
      if (this.treeAdapter.getNamespaceURI(this.items[i]) !== NS.HTML) {
        continue;
      }
      switch (this.tagIDs[i]) {
        case tagName: {
          return true;
        }
        case TAG_ID.OPTION:
        case TAG_ID.OPTGROUP: {
          break;
        }
        default: {
          return false;
        }
      }
    }
    return true;
  }
  generateImpliedEndTags() {
    while (this.currentTagId !== undefined && IMPLICIT_END_TAG_REQUIRED.has(this.currentTagId) && this.treeAdapter.getNamespaceURI(this.current) === NS.HTML) {
      this.pop();
    }
  }
  generateImpliedEndTagsThoroughly() {
    while (this.currentTagId !== undefined && IMPLICIT_END_TAG_REQUIRED_THOROUGHLY.has(this.currentTagId) && this.treeAdapter.getNamespaceURI(this.current) === NS.HTML) {
      this.pop();
    }
  }
  generateImpliedEndTagsWithExclusion(exclusionId) {
    while (this.currentTagId !== undefined && this.currentTagId !== exclusionId && IMPLICIT_END_TAG_REQUIRED_THOROUGHLY.has(this.currentTagId) && this.treeAdapter.getNamespaceURI(this.current) === NS.HTML) {
      this.pop();
    }
  }
}

// node_modules/parse5/dist/parser/formatting-element-list.js
var NOAH_ARK_CAPACITY = 3;
var EntryType;
(function(EntryType2) {
  EntryType2[EntryType2["Marker"] = 0] = "Marker";
  EntryType2[EntryType2["Element"] = 1] = "Element";
})(EntryType || (EntryType = {}));

class FormattingElementList {
  constructor() {
    this.newest = null;
    this.bookmark = null;
    this.index = null;
    this.elementEntries = new Map;
  }
  _insertElementEntry(element, token, older) {
    const newer = older === null ? null : older.newer;
    const entry = {
      type: EntryType.Element,
      element,
      token,
      older,
      newer,
      ark: null,
      olderSameTag: null,
      newerSameTag: null
    };
    if (newer === null) {
      this.newest = entry;
    } else {
      newer.older = entry;
    }
    if (older !== null) {
      older.newer = entry;
    }
    return this.index === null ? null : this._addToIndex(this.index, entry);
  }
  _addToIndex(index, entry) {
    const { tagName, attrs } = entry.token;
    const key = tagName + attrs.map(({ name, value }) => `\x00${name}\x00${value}`).sort().join("");
    let ark = index.arks.get(key);
    if (ark === undefined) {
      ark = { entries: [], key };
      index.arks.set(key, ark);
    }
    ark.entries.push(entry);
    entry.ark = ark;
    this.elementEntries.set(entry.element, entry);
    let head = index.tagNames.get(tagName);
    if (head === undefined) {
      head = { olderSameTag: null };
      index.tagNames.set(tagName, head);
    }
    entry.olderSameTag = head.olderSameTag;
    entry.newerSameTag = head;
    if (head.olderSameTag !== null) {
      head.olderSameTag.newerSameTag = entry;
    }
    head.olderSameTag = entry;
    return ark;
  }
  insertMarker() {
    if (this.index === null) {
      for (let entry = this.newest;entry !== null && entry.type === EntryType.Element; entry = entry.older) {
        this.elementEntries.set(entry.element, entry);
      }
    }
    const marker = {
      type: EntryType.Marker,
      older: this.newest,
      newer: null,
      outerIndex: this.index
    };
    if (this.newest !== null) {
      this.newest.newer = marker;
    }
    this.newest = marker;
    this.index = null;
  }
  pushElement(element, token) {
    if (this.index === null) {
      let oldest = null;
      let count = 0;
      for (let entry = this.newest;entry !== null && entry.type === EntryType.Element; entry = entry.older) {
        oldest = entry;
        count++;
      }
      if (count >= NOAH_ARK_CAPACITY) {
        this.index = { arks: new Map, tagNames: new Map };
        for (let entry = oldest;entry !== null && entry.type === EntryType.Element; entry = entry.newer) {
          this._addToIndex(this.index, entry);
        }
      }
    }
    const ark = this._insertElementEntry(element, token, this.newest);
    if (ark !== null && ark.entries.length > NOAH_ARK_CAPACITY) {
      this.removeEntry(ark.entries[0]);
    }
  }
  insertElementAfterBookmark(element, token) {
    const { bookmark } = this;
    this.bookmark = null;
    this._insertElementEntry(element, token, bookmark);
  }
  removeEntry(entry) {
    var _a;
    if (entry.newer === null ? this.newest !== entry : entry.newer.older !== entry) {
      return;
    }
    this.elementEntries.delete(entry.element);
    if (entry.newer === null) {
      this.newest = entry.older;
    } else {
      entry.newer.older = entry.older;
    }
    if (entry.older !== null) {
      entry.older.newer = entry.newer;
    }
    if (entry.ark !== null) {
      const { entries, key } = entry.ark;
      entries.splice(entries.indexOf(entry), 1);
      if (entries.length === 0)
        (_a = this.index) === null || _a === undefined || _a.arks.delete(key);
    }
    if (entry.newerSameTag !== null) {
      entry.newerSameTag.olderSameTag = entry.olderSameTag;
      if (entry.olderSameTag !== null) {
        entry.olderSameTag.newerSameTag = entry.newerSameTag;
      }
    }
  }
  replaceElement(entry, element) {
    if (this.elementEntries.delete(entry.element)) {
      this.elementEntries.set(element, entry);
    }
    entry.element = element;
  }
  clearToLastMarker() {
    let marker = this.newest;
    for (;marker !== null && marker.type === EntryType.Element; marker = marker.older) {
      this.elementEntries.delete(marker.element);
    }
    this.newest = marker === null ? null : marker.older;
    this.index = marker === null ? null : marker.outerIndex;
    if (this.newest !== null) {
      this.newest.newer = null;
    }
  }
  getElementEntryInScopeWithTagName(tagName) {
    var _a, _b;
    if (this.index !== null) {
      return (_b = (_a = this.index.tagNames.get(tagName)) === null || _a === undefined ? undefined : _a.olderSameTag) !== null && _b !== undefined ? _b : null;
    }
    for (let entry = this.newest;entry !== null && entry.type === EntryType.Element; entry = entry.older) {
      if (entry.token.tagName === tagName) {
        return entry;
      }
    }
    return null;
  }
  getElementEntry(element) {
    if (this.index === null) {
      for (let entry = this.newest;entry !== null && entry.type === EntryType.Element; entry = entry.older) {
        if (entry.element === element) {
          return entry;
        }
      }
    }
    return this.elementEntries.get(element);
  }
}

// node_modules/parse5/dist/tree-adapters/default.js
var attrListIndexes = new WeakMap;
var defaultTreeAdapter = {
  createDocument() {
    return {
      nodeName: "#document",
      mode: DOCUMENT_MODE.NO_QUIRKS,
      childNodes: []
    };
  },
  createDocumentFragment() {
    return {
      nodeName: "#document-fragment",
      childNodes: []
    };
  },
  createElement(tagName, namespaceURI, attrs) {
    return {
      nodeName: tagName,
      tagName,
      attrs,
      namespaceURI,
      childNodes: [],
      parentNode: null
    };
  },
  createCommentNode(data) {
    return {
      nodeName: "#comment",
      data,
      parentNode: null
    };
  },
  createTextNode(value) {
    return {
      nodeName: "#text",
      value,
      parentNode: null
    };
  },
  appendChild(parentNode, newNode) {
    parentNode.childNodes.push(newNode);
    newNode.parentNode = parentNode;
  },
  insertBefore(parentNode, newNode, referenceNode) {
    const { childNodes } = parentNode;
    const insertionIdx = childNodes[childNodes.length - 1] === referenceNode ? childNodes.length - 1 : childNodes.indexOf(referenceNode);
    childNodes.splice(insertionIdx, 0, newNode);
    newNode.parentNode = parentNode;
  },
  setTemplateContent(templateElement, contentElement) {
    templateElement.content = contentElement;
  },
  getTemplateContent(templateElement) {
    return templateElement.content;
  },
  setDocumentType(document, name, publicId, systemId) {
    const doctypeNode = document.childNodes.find((node) => node.nodeName === "#documentType");
    if (doctypeNode) {
      doctypeNode.name = name;
      doctypeNode.publicId = publicId;
      doctypeNode.systemId = systemId;
    } else {
      const node = {
        nodeName: "#documentType",
        name,
        publicId,
        systemId,
        parentNode: null
      };
      defaultTreeAdapter.appendChild(document, node);
    }
  },
  setDocumentMode(document, mode) {
    document.mode = mode;
  },
  getDocumentMode(document) {
    return document.mode;
  },
  detachNode(node) {
    if (node.parentNode) {
      const { childNodes } = node.parentNode;
      const idx = childNodes[childNodes.length - 1] === node ? childNodes.length - 1 : childNodes.indexOf(node);
      childNodes.splice(idx, 1);
      node.parentNode = null;
    }
  },
  insertText(parentNode, text2) {
    if (parentNode.childNodes.length > 0) {
      const prevNode = parentNode.childNodes[parentNode.childNodes.length - 1];
      if (defaultTreeAdapter.isTextNode(prevNode)) {
        prevNode.value += text2;
        return;
      }
    }
    defaultTreeAdapter.appendChild(parentNode, defaultTreeAdapter.createTextNode(text2));
  },
  insertTextBefore(parentNode, text2, referenceNode) {
    const { childNodes } = parentNode;
    const referenceIdx = childNodes[childNodes.length - 1] === referenceNode ? childNodes.length - 1 : childNodes.indexOf(referenceNode);
    const prevNode = childNodes[referenceIdx - 1];
    if (prevNode && defaultTreeAdapter.isTextNode(prevNode)) {
      prevNode.value += text2;
    } else {
      defaultTreeAdapter.insertBefore(parentNode, defaultTreeAdapter.createTextNode(text2), referenceNode);
    }
  },
  adoptAttributes(recipient, attrs) {
    if (attrs.length === 0 || attrs === recipient.attrs)
      return;
    const cached = attrListIndexes.get(recipient.attrs);
    const isIndexed = (cached === null || cached === undefined ? undefined : cached.size) === recipient.attrs.length && attrs.every(({ name }) => {
      var _a;
      const index = cached.get(name);
      return index === undefined || ((_a = recipient.attrs[index]) === null || _a === undefined ? undefined : _a.name) === name;
    });
    const recipientAttrsMap = isIndexed ? cached : new Map;
    if (!isIndexed) {
      for (let i = 0;i < recipient.attrs.length; i++) {
        const attr2 = recipient.attrs[i];
        if (attr2 !== undefined)
          recipientAttrsMap.set(attr2.name, i);
      }
      attrListIndexes.set(recipient.attrs, recipientAttrsMap);
    }
    const adoptedFrom = recipient.attrs.length;
    for (let j = 0;j < attrs.length; j++) {
      if (!recipientAttrsMap.has(attrs[j].name)) {
        recipient.attrs.push(attrs[j]);
      }
    }
    for (let j = adoptedFrom;j < recipient.attrs.length; j++) {
      recipientAttrsMap.set(recipient.attrs[j].name, j);
    }
    if (recipientAttrsMap.size !== recipient.attrs.length) {
      attrListIndexes.delete(recipient.attrs);
    }
  },
  getFirstChild(node) {
    return node.childNodes[0];
  },
  getChildNodes(node) {
    return node.childNodes;
  },
  getParentNode(node) {
    return node.parentNode;
  },
  getAttrList(element) {
    return element.attrs;
  },
  getTagName(element) {
    return element.tagName;
  },
  getNamespaceURI(element) {
    return element.namespaceURI;
  },
  getTextNodeContent(textNode) {
    return textNode.value;
  },
  getCommentNodeContent(commentNode) {
    return commentNode.data;
  },
  getDocumentTypeNodeName(doctypeNode) {
    return doctypeNode.name;
  },
  getDocumentTypeNodePublicId(doctypeNode) {
    return doctypeNode.publicId;
  },
  getDocumentTypeNodeSystemId(doctypeNode) {
    return doctypeNode.systemId;
  },
  isTextNode(node) {
    return node.nodeName === "#text";
  },
  isCommentNode(node) {
    return node.nodeName === "#comment";
  },
  isDocumentTypeNode(node) {
    return node.nodeName === "#documentType";
  },
  isElementNode(node) {
    return Object.prototype.hasOwnProperty.call(node, "tagName");
  },
  setNodeSourceCodeLocation(node, location) {
    node.sourceCodeLocation = location;
  },
  getNodeSourceCodeLocation(node) {
    return node.sourceCodeLocation;
  },
  updateNodeSourceCodeLocation(node, endLocation) {
    node.sourceCodeLocation = { ...node.sourceCodeLocation, ...endLocation };
  }
};

// node_modules/parse5/dist/common/doctype.js
var VALID_DOCTYPE_NAME = "html";
var VALID_SYSTEM_ID = "about:legacy-compat";
var QUIRKS_MODE_SYSTEM_ID = "http://www.ibm.com/data/dtd/v11/ibmxhtml1-transitional.dtd";
var QUIRKS_MODE_PUBLIC_ID_PREFIXES = [
  "+//silmaril//dtd html pro v0r11 19970101//",
  "-//as//dtd html 3.0 aswedit + extensions//",
  "-//advasoft ltd//dtd html 3.0 aswedit + extensions//",
  "-//ietf//dtd html 2.0 level 1//",
  "-//ietf//dtd html 2.0 level 2//",
  "-//ietf//dtd html 2.0 strict level 1//",
  "-//ietf//dtd html 2.0 strict level 2//",
  "-//ietf//dtd html 2.0 strict//",
  "-//ietf//dtd html 2.0//",
  "-//ietf//dtd html 2.1e//",
  "-//ietf//dtd html 3.0//",
  "-//ietf//dtd html 3.2 final//",
  "-//ietf//dtd html 3.2//",
  "-//ietf//dtd html 3//",
  "-//ietf//dtd html level 0//",
  "-//ietf//dtd html level 1//",
  "-//ietf//dtd html level 2//",
  "-//ietf//dtd html level 3//",
  "-//ietf//dtd html strict level 0//",
  "-//ietf//dtd html strict level 1//",
  "-//ietf//dtd html strict level 2//",
  "-//ietf//dtd html strict level 3//",
  "-//ietf//dtd html strict//",
  "-//ietf//dtd html//",
  "-//metrius//dtd metrius presentational//",
  "-//microsoft//dtd internet explorer 2.0 html strict//",
  "-//microsoft//dtd internet explorer 2.0 html//",
  "-//microsoft//dtd internet explorer 2.0 tables//",
  "-//microsoft//dtd internet explorer 3.0 html strict//",
  "-//microsoft//dtd internet explorer 3.0 html//",
  "-//microsoft//dtd internet explorer 3.0 tables//",
  "-//netscape comm. corp.//dtd html//",
  "-//netscape comm. corp.//dtd strict html//",
  "-//o'reilly and associates//dtd html 2.0//",
  "-//o'reilly and associates//dtd html extended 1.0//",
  "-//o'reilly and associates//dtd html extended relaxed 1.0//",
  "-//sq//dtd html 2.0 hotmetal + extensions//",
  "-//softquad software//dtd hotmetal pro 6.0::19990601::extensions to html 4.0//",
  "-//softquad//dtd hotmetal pro 4.0::19971010::extensions to html 4.0//",
  "-//spyglass//dtd html 2.0 extended//",
  "-//sun microsystems corp.//dtd hotjava html//",
  "-//sun microsystems corp.//dtd hotjava strict html//",
  "-//w3c//dtd html 3 1995-03-24//",
  "-//w3c//dtd html 3.2 draft//",
  "-//w3c//dtd html 3.2 final//",
  "-//w3c//dtd html 3.2//",
  "-//w3c//dtd html 3.2s draft//",
  "-//w3c//dtd html 4.0 frameset//",
  "-//w3c//dtd html 4.0 transitional//",
  "-//w3c//dtd html experimental 19960712//",
  "-//w3c//dtd html experimental 970421//",
  "-//w3c//dtd w3 html//",
  "-//w3o//dtd w3 html 3.0//",
  "-//webtechs//dtd mozilla html 2.0//",
  "-//webtechs//dtd mozilla html//"
];
var QUIRKS_MODE_NO_SYSTEM_ID_PUBLIC_ID_PREFIXES = [
  ...QUIRKS_MODE_PUBLIC_ID_PREFIXES,
  "-//w3c//dtd html 4.01 frameset//",
  "-//w3c//dtd html 4.01 transitional//"
];
var QUIRKS_MODE_PUBLIC_IDS = new Set([
  "-//w3o//dtd w3 html strict 3.0//en//",
  "-/w3c/dtd html 4.0 transitional/en",
  "html"
]);
var LIMITED_QUIRKS_PUBLIC_ID_PREFIXES = ["-//w3c//dtd xhtml 1.0 frameset//", "-//w3c//dtd xhtml 1.0 transitional//"];
var LIMITED_QUIRKS_WITH_SYSTEM_ID_PUBLIC_ID_PREFIXES = [
  ...LIMITED_QUIRKS_PUBLIC_ID_PREFIXES,
  "-//w3c//dtd html 4.01 frameset//",
  "-//w3c//dtd html 4.01 transitional//"
];
function hasPrefix(publicId, prefixes) {
  return prefixes.some((prefix) => publicId.startsWith(prefix));
}
function isConforming(token) {
  return token.name === VALID_DOCTYPE_NAME && token.publicId === null && (token.systemId === null || token.systemId === VALID_SYSTEM_ID);
}
function getDocumentMode(token) {
  if (token.name !== VALID_DOCTYPE_NAME) {
    return DOCUMENT_MODE.QUIRKS;
  }
  const { systemId } = token;
  if (systemId && systemId.toLowerCase() === QUIRKS_MODE_SYSTEM_ID) {
    return DOCUMENT_MODE.QUIRKS;
  }
  let { publicId } = token;
  if (publicId !== null) {
    publicId = publicId.toLowerCase();
    if (QUIRKS_MODE_PUBLIC_IDS.has(publicId)) {
      return DOCUMENT_MODE.QUIRKS;
    }
    let prefixes = systemId === null ? QUIRKS_MODE_NO_SYSTEM_ID_PUBLIC_ID_PREFIXES : QUIRKS_MODE_PUBLIC_ID_PREFIXES;
    if (hasPrefix(publicId, prefixes)) {
      return DOCUMENT_MODE.QUIRKS;
    }
    prefixes = systemId === null ? LIMITED_QUIRKS_PUBLIC_ID_PREFIXES : LIMITED_QUIRKS_WITH_SYSTEM_ID_PUBLIC_ID_PREFIXES;
    if (hasPrefix(publicId, prefixes)) {
      return DOCUMENT_MODE.LIMITED_QUIRKS;
    }
  }
  return DOCUMENT_MODE.NO_QUIRKS;
}

// node_modules/parse5/dist/common/foreign-content.js
var MIME_TYPES = {
  TEXT_HTML: "text/html",
  APPLICATION_XML: "application/xhtml+xml"
};
var DEFINITION_URL_ATTR = "definitionurl";
var ADJUSTED_DEFINITION_URL_ATTR = "definitionURL";
var SVG_ATTRS_ADJUSTMENT_MAP = new Map([
  "attributeName",
  "attributeType",
  "baseFrequency",
  "baseProfile",
  "calcMode",
  "clipPathUnits",
  "diffuseConstant",
  "edgeMode",
  "filterUnits",
  "glyphRef",
  "gradientTransform",
  "gradientUnits",
  "kernelMatrix",
  "kernelUnitLength",
  "keyPoints",
  "keySplines",
  "keyTimes",
  "lengthAdjust",
  "limitingConeAngle",
  "markerHeight",
  "markerUnits",
  "markerWidth",
  "maskContentUnits",
  "maskUnits",
  "numOctaves",
  "pathLength",
  "patternContentUnits",
  "patternTransform",
  "patternUnits",
  "pointsAtX",
  "pointsAtY",
  "pointsAtZ",
  "preserveAlpha",
  "preserveAspectRatio",
  "primitiveUnits",
  "refX",
  "refY",
  "repeatCount",
  "repeatDur",
  "requiredExtensions",
  "requiredFeatures",
  "specularConstant",
  "specularExponent",
  "spreadMethod",
  "startOffset",
  "stdDeviation",
  "stitchTiles",
  "surfaceScale",
  "systemLanguage",
  "tableValues",
  "targetX",
  "targetY",
  "textLength",
  "viewBox",
  "viewTarget",
  "xChannelSelector",
  "yChannelSelector",
  "zoomAndPan"
].map((attr2) => [attr2.toLowerCase(), attr2]));
var XML_ATTRS_ADJUSTMENT_MAP = new Map([
  ["xlink:actuate", { prefix: "xlink", name: "actuate", namespace: NS.XLINK }],
  ["xlink:arcrole", { prefix: "xlink", name: "arcrole", namespace: NS.XLINK }],
  ["xlink:href", { prefix: "xlink", name: "href", namespace: NS.XLINK }],
  ["xlink:role", { prefix: "xlink", name: "role", namespace: NS.XLINK }],
  ["xlink:show", { prefix: "xlink", name: "show", namespace: NS.XLINK }],
  ["xlink:title", { prefix: "xlink", name: "title", namespace: NS.XLINK }],
  ["xlink:type", { prefix: "xlink", name: "type", namespace: NS.XLINK }],
  ["xml:lang", { prefix: "xml", name: "lang", namespace: NS.XML }],
  ["xml:space", { prefix: "xml", name: "space", namespace: NS.XML }],
  ["xmlns", { prefix: "", name: "xmlns", namespace: NS.XMLNS }],
  ["xmlns:xlink", { prefix: "xmlns", name: "xlink", namespace: NS.XMLNS }]
]);
var SVG_TAG_NAMES_ADJUSTMENT_MAP = new Map([
  "altGlyph",
  "altGlyphDef",
  "altGlyphItem",
  "animateColor",
  "animateMotion",
  "animateTransform",
  "clipPath",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feImage",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence",
  "foreignObject",
  "glyphRef",
  "linearGradient",
  "radialGradient",
  "textPath"
].map((tn) => [tn.toLowerCase(), tn]));
var EXITS_FOREIGN_CONTENT = new Set([
  TAG_ID.B,
  TAG_ID.BIG,
  TAG_ID.BLOCKQUOTE,
  TAG_ID.BODY,
  TAG_ID.BR,
  TAG_ID.CENTER,
  TAG_ID.CODE,
  TAG_ID.DD,
  TAG_ID.DIV,
  TAG_ID.DL,
  TAG_ID.DT,
  TAG_ID.EM,
  TAG_ID.EMBED,
  TAG_ID.H1,
  TAG_ID.H2,
  TAG_ID.H3,
  TAG_ID.H4,
  TAG_ID.H5,
  TAG_ID.H6,
  TAG_ID.HEAD,
  TAG_ID.HR,
  TAG_ID.I,
  TAG_ID.IMG,
  TAG_ID.LI,
  TAG_ID.LISTING,
  TAG_ID.MENU,
  TAG_ID.META,
  TAG_ID.NOBR,
  TAG_ID.OL,
  TAG_ID.P,
  TAG_ID.PRE,
  TAG_ID.RUBY,
  TAG_ID.S,
  TAG_ID.SMALL,
  TAG_ID.SPAN,
  TAG_ID.STRONG,
  TAG_ID.STRIKE,
  TAG_ID.SUB,
  TAG_ID.SUP,
  TAG_ID.TABLE,
  TAG_ID.TT,
  TAG_ID.U,
  TAG_ID.UL,
  TAG_ID.VAR
]);
function causesExit(startTagToken) {
  const tn = startTagToken.tagID;
  const isFontWithAttrs = tn === TAG_ID.FONT && startTagToken.attrs.some(({ name }) => name === ATTRS.COLOR || name === ATTRS.SIZE || name === ATTRS.FACE);
  return isFontWithAttrs || EXITS_FOREIGN_CONTENT.has(tn);
}
function adjustTokenMathMLAttrs(token) {
  for (let i = 0;i < token.attrs.length; i++) {
    if (token.attrs[i].name === DEFINITION_URL_ATTR) {
      token.attrs[i].name = ADJUSTED_DEFINITION_URL_ATTR;
      break;
    }
  }
}
function adjustTokenSVGAttrs(token) {
  for (let i = 0;i < token.attrs.length; i++) {
    const adjustedAttrName = SVG_ATTRS_ADJUSTMENT_MAP.get(token.attrs[i].name);
    if (adjustedAttrName != null) {
      token.attrs[i].name = adjustedAttrName;
    }
  }
}
function adjustTokenXMLAttrs(token) {
  for (let i = 0;i < token.attrs.length; i++) {
    const adjustedAttrEntry = XML_ATTRS_ADJUSTMENT_MAP.get(token.attrs[i].name);
    if (adjustedAttrEntry) {
      token.attrs[i].prefix = adjustedAttrEntry.prefix;
      token.attrs[i].name = adjustedAttrEntry.name;
      token.attrs[i].namespace = adjustedAttrEntry.namespace;
    }
  }
}
function adjustTokenSVGTagName(token) {
  const adjustedTagName = SVG_TAG_NAMES_ADJUSTMENT_MAP.get(token.tagName);
  if (adjustedTagName != null) {
    token.tagName = adjustedTagName;
    token.tagID = getTagID(token.tagName);
  }
}
function isMathMLTextIntegrationPoint(tn, ns) {
  return ns === NS.MATHML && (tn === TAG_ID.MI || tn === TAG_ID.MO || tn === TAG_ID.MN || tn === TAG_ID.MS || tn === TAG_ID.MTEXT);
}
function isHtmlIntegrationPoint(tn, ns, attrs) {
  if (ns === NS.MATHML && tn === TAG_ID.ANNOTATION_XML) {
    for (let i = 0;i < attrs.length; i++) {
      if (attrs[i].name === ATTRS.ENCODING) {
        const value = attrs[i].value.toLowerCase();
        return value === MIME_TYPES.TEXT_HTML || value === MIME_TYPES.APPLICATION_XML;
      }
    }
  }
  return ns === NS.SVG && (tn === TAG_ID.FOREIGN_OBJECT || tn === TAG_ID.DESC || tn === TAG_ID.TITLE);
}
function isIntegrationPoint(tn, ns, attrs, foreignNS) {
  return (!foreignNS || foreignNS === NS.HTML) && isHtmlIntegrationPoint(tn, ns, attrs) || (!foreignNS || foreignNS === NS.MATHML) && isMathMLTextIntegrationPoint(tn, ns);
}

// node_modules/parse5/dist/parser/index.js
var INSERTION_MODE_TAGS = [
  TAG_ID.TR,
  TAG_ID.TBODY,
  TAG_ID.THEAD,
  TAG_ID.TFOOT,
  TAG_ID.CAPTION,
  TAG_ID.COLGROUP,
  TAG_ID.TABLE,
  TAG_ID.FRAMESET,
  TAG_ID.SELECT,
  TAG_ID.TEMPLATE,
  TAG_ID.TD,
  TAG_ID.TH,
  TAG_ID.HEAD,
  TAG_ID.BODY,
  TAG_ID.HTML
];
var HIDDEN_INPUT_TYPE = "hidden";
var EMPTY_ATTRS = [];
var AA_OUTER_LOOP_ITER = 8;
var AA_INNER_LOOP_ITER = 3;
var InsertionMode;
(function(InsertionMode2) {
  InsertionMode2[InsertionMode2["INITIAL"] = 0] = "INITIAL";
  InsertionMode2[InsertionMode2["BEFORE_HTML"] = 1] = "BEFORE_HTML";
  InsertionMode2[InsertionMode2["BEFORE_HEAD"] = 2] = "BEFORE_HEAD";
  InsertionMode2[InsertionMode2["IN_HEAD"] = 3] = "IN_HEAD";
  InsertionMode2[InsertionMode2["IN_HEAD_NO_SCRIPT"] = 4] = "IN_HEAD_NO_SCRIPT";
  InsertionMode2[InsertionMode2["AFTER_HEAD"] = 5] = "AFTER_HEAD";
  InsertionMode2[InsertionMode2["IN_BODY"] = 6] = "IN_BODY";
  InsertionMode2[InsertionMode2["TEXT"] = 7] = "TEXT";
  InsertionMode2[InsertionMode2["IN_TABLE"] = 8] = "IN_TABLE";
  InsertionMode2[InsertionMode2["IN_TABLE_TEXT"] = 9] = "IN_TABLE_TEXT";
  InsertionMode2[InsertionMode2["IN_CAPTION"] = 10] = "IN_CAPTION";
  InsertionMode2[InsertionMode2["IN_COLUMN_GROUP"] = 11] = "IN_COLUMN_GROUP";
  InsertionMode2[InsertionMode2["IN_TABLE_BODY"] = 12] = "IN_TABLE_BODY";
  InsertionMode2[InsertionMode2["IN_ROW"] = 13] = "IN_ROW";
  InsertionMode2[InsertionMode2["IN_CELL"] = 14] = "IN_CELL";
  InsertionMode2[InsertionMode2["IN_SELECT"] = 15] = "IN_SELECT";
  InsertionMode2[InsertionMode2["IN_SELECT_IN_TABLE"] = 16] = "IN_SELECT_IN_TABLE";
  InsertionMode2[InsertionMode2["IN_TEMPLATE"] = 17] = "IN_TEMPLATE";
  InsertionMode2[InsertionMode2["AFTER_BODY"] = 18] = "AFTER_BODY";
  InsertionMode2[InsertionMode2["IN_FRAMESET"] = 19] = "IN_FRAMESET";
  InsertionMode2[InsertionMode2["AFTER_FRAMESET"] = 20] = "AFTER_FRAMESET";
  InsertionMode2[InsertionMode2["AFTER_AFTER_BODY"] = 21] = "AFTER_AFTER_BODY";
  InsertionMode2[InsertionMode2["AFTER_AFTER_FRAMESET"] = 22] = "AFTER_AFTER_FRAMESET";
})(InsertionMode || (InsertionMode = {}));
var BASE_LOC = {
  startLine: -1,
  startCol: -1,
  startOffset: -1,
  endLine: -1,
  endCol: -1,
  endOffset: -1
};
var TABLE_STRUCTURE_TAGS = new Set([TAG_ID.TABLE, TAG_ID.TBODY, TAG_ID.TFOOT, TAG_ID.THEAD, TAG_ID.TR]);
var defaultParserOptions = {
  scriptingEnabled: true,
  sourceCodeLocationInfo: false,
  treeAdapter: defaultTreeAdapter,
  onParseError: null
};

class Parser2 {
  constructor(options, document, fragmentContext = null, scriptHandler = null) {
    this.fragmentContext = fragmentContext;
    this.scriptHandler = scriptHandler;
    this.currentToken = null;
    this.stopped = false;
    this.insertionMode = InsertionMode.INITIAL;
    this.originalInsertionMode = InsertionMode.INITIAL;
    this.headElement = null;
    this.formElement = null;
    this.currentNotInHTML = false;
    this.tmplInsertionModeStack = [];
    this.pendingCharacterTokens = [];
    this.hasNonWhitespacePendingCharacterToken = false;
    this.framesetOk = true;
    this.skipNextNewLine = false;
    this.fosterParentingEnabled = false;
    this.options = {
      ...defaultParserOptions,
      ...options
    };
    this.treeAdapter = this.options.treeAdapter;
    this.onParseError = this.options.onParseError;
    if (this.onParseError) {
      this.options.sourceCodeLocationInfo = true;
    }
    this.document = document !== null && document !== undefined ? document : this.treeAdapter.createDocument();
    this.tokenizer = new Tokenizer(this.options, this);
    this.activeFormattingElements = new FormattingElementList;
    this.fragmentContextID = fragmentContext ? getTagID(this.treeAdapter.getTagName(fragmentContext)) : TAG_ID.UNKNOWN;
    this._setContextModes(fragmentContext !== null && fragmentContext !== undefined ? fragmentContext : this.document, this.fragmentContextID);
    this.openElements = new OpenElementStack(this.document, this.treeAdapter, this);
  }
  static parse(html, options) {
    const parser = new this(options);
    parser.tokenizer.write(html, true);
    return parser.document;
  }
  static getFragmentParser(fragmentContext, options) {
    const opts = {
      ...defaultParserOptions,
      ...options
    };
    fragmentContext !== null && fragmentContext !== undefined || (fragmentContext = opts.treeAdapter.createElement(TAG_NAMES.TEMPLATE, NS.HTML, []));
    const documentMock = opts.treeAdapter.createElement("documentmock", NS.HTML, []);
    const parser = new this(opts, documentMock, fragmentContext);
    if (parser.fragmentContextID === TAG_ID.TEMPLATE) {
      parser.tmplInsertionModeStack.push(InsertionMode.IN_TEMPLATE);
    }
    parser._initTokenizerForFragmentParsing();
    parser._insertFakeRootElement();
    parser._resetInsertionMode();
    parser._findFormInFragmentContext();
    return parser;
  }
  getFragment() {
    const rootElement = this.treeAdapter.getFirstChild(this.document);
    const fragment = this.treeAdapter.createDocumentFragment();
    this._adoptNodes(rootElement, fragment);
    return fragment;
  }
  _err(token, code, beforeToken) {
    var _a;
    if (!this.onParseError)
      return;
    const loc = (_a = token.location) !== null && _a !== undefined ? _a : BASE_LOC;
    const err = {
      code,
      startLine: loc.startLine,
      startCol: loc.startCol,
      startOffset: loc.startOffset,
      endLine: beforeToken ? loc.startLine : loc.endLine,
      endCol: beforeToken ? loc.startCol : loc.endCol,
      endOffset: beforeToken ? loc.startOffset : loc.endOffset
    };
    this.onParseError(err);
  }
  onItemPush(node, tid, isTop) {
    var _a, _b;
    (_b = (_a = this.treeAdapter).onItemPush) === null || _b === undefined || _b.call(_a, node);
    if (isTop && this.openElements.stackTop > 0)
      this._setContextModes(node, tid);
  }
  onItemPop(node, isTop) {
    var _a, _b, _c;
    if (this.options.sourceCodeLocationInfo) {
      this._setEndLocation(node, this.currentToken);
    }
    (_b = (_a = this.treeAdapter).onItemPop) === null || _b === undefined || _b.call(_a, node, this.openElements.current);
    (_c = this.annotationXmlIntegrationPoints) === null || _c === undefined || _c.delete(node);
    if (isTop) {
      let current;
      let currentTagId;
      if (this.openElements.stackTop === 0 && this.fragmentContext) {
        current = this.fragmentContext;
        currentTagId = this.fragmentContextID;
      } else {
        ({ current, currentTagId } = this.openElements);
      }
      this._setContextModes(current, currentTagId);
    }
  }
  _setContextModes(current, tid) {
    const isHTML = current === this.document || current && this.treeAdapter.getNamespaceURI(current) === NS.HTML;
    this.currentNotInHTML = !isHTML;
    this.tokenizer.inForeignNode = !isHTML && current !== undefined && tid !== undefined && !this._isIntegrationPoint(tid, current);
  }
  _switchToTextParsing(currentToken, nextTokenizerState) {
    this._insertElement(currentToken, NS.HTML);
    this.tokenizer.state = nextTokenizerState;
    this.originalInsertionMode = this.insertionMode;
    this.insertionMode = InsertionMode.TEXT;
  }
  switchToPlaintextParsing() {
    this.insertionMode = InsertionMode.TEXT;
    this.originalInsertionMode = InsertionMode.IN_BODY;
    this.tokenizer.state = TokenizerMode.PLAINTEXT;
  }
  _getAdjustedCurrentElement() {
    return this.openElements.stackTop === 0 && this.fragmentContext ? this.fragmentContext : this.openElements.current;
  }
  _findFormInFragmentContext() {
    let node = this.fragmentContext;
    while (node) {
      if (this.treeAdapter.getTagName(node) === TAG_NAMES.FORM && this.treeAdapter.getNamespaceURI(node) === NS.HTML) {
        this.formElement = node;
        break;
      }
      node = this.treeAdapter.getParentNode(node);
    }
  }
  _initTokenizerForFragmentParsing() {
    if (!this.fragmentContext || this.treeAdapter.getNamespaceURI(this.fragmentContext) !== NS.HTML) {
      return;
    }
    switch (this.fragmentContextID) {
      case TAG_ID.TITLE:
      case TAG_ID.TEXTAREA: {
        this.tokenizer.state = TokenizerMode.RCDATA;
        break;
      }
      case TAG_ID.STYLE:
      case TAG_ID.XMP:
      case TAG_ID.IFRAME:
      case TAG_ID.NOEMBED:
      case TAG_ID.NOFRAMES:
      case TAG_ID.NOSCRIPT: {
        this.tokenizer.state = TokenizerMode.RAWTEXT;
        break;
      }
      case TAG_ID.SCRIPT: {
        this.tokenizer.state = TokenizerMode.SCRIPT_DATA;
        break;
      }
      case TAG_ID.PLAINTEXT: {
        this.tokenizer.state = TokenizerMode.PLAINTEXT;
        break;
      }
      default:
    }
  }
  _setDocumentType(token) {
    const name = token.name || "";
    const publicId = token.publicId || "";
    const systemId = token.systemId || "";
    this.treeAdapter.setDocumentType(this.document, name, publicId, systemId);
    if (token.location) {
      const documentChildren = this.treeAdapter.getChildNodes(this.document);
      const docTypeNode = documentChildren.find((node) => this.treeAdapter.isDocumentTypeNode(node));
      if (docTypeNode) {
        this.treeAdapter.setNodeSourceCodeLocation(docTypeNode, token.location);
      }
    }
  }
  _attachElementToTree(element, location, insertionLocation) {
    if (this.options.sourceCodeLocationInfo) {
      const loc = location && {
        ...location,
        startTag: location
      };
      this.treeAdapter.setNodeSourceCodeLocation(element, loc);
    }
    if (insertionLocation.beforeElement) {
      this.treeAdapter.insertBefore(insertionLocation.parent, element, insertionLocation.beforeElement);
    } else {
      this.treeAdapter.appendChild(insertionLocation.parent, element);
    }
  }
  _getInsertionLocation() {
    var _a;
    if (this._shouldFosterParentOnInsertion()) {
      return this._findFosterParentingLocation();
    }
    return {
      parent: (_a = this.openElements.currentTmplContentOrNode) !== null && _a !== undefined ? _a : this.document,
      beforeElement: null
    };
  }
  _createElement(tagName, namespaceURI, attrs, intendedParent) {
    var _a, _b;
    const element = this.treeAdapter.createElement(tagName, namespaceURI, attrs);
    (_b = (_a = this.treeAdapter).onElementCreated) === null || _b === undefined || _b.call(_a, element, {
      intendedParent,
      formElement: this.formElement,
      isInTemplate: this.openElements.tmplCount > 0
    });
    return element;
  }
  _appendElement(token, namespaceURI) {
    const insertionLocation = this._getInsertionLocation();
    const element = this._createElement(token.tagName, namespaceURI, token.attrs, insertionLocation.parent);
    this._attachElementToTree(element, token.location, insertionLocation);
  }
  _insertElement(token, namespaceURI) {
    const insertionLocation = this._getInsertionLocation();
    const element = this._createElement(token.tagName, namespaceURI, token.attrs, insertionLocation.parent);
    this._attachElementToTree(element, token.location, insertionLocation);
    this.openElements.push(element, token.tagID);
  }
  _insertFakeElement(tagName, tagID) {
    const insertionLocation = this._getInsertionLocation();
    const element = this._createElement(tagName, NS.HTML, [], insertionLocation.parent);
    this._attachElementToTree(element, null, insertionLocation);
    this.openElements.push(element, tagID);
  }
  _insertTemplate(token) {
    const insertionLocation = this._getInsertionLocation();
    const tmpl = this._createElement(token.tagName, NS.HTML, token.attrs, insertionLocation.parent);
    const content = this.treeAdapter.createDocumentFragment();
    this.treeAdapter.setTemplateContent(tmpl, content);
    this._attachElementToTree(tmpl, token.location, insertionLocation);
    this.openElements.push(tmpl, token.tagID);
    if (this.options.sourceCodeLocationInfo)
      this.treeAdapter.setNodeSourceCodeLocation(content, null);
  }
  _insertFakeRootElement() {
    const element = this._createElement(TAG_NAMES.HTML, NS.HTML, [], this.document);
    if (this.options.sourceCodeLocationInfo)
      this.treeAdapter.setNodeSourceCodeLocation(element, null);
    this.treeAdapter.appendChild(this.document, element);
    this.openElements.push(element, TAG_ID.HTML);
  }
  _appendCommentNode(token, parent) {
    const commentNode = this.treeAdapter.createCommentNode(token.data);
    this.treeAdapter.appendChild(parent, commentNode);
    if (this.options.sourceCodeLocationInfo) {
      this.treeAdapter.setNodeSourceCodeLocation(commentNode, token.location);
    }
  }
  _insertCharacters(token) {
    let parent;
    let beforeElement;
    if (this._shouldFosterParentOnInsertion()) {
      ({ parent, beforeElement } = this._findFosterParentingLocation());
      if (beforeElement) {
        this.treeAdapter.insertTextBefore(parent, token.chars, beforeElement);
      } else {
        this.treeAdapter.insertText(parent, token.chars);
      }
    } else {
      parent = this.openElements.currentTmplContentOrNode;
      this.treeAdapter.insertText(parent, token.chars);
    }
    if (!token.location)
      return;
    const siblings = this.treeAdapter.getChildNodes(parent);
    const textNodeIdx = beforeElement ? siblings.lastIndexOf(beforeElement) : siblings.length;
    const textNode = siblings[textNodeIdx - 1];
    const tnLoc = this.treeAdapter.getNodeSourceCodeLocation(textNode);
    if (tnLoc) {
      const { endLine, endCol, endOffset } = token.location;
      this.treeAdapter.updateNodeSourceCodeLocation(textNode, { endLine, endCol, endOffset });
    } else if (this.options.sourceCodeLocationInfo) {
      this.treeAdapter.setNodeSourceCodeLocation(textNode, token.location);
    }
  }
  _adoptNodes(donor, recipient) {
    const children = [...this.treeAdapter.getChildNodes(donor)];
    for (let i = children.length - 1;i >= 0; i--) {
      this.treeAdapter.detachNode(children[i]);
    }
    for (const child of children) {
      this.treeAdapter.appendChild(recipient, child);
    }
  }
  _setEndLocation(element, closingToken) {
    if (this.treeAdapter.getNodeSourceCodeLocation(element) && closingToken.location) {
      const ctLoc = closingToken.location;
      const tn = this.treeAdapter.getTagName(element);
      const endLoc = closingToken.type === TokenType.END_TAG && tn === closingToken.tagName ? {
        endTag: { ...ctLoc },
        endLine: ctLoc.endLine,
        endCol: ctLoc.endCol,
        endOffset: ctLoc.endOffset
      } : {
        endLine: ctLoc.startLine,
        endCol: ctLoc.startCol,
        endOffset: ctLoc.startOffset
      };
      this.treeAdapter.updateNodeSourceCodeLocation(element, endLoc);
    }
  }
  shouldProcessStartTagTokenInForeignContent(token) {
    if (!this.currentNotInHTML)
      return false;
    let current;
    let currentTagId;
    if (this.openElements.stackTop === 0 && this.fragmentContext) {
      current = this.fragmentContext;
      currentTagId = this.fragmentContextID;
    } else {
      ({ current, currentTagId } = this.openElements);
    }
    if (token.tagID === TAG_ID.SVG && this.treeAdapter.getTagName(current) === TAG_NAMES.ANNOTATION_XML && this.treeAdapter.getNamespaceURI(current) === NS.MATHML) {
      return false;
    }
    return this.tokenizer.inForeignNode || (token.tagID === TAG_ID.MGLYPH || token.tagID === TAG_ID.MALIGNMARK) && currentTagId !== undefined && !this._isIntegrationPoint(currentTagId, current, NS.HTML);
  }
  _processToken(token) {
    switch (token.type) {
      case TokenType.CHARACTER: {
        this.onCharacter(token);
        break;
      }
      case TokenType.NULL_CHARACTER: {
        this.onNullCharacter(token);
        break;
      }
      case TokenType.COMMENT: {
        this.onComment(token);
        break;
      }
      case TokenType.DOCTYPE: {
        this.onDoctype(token);
        break;
      }
      case TokenType.START_TAG: {
        this._processStartTag(token);
        break;
      }
      case TokenType.END_TAG: {
        this.onEndTag(token);
        break;
      }
      case TokenType.EOF: {
        this.onEof(token);
        break;
      }
      case TokenType.WHITESPACE_CHARACTER: {
        this.onWhitespaceCharacter(token);
        break;
      }
    }
  }
  _isIntegrationPoint(tid, element, foreignNS) {
    var _a;
    const ns = this.treeAdapter.getNamespaceURI(element);
    if (tid === TAG_ID.ANNOTATION_XML && ns === NS.MATHML && foreignNS !== NS.MATHML) {
      const verdicts = (_a = this.annotationXmlIntegrationPoints) !== null && _a !== undefined ? _a : this.annotationXmlIntegrationPoints = new Map;
      let isIntegrationPoint2 = verdicts.get(element);
      if (isIntegrationPoint2 === undefined) {
        isIntegrationPoint2 = isIntegrationPoint(tid, ns, this.treeAdapter.getAttrList(element));
        verdicts.set(element, isIntegrationPoint2);
      }
      return isIntegrationPoint2;
    }
    return isIntegrationPoint(tid, ns, EMPTY_ATTRS, foreignNS);
  }
  _reconstructActiveFormattingElements() {
    let oldest = null;
    for (let entry = this.activeFormattingElements.newest;entry !== null && entry.type === EntryType.Element && !this.openElements.contains(entry.element); entry = entry.older) {
      oldest = entry;
    }
    for (let entry = oldest;entry !== null && entry.type === EntryType.Element; entry = entry.newer) {
      this._insertElement(entry.token, this.treeAdapter.getNamespaceURI(entry.element));
      this.activeFormattingElements.replaceElement(entry, this.openElements.current);
    }
  }
  _closeTableCell() {
    this.openElements.generateImpliedEndTags();
    this.openElements.popUntilTableCellPopped();
    this.activeFormattingElements.clearToLastMarker();
    this.insertionMode = InsertionMode.IN_ROW;
  }
  _closePElement() {
    this.openElements.generateImpliedEndTagsWithExclusion(TAG_ID.P);
    this.openElements.popUntilTagNamePopped(TAG_ID.P);
  }
  _resetInsertionMode() {
    const i = this.openElements.indexOfTopmostOf(INSERTION_MODE_TAGS);
    const tn = i === 0 && this.fragmentContext ? this.fragmentContextID : this.openElements.tagIDs[i];
    const node = i === 0 && this.fragmentContext ? this.fragmentContext : this.openElements.items[i];
    if (node !== undefined && this.treeAdapter.getNamespaceURI(node) === NS.HTML) {
      switch (tn) {
        case TAG_ID.TR: {
          this.insertionMode = InsertionMode.IN_ROW;
          return;
        }
        case TAG_ID.TBODY:
        case TAG_ID.THEAD:
        case TAG_ID.TFOOT: {
          this.insertionMode = InsertionMode.IN_TABLE_BODY;
          return;
        }
        case TAG_ID.CAPTION: {
          this.insertionMode = InsertionMode.IN_CAPTION;
          return;
        }
        case TAG_ID.COLGROUP: {
          this.insertionMode = InsertionMode.IN_COLUMN_GROUP;
          return;
        }
        case TAG_ID.TABLE: {
          this.insertionMode = InsertionMode.IN_TABLE;
          return;
        }
        case TAG_ID.BODY: {
          this.insertionMode = InsertionMode.IN_BODY;
          return;
        }
        case TAG_ID.FRAMESET: {
          this.insertionMode = InsertionMode.IN_FRAMESET;
          return;
        }
        case TAG_ID.SELECT: {
          this._resetInsertionModeForSelect(i);
          return;
        }
        case TAG_ID.TEMPLATE: {
          this.insertionMode = this.tmplInsertionModeStack[this.tmplInsertionModeStack.length - 1];
          return;
        }
        case TAG_ID.HTML: {
          this.insertionMode = this.headElement ? InsertionMode.AFTER_HEAD : InsertionMode.BEFORE_HEAD;
          return;
        }
        case TAG_ID.TD:
        case TAG_ID.TH: {
          if (i > 0) {
            this.insertionMode = InsertionMode.IN_CELL;
            return;
          }
          break;
        }
        case TAG_ID.HEAD: {
          if (i > 0) {
            this.insertionMode = InsertionMode.IN_HEAD;
            return;
          }
          break;
        }
      }
    }
    this.insertionMode = InsertionMode.IN_BODY;
  }
  _resetInsertionModeForSelect(selectIdx) {
    if (selectIdx > 0) {
      const tableIdx = this.openElements.indexOfTopmost(TAG_ID.TABLE);
      if (tableIdx > 0 && tableIdx > this.openElements.indexOfTopmost(TAG_ID.TEMPLATE)) {
        this.insertionMode = InsertionMode.IN_SELECT_IN_TABLE;
        return;
      }
    }
    this.insertionMode = InsertionMode.IN_SELECT;
  }
  _isElementCausesFosterParenting(tn) {
    return TABLE_STRUCTURE_TAGS.has(tn);
  }
  _shouldFosterParentOnInsertion() {
    return this.fosterParentingEnabled && this.openElements.currentTagId !== undefined && this._isElementCausesFosterParenting(this.openElements.currentTagId);
  }
  _findFosterParentingLocation() {
    const { openElements } = this;
    const tableIdx = openElements.indexOfTopmost(TAG_ID.TABLE);
    const templateIdx = openElements.indexOfTopmost(TAG_ID.TEMPLATE);
    if (templateIdx > tableIdx) {
      return {
        parent: this.treeAdapter.getTemplateContent(openElements.items[templateIdx]),
        beforeElement: null
      };
    }
    if (tableIdx !== -1) {
      const table = openElements.items[tableIdx];
      const parent = this.treeAdapter.getParentNode(table);
      if (parent) {
        return { parent, beforeElement: table };
      }
      return { parent: openElements.items[openElements.slotBelow(tableIdx)], beforeElement: null };
    }
    return { parent: openElements.items[0], beforeElement: null };
  }
  _fosterParentElement(element) {
    const location = this._findFosterParentingLocation();
    if (location.beforeElement) {
      this.treeAdapter.insertBefore(location.parent, element, location.beforeElement);
    } else {
      this.treeAdapter.appendChild(location.parent, element);
    }
  }
  _isSpecialElement(element, id) {
    const ns = this.treeAdapter.getNamespaceURI(element);
    return SPECIAL_ELEMENTS[ns].has(id);
  }
  onCharacter(token) {
    this.skipNextNewLine = false;
    if (this.tokenizer.inForeignNode) {
      characterInForeignContent(this, token);
      return;
    }
    switch (this.insertionMode) {
      case InsertionMode.INITIAL: {
        tokenInInitialMode(this, token);
        break;
      }
      case InsertionMode.BEFORE_HTML: {
        tokenBeforeHtml(this, token);
        break;
      }
      case InsertionMode.BEFORE_HEAD: {
        tokenBeforeHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD: {
        tokenInHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD_NO_SCRIPT: {
        tokenInHeadNoScript(this, token);
        break;
      }
      case InsertionMode.AFTER_HEAD: {
        tokenAfterHead(this, token);
        break;
      }
      case InsertionMode.IN_BODY:
      case InsertionMode.IN_CAPTION:
      case InsertionMode.IN_CELL:
      case InsertionMode.IN_TEMPLATE: {
        characterInBody(this, token);
        break;
      }
      case InsertionMode.TEXT:
      case InsertionMode.IN_SELECT:
      case InsertionMode.IN_SELECT_IN_TABLE: {
        this._insertCharacters(token);
        break;
      }
      case InsertionMode.IN_TABLE:
      case InsertionMode.IN_TABLE_BODY:
      case InsertionMode.IN_ROW: {
        characterInTable(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_TEXT: {
        characterInTableText(this, token);
        break;
      }
      case InsertionMode.IN_COLUMN_GROUP: {
        tokenInColumnGroup(this, token);
        break;
      }
      case InsertionMode.AFTER_BODY: {
        tokenAfterBody(this, token);
        break;
      }
      case InsertionMode.AFTER_AFTER_BODY: {
        tokenAfterAfterBody(this, token);
        break;
      }
      default:
    }
  }
  onNullCharacter(token) {
    this.skipNextNewLine = false;
    if (this.tokenizer.inForeignNode) {
      nullCharacterInForeignContent(this, token);
      return;
    }
    switch (this.insertionMode) {
      case InsertionMode.INITIAL: {
        tokenInInitialMode(this, token);
        break;
      }
      case InsertionMode.BEFORE_HTML: {
        tokenBeforeHtml(this, token);
        break;
      }
      case InsertionMode.BEFORE_HEAD: {
        tokenBeforeHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD: {
        tokenInHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD_NO_SCRIPT: {
        tokenInHeadNoScript(this, token);
        break;
      }
      case InsertionMode.AFTER_HEAD: {
        tokenAfterHead(this, token);
        break;
      }
      case InsertionMode.TEXT: {
        this._insertCharacters(token);
        break;
      }
      case InsertionMode.IN_TABLE:
      case InsertionMode.IN_TABLE_BODY:
      case InsertionMode.IN_ROW: {
        characterInTable(this, token);
        break;
      }
      case InsertionMode.IN_COLUMN_GROUP: {
        tokenInColumnGroup(this, token);
        break;
      }
      case InsertionMode.AFTER_BODY: {
        tokenAfterBody(this, token);
        break;
      }
      case InsertionMode.AFTER_AFTER_BODY: {
        tokenAfterAfterBody(this, token);
        break;
      }
      default:
    }
  }
  onComment(token) {
    this.skipNextNewLine = false;
    if (this.currentNotInHTML) {
      appendComment(this, token);
      return;
    }
    switch (this.insertionMode) {
      case InsertionMode.INITIAL:
      case InsertionMode.BEFORE_HTML:
      case InsertionMode.BEFORE_HEAD:
      case InsertionMode.IN_HEAD:
      case InsertionMode.IN_HEAD_NO_SCRIPT:
      case InsertionMode.AFTER_HEAD:
      case InsertionMode.IN_BODY:
      case InsertionMode.IN_TABLE:
      case InsertionMode.IN_CAPTION:
      case InsertionMode.IN_COLUMN_GROUP:
      case InsertionMode.IN_TABLE_BODY:
      case InsertionMode.IN_ROW:
      case InsertionMode.IN_CELL:
      case InsertionMode.IN_SELECT:
      case InsertionMode.IN_SELECT_IN_TABLE:
      case InsertionMode.IN_TEMPLATE:
      case InsertionMode.IN_FRAMESET:
      case InsertionMode.AFTER_FRAMESET: {
        appendComment(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_TEXT: {
        tokenInTableText(this, token);
        break;
      }
      case InsertionMode.AFTER_BODY: {
        appendCommentToRootHtmlElement(this, token);
        break;
      }
      case InsertionMode.AFTER_AFTER_BODY:
      case InsertionMode.AFTER_AFTER_FRAMESET: {
        appendCommentToDocument(this, token);
        break;
      }
      default:
    }
  }
  onDoctype(token) {
    this.skipNextNewLine = false;
    switch (this.insertionMode) {
      case InsertionMode.INITIAL: {
        doctypeInInitialMode(this, token);
        break;
      }
      case InsertionMode.BEFORE_HEAD:
      case InsertionMode.IN_HEAD:
      case InsertionMode.IN_HEAD_NO_SCRIPT:
      case InsertionMode.AFTER_HEAD: {
        this._err(token, ERR.misplacedDoctype);
        break;
      }
      case InsertionMode.IN_TABLE_TEXT: {
        tokenInTableText(this, token);
        break;
      }
      default:
    }
  }
  onStartTag(token) {
    this.skipNextNewLine = false;
    this.currentToken = token;
    this._processStartTag(token);
    if (token.selfClosing && !token.ackSelfClosing) {
      this._err(token, ERR.nonVoidHtmlElementStartTagWithTrailingSolidus);
    }
  }
  _processStartTag(token) {
    if (this.shouldProcessStartTagTokenInForeignContent(token)) {
      startTagInForeignContent(this, token);
    } else {
      this._startTagOutsideForeignContent(token);
    }
  }
  _startTagOutsideForeignContent(token) {
    switch (this.insertionMode) {
      case InsertionMode.INITIAL: {
        tokenInInitialMode(this, token);
        break;
      }
      case InsertionMode.BEFORE_HTML: {
        startTagBeforeHtml(this, token);
        break;
      }
      case InsertionMode.BEFORE_HEAD: {
        startTagBeforeHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD: {
        startTagInHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD_NO_SCRIPT: {
        startTagInHeadNoScript(this, token);
        break;
      }
      case InsertionMode.AFTER_HEAD: {
        startTagAfterHead(this, token);
        break;
      }
      case InsertionMode.IN_BODY: {
        startTagInBody(this, token);
        break;
      }
      case InsertionMode.IN_TABLE: {
        startTagInTable(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_TEXT: {
        tokenInTableText(this, token);
        break;
      }
      case InsertionMode.IN_CAPTION: {
        startTagInCaption(this, token);
        break;
      }
      case InsertionMode.IN_COLUMN_GROUP: {
        startTagInColumnGroup(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_BODY: {
        startTagInTableBody(this, token);
        break;
      }
      case InsertionMode.IN_ROW: {
        startTagInRow(this, token);
        break;
      }
      case InsertionMode.IN_CELL: {
        startTagInCell(this, token);
        break;
      }
      case InsertionMode.IN_SELECT: {
        startTagInSelect(this, token);
        break;
      }
      case InsertionMode.IN_SELECT_IN_TABLE: {
        startTagInSelectInTable(this, token);
        break;
      }
      case InsertionMode.IN_TEMPLATE: {
        startTagInTemplate(this, token);
        break;
      }
      case InsertionMode.AFTER_BODY: {
        startTagAfterBody(this, token);
        break;
      }
      case InsertionMode.IN_FRAMESET: {
        startTagInFrameset(this, token);
        break;
      }
      case InsertionMode.AFTER_FRAMESET: {
        startTagAfterFrameset(this, token);
        break;
      }
      case InsertionMode.AFTER_AFTER_BODY: {
        startTagAfterAfterBody(this, token);
        break;
      }
      case InsertionMode.AFTER_AFTER_FRAMESET: {
        startTagAfterAfterFrameset(this, token);
        break;
      }
      default:
    }
  }
  onEndTag(token) {
    this.skipNextNewLine = false;
    this.currentToken = token;
    if (this.currentNotInHTML) {
      endTagInForeignContent(this, token);
    } else {
      this._endTagOutsideForeignContent(token);
    }
  }
  _endTagOutsideForeignContent(token) {
    switch (this.insertionMode) {
      case InsertionMode.INITIAL: {
        tokenInInitialMode(this, token);
        break;
      }
      case InsertionMode.BEFORE_HTML: {
        endTagBeforeHtml(this, token);
        break;
      }
      case InsertionMode.BEFORE_HEAD: {
        endTagBeforeHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD: {
        endTagInHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD_NO_SCRIPT: {
        endTagInHeadNoScript(this, token);
        break;
      }
      case InsertionMode.AFTER_HEAD: {
        endTagAfterHead(this, token);
        break;
      }
      case InsertionMode.IN_BODY: {
        endTagInBody(this, token);
        break;
      }
      case InsertionMode.TEXT: {
        endTagInText(this, token);
        break;
      }
      case InsertionMode.IN_TABLE: {
        endTagInTable(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_TEXT: {
        tokenInTableText(this, token);
        break;
      }
      case InsertionMode.IN_CAPTION: {
        endTagInCaption(this, token);
        break;
      }
      case InsertionMode.IN_COLUMN_GROUP: {
        endTagInColumnGroup(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_BODY: {
        endTagInTableBody(this, token);
        break;
      }
      case InsertionMode.IN_ROW: {
        endTagInRow(this, token);
        break;
      }
      case InsertionMode.IN_CELL: {
        endTagInCell(this, token);
        break;
      }
      case InsertionMode.IN_SELECT: {
        endTagInSelect(this, token);
        break;
      }
      case InsertionMode.IN_SELECT_IN_TABLE: {
        endTagInSelectInTable(this, token);
        break;
      }
      case InsertionMode.IN_TEMPLATE: {
        endTagInTemplate(this, token);
        break;
      }
      case InsertionMode.AFTER_BODY: {
        endTagAfterBody(this, token);
        break;
      }
      case InsertionMode.IN_FRAMESET: {
        endTagInFrameset(this, token);
        break;
      }
      case InsertionMode.AFTER_FRAMESET: {
        endTagAfterFrameset(this, token);
        break;
      }
      case InsertionMode.AFTER_AFTER_BODY: {
        tokenAfterAfterBody(this, token);
        break;
      }
      default:
    }
  }
  onEof(token) {
    switch (this.insertionMode) {
      case InsertionMode.INITIAL: {
        tokenInInitialMode(this, token);
        break;
      }
      case InsertionMode.BEFORE_HTML: {
        tokenBeforeHtml(this, token);
        break;
      }
      case InsertionMode.BEFORE_HEAD: {
        tokenBeforeHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD: {
        tokenInHead(this, token);
        break;
      }
      case InsertionMode.IN_HEAD_NO_SCRIPT: {
        tokenInHeadNoScript(this, token);
        break;
      }
      case InsertionMode.AFTER_HEAD: {
        tokenAfterHead(this, token);
        break;
      }
      case InsertionMode.IN_BODY:
      case InsertionMode.IN_TABLE:
      case InsertionMode.IN_CAPTION:
      case InsertionMode.IN_COLUMN_GROUP:
      case InsertionMode.IN_TABLE_BODY:
      case InsertionMode.IN_ROW:
      case InsertionMode.IN_CELL:
      case InsertionMode.IN_SELECT:
      case InsertionMode.IN_SELECT_IN_TABLE: {
        eofInBody(this, token);
        break;
      }
      case InsertionMode.TEXT: {
        eofInText(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_TEXT: {
        tokenInTableText(this, token);
        break;
      }
      case InsertionMode.IN_TEMPLATE: {
        eofInTemplate(this, token);
        break;
      }
      case InsertionMode.AFTER_BODY:
      case InsertionMode.IN_FRAMESET:
      case InsertionMode.AFTER_FRAMESET:
      case InsertionMode.AFTER_AFTER_BODY:
      case InsertionMode.AFTER_AFTER_FRAMESET: {
        stopParsing(this, token);
        break;
      }
      default:
    }
  }
  onWhitespaceCharacter(token) {
    if (this.skipNextNewLine) {
      this.skipNextNewLine = false;
      if (token.chars.charCodeAt(0) === CODE_POINTS.LINE_FEED) {
        if (token.chars.length === 1) {
          return;
        }
        token.chars = token.chars.substr(1);
      }
    }
    if (this.tokenizer.inForeignNode) {
      this._insertCharacters(token);
      return;
    }
    switch (this.insertionMode) {
      case InsertionMode.IN_HEAD:
      case InsertionMode.IN_HEAD_NO_SCRIPT:
      case InsertionMode.AFTER_HEAD:
      case InsertionMode.TEXT:
      case InsertionMode.IN_COLUMN_GROUP:
      case InsertionMode.IN_SELECT:
      case InsertionMode.IN_SELECT_IN_TABLE:
      case InsertionMode.IN_FRAMESET:
      case InsertionMode.AFTER_FRAMESET: {
        this._insertCharacters(token);
        break;
      }
      case InsertionMode.IN_BODY:
      case InsertionMode.IN_CAPTION:
      case InsertionMode.IN_CELL:
      case InsertionMode.IN_TEMPLATE:
      case InsertionMode.AFTER_BODY:
      case InsertionMode.AFTER_AFTER_BODY:
      case InsertionMode.AFTER_AFTER_FRAMESET: {
        whitespaceCharacterInBody(this, token);
        break;
      }
      case InsertionMode.IN_TABLE:
      case InsertionMode.IN_TABLE_BODY:
      case InsertionMode.IN_ROW: {
        characterInTable(this, token);
        break;
      }
      case InsertionMode.IN_TABLE_TEXT: {
        whitespaceCharacterInTableText(this, token);
        break;
      }
      default:
    }
  }
}
function aaObtainFormattingElementEntry(p, token) {
  let formattingElementEntry = p.activeFormattingElements.getElementEntryInScopeWithTagName(token.tagName);
  if (formattingElementEntry) {
    if (!p.openElements.contains(formattingElementEntry.element)) {
      p.activeFormattingElements.removeEntry(formattingElementEntry);
      formattingElementEntry = null;
    } else if (!p.openElements.hasInScope(token.tagID, formattingElementEntry.element)) {
      formattingElementEntry = null;
    }
  } else {
    genericEndTagInBody(p, token);
  }
  return formattingElementEntry;
}
function aaObtainFurthestBlock(p, formattingElementEntry) {
  const { openElements } = p;
  const formattingIdx = openElements._indexOf(formattingElementEntry.element);
  for (let idx = openElements.slotAbove(formattingIdx);idx !== -1; idx = openElements.slotAbove(idx)) {
    if (p._isSpecialElement(openElements.items[idx], openElements.tagIDs[idx])) {
      return idx;
    }
  }
  openElements.shortenToLength(formattingIdx);
  p.activeFormattingElements.removeEntry(formattingElementEntry);
  return -1;
}
function aaInnerLoop(p, furthestBlockIdx, formattingElement) {
  const furthestBlock = p.openElements.items[furthestBlockIdx];
  let lastElement = furthestBlock;
  let nextIdx = p.openElements.slotBelow(furthestBlockIdx);
  const intendedParent = p.openElements.getCommonAncestor(formattingElement);
  for (let i = 0, idx = nextIdx;p.openElements.items[idx] !== formattingElement; i++, idx = nextIdx) {
    let element = p.openElements.items[idx];
    nextIdx = p.openElements.slotBelow(idx);
    const elementEntry = p.activeFormattingElements.getElementEntry(element);
    const counterOverflow = elementEntry && i >= AA_INNER_LOOP_ITER;
    const shouldRemoveFromOpenElements = !elementEntry || counterOverflow;
    if (shouldRemoveFromOpenElements) {
      if (counterOverflow) {
        p.activeFormattingElements.removeEntry(elementEntry);
      }
      p.openElements.removeAt(idx);
    } else {
      element = aaRecreateElementFromEntry(p, elementEntry, intendedParent);
      if (lastElement === furthestBlock) {
        p.activeFormattingElements.bookmark = elementEntry;
      }
      p.treeAdapter.detachNode(lastElement);
      p.treeAdapter.appendChild(element, lastElement);
      lastElement = element;
    }
  }
  return lastElement;
}
function aaRecreateElementFromEntry(p, elementEntry, intendedParent) {
  const ns = p.treeAdapter.getNamespaceURI(elementEntry.element);
  const newElement = p._createElement(elementEntry.token.tagName, ns, elementEntry.token.attrs, intendedParent);
  p.openElements.replace(elementEntry.element, newElement);
  p.activeFormattingElements.replaceElement(elementEntry, newElement);
  return newElement;
}
function aaInsertLastNodeInCommonAncestor(p, commonAncestor, lastElement) {
  const tn = p.treeAdapter.getTagName(commonAncestor);
  const tid = getTagID(tn);
  if (p._isElementCausesFosterParenting(tid)) {
    p._fosterParentElement(lastElement);
  } else {
    const ns = p.treeAdapter.getNamespaceURI(commonAncestor);
    if (tid === TAG_ID.TEMPLATE && ns === NS.HTML) {
      commonAncestor = p.treeAdapter.getTemplateContent(commonAncestor);
    }
    p.treeAdapter.appendChild(commonAncestor, lastElement);
  }
}
function aaReplaceFormattingElement(p, furthestBlock, formattingElementEntry) {
  const ns = p.treeAdapter.getNamespaceURI(formattingElementEntry.element);
  const { token } = formattingElementEntry;
  const newElement = p._createElement(token.tagName, ns, token.attrs, furthestBlock);
  p._adoptNodes(furthestBlock, newElement);
  p.treeAdapter.appendChild(furthestBlock, newElement);
  p.activeFormattingElements.insertElementAfterBookmark(newElement, token);
  p.activeFormattingElements.removeEntry(formattingElementEntry);
  const formattingIdx = p.openElements._indexOf(formattingElementEntry.element);
  let furthestBlockIdx = p.openElements.slotAbove(formattingIdx);
  while (p.openElements.items[furthestBlockIdx] !== furthestBlock) {
    furthestBlockIdx = p.openElements.slotAbove(furthestBlockIdx);
  }
  p.openElements.replaceFormattingElement(formattingIdx, furthestBlockIdx, newElement, token.tagID);
}
function callAdoptionAgency(p, token) {
  const { current, currentTagId } = p.openElements;
  if (currentTagId === token.tagID && p.treeAdapter.getNamespaceURI(current) === NS.HTML && !p.activeFormattingElements.getElementEntry(current)) {
    p.openElements.pop();
    return;
  }
  for (let i = 0;i < AA_OUTER_LOOP_ITER; i++) {
    const formattingElementEntry = aaObtainFormattingElementEntry(p, token);
    if (!formattingElementEntry) {
      break;
    }
    const furthestBlockIdx = aaObtainFurthestBlock(p, formattingElementEntry);
    if (furthestBlockIdx === -1) {
      break;
    }
    const furthestBlock = p.openElements.items[furthestBlockIdx];
    p.activeFormattingElements.bookmark = formattingElementEntry;
    const lastElement = aaInnerLoop(p, furthestBlockIdx, formattingElementEntry.element);
    const commonAncestor = p.openElements.getCommonAncestor(formattingElementEntry.element);
    p.treeAdapter.detachNode(lastElement);
    if (commonAncestor)
      aaInsertLastNodeInCommonAncestor(p, commonAncestor, lastElement);
    aaReplaceFormattingElement(p, furthestBlock, formattingElementEntry);
  }
}
function appendComment(p, token) {
  p._appendCommentNode(token, p.openElements.currentTmplContentOrNode);
}
function appendCommentToRootHtmlElement(p, token) {
  p._appendCommentNode(token, p.openElements.items[0]);
}
function appendCommentToDocument(p, token) {
  p._appendCommentNode(token, p.document);
}
function stopParsing(p, token) {
  p.stopped = true;
  if (token.location) {
    const target = p.fragmentContext ? 0 : 2;
    for (let i = p.openElements.stackTop;i >= target; i = p.openElements.slotBelow(i)) {
      p._setEndLocation(p.openElements.items[i], token);
    }
    if (!p.fragmentContext && p.openElements.stackTop >= 0) {
      const htmlElement = p.openElements.items[0];
      const htmlLocation = p.treeAdapter.getNodeSourceCodeLocation(htmlElement);
      if (htmlLocation && !htmlLocation.endTag) {
        p._setEndLocation(htmlElement, token);
        if (p.openElements.stackTop >= 1) {
          const bodyElement = p.openElements.items[1];
          const bodyLocation = p.treeAdapter.getNodeSourceCodeLocation(bodyElement);
          if (bodyLocation && !bodyLocation.endTag) {
            p._setEndLocation(bodyElement, token);
          }
        }
      }
    }
  }
}
function doctypeInInitialMode(p, token) {
  p._setDocumentType(token);
  const mode = token.forceQuirks ? DOCUMENT_MODE.QUIRKS : getDocumentMode(token);
  if (!isConforming(token)) {
    p._err(token, ERR.nonConformingDoctype);
  }
  p.treeAdapter.setDocumentMode(p.document, mode);
  p.insertionMode = InsertionMode.BEFORE_HTML;
}
function tokenInInitialMode(p, token) {
  p._err(token, ERR.missingDoctype, true);
  p.treeAdapter.setDocumentMode(p.document, DOCUMENT_MODE.QUIRKS);
  p.insertionMode = InsertionMode.BEFORE_HTML;
  p._processToken(token);
}
function startTagBeforeHtml(p, token) {
  if (token.tagID === TAG_ID.HTML) {
    p._insertElement(token, NS.HTML);
    p.insertionMode = InsertionMode.BEFORE_HEAD;
  } else {
    tokenBeforeHtml(p, token);
  }
}
function endTagBeforeHtml(p, token) {
  const tn = token.tagID;
  if (tn === TAG_ID.HTML || tn === TAG_ID.HEAD || tn === TAG_ID.BODY || tn === TAG_ID.BR) {
    tokenBeforeHtml(p, token);
  }
}
function tokenBeforeHtml(p, token) {
  p._insertFakeRootElement();
  p.insertionMode = InsertionMode.BEFORE_HEAD;
  p._processToken(token);
}
function startTagBeforeHead(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.HEAD: {
      p._insertElement(token, NS.HTML);
      p.headElement = p.openElements.current;
      p.insertionMode = InsertionMode.IN_HEAD;
      break;
    }
    default: {
      tokenBeforeHead(p, token);
    }
  }
}
function endTagBeforeHead(p, token) {
  const tn = token.tagID;
  if (tn === TAG_ID.HEAD || tn === TAG_ID.BODY || tn === TAG_ID.HTML || tn === TAG_ID.BR) {
    tokenBeforeHead(p, token);
  } else {
    p._err(token, ERR.endTagWithoutMatchingOpenElement);
  }
}
function tokenBeforeHead(p, token) {
  p._insertFakeElement(TAG_NAMES.HEAD, TAG_ID.HEAD);
  p.headElement = p.openElements.current;
  p.insertionMode = InsertionMode.IN_HEAD;
  p._processToken(token);
}
function startTagInHead(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.BASE:
    case TAG_ID.BASEFONT:
    case TAG_ID.BGSOUND:
    case TAG_ID.LINK:
    case TAG_ID.META: {
      p._appendElement(token, NS.HTML);
      token.ackSelfClosing = true;
      break;
    }
    case TAG_ID.TITLE: {
      p._switchToTextParsing(token, TokenizerMode.RCDATA);
      break;
    }
    case TAG_ID.NOSCRIPT: {
      if (p.options.scriptingEnabled) {
        p._switchToTextParsing(token, TokenizerMode.RAWTEXT);
      } else {
        p._insertElement(token, NS.HTML);
        p.insertionMode = InsertionMode.IN_HEAD_NO_SCRIPT;
      }
      break;
    }
    case TAG_ID.NOFRAMES:
    case TAG_ID.STYLE: {
      p._switchToTextParsing(token, TokenizerMode.RAWTEXT);
      break;
    }
    case TAG_ID.SCRIPT: {
      p._switchToTextParsing(token, TokenizerMode.SCRIPT_DATA);
      break;
    }
    case TAG_ID.TEMPLATE: {
      p._insertTemplate(token);
      p.activeFormattingElements.insertMarker();
      p.framesetOk = false;
      p.insertionMode = InsertionMode.IN_TEMPLATE;
      p.tmplInsertionModeStack.push(InsertionMode.IN_TEMPLATE);
      break;
    }
    case TAG_ID.HEAD: {
      p._err(token, ERR.misplacedStartTagForHeadElement);
      break;
    }
    default: {
      tokenInHead(p, token);
    }
  }
}
function endTagInHead(p, token) {
  switch (token.tagID) {
    case TAG_ID.HEAD: {
      p.openElements.pop();
      p.insertionMode = InsertionMode.AFTER_HEAD;
      break;
    }
    case TAG_ID.BODY:
    case TAG_ID.BR:
    case TAG_ID.HTML: {
      tokenInHead(p, token);
      break;
    }
    case TAG_ID.TEMPLATE: {
      templateEndTagInHead(p, token);
      break;
    }
    default: {
      p._err(token, ERR.endTagWithoutMatchingOpenElement);
    }
  }
}
function templateEndTagInHead(p, token) {
  if (p.openElements.tmplCount > 0) {
    p.openElements.generateImpliedEndTagsThoroughly();
    if (p.openElements.currentTagId !== TAG_ID.TEMPLATE) {
      p._err(token, ERR.closingOfElementWithOpenChildElements);
    }
    p.openElements.popUntilTagNamePopped(TAG_ID.TEMPLATE);
    p.activeFormattingElements.clearToLastMarker();
    p.tmplInsertionModeStack.pop();
    p._resetInsertionMode();
  } else {
    p._err(token, ERR.endTagWithoutMatchingOpenElement);
  }
}
function tokenInHead(p, token) {
  p.openElements.pop();
  p.insertionMode = InsertionMode.AFTER_HEAD;
  p._processToken(token);
}
function startTagInHeadNoScript(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.BASEFONT:
    case TAG_ID.BGSOUND:
    case TAG_ID.HEAD:
    case TAG_ID.LINK:
    case TAG_ID.META:
    case TAG_ID.NOFRAMES:
    case TAG_ID.STYLE: {
      startTagInHead(p, token);
      break;
    }
    case TAG_ID.NOSCRIPT: {
      p._err(token, ERR.nestedNoscriptInHead);
      break;
    }
    default: {
      tokenInHeadNoScript(p, token);
    }
  }
}
function endTagInHeadNoScript(p, token) {
  switch (token.tagID) {
    case TAG_ID.NOSCRIPT: {
      p.openElements.pop();
      p.insertionMode = InsertionMode.IN_HEAD;
      break;
    }
    case TAG_ID.BR: {
      tokenInHeadNoScript(p, token);
      break;
    }
    default: {
      p._err(token, ERR.endTagWithoutMatchingOpenElement);
    }
  }
}
function tokenInHeadNoScript(p, token) {
  const errCode = token.type === TokenType.EOF ? ERR.openElementsLeftAfterEof : ERR.disallowedContentInNoscriptInHead;
  p._err(token, errCode);
  p.openElements.pop();
  p.insertionMode = InsertionMode.IN_HEAD;
  p._processToken(token);
}
function startTagAfterHead(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.BODY: {
      p._insertElement(token, NS.HTML);
      p.framesetOk = false;
      p.insertionMode = InsertionMode.IN_BODY;
      break;
    }
    case TAG_ID.FRAMESET: {
      p._insertElement(token, NS.HTML);
      p.insertionMode = InsertionMode.IN_FRAMESET;
      break;
    }
    case TAG_ID.BASE:
    case TAG_ID.BASEFONT:
    case TAG_ID.BGSOUND:
    case TAG_ID.LINK:
    case TAG_ID.META:
    case TAG_ID.NOFRAMES:
    case TAG_ID.SCRIPT:
    case TAG_ID.STYLE:
    case TAG_ID.TEMPLATE:
    case TAG_ID.TITLE: {
      p._err(token, ERR.abandonedHeadElementChild);
      p.openElements.push(p.headElement, TAG_ID.HEAD);
      startTagInHead(p, token);
      p.openElements.remove(p.headElement);
      break;
    }
    case TAG_ID.HEAD: {
      p._err(token, ERR.misplacedStartTagForHeadElement);
      break;
    }
    default: {
      tokenAfterHead(p, token);
    }
  }
}
function endTagAfterHead(p, token) {
  switch (token.tagID) {
    case TAG_ID.BODY:
    case TAG_ID.HTML:
    case TAG_ID.BR: {
      tokenAfterHead(p, token);
      break;
    }
    case TAG_ID.TEMPLATE: {
      templateEndTagInHead(p, token);
      break;
    }
    default: {
      p._err(token, ERR.endTagWithoutMatchingOpenElement);
    }
  }
}
function tokenAfterHead(p, token) {
  p._insertFakeElement(TAG_NAMES.BODY, TAG_ID.BODY);
  p.insertionMode = InsertionMode.IN_BODY;
  modeInBody(p, token);
}
function modeInBody(p, token) {
  switch (token.type) {
    case TokenType.CHARACTER: {
      characterInBody(p, token);
      break;
    }
    case TokenType.WHITESPACE_CHARACTER: {
      whitespaceCharacterInBody(p, token);
      break;
    }
    case TokenType.COMMENT: {
      appendComment(p, token);
      break;
    }
    case TokenType.START_TAG: {
      startTagInBody(p, token);
      break;
    }
    case TokenType.END_TAG: {
      endTagInBody(p, token);
      break;
    }
    case TokenType.EOF: {
      eofInBody(p, token);
      break;
    }
    default:
  }
}
function whitespaceCharacterInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._insertCharacters(token);
}
function characterInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._insertCharacters(token);
  p.framesetOk = false;
}
function htmlStartTagInBody(p, token) {
  if (p.openElements.tmplCount === 0) {
    p.treeAdapter.adoptAttributes(p.openElements.items[0], token.attrs);
  }
}
function bodyStartTagInBody(p, token) {
  const bodyElement = p.openElements.tryPeekProperlyNestedBodyElement();
  if (bodyElement && p.openElements.tmplCount === 0) {
    p.framesetOk = false;
    p.treeAdapter.adoptAttributes(bodyElement, token.attrs);
  }
}
function framesetStartTagInBody(p, token) {
  const bodyElement = p.openElements.tryPeekProperlyNestedBodyElement();
  if (p.framesetOk && bodyElement) {
    p.treeAdapter.detachNode(bodyElement);
    p.openElements.popAllUpToHtmlElement();
    p._insertElement(token, NS.HTML);
    p.insertionMode = InsertionMode.IN_FRAMESET;
  }
}
function addressStartTagInBody(p, token) {
  if (p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  p._insertElement(token, NS.HTML);
}
function numberedHeaderStartTagInBody(p, token) {
  if (p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  if (p.openElements.currentTagId !== undefined && NUMBERED_HEADERS.has(p.openElements.currentTagId)) {
    p.openElements.pop();
  }
  p._insertElement(token, NS.HTML);
}
function preStartTagInBody(p, token) {
  if (p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  p._insertElement(token, NS.HTML);
  p.skipNextNewLine = true;
  p.framesetOk = false;
}
function formStartTagInBody(p, token) {
  const inTemplate = p.openElements.tmplCount > 0;
  if (!p.formElement || inTemplate) {
    if (p.openElements.hasInButtonScope(TAG_ID.P)) {
      p._closePElement();
    }
    p._insertElement(token, NS.HTML);
    if (!inTemplate) {
      p.formElement = p.openElements.current;
    }
  }
}
function listItemStartTagInBody(p, token) {
  p.framesetOk = false;
  const idx = token.tagID === TAG_ID.LI ? p.openElements.indexOfTopmost(TAG_ID.LI) : Math.max(p.openElements.indexOfTopmost(TAG_ID.DD), p.openElements.indexOfTopmost(TAG_ID.DT));
  if (idx !== -1 && !p.openElements.hasListItemBoundaryAbove(idx)) {
    const elementId = p.openElements.tagIDs[idx];
    p.openElements.generateImpliedEndTagsWithExclusion(elementId);
    p.openElements.popUntilTagNamePopped(elementId);
  }
  if (p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  p._insertElement(token, NS.HTML);
}
function plaintextStartTagInBody(p, token) {
  if (p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  p._insertElement(token, NS.HTML);
  p.tokenizer.state = TokenizerMode.PLAINTEXT;
}
function buttonStartTagInBody(p, token) {
  if (p.openElements.hasInScope(TAG_ID.BUTTON)) {
    p.openElements.generateImpliedEndTags();
    p.openElements.popUntilTagNamePopped(TAG_ID.BUTTON);
  }
  p._reconstructActiveFormattingElements();
  p._insertElement(token, NS.HTML);
  p.framesetOk = false;
}
function aStartTagInBody(p, token) {
  const activeElementEntry = p.activeFormattingElements.getElementEntryInScopeWithTagName(TAG_NAMES.A);
  if (activeElementEntry) {
    callAdoptionAgency(p, token);
    p.openElements.remove(activeElementEntry.element);
    p.activeFormattingElements.removeEntry(activeElementEntry);
  }
  p._reconstructActiveFormattingElements();
  p._insertElement(token, NS.HTML);
  p.activeFormattingElements.pushElement(p.openElements.current, token);
}
function bStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._insertElement(token, NS.HTML);
  p.activeFormattingElements.pushElement(p.openElements.current, token);
}
function nobrStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  if (p.openElements.hasInScope(TAG_ID.NOBR)) {
    callAdoptionAgency(p, token);
    p._reconstructActiveFormattingElements();
  }
  p._insertElement(token, NS.HTML);
  p.activeFormattingElements.pushElement(p.openElements.current, token);
}
function appletStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._insertElement(token, NS.HTML);
  p.activeFormattingElements.insertMarker();
  p.framesetOk = false;
}
function tableStartTagInBody(p, token) {
  if (p.treeAdapter.getDocumentMode(p.document) !== DOCUMENT_MODE.QUIRKS && p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  p._insertElement(token, NS.HTML);
  p.framesetOk = false;
  p.insertionMode = InsertionMode.IN_TABLE;
}
function areaStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._appendElement(token, NS.HTML);
  p.framesetOk = false;
  token.ackSelfClosing = true;
}
function isHiddenInput(token) {
  const inputType = getTokenAttr(token, ATTRS.TYPE);
  return inputType != null && inputType.toLowerCase() === HIDDEN_INPUT_TYPE;
}
function inputStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._appendElement(token, NS.HTML);
  if (!isHiddenInput(token)) {
    p.framesetOk = false;
  }
  token.ackSelfClosing = true;
}
function paramStartTagInBody(p, token) {
  p._appendElement(token, NS.HTML);
  token.ackSelfClosing = true;
}
function hrStartTagInBody(p, token) {
  if (p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  p._appendElement(token, NS.HTML);
  p.framesetOk = false;
  token.ackSelfClosing = true;
}
function imageStartTagInBody(p, token) {
  token.tagName = TAG_NAMES.IMG;
  token.tagID = TAG_ID.IMG;
  areaStartTagInBody(p, token);
}
function textareaStartTagInBody(p, token) {
  p._insertElement(token, NS.HTML);
  p.skipNextNewLine = true;
  p.tokenizer.state = TokenizerMode.RCDATA;
  p.originalInsertionMode = p.insertionMode;
  p.framesetOk = false;
  p.insertionMode = InsertionMode.TEXT;
}
function xmpStartTagInBody(p, token) {
  if (p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._closePElement();
  }
  p._reconstructActiveFormattingElements();
  p.framesetOk = false;
  p._switchToTextParsing(token, TokenizerMode.RAWTEXT);
}
function iframeStartTagInBody(p, token) {
  p.framesetOk = false;
  p._switchToTextParsing(token, TokenizerMode.RAWTEXT);
}
function rawTextStartTagInBody(p, token) {
  p._switchToTextParsing(token, TokenizerMode.RAWTEXT);
}
function selectStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._insertElement(token, NS.HTML);
  p.framesetOk = false;
  p.insertionMode = p.insertionMode === InsertionMode.IN_TABLE || p.insertionMode === InsertionMode.IN_CAPTION || p.insertionMode === InsertionMode.IN_TABLE_BODY || p.insertionMode === InsertionMode.IN_ROW || p.insertionMode === InsertionMode.IN_CELL ? InsertionMode.IN_SELECT_IN_TABLE : InsertionMode.IN_SELECT;
}
function optgroupStartTagInBody(p, token) {
  if (p.openElements.currentTagId === TAG_ID.OPTION) {
    p.openElements.pop();
  }
  p._reconstructActiveFormattingElements();
  p._insertElement(token, NS.HTML);
}
function rbStartTagInBody(p, token) {
  if (p.openElements.hasInScope(TAG_ID.RUBY)) {
    p.openElements.generateImpliedEndTags();
  }
  p._insertElement(token, NS.HTML);
}
function rtStartTagInBody(p, token) {
  if (p.openElements.hasInScope(TAG_ID.RUBY)) {
    p.openElements.generateImpliedEndTagsWithExclusion(TAG_ID.RTC);
  }
  p._insertElement(token, NS.HTML);
}
function mathStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  adjustTokenMathMLAttrs(token);
  adjustTokenXMLAttrs(token);
  if (token.selfClosing) {
    p._appendElement(token, NS.MATHML);
  } else {
    p._insertElement(token, NS.MATHML);
  }
  token.ackSelfClosing = true;
}
function svgStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  adjustTokenSVGAttrs(token);
  adjustTokenXMLAttrs(token);
  if (token.selfClosing) {
    p._appendElement(token, NS.SVG);
  } else {
    p._insertElement(token, NS.SVG);
  }
  token.ackSelfClosing = true;
}
function genericStartTagInBody(p, token) {
  p._reconstructActiveFormattingElements();
  p._insertElement(token, NS.HTML);
}
function startTagInBody(p, token) {
  switch (token.tagID) {
    case TAG_ID.I:
    case TAG_ID.S:
    case TAG_ID.B:
    case TAG_ID.U:
    case TAG_ID.EM:
    case TAG_ID.TT:
    case TAG_ID.BIG:
    case TAG_ID.CODE:
    case TAG_ID.FONT:
    case TAG_ID.SMALL:
    case TAG_ID.STRIKE:
    case TAG_ID.STRONG: {
      bStartTagInBody(p, token);
      break;
    }
    case TAG_ID.A: {
      aStartTagInBody(p, token);
      break;
    }
    case TAG_ID.H1:
    case TAG_ID.H2:
    case TAG_ID.H3:
    case TAG_ID.H4:
    case TAG_ID.H5:
    case TAG_ID.H6: {
      numberedHeaderStartTagInBody(p, token);
      break;
    }
    case TAG_ID.P:
    case TAG_ID.DL:
    case TAG_ID.OL:
    case TAG_ID.UL:
    case TAG_ID.DIV:
    case TAG_ID.DIR:
    case TAG_ID.NAV:
    case TAG_ID.MAIN:
    case TAG_ID.MENU:
    case TAG_ID.ASIDE:
    case TAG_ID.CENTER:
    case TAG_ID.FIGURE:
    case TAG_ID.FOOTER:
    case TAG_ID.HEADER:
    case TAG_ID.HGROUP:
    case TAG_ID.DIALOG:
    case TAG_ID.DETAILS:
    case TAG_ID.ADDRESS:
    case TAG_ID.ARTICLE:
    case TAG_ID.SEARCH:
    case TAG_ID.SECTION:
    case TAG_ID.SUMMARY:
    case TAG_ID.FIELDSET:
    case TAG_ID.BLOCKQUOTE:
    case TAG_ID.FIGCAPTION: {
      addressStartTagInBody(p, token);
      break;
    }
    case TAG_ID.LI:
    case TAG_ID.DD:
    case TAG_ID.DT: {
      listItemStartTagInBody(p, token);
      break;
    }
    case TAG_ID.BR:
    case TAG_ID.IMG:
    case TAG_ID.WBR:
    case TAG_ID.AREA:
    case TAG_ID.EMBED:
    case TAG_ID.KEYGEN: {
      areaStartTagInBody(p, token);
      break;
    }
    case TAG_ID.HR: {
      hrStartTagInBody(p, token);
      break;
    }
    case TAG_ID.RB:
    case TAG_ID.RTC: {
      rbStartTagInBody(p, token);
      break;
    }
    case TAG_ID.RT:
    case TAG_ID.RP: {
      rtStartTagInBody(p, token);
      break;
    }
    case TAG_ID.PRE:
    case TAG_ID.LISTING: {
      preStartTagInBody(p, token);
      break;
    }
    case TAG_ID.XMP: {
      xmpStartTagInBody(p, token);
      break;
    }
    case TAG_ID.SVG: {
      svgStartTagInBody(p, token);
      break;
    }
    case TAG_ID.HTML: {
      htmlStartTagInBody(p, token);
      break;
    }
    case TAG_ID.BASE:
    case TAG_ID.LINK:
    case TAG_ID.META:
    case TAG_ID.STYLE:
    case TAG_ID.TITLE:
    case TAG_ID.SCRIPT:
    case TAG_ID.BGSOUND:
    case TAG_ID.BASEFONT:
    case TAG_ID.TEMPLATE: {
      startTagInHead(p, token);
      break;
    }
    case TAG_ID.BODY: {
      bodyStartTagInBody(p, token);
      break;
    }
    case TAG_ID.FORM: {
      formStartTagInBody(p, token);
      break;
    }
    case TAG_ID.NOBR: {
      nobrStartTagInBody(p, token);
      break;
    }
    case TAG_ID.MATH: {
      mathStartTagInBody(p, token);
      break;
    }
    case TAG_ID.TABLE: {
      tableStartTagInBody(p, token);
      break;
    }
    case TAG_ID.INPUT: {
      inputStartTagInBody(p, token);
      break;
    }
    case TAG_ID.PARAM:
    case TAG_ID.TRACK:
    case TAG_ID.SOURCE: {
      paramStartTagInBody(p, token);
      break;
    }
    case TAG_ID.IMAGE: {
      imageStartTagInBody(p, token);
      break;
    }
    case TAG_ID.BUTTON: {
      buttonStartTagInBody(p, token);
      break;
    }
    case TAG_ID.APPLET:
    case TAG_ID.OBJECT:
    case TAG_ID.MARQUEE: {
      appletStartTagInBody(p, token);
      break;
    }
    case TAG_ID.IFRAME: {
      iframeStartTagInBody(p, token);
      break;
    }
    case TAG_ID.SELECT: {
      selectStartTagInBody(p, token);
      break;
    }
    case TAG_ID.OPTION:
    case TAG_ID.OPTGROUP: {
      optgroupStartTagInBody(p, token);
      break;
    }
    case TAG_ID.NOEMBED:
    case TAG_ID.NOFRAMES: {
      rawTextStartTagInBody(p, token);
      break;
    }
    case TAG_ID.FRAMESET: {
      framesetStartTagInBody(p, token);
      break;
    }
    case TAG_ID.TEXTAREA: {
      textareaStartTagInBody(p, token);
      break;
    }
    case TAG_ID.NOSCRIPT: {
      if (p.options.scriptingEnabled) {
        rawTextStartTagInBody(p, token);
      } else {
        genericStartTagInBody(p, token);
      }
      break;
    }
    case TAG_ID.PLAINTEXT: {
      plaintextStartTagInBody(p, token);
      break;
    }
    case TAG_ID.COL:
    case TAG_ID.TH:
    case TAG_ID.TD:
    case TAG_ID.TR:
    case TAG_ID.HEAD:
    case TAG_ID.FRAME:
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD:
    case TAG_ID.CAPTION:
    case TAG_ID.COLGROUP: {
      break;
    }
    default: {
      genericStartTagInBody(p, token);
    }
  }
}
function bodyEndTagInBody(p, token) {
  if (p.openElements.hasInScope(TAG_ID.BODY)) {
    p.insertionMode = InsertionMode.AFTER_BODY;
    if (p.options.sourceCodeLocationInfo) {
      const bodyElement = p.openElements.tryPeekProperlyNestedBodyElement();
      if (bodyElement) {
        p._setEndLocation(bodyElement, token);
      }
    }
  }
}
function htmlEndTagInBody(p, token) {
  if (p.openElements.hasInScope(TAG_ID.BODY)) {
    p.insertionMode = InsertionMode.AFTER_BODY;
    endTagAfterBody(p, token);
  }
}
function addressEndTagInBody(p, token) {
  const tn = token.tagID;
  if (p.openElements.hasInScope(tn)) {
    p.openElements.generateImpliedEndTags();
    p.openElements.popUntilTagNamePopped(tn);
  }
}
function formEndTagInBody(p) {
  const inTemplate = p.openElements.tmplCount > 0;
  const { formElement } = p;
  if (!inTemplate) {
    p.formElement = null;
  }
  if ((formElement || inTemplate) && p.openElements.hasInScope(TAG_ID.FORM)) {
    p.openElements.generateImpliedEndTags();
    if (inTemplate) {
      p.openElements.popUntilTagNamePopped(TAG_ID.FORM);
    } else if (formElement) {
      p.openElements.remove(formElement);
    }
  }
}
function pEndTagInBody(p) {
  if (!p.openElements.hasInButtonScope(TAG_ID.P)) {
    p._insertFakeElement(TAG_NAMES.P, TAG_ID.P);
  }
  p._closePElement();
}
function liEndTagInBody(p) {
  if (p.openElements.hasInListItemScope(TAG_ID.LI)) {
    p.openElements.generateImpliedEndTagsWithExclusion(TAG_ID.LI);
    p.openElements.popUntilTagNamePopped(TAG_ID.LI);
  }
}
function ddEndTagInBody(p, token) {
  const tn = token.tagID;
  if (p.openElements.hasInScope(tn)) {
    p.openElements.generateImpliedEndTagsWithExclusion(tn);
    p.openElements.popUntilTagNamePopped(tn);
  }
}
function numberedHeaderEndTagInBody(p) {
  if (p.openElements.hasNumberedHeaderInScope()) {
    p.openElements.generateImpliedEndTags();
    p.openElements.popUntilNumberedHeaderPopped();
  }
}
function appletEndTagInBody(p, token) {
  const tn = token.tagID;
  if (p.openElements.hasInScope(tn)) {
    p.openElements.generateImpliedEndTags();
    p.openElements.popUntilTagNamePopped(tn);
    p.activeFormattingElements.clearToLastMarker();
  }
}
function brEndTagInBody(p) {
  p._reconstructActiveFormattingElements();
  p._insertFakeElement(TAG_NAMES.BR, TAG_ID.BR);
  p.openElements.pop();
  p.framesetOk = false;
}
function genericEndTagInBody(p, token) {
  const tid = token.tagID;
  const i = tid === TAG_ID.UNKNOWN ? p.openElements.indexOfTopmostByName(NS.HTML, token.tagName) : p.openElements.indexOfTopmost(tid);
  if (i > 0 && !p.openElements.hasSpecialElementAbove(i)) {
    p.openElements.generateImpliedEndTagsWithExclusion(tid);
    if (p.openElements.stackTop >= i)
      p.openElements.shortenToLength(i);
  }
}
function endTagInBody(p, token) {
  switch (token.tagID) {
    case TAG_ID.A:
    case TAG_ID.B:
    case TAG_ID.I:
    case TAG_ID.S:
    case TAG_ID.U:
    case TAG_ID.EM:
    case TAG_ID.TT:
    case TAG_ID.BIG:
    case TAG_ID.CODE:
    case TAG_ID.FONT:
    case TAG_ID.NOBR:
    case TAG_ID.SMALL:
    case TAG_ID.STRIKE:
    case TAG_ID.STRONG: {
      callAdoptionAgency(p, token);
      break;
    }
    case TAG_ID.P: {
      pEndTagInBody(p);
      break;
    }
    case TAG_ID.DL:
    case TAG_ID.UL:
    case TAG_ID.OL:
    case TAG_ID.DIR:
    case TAG_ID.DIV:
    case TAG_ID.NAV:
    case TAG_ID.PRE:
    case TAG_ID.MAIN:
    case TAG_ID.MENU:
    case TAG_ID.ASIDE:
    case TAG_ID.BUTTON:
    case TAG_ID.CENTER:
    case TAG_ID.FIGURE:
    case TAG_ID.FOOTER:
    case TAG_ID.HEADER:
    case TAG_ID.HGROUP:
    case TAG_ID.DIALOG:
    case TAG_ID.ADDRESS:
    case TAG_ID.ARTICLE:
    case TAG_ID.DETAILS:
    case TAG_ID.SEARCH:
    case TAG_ID.SECTION:
    case TAG_ID.SUMMARY:
    case TAG_ID.LISTING:
    case TAG_ID.FIELDSET:
    case TAG_ID.BLOCKQUOTE:
    case TAG_ID.FIGCAPTION: {
      addressEndTagInBody(p, token);
      break;
    }
    case TAG_ID.LI: {
      liEndTagInBody(p);
      break;
    }
    case TAG_ID.DD:
    case TAG_ID.DT: {
      ddEndTagInBody(p, token);
      break;
    }
    case TAG_ID.H1:
    case TAG_ID.H2:
    case TAG_ID.H3:
    case TAG_ID.H4:
    case TAG_ID.H5:
    case TAG_ID.H6: {
      numberedHeaderEndTagInBody(p);
      break;
    }
    case TAG_ID.BR: {
      brEndTagInBody(p);
      break;
    }
    case TAG_ID.BODY: {
      bodyEndTagInBody(p, token);
      break;
    }
    case TAG_ID.HTML: {
      htmlEndTagInBody(p, token);
      break;
    }
    case TAG_ID.FORM: {
      formEndTagInBody(p);
      break;
    }
    case TAG_ID.APPLET:
    case TAG_ID.OBJECT:
    case TAG_ID.MARQUEE: {
      appletEndTagInBody(p, token);
      break;
    }
    case TAG_ID.TEMPLATE: {
      templateEndTagInHead(p, token);
      break;
    }
    default: {
      genericEndTagInBody(p, token);
    }
  }
}
function eofInBody(p, token) {
  if (p.tmplInsertionModeStack.length > 0) {
    eofInTemplate(p, token);
  } else {
    stopParsing(p, token);
  }
}
function endTagInText(p, token) {
  var _a;
  if (token.tagID === TAG_ID.SCRIPT) {
    (_a = p.scriptHandler) === null || _a === undefined || _a.call(p, p.openElements.current);
  }
  p.openElements.pop();
  p.insertionMode = p.originalInsertionMode;
}
function eofInText(p, token) {
  p._err(token, ERR.eofInElementThatCanContainOnlyText);
  p.openElements.pop();
  p.insertionMode = p.originalInsertionMode;
  p.onEof(token);
}
function characterInTable(p, token) {
  if (p.openElements.currentTagId !== undefined && TABLE_STRUCTURE_TAGS.has(p.openElements.currentTagId)) {
    p.pendingCharacterTokens.length = 0;
    p.hasNonWhitespacePendingCharacterToken = false;
    p.originalInsertionMode = p.insertionMode;
    p.insertionMode = InsertionMode.IN_TABLE_TEXT;
    switch (token.type) {
      case TokenType.CHARACTER: {
        characterInTableText(p, token);
        break;
      }
      case TokenType.WHITESPACE_CHARACTER: {
        whitespaceCharacterInTableText(p, token);
        break;
      }
    }
  } else {
    tokenInTable(p, token);
  }
}
function captionStartTagInTable(p, token) {
  p.openElements.clearBackToTableContext();
  p.activeFormattingElements.insertMarker();
  p._insertElement(token, NS.HTML);
  p.insertionMode = InsertionMode.IN_CAPTION;
}
function colgroupStartTagInTable(p, token) {
  p.openElements.clearBackToTableContext();
  p._insertElement(token, NS.HTML);
  p.insertionMode = InsertionMode.IN_COLUMN_GROUP;
}
function colStartTagInTable(p, token) {
  p.openElements.clearBackToTableContext();
  p._insertFakeElement(TAG_NAMES.COLGROUP, TAG_ID.COLGROUP);
  p.insertionMode = InsertionMode.IN_COLUMN_GROUP;
  startTagInColumnGroup(p, token);
}
function tbodyStartTagInTable(p, token) {
  p.openElements.clearBackToTableContext();
  p._insertElement(token, NS.HTML);
  p.insertionMode = InsertionMode.IN_TABLE_BODY;
}
function tdStartTagInTable(p, token) {
  p.openElements.clearBackToTableContext();
  p._insertFakeElement(TAG_NAMES.TBODY, TAG_ID.TBODY);
  p.insertionMode = InsertionMode.IN_TABLE_BODY;
  startTagInTableBody(p, token);
}
function tableStartTagInTable(p, token) {
  if (p.openElements.hasInTableScope(TAG_ID.TABLE)) {
    p.openElements.popUntilTagNamePopped(TAG_ID.TABLE);
    p._resetInsertionMode();
    p._processStartTag(token);
  }
}
function inputStartTagInTable(p, token) {
  if (isHiddenInput(token)) {
    p._appendElement(token, NS.HTML);
  } else {
    tokenInTable(p, token);
  }
  token.ackSelfClosing = true;
}
function formStartTagInTable(p, token) {
  if (!p.formElement && p.openElements.tmplCount === 0) {
    p._insertElement(token, NS.HTML);
    p.formElement = p.openElements.current;
    p.openElements.pop();
  }
}
function startTagInTable(p, token) {
  switch (token.tagID) {
    case TAG_ID.TD:
    case TAG_ID.TH:
    case TAG_ID.TR: {
      tdStartTagInTable(p, token);
      break;
    }
    case TAG_ID.STYLE:
    case TAG_ID.SCRIPT:
    case TAG_ID.TEMPLATE: {
      startTagInHead(p, token);
      break;
    }
    case TAG_ID.COL: {
      colStartTagInTable(p, token);
      break;
    }
    case TAG_ID.FORM: {
      formStartTagInTable(p, token);
      break;
    }
    case TAG_ID.TABLE: {
      tableStartTagInTable(p, token);
      break;
    }
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD: {
      tbodyStartTagInTable(p, token);
      break;
    }
    case TAG_ID.INPUT: {
      inputStartTagInTable(p, token);
      break;
    }
    case TAG_ID.CAPTION: {
      captionStartTagInTable(p, token);
      break;
    }
    case TAG_ID.COLGROUP: {
      colgroupStartTagInTable(p, token);
      break;
    }
    default: {
      tokenInTable(p, token);
    }
  }
}
function endTagInTable(p, token) {
  switch (token.tagID) {
    case TAG_ID.TABLE: {
      if (p.openElements.hasInTableScope(TAG_ID.TABLE)) {
        p.openElements.popUntilTagNamePopped(TAG_ID.TABLE);
        p._resetInsertionMode();
      }
      break;
    }
    case TAG_ID.TEMPLATE: {
      templateEndTagInHead(p, token);
      break;
    }
    case TAG_ID.BODY:
    case TAG_ID.CAPTION:
    case TAG_ID.COL:
    case TAG_ID.COLGROUP:
    case TAG_ID.HTML:
    case TAG_ID.TBODY:
    case TAG_ID.TD:
    case TAG_ID.TFOOT:
    case TAG_ID.TH:
    case TAG_ID.THEAD:
    case TAG_ID.TR: {
      break;
    }
    default: {
      tokenInTable(p, token);
    }
  }
}
function tokenInTable(p, token) {
  const savedFosterParentingState = p.fosterParentingEnabled;
  p.fosterParentingEnabled = true;
  modeInBody(p, token);
  p.fosterParentingEnabled = savedFosterParentingState;
}
function whitespaceCharacterInTableText(p, token) {
  p.pendingCharacterTokens.push(token);
}
function characterInTableText(p, token) {
  p.pendingCharacterTokens.push(token);
  p.hasNonWhitespacePendingCharacterToken = true;
}
function tokenInTableText(p, token) {
  let i = 0;
  if (p.hasNonWhitespacePendingCharacterToken) {
    for (;i < p.pendingCharacterTokens.length; i++) {
      tokenInTable(p, p.pendingCharacterTokens[i]);
    }
  } else {
    for (;i < p.pendingCharacterTokens.length; i++) {
      p._insertCharacters(p.pendingCharacterTokens[i]);
    }
  }
  p.insertionMode = p.originalInsertionMode;
  p._processToken(token);
}
var TABLE_VOID_ELEMENTS = new Set([TAG_ID.CAPTION, TAG_ID.COL, TAG_ID.COLGROUP, TAG_ID.TBODY, TAG_ID.TD, TAG_ID.TFOOT, TAG_ID.TH, TAG_ID.THEAD, TAG_ID.TR]);
function startTagInCaption(p, token) {
  const tn = token.tagID;
  if (TABLE_VOID_ELEMENTS.has(tn)) {
    if (p.openElements.hasInTableScope(TAG_ID.CAPTION)) {
      p.openElements.generateImpliedEndTags();
      p.openElements.popUntilTagNamePopped(TAG_ID.CAPTION);
      p.activeFormattingElements.clearToLastMarker();
      p.insertionMode = InsertionMode.IN_TABLE;
      startTagInTable(p, token);
    }
  } else {
    startTagInBody(p, token);
  }
}
function endTagInCaption(p, token) {
  const tn = token.tagID;
  switch (tn) {
    case TAG_ID.CAPTION:
    case TAG_ID.TABLE: {
      if (p.openElements.hasInTableScope(TAG_ID.CAPTION)) {
        p.openElements.generateImpliedEndTags();
        p.openElements.popUntilTagNamePopped(TAG_ID.CAPTION);
        p.activeFormattingElements.clearToLastMarker();
        p.insertionMode = InsertionMode.IN_TABLE;
        if (tn === TAG_ID.TABLE) {
          endTagInTable(p, token);
        }
      }
      break;
    }
    case TAG_ID.BODY:
    case TAG_ID.COL:
    case TAG_ID.COLGROUP:
    case TAG_ID.HTML:
    case TAG_ID.TBODY:
    case TAG_ID.TD:
    case TAG_ID.TFOOT:
    case TAG_ID.TH:
    case TAG_ID.THEAD:
    case TAG_ID.TR: {
      break;
    }
    default: {
      endTagInBody(p, token);
    }
  }
}
function startTagInColumnGroup(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.COL: {
      p._appendElement(token, NS.HTML);
      token.ackSelfClosing = true;
      break;
    }
    case TAG_ID.TEMPLATE: {
      startTagInHead(p, token);
      break;
    }
    default: {
      tokenInColumnGroup(p, token);
    }
  }
}
function endTagInColumnGroup(p, token) {
  switch (token.tagID) {
    case TAG_ID.COLGROUP: {
      if (p.openElements.currentTagId === TAG_ID.COLGROUP) {
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE;
      }
      break;
    }
    case TAG_ID.TEMPLATE: {
      templateEndTagInHead(p, token);
      break;
    }
    case TAG_ID.COL: {
      break;
    }
    default: {
      tokenInColumnGroup(p, token);
    }
  }
}
function tokenInColumnGroup(p, token) {
  if (p.openElements.currentTagId === TAG_ID.COLGROUP) {
    p.openElements.pop();
    p.insertionMode = InsertionMode.IN_TABLE;
    p._processToken(token);
  }
}
function startTagInTableBody(p, token) {
  switch (token.tagID) {
    case TAG_ID.TR: {
      p.openElements.clearBackToTableBodyContext();
      p._insertElement(token, NS.HTML);
      p.insertionMode = InsertionMode.IN_ROW;
      break;
    }
    case TAG_ID.TH:
    case TAG_ID.TD: {
      p.openElements.clearBackToTableBodyContext();
      p._insertFakeElement(TAG_NAMES.TR, TAG_ID.TR);
      p.insertionMode = InsertionMode.IN_ROW;
      startTagInRow(p, token);
      break;
    }
    case TAG_ID.CAPTION:
    case TAG_ID.COL:
    case TAG_ID.COLGROUP:
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD: {
      if (p.openElements.hasTableBodyContextInTableScope()) {
        p.openElements.clearBackToTableBodyContext();
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE;
        startTagInTable(p, token);
      }
      break;
    }
    default: {
      startTagInTable(p, token);
    }
  }
}
function endTagInTableBody(p, token) {
  const tn = token.tagID;
  switch (token.tagID) {
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD: {
      if (p.openElements.hasInTableScope(tn)) {
        p.openElements.clearBackToTableBodyContext();
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE;
      }
      break;
    }
    case TAG_ID.TABLE: {
      if (p.openElements.hasTableBodyContextInTableScope()) {
        p.openElements.clearBackToTableBodyContext();
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE;
        endTagInTable(p, token);
      }
      break;
    }
    case TAG_ID.BODY:
    case TAG_ID.CAPTION:
    case TAG_ID.COL:
    case TAG_ID.COLGROUP:
    case TAG_ID.HTML:
    case TAG_ID.TD:
    case TAG_ID.TH:
    case TAG_ID.TR: {
      break;
    }
    default: {
      endTagInTable(p, token);
    }
  }
}
function startTagInRow(p, token) {
  switch (token.tagID) {
    case TAG_ID.TH:
    case TAG_ID.TD: {
      p.openElements.clearBackToTableRowContext();
      p._insertElement(token, NS.HTML);
      p.insertionMode = InsertionMode.IN_CELL;
      p.activeFormattingElements.insertMarker();
      break;
    }
    case TAG_ID.CAPTION:
    case TAG_ID.COL:
    case TAG_ID.COLGROUP:
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD:
    case TAG_ID.TR: {
      if (p.openElements.hasInTableScope(TAG_ID.TR)) {
        p.openElements.clearBackToTableRowContext();
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE_BODY;
        startTagInTableBody(p, token);
      }
      break;
    }
    default: {
      startTagInTable(p, token);
    }
  }
}
function endTagInRow(p, token) {
  switch (token.tagID) {
    case TAG_ID.TR: {
      if (p.openElements.hasInTableScope(TAG_ID.TR)) {
        p.openElements.clearBackToTableRowContext();
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE_BODY;
      }
      break;
    }
    case TAG_ID.TABLE: {
      if (p.openElements.hasInTableScope(TAG_ID.TR)) {
        p.openElements.clearBackToTableRowContext();
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE_BODY;
        endTagInTableBody(p, token);
      }
      break;
    }
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD: {
      if (p.openElements.hasInTableScope(token.tagID) || p.openElements.hasInTableScope(TAG_ID.TR)) {
        p.openElements.clearBackToTableRowContext();
        p.openElements.pop();
        p.insertionMode = InsertionMode.IN_TABLE_BODY;
        endTagInTableBody(p, token);
      }
      break;
    }
    case TAG_ID.BODY:
    case TAG_ID.CAPTION:
    case TAG_ID.COL:
    case TAG_ID.COLGROUP:
    case TAG_ID.HTML:
    case TAG_ID.TD:
    case TAG_ID.TH: {
      break;
    }
    default: {
      endTagInTable(p, token);
    }
  }
}
function startTagInCell(p, token) {
  const tn = token.tagID;
  if (TABLE_VOID_ELEMENTS.has(tn)) {
    if (p.openElements.hasInTableScope(TAG_ID.TD) || p.openElements.hasInTableScope(TAG_ID.TH)) {
      p._closeTableCell();
      startTagInRow(p, token);
    }
  } else {
    startTagInBody(p, token);
  }
}
function endTagInCell(p, token) {
  const tn = token.tagID;
  switch (tn) {
    case TAG_ID.TD:
    case TAG_ID.TH: {
      if (p.openElements.hasInTableScope(tn)) {
        p.openElements.generateImpliedEndTags();
        p.openElements.popUntilTagNamePopped(tn);
        p.activeFormattingElements.clearToLastMarker();
        p.insertionMode = InsertionMode.IN_ROW;
      }
      break;
    }
    case TAG_ID.TABLE:
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD:
    case TAG_ID.TR: {
      if (p.openElements.hasInTableScope(tn)) {
        p._closeTableCell();
        endTagInRow(p, token);
      }
      break;
    }
    case TAG_ID.BODY:
    case TAG_ID.CAPTION:
    case TAG_ID.COL:
    case TAG_ID.COLGROUP:
    case TAG_ID.HTML: {
      break;
    }
    default: {
      endTagInBody(p, token);
    }
  }
}
function startTagInSelect(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.OPTION: {
      if (p.openElements.currentTagId === TAG_ID.OPTION) {
        p.openElements.pop();
      }
      p._insertElement(token, NS.HTML);
      break;
    }
    case TAG_ID.OPTGROUP: {
      if (p.openElements.currentTagId === TAG_ID.OPTION) {
        p.openElements.pop();
      }
      if (p.openElements.currentTagId === TAG_ID.OPTGROUP) {
        p.openElements.pop();
      }
      p._insertElement(token, NS.HTML);
      break;
    }
    case TAG_ID.HR: {
      if (p.openElements.currentTagId === TAG_ID.OPTION) {
        p.openElements.pop();
      }
      if (p.openElements.currentTagId === TAG_ID.OPTGROUP) {
        p.openElements.pop();
      }
      p._appendElement(token, NS.HTML);
      token.ackSelfClosing = true;
      break;
    }
    case TAG_ID.INPUT:
    case TAG_ID.KEYGEN:
    case TAG_ID.TEXTAREA:
    case TAG_ID.SELECT: {
      if (p.openElements.hasInSelectScope(TAG_ID.SELECT)) {
        p.openElements.popUntilTagNamePopped(TAG_ID.SELECT);
        p._resetInsertionMode();
        if (token.tagID !== TAG_ID.SELECT) {
          p._processStartTag(token);
        }
      }
      break;
    }
    case TAG_ID.SCRIPT:
    case TAG_ID.TEMPLATE: {
      startTagInHead(p, token);
      break;
    }
    default:
  }
}
function endTagInSelect(p, token) {
  switch (token.tagID) {
    case TAG_ID.OPTGROUP: {
      if (p.openElements.stackTop > 0 && p.openElements.currentTagId === TAG_ID.OPTION && p.openElements.tagIDs[p.openElements.slotBelow(p.openElements.stackTop)] === TAG_ID.OPTGROUP) {
        p.openElements.pop();
      }
      if (p.openElements.currentTagId === TAG_ID.OPTGROUP) {
        p.openElements.pop();
      }
      break;
    }
    case TAG_ID.OPTION: {
      if (p.openElements.currentTagId === TAG_ID.OPTION) {
        p.openElements.pop();
      }
      break;
    }
    case TAG_ID.SELECT: {
      if (p.openElements.hasInSelectScope(TAG_ID.SELECT)) {
        p.openElements.popUntilTagNamePopped(TAG_ID.SELECT);
        p._resetInsertionMode();
      }
      break;
    }
    case TAG_ID.TEMPLATE: {
      templateEndTagInHead(p, token);
      break;
    }
    default:
  }
}
function startTagInSelectInTable(p, token) {
  const tn = token.tagID;
  if (tn === TAG_ID.CAPTION || tn === TAG_ID.TABLE || tn === TAG_ID.TBODY || tn === TAG_ID.TFOOT || tn === TAG_ID.THEAD || tn === TAG_ID.TR || tn === TAG_ID.TD || tn === TAG_ID.TH) {
    p.openElements.popUntilTagNamePopped(TAG_ID.SELECT);
    p._resetInsertionMode();
    p._processStartTag(token);
  } else {
    startTagInSelect(p, token);
  }
}
function endTagInSelectInTable(p, token) {
  const tn = token.tagID;
  if (tn === TAG_ID.CAPTION || tn === TAG_ID.TABLE || tn === TAG_ID.TBODY || tn === TAG_ID.TFOOT || tn === TAG_ID.THEAD || tn === TAG_ID.TR || tn === TAG_ID.TD || tn === TAG_ID.TH) {
    if (p.openElements.hasInTableScope(tn)) {
      p.openElements.popUntilTagNamePopped(TAG_ID.SELECT);
      p._resetInsertionMode();
      p.onEndTag(token);
    }
  } else {
    endTagInSelect(p, token);
  }
}
function startTagInTemplate(p, token) {
  switch (token.tagID) {
    case TAG_ID.BASE:
    case TAG_ID.BASEFONT:
    case TAG_ID.BGSOUND:
    case TAG_ID.LINK:
    case TAG_ID.META:
    case TAG_ID.NOFRAMES:
    case TAG_ID.SCRIPT:
    case TAG_ID.STYLE:
    case TAG_ID.TEMPLATE:
    case TAG_ID.TITLE: {
      startTagInHead(p, token);
      break;
    }
    case TAG_ID.CAPTION:
    case TAG_ID.COLGROUP:
    case TAG_ID.TBODY:
    case TAG_ID.TFOOT:
    case TAG_ID.THEAD: {
      p.tmplInsertionModeStack[p.tmplInsertionModeStack.length - 1] = InsertionMode.IN_TABLE;
      p.insertionMode = InsertionMode.IN_TABLE;
      startTagInTable(p, token);
      break;
    }
    case TAG_ID.COL: {
      p.tmplInsertionModeStack[p.tmplInsertionModeStack.length - 1] = InsertionMode.IN_COLUMN_GROUP;
      p.insertionMode = InsertionMode.IN_COLUMN_GROUP;
      startTagInColumnGroup(p, token);
      break;
    }
    case TAG_ID.TR: {
      p.tmplInsertionModeStack[p.tmplInsertionModeStack.length - 1] = InsertionMode.IN_TABLE_BODY;
      p.insertionMode = InsertionMode.IN_TABLE_BODY;
      startTagInTableBody(p, token);
      break;
    }
    case TAG_ID.TD:
    case TAG_ID.TH: {
      p.tmplInsertionModeStack[p.tmplInsertionModeStack.length - 1] = InsertionMode.IN_ROW;
      p.insertionMode = InsertionMode.IN_ROW;
      startTagInRow(p, token);
      break;
    }
    default: {
      p.tmplInsertionModeStack[p.tmplInsertionModeStack.length - 1] = InsertionMode.IN_BODY;
      p.insertionMode = InsertionMode.IN_BODY;
      startTagInBody(p, token);
    }
  }
}
function endTagInTemplate(p, token) {
  if (token.tagID === TAG_ID.TEMPLATE) {
    templateEndTagInHead(p, token);
  }
}
function eofInTemplate(p, token) {
  if (p.openElements.tmplCount > 0) {
    do {
      p.openElements.popUntilTagNamePopped(TAG_ID.TEMPLATE);
      p.activeFormattingElements.clearToLastMarker();
      p.tmplInsertionModeStack.pop();
    } while (p.openElements.tmplCount > 0);
    p._resetInsertionMode();
    p.onEof(token);
  } else {
    stopParsing(p, token);
  }
}
function startTagAfterBody(p, token) {
  if (token.tagID === TAG_ID.HTML) {
    startTagInBody(p, token);
  } else {
    tokenAfterBody(p, token);
  }
}
function endTagAfterBody(p, token) {
  var _a;
  if (token.tagID === TAG_ID.HTML) {
    if (!p.fragmentContext) {
      p.insertionMode = InsertionMode.AFTER_AFTER_BODY;
    }
    if (p.options.sourceCodeLocationInfo && p.openElements.tagIDs[0] === TAG_ID.HTML) {
      p._setEndLocation(p.openElements.items[0], token);
      const bodyElement = p.openElements.items[1];
      if (bodyElement && !((_a = p.treeAdapter.getNodeSourceCodeLocation(bodyElement)) === null || _a === undefined ? undefined : _a.endTag)) {
        p._setEndLocation(bodyElement, token);
      }
    }
  } else {
    tokenAfterBody(p, token);
  }
}
function tokenAfterBody(p, token) {
  p.insertionMode = InsertionMode.IN_BODY;
  modeInBody(p, token);
}
function startTagInFrameset(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.FRAMESET: {
      p._insertElement(token, NS.HTML);
      break;
    }
    case TAG_ID.FRAME: {
      p._appendElement(token, NS.HTML);
      token.ackSelfClosing = true;
      break;
    }
    case TAG_ID.NOFRAMES: {
      startTagInHead(p, token);
      break;
    }
    default:
  }
}
function endTagInFrameset(p, token) {
  if (token.tagID === TAG_ID.FRAMESET && !p.openElements.isRootHtmlElementCurrent()) {
    p.openElements.pop();
    if (!p.fragmentContext && p.openElements.currentTagId !== TAG_ID.FRAMESET) {
      p.insertionMode = InsertionMode.AFTER_FRAMESET;
    }
  }
}
function startTagAfterFrameset(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.NOFRAMES: {
      startTagInHead(p, token);
      break;
    }
    default:
  }
}
function endTagAfterFrameset(p, token) {
  if (token.tagID === TAG_ID.HTML) {
    p.insertionMode = InsertionMode.AFTER_AFTER_FRAMESET;
  }
}
function startTagAfterAfterBody(p, token) {
  if (token.tagID === TAG_ID.HTML) {
    startTagInBody(p, token);
  } else {
    tokenAfterAfterBody(p, token);
  }
}
function tokenAfterAfterBody(p, token) {
  p.insertionMode = InsertionMode.IN_BODY;
  modeInBody(p, token);
}
function startTagAfterAfterFrameset(p, token) {
  switch (token.tagID) {
    case TAG_ID.HTML: {
      startTagInBody(p, token);
      break;
    }
    case TAG_ID.NOFRAMES: {
      startTagInHead(p, token);
      break;
    }
    default:
  }
}
function nullCharacterInForeignContent(p, token) {
  token.chars = REPLACEMENT_CHARACTER;
  p._insertCharacters(token);
}
function characterInForeignContent(p, token) {
  p._insertCharacters(token);
  p.framesetOk = false;
}
function popUntilHtmlOrIntegrationPoint(p) {
  while (p.treeAdapter.getNamespaceURI(p.openElements.current) !== NS.HTML && p.openElements.currentTagId !== undefined && !p._isIntegrationPoint(p.openElements.currentTagId, p.openElements.current)) {
    p.openElements.pop();
  }
}
function startTagInForeignContent(p, token) {
  if (causesExit(token)) {
    popUntilHtmlOrIntegrationPoint(p);
    p._startTagOutsideForeignContent(token);
  } else {
    const current = p._getAdjustedCurrentElement();
    const currentNs = p.treeAdapter.getNamespaceURI(current);
    if (currentNs === NS.MATHML) {
      adjustTokenMathMLAttrs(token);
    } else if (currentNs === NS.SVG) {
      adjustTokenSVGTagName(token);
      adjustTokenSVGAttrs(token);
    }
    adjustTokenXMLAttrs(token);
    if (token.selfClosing) {
      p._appendElement(token, currentNs);
    } else {
      p._insertElement(token, currentNs);
    }
    token.ackSelfClosing = true;
  }
}
function endTagInForeignContent(p, token) {
  if (token.tagID === TAG_ID.P || token.tagID === TAG_ID.BR) {
    popUntilHtmlOrIntegrationPoint(p);
    p._endTagOutsideForeignContent(token);
    return;
  }
  if (p.openElements.stackTop === 0)
    return;
  const { tagName } = token;
  const adjustedTagName = SVG_TAG_NAMES_ADJUSTMENT_MAP.get(tagName);
  const contextNs = p.fragmentContext ? p.treeAdapter.getNamespaceURI(p.fragmentContext) : NS.HTML;
  const i = Math.max(p.openElements.indexOfTopmostByName(NS.SVG, tagName), p.openElements.indexOfTopmostByName(NS.MATHML, tagName), adjustedTagName === undefined ? -1 : p.openElements.indexOfTopmostByName(NS.SVG, adjustedTagName), contextNs === NS.HTML || contextNs === NS.SVG || contextNs === NS.MATHML ? -1 : p.openElements.indexOfTopmostByName(contextNs, tagName));
  if (i > p.openElements.indexOfTopmostHtmlElement()) {
    token.tagName = p.treeAdapter.getTagName(p.openElements.items[i]);
    p.openElements.shortenToLength(i);
  } else {
    p._endTagOutsideForeignContent(token);
  }
}
// node_modules/parse5/dist/serializer/index.js
var VOID_ELEMENTS = new Set([
  TAG_NAMES.AREA,
  TAG_NAMES.BASE,
  TAG_NAMES.BASEFONT,
  TAG_NAMES.BGSOUND,
  TAG_NAMES.BR,
  TAG_NAMES.COL,
  TAG_NAMES.EMBED,
  TAG_NAMES.FRAME,
  TAG_NAMES.HR,
  TAG_NAMES.IMG,
  TAG_NAMES.INPUT,
  TAG_NAMES.KEYGEN,
  TAG_NAMES.LINK,
  TAG_NAMES.META,
  TAG_NAMES.PARAM,
  TAG_NAMES.SOURCE,
  TAG_NAMES.TRACK,
  TAG_NAMES.WBR
]);

// node_modules/parse5/dist/index.js
function parse(html, options) {
  return Parser2.parse(html, options);
}

// src/workflow/delivery-receipt.ts
import { createHash as createHash9 } from "node:crypto";
import { readFileSync as readFileSync7 } from "node:fs";
import path8 from "node:path";
function sha256Text(value) {
  return createHash9("sha256").update(value).digest("hex");
}
function formatForPath(relativePath2) {
  const extension = path8.extname(relativePath2).toLowerCase();
  if (extension === ".html" || extension === ".htm")
    return "html";
  if (extension === ".md" || extension === ".markdown")
    return "markdown";
  if (extension === ".rst")
    return "rst";
  if (extension === ".tex")
    return "tex";
  if (extension === ".txt")
    return "text";
  if (extension === ".json")
    return "json";
  if (extension === ".yaml" || extension === ".yml")
    return "yaml";
  return extension.length > 1 ? extension.slice(1) : "text";
}
function buildFileDeliveryReceipt(input) {
  const files = [];
  for (const relative of input.paths) {
    const resolved = resolveProjectPathStrict(input.root, relative);
    if (!resolved.ok)
      return { ok: false, reason: resolved.reason };
    const state = captureFileState(input.root, resolved.value.relative);
    if (!state.exists || !state.regular || state.symlink)
      return { ok: false, reason: `DELIVERY_FILE_INVALID:${resolved.value.relative}` };
    files.push({
      path: resolved.value.relative,
      sha256: state.sha256,
      size: state.size,
      format: formatForPath(resolved.value.relative),
      checkerIds: [...input.checkerIds]
    });
  }
  return {
    ok: true,
    receipt: {
      version: 1,
      kind: "project-file",
      target: input.target,
      runId: input.runId,
      epoch: input.epoch,
      ...input.finalCopyDigest === undefined ? {} : { finalCopyDigest: input.finalCopyDigest },
      files,
      deliveryStatus: "delivered",
      verifiedAt: input.verifiedAt ?? Date.now(),
      readback: true
    }
  };
}
function buildResponseDeliveryReceipt(input) {
  return {
    version: 1,
    kind: input.target === "project-file" ? "project-file" : "response",
    target: input.target,
    runId: input.runId,
    epoch: input.epoch,
    contentDigest: input.contentDigest,
    ...input.finalCopyDigest === undefined ? {} : { finalCopyDigest: input.finalCopyDigest },
    ...input.messageRef === undefined ? {} : { messageRef: input.messageRef },
    deliveryStatus: "pending",
    verifiedAt: input.verifiedAt ?? Date.now(),
    readback: true
  };
}
function buildReportDeliveryReceipt(input) {
  return {
    version: 1,
    kind: "report",
    target: "response",
    runId: input.runId,
    epoch: input.epoch,
    contentDigest: input.contentDigest,
    ...input.artifactId === undefined ? {} : { artifactId: input.artifactId },
    deliveryStatus: "pending",
    verifiedAt: input.verifiedAt ?? Date.now(),
    readback: true
  };
}
function verifyFileDeliveryReceipt(receipt, root) {
  if (receipt.kind !== "project-file")
    return { ok: true };
  if (receipt.files === undefined || receipt.files.length === 0)
    return { ok: false, reason: "DELIVERY_RECEIPT_EMPTY" };
  for (const file of receipt.files) {
    const resolved = resolveProjectPathStrict(root, file.path);
    if (!resolved.ok)
      return { ok: false, reason: resolved.reason };
    try {
      const content = readFileSync7(path8.resolve(root, file.path));
      if (content.length !== file.size)
        return { ok: false, reason: `DELIVERY_SIZE_DRIFT:${file.path}` };
      const digest = createHash9("sha256").update(content).digest("hex");
      if (digest !== file.sha256)
        return { ok: false, reason: `DELIVERY_HASH_DRIFT:${file.path}` };
    } catch {
      return { ok: false, reason: `DELIVERY_FILE_MISSING:${file.path}` };
    }
  }
  return { ok: true };
}

// src/workflow/document-validator.ts
var VOID_HTML_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
var OPTIONAL_END_TAGS = new Set(["p", "li", "dt", "dd", "option", "optgroup", "tr", "td", "th", "thead", "tbody", "tfoot", "colgroup", "rt", "rp", "html", "head", "body"]);
var PHRASING_TAGS = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "dfn", "em", "i", "kbd", "mark", "q", "rp", "rt", "ruby", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr"]);
var BLOCK_CLOSES_P = new Set(["address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "menu", "nav", "ol", "p", "pre", "section", "table", "ul"]);
function contentDigest(value) {
  return createHash10("sha256").update(canonicalJson(value)).digest("hex");
}
function extractDocumentBody(content) {
  if (content === null || typeof content !== "object" || Array.isArray(content))
    return;
  const body = content.body;
  if (typeof body !== "string" || body.trim().length === 0)
    return;
  return body;
}
function validateHtmlDocument(text2) {
  if (text2.trim().length === 0)
    return { ok: false, reason: "DELIVERY_HTML_EMPTY" };
  const parseErrors = [];
  const document = parse(text2, {
    sourceCodeLocationInfo: true,
    onParseError: (error) => {
      if (error.code !== "missing-doctype")
        parseErrors.push(error.code);
    }
  });
  if (parseErrors.length > 0)
    return { ok: false, reason: `DELIVERY_HTML_PARSE_ERROR:${parseErrors[0]}` };
  const root = document;
  const findElement = (node, tag) => {
    if (node.tagName === tag)
      return node;
    for (const child of node.childNodes ?? []) {
      const found = findElement(child, tag);
      if (found !== undefined)
        return found;
    }
    return;
  };
  const htmlElement = findElement(root, "html");
  const bodyElement = htmlElement === undefined ? undefined : findElement(htmlElement, "body");
  if (htmlElement?.sourceCodeLocation == null || bodyElement?.sourceCodeLocation == null)
    return { ok: false, reason: "DELIVERY_HTML_STRUCTURE_MISSING" };
  const collectText = (node) => {
    if (node.tagName === "script" || node.tagName === "style")
      return "";
    if (typeof node.value === "string")
      return node.value;
    return (node.childNodes ?? []).map(collectText).join(" ");
  };
  const textContent = collectText(bodyElement).replace(/\s+/gu, " ").trim();
  if (textContent.length === 0)
    return { ok: false, reason: "DELIVERY_HTML_EMPTY_TEXT" };
  const stack = [];
  const rawTextTags = new Set(["script", "style", "textarea", "title", "noscript"]);
  const closeOpenTag = (tags, barriers) => {
    for (let cursor = stack.length - 1;cursor >= 0; cursor -= 1) {
      const entry = stack[cursor];
      if (tags.includes(entry)) {
        stack.length = cursor;
        return;
      }
      if (barriers.includes(entry))
        return;
    }
  };
  const autoCloseForOpen = (name) => {
    if (name === "body")
      closeOpenTag(["head"], ["html"]);
    if (BLOCK_CLOSES_P.has(name))
      closeOpenTag(["p"], ["button", "table", "td", "th", "caption", "template", "object", "html"]);
    if (name === "li")
      closeOpenTag(["li"], ["ul", "ol", "menu"]);
    if (name === "dt" || name === "dd")
      closeOpenTag(["dt", "dd"], ["dl"]);
    if (name === "td" || name === "th")
      closeOpenTag(["td", "th"], ["tr", "table"]);
    if (name === "tr")
      closeOpenTag(["tr"], ["table", "thead", "tbody", "tfoot"]);
    if (name === "thead" || name === "tbody" || name === "tfoot")
      closeOpenTag(["thead", "tbody", "tfoot"], ["table"]);
    if (name === "option")
      closeOpenTag(["option"], ["select", "optgroup", "datalist"]);
    if (name === "rt" || name === "rp")
      closeOpenTag(["rt", "rp"], ["ruby"]);
  };
  const findTagEnd = (from) => {
    let quote;
    for (let index2 = from;index2 < text2.length; index2 += 1) {
      const char = text2[index2];
      if (quote !== undefined) {
        if (char === quote)
          quote = undefined;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        return index2;
      }
    }
    return;
  };
  const findRawClose = (from, name) => {
    const lower = text2.toLowerCase();
    let search = from;
    for (;; ) {
      const found = lower.indexOf(`</${name}`, search);
      if (found < 0)
        return;
      const next = lower[found + 2 + name.length];
      if (next === undefined || next === ">" || next === "/" || /\s/u.test(next))
        return found;
      search = found + 2;
    }
  };
  let index = 0;
  while (index < text2.length) {
    const opening = text2.indexOf("<", index);
    if (opening < 0)
      break;
    if (text2.startsWith("<!--", opening)) {
      const end2 = text2.indexOf("-->", opening + 4);
      if (end2 < 0)
        return { ok: false, reason: "DELIVERY_HTML_TAG_UNCLOSED:!--" };
      index = end2 + 3;
      continue;
    }
    if (text2.startsWith("<![CDATA[", opening)) {
      const end2 = text2.indexOf("]]>", opening + 9);
      if (end2 < 0)
        return { ok: false, reason: "DELIVERY_HTML_TAG_UNCLOSED:CDATA" };
      index = end2 + 3;
      continue;
    }
    const marker = text2[opening + 1];
    if (marker === "!" || marker === "?") {
      const end2 = findTagEnd(opening + 2);
      if (end2 === undefined)
        return { ok: false, reason: "DELIVERY_HTML_TAG_UNCLOSED:declaration" };
      index = end2 + 1;
      continue;
    }
    const closing = marker === "/";
    let cursor = opening + (closing ? 2 : 1);
    while (cursor < text2.length && /\s/u.test(text2[cursor]))
      cursor += 1;
    const nameStart = cursor;
    while (cursor < text2.length && /[A-Za-z0-9:-]/u.test(text2[cursor]))
      cursor += 1;
    const name = text2.slice(nameStart, cursor).toLowerCase();
    if (name.length === 0 || !/[A-Za-z]/u.test(name[0])) {
      index = opening + 1;
      continue;
    }
    const end = findTagEnd(cursor);
    if (end === undefined)
      return { ok: false, reason: `DELIVERY_HTML_TAG_UNCLOSED:${name}` };
    const selfClosing = !closing && /\/\s*$/u.test(text2.slice(cursor, end));
    index = end + 1;
    if (closing) {
      while (stack.length > 0 && stack[stack.length - 1] !== name && OPTIONAL_END_TAGS.has(stack[stack.length - 1]))
        stack.pop();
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
        if (rawClose === undefined)
          return { ok: false, reason: `DELIVERY_HTML_TAG_UNCLOSED:${name}` };
        index = rawClose;
      }
    }
  }
  const unclosed = [...stack].reverse().find((name) => !OPTIONAL_END_TAGS.has(name));
  if (unclosed !== undefined)
    return { ok: false, reason: `DELIVERY_HTML_TAG_UNCLOSED:${unclosed}` };
  return { ok: true };
}
function decodeUtf8(content) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    return;
  }
}
function validateDocumentDelivery(input) {
  const body = extractDocumentBody(input.finalCopy?.content);
  if (body === undefined)
    return { ok: false, reason: "FINAL_COPY_MISSING_BODY" };
  const finalCopyDigest = input.finalCopy?.digest ?? (input.finalCopy?.content === undefined ? undefined : contentDigest(input.finalCopy.content));
  if (input.reviewedDigests !== undefined) {
    if (finalCopyDigest === undefined || !input.reviewedDigests.includes(finalCopyDigest))
      return { ok: false, reason: "FINAL_COPY_UNREVIEWED" };
  }
  if (input.target === "response") {
    const contentDigestValue2 = sha256Text(body);
    return {
      ok: true,
      receipt: buildResponseDeliveryReceipt({
        target: "response",
        runId: input.runId ?? "local",
        epoch: input.epoch ?? 1,
        contentDigest: contentDigestValue2,
        ...finalCopyDigest === undefined ? {} : { finalCopyDigest },
        ...input.verifiedAt === undefined ? {} : { verifiedAt: input.verifiedAt }
      }),
      normalizedPaths: [],
      contentDigest: contentDigestValue2,
      ...finalCopyDigest === undefined ? {} : { finalCopyDigest }
    };
  }
  if (input.requestedPaths.length === 0)
    return { ok: false, reason: "DELIVERY_PATH_REQUIRED" };
  const scope = validateFormalWritePaths({
    root: input.root,
    paths: input.requestedPaths,
    allowedPaths: input.allowedPaths,
    requestedPaths: input.requestedPaths
  });
  if (!scope.ok)
    return { ok: false, reason: scope.reason };
  if (scope.normalizedPaths.length > 1)
    return { ok: false, reason: `MULTI_FILE_DELIVERY_UNSUPPORTED:${scope.normalizedPaths.join(",")}` };
  const checkerIds = [...input.checkedIds ?? ["document-structure", "utf8", "readback"]];
  const fileReceipt = buildFileDeliveryReceipt({
    root: input.root,
    paths: scope.normalizedPaths,
    target: input.target,
    runId: input.runId ?? "local",
    epoch: input.epoch ?? 1,
    ...finalCopyDigest === undefined ? {} : { finalCopyDigest },
    checkerIds,
    ...input.verifiedAt === undefined ? {} : { verifiedAt: input.verifiedAt }
  });
  if (!fileReceipt.ok)
    return fileReceipt;
  let combinedDigest = "";
  for (const file of fileReceipt.receipt.files ?? []) {
    const resolved = resolveProjectPathStrict(input.root, file.path);
    if (!resolved.ok)
      return { ok: false, reason: resolved.reason };
    const absolute = path9.resolve(input.root, file.path);
    let buffer;
    try {
      buffer = readFileSync8(absolute);
    } catch {
      return { ok: false, reason: `DELIVERY_FILE_MISSING:${file.path}` };
    }
    if (buffer.length === 0)
      return { ok: false, reason: `DELIVERY_FILE_EMPTY:${file.path}` };
    const format = formatForPath(file.path);
    const text2 = decodeUtf8(buffer);
    if (text2 === undefined)
      return { ok: false, reason: `DELIVERY_ENCODING_INVALID:${file.path}` };
    const bodyTrim = body.replace(/\r\n/gu, `
`).trim();
    const textTrim = text2.replace(/\r\n/gu, `
`).trim();
    if (textTrim.length === 0)
      return { ok: false, reason: `DELIVERY_FILE_EMPTY:${file.path}` };
    if (format === "html") {
      const html = validateHtmlDocument(text2);
      if (!html.ok)
        return { ok: false, reason: `${html.reason ?? "DELIVERY_HTML_INVALID"}:${file.path}` };
    }
    if (format === "json") {
      try {
        JSON.parse(text2);
      } catch {
        return { ok: false, reason: `DELIVERY_JSON_INVALID:${file.path}` };
      }
    }
    if (textTrim !== bodyTrim)
      return { ok: false, reason: `DELIVERY_CONTENT_MISMATCH:${file.path}` };
    combinedDigest += `${file.path}:${file.sha256};`;
  }
  const contentDigestValue = sha256Text(combinedDigest);
  return {
    ok: true,
    receipt: { ...fileReceipt.receipt, contentDigest: contentDigestValue },
    normalizedPaths: fileReceipt.receipt.files?.map((file) => file.path) ?? scope.normalizedPaths,
    contentDigest: contentDigestValue,
    ...finalCopyDigest === undefined ? {} : { finalCopyDigest }
  };
}

// src/workflow/target.ts
var KNOWN_EXTENSIONS = /\.(?:html?|md|markdown|txt|json|ya?ml|csv|pdf|docx?|rst|adoc|tex|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|css|scss|sass|less|sql|sh|zsh|bash|toml|ini|xml|svg|png|jpe?g|gif|webp|vue|svelte|lock|log|conf)$/iu;
var CODE_EXTENSIONS = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|sh|zsh|bash|vue|svelte)$/iu;
var EXTENSIONLESS_FILES = new Set(["Makefile", "Dockerfile", "Gemfile", "Rakefile", "Procfile", "Justfile", "Brewfile", "Vagrantfile", "Jenkinsfile", "Containerfile", "README", "LICENSE", "NOTICE", "AUTHORS", "CHANGELOG"]);
var EXTENSIONLESS_TOKEN = /(?<![A-Za-z0-9._-])(?:Makefile|Dockerfile|Gemfile|Rakefile|Procfile|Justfile|Brewfile|Vagrantfile|Jenkinsfile|Containerfile|README|LICENSE|NOTICE|AUTHORS|CHANGELOG)(?![A-Za-z0-9._-])/gu;
var PATH_TOKEN = /(?<![A-Za-z0-9._-])((?:(?:~|\.{1,2})?\/[\p{L}\p{N}._:：-]+(?:\/[\p{L}\p{N}._:：-]+)*|[A-Za-z0-9._:：-]+\/[\p{L}\p{N}._:：-]+(?:\/[\p{L}\p{N}._:：-]+)*|[A-Za-z0-9._:：-]+\.[A-Za-z][A-Za-z0-9]{0,7}))(?![A-Za-z0-9._-])/gu;
var QUOTED_PATH_TOKEN = /["'`]{1,2}([^"'`\n]*?\.[A-Za-z][A-Za-z0-9]{0,7})["'`]{1,2}/gu;
var UNICODE_BARE_AFTER_CUE = /(?:保存到|保存至|保存为|保存进|写入|写进|写到|输出到|导出到|生成到|另存为|放入文件|写入文件|写到文件|存到文件|保存在)\s*["'`：:]?\s*([\p{L}\p{N}_-]+\.[A-Za-z][A-Za-z0-9]{0,7})/gu;
var CONNECTOR_GAP = /^\s*(?:和|与|及|、|,|，|\band\b)\s*$/iu;
function cleanPathToken(token) {
  return token.replace(/^["'`([{]+|["'`)\]},.;:，。；：、]+$/gu, "");
}
function hasPathPrefix(token) {
  return /^(?:~\/|\.{1,2}\/|\/)/u.test(token);
}
function hasKnownExtension(token) {
  return KNOWN_EXTENSIONS.test(token);
}
function isBasicPathShape(token) {
  const prefix = hasPathPrefix(token);
  const slash = token.includes("/");
  const extension = hasKnownExtension(token);
  const extensionless = EXTENSIONLESS_FILES.has(token);
  if (!(prefix || slash || extension || extensionless))
    return false;
  if (!prefix && slash && !extension) {
    const segments = token.split("/").filter((segment) => segment.length > 0);
    if (segments.length === 0)
      return false;
    if (segments.some((segment) => /^[A-Z]/u.test(segment)))
      return false;
  }
  return true;
}
function isReferenceContext(beforeTail) {
  if (/(?:参考|参照|阅读|查看|查阅|基于|根据|解释|说明|介绍|分析|讲解|提及|讲述|讨论|关于|针对|提到|说到|谈到|涉及(?:到)?|描写(?:到)?|描述(?:到)?)\s*["'`：:]?\s*$/u.test(beforeTail))
    return true;
  return /(?:^|[^A-Za-z])(?:read|explain|explaining|describe|describing|mention|mentioning|about|regarding|refer(?:ence)?(?:\s+to)?|based\s+on)\s+["'`]?$/iu.test(beforeTail);
}
function isDeliveryContext(beforeTail) {
  if (/(?:(?:保存到|保存至|保存为|保存进|存入|存到|存为|存进|写到|写入|写进|输出到|输出进|输出为|导出到|导出为|生成到|生成进|另存为|另存到|落盘到|放到|放进|放在|保存在|放入|写至|存至)\s*(?:文件\s*)?["'`：:]?\s*)$/u.test(beforeTail))
    return true;
  if (/(?:写|撰写|起草|编写|生成|输出|导出|保存|产出)(?:了)?[^。；;！!，,、\n]{0,12}?(?:到|至|进)\s*(?:文件\s*)?["'`：:]?\s*$/u.test(beforeTail))
    return true;
  if (/\b(?:save|export|store|dump|output|write|draft|generate|produce|put)\b[^.;\n]{0,60}?\b(?:to|into|in|as|at)\s+(?:(?:the|a|an)\s+)?(?:new\s+)?(?:file\s+)?["'`]?$/iu.test(beforeTail))
    return true;
  if (/\b(?:save|export|store|dump|output|write|create|open|draft|generate|produce|put)\s+(?:(?:the|a|an)\s+)?(?:new\s+)?(?:file\s+)?["'`]?$/iu.test(beforeTail))
    return true;
  return /\b(?:create|open)\s+(?:(?:a|an|the)\s+)?(?:new\s+)?file\s+(?:(?:for|to)\s+)?["'`]?$/iu.test(beforeTail);
}
function isCodeContext(beforeTail, after) {
  if (/\b(?:fix|implement|edit|modify|update|change|refactor|remove|delete|add|move|copy|rename|patch|optimize|rewrite|create|test)\b[^.;\n]{0,40}?\b(?:in|from|to|into|on|for|at)\s+(?:(?:the|a|an)\s+)?(?:file\s+)?["'`]?$/iu.test(beforeTail))
    return true;
  if (/\b(?:fix|edit|modify|update|change|refactor|implement|remove|delete|rename|patch|optimize|rewrite|create|add)\s+["'`]?$/iu.test(beforeTail))
    return true;
  if (/(?:添加|新增|实现|修复|修改|删除|移除|更新|重构|优化|编辑|处理)[^。；;！!，,、\n]{0,20}?(?:到|至|进|在)\s*(?:文件\s*)?["'`：:]?\s*$/u.test(beforeTail))
    return true;
  if (/(?:修复|修改|编辑|更新|实现|添加|新增|删除|移除|重构|优化|改写|改造|处理)\s*(?:文件\s*)?["'`：:]?\s*$/u.test(beforeTail))
    return true;
  if (/(?:在|给|对)\s*["'`：:]?\s*$/u.test(beforeTail) && /^\s*(?:中|里|上|内)?\s*(?:添加|新增|修改|修复|删除|移除|更新|重构|优化|改造|编辑|实现|处理)/u.test(after))
    return true;
  return /^\s*(?:中|里|上|内)\s*(?:添加|新增|修改|修复|删除|移除|更新|重构|优化|改造|编辑|实现|处理)/u.test(after);
}
function isAcceptedPath(token, deliveryContext, codeContext) {
  if (/\s/u.test(token))
    return deliveryContext && hasKnownExtension(token);
  if (!isBasicPathShape(token))
    return false;
  if (EXTENSIONLESS_FILES.has(token))
    return deliveryContext || codeContext;
  const prefix = hasPathPrefix(token);
  const slash = token.includes("/");
  const extension = hasKnownExtension(token);
  if (!prefix && !slash && extension && CODE_EXTENSIONS.test(token) && !codeContext)
    return false;
  return deliveryContext || codeContext;
}
function candidateTokens(goal, includeWeak = false) {
  const scan = goal.replace(/https?:\/\/[^\s]+/giu, (match) => " ".repeat(match.length)).replace(/\\/gu, "/");
  const accept = (token) => {
    if (/\s/u.test(token))
      return hasKnownExtension(token) || hasPathPrefix(token) || token.includes("/");
    if (includeWeak) {
      return hasPathPrefix(token) || token.includes("/") || hasKnownExtension(token) || EXTENSIONLESS_FILES.has(token);
    }
    return isBasicPathShape(token);
  };
  const found = new Map;
  const add = (token, index) => {
    if (!accept(token))
      return;
    found.set(`${index}:${token}`, { token, index });
  };
  const quotedSpans = [];
  for (const match of scan.matchAll(QUOTED_PATH_TOKEN)) {
    const raw = match[1] ?? "";
    const start = match.index ?? 0;
    quotedSpans.push({ start, end: start + match[0].length });
    add(cleanPathToken(raw), start + match[0].indexOf(raw));
  }
  for (const match of scan.matchAll(PATH_TOKEN)) {
    const index = match.index ?? 0;
    if (quotedSpans.some((span) => index >= span.start && index < span.end))
      continue;
    add(cleanPathToken(match[0]), index);
  }
  for (const match of scan.matchAll(UNICODE_BARE_AFTER_CUE)) {
    const raw = match[1] ?? "";
    add(cleanPathToken(raw), (match.index ?? 0) + match[0].lastIndexOf(raw));
  }
  for (const match of scan.matchAll(EXTENSIONLESS_TOKEN)) {
    add(match[0], match.index ?? 0);
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}
function extractFileLikeTokens(goal) {
  return [...new Set(candidateTokens(goal, true).map((candidate) => candidate.token))];
}
function extractRequestedPaths(goal) {
  const paths = [];
  const seen = new Set;
  const effectiveGoal = positiveClauses(goal);
  const scan = effectiveGoal.replace(/https?:\/\/[^\s]+/giu, (match) => " ".repeat(match.length)).replace(/\\/gu, "/");
  let lastAccepted;
  for (const candidate of candidateTokens(effectiveGoal)) {
    const before = scan.slice(0, candidate.index);
    const beforeTail = before.slice(-96).replace(/["'`]{2,}$/u, '"');
    const after = scan.slice(candidate.index + candidate.token.length);
    if (isReferenceContext(beforeTail))
      continue;
    if (!hasKnownExtension(candidate.token) && /(?:\b(?:guide|introduction)\s+to)\s+["'`]?$/iu.test(beforeTail))
      continue;
    const continuation = lastAccepted !== undefined && CONNECTOR_GAP.test(scan.slice(lastAccepted.end, candidate.index));
    const deliveryContext = isDeliveryContext(beforeTail) || continuation && lastAccepted?.mode === "delivery";
    const codeContext = isCodeContext(beforeTail, after) || continuation && lastAccepted?.mode === "code";
    if (!isAcceptedPath(candidate.token, deliveryContext, codeContext))
      continue;
    if (!seen.has(candidate.token)) {
      seen.add(candidate.token);
      paths.push(candidate.token);
    }
    lastAccepted = { end: candidate.index + candidate.token.length, mode: codeContext && !deliveryContext ? "code" : "delivery" };
  }
  return paths;
}
var NEGATED_FILE = /(?:(?:不要|别|不用|不需要|无需|禁止|不必|切勿|勿)[^。；;！!\n]{0,20}(?:保存|写入|写到|存到|存为|生成文件|输出文件|落盘|另存|save|write|export|output|dump)|(?:(?:don't|do not|never|without|no need to|not need to)\b[^.;!\n]{0,30}\b(?:save|write|export|output|dump)\b)|\b(?:no|not)\s+(?:save|write|export|output)\b)/iu;
function positiveClauses(goal) {
  const quoted = [];
  const masked = goal.replace(QUOTED_PATH_TOKEN, (match) => {
    quoted.push(match);
    return `\x00${quoted.length - 1}\x00`;
  });
  const clauses = masked.split(/(?<=[。；;！!，,])|\b(?:and|then)\b|(?=不要|别|不用|不需要|无需|禁止|不必|切勿|勿)|(?=\b(?:don't|do not|never|without|no need to|not need to)\b)/iu);
  return clauses.map((clause) => NEGATED_FILE.test(clause) ? " " : clause).join(" ").replace(/\u0000(\d+)\u0000/gu, (_match, index) => quoted[Number(index)] ?? "");
}
var SAVE_ACTION = /(?:保存到|保存进|保存|存入|存到|存为|存进|写到|写入|写进|输出到|输出进|导出到|生成到|落盘|另存|放入|放进|放在|保存在|save\b|export\b|write\s+to\b|store\b|dump\b|output\s+to)/iu;
var WRITE_ACTION = /(?:\b(?:write|draft|create|generate|output|produce|put)\b|写|撰写|起草|编写|生成|输出|产出)/iu;
var FILE_WORD = /(?:\b(?:file|files|path|document)\b|文件|路径|文档|稿件)/iu;
var FORMAT_ONLY = /(?:\b(?:html|htm|markdown|md|txt|text|pdf|docx?)\b|HTML|htm|markdown|pdf)/u;
var EXPLAIN_ONLY = /^\s*(?:(?:please|请帮我|麻烦你|可以帮我|请问|请|麻烦|你能|能否|可以|帮我|我想了解|我想知道)\s*[,，:：、]?\s*)*(?:(?:can|could|would|will)\s+you\s*[,，:：、]?\s*)?(?:explain|describe|summari[sz]e|compare|discuss|what|why|how|tell|show|list|read|解释|说明|介绍|分析|对比|汇总|总结|如何|怎么|怎样|想知道|能否说明|问|查看|看看|什么是|是什么意思)/iu;
var CLAUSE_SPLIT = /(?:并(?:且)?|然后|同时|接着|顺便|再|[,，;；]|\b(?:and|then)\b)/iu;
var QUESTION_PREFIX = /^(?:如何|怎么|怎样|how\b|what\b|why\b|能否|是否|请问)/iu;
var IMPERATIVE_SAVE = /^(?:(?:然后|接着|同时|并(?:且)?|and|then)\s*)?(?:保存|写入|写到|存到|另存|save\b|write\s+(?:to|into)|export\b|output\s+to|store\b|dump\b)/iu;
function legalTargets(definition) {
  if (definition.delivery !== "document" || definition.access !== "write")
    return [];
  const declared = definition.targets ?? [];
  const targets = declared.filter((target) => target === "response" || target === "project-file");
  if (targets.length > 0)
    return [...targets];
  return ["response"];
}
function resolveTarget(input) {
  const goal = input.goal ?? "";
  const positiveGoal = positiveClauses(goal);
  const requestedPaths = input.explicitPaths !== undefined && input.explicitPaths.length > 0 ? [...new Set(input.explicitPaths)] : extractRequestedPaths(goal);
  const legal = legalTargets(input.definition);
  const candidates = [...legal];
  if (input.explicitTarget !== undefined) {
    if (!legal.includes(input.explicitTarget)) {
      return { target: input.explicitTarget, source: "explicit", reason: "explicit target is not declared by workflow", requestedPaths, ambiguous: false, requiresClarification: true, candidates, error: `TARGET_NOT_DECLARED:${input.explicitTarget}` };
    }
    if (input.explicitTarget === "project-file" && requestedPaths.length === 0) {
      return { target: "project-file", source: "explicit", reason: "explicit project-file target requires a concrete path", requestedPaths, ambiguous: false, requiresClarification: true, candidates };
    }
    if (input.explicitTarget === "project-file" && requestedPaths.length > 1) {
      return { target: "project-file", source: "explicit", reason: "multiple delivery files require separate reviewed artifacts; clarify a single target path", requestedPaths, ambiguous: true, requiresClarification: true, candidates };
    }
    return { target: input.explicitTarget, source: "explicit", reason: "explicit target command", requestedPaths, ambiguous: false, requiresClarification: false, candidates };
  }
  if (legal.length === 0) {
    return { target: "response", source: "default", reason: "workflow has no document response/project-file branch", requestedPaths, ambiguous: false, requiresClarification: false, candidates: [] };
  }
  const clauseParts = goal.split(CLAUSE_SPLIT);
  const hasPath = requestedPaths.length > 0;
  const saveAction = SAVE_ACTION.test(positiveGoal);
  const writeAction = WRITE_ACTION.test(positiveGoal);
  const fileWord = FILE_WORD.test(positiveGoal);
  const format = FORMAT_ONLY.test(positiveGoal);
  const outputAction = /(?:输出|output|产出)/iu.test(positiveGoal);
  const acceptFileTarget = (reason, requiresClarification, ambiguous = false) => {
    if (!legal.includes("project-file")) {
      return { target: "project-file", source: "natural-language", reason, requestedPaths, ambiguous, requiresClarification: true, candidates, error: "TARGET_NOT_DECLARED:project-file" };
    }
    return { target: "project-file", source: "natural-language", reason, requestedPaths, ambiguous, requiresClarification, candidates };
  };
  const acceptResponseTarget = (reason, ambiguous = false, paths = requestedPaths) => {
    if (!legal.includes("response")) {
      return { target: "response", source: "natural-language", reason, requestedPaths: paths, ambiguous, requiresClarification: true, candidates, error: "TARGET_NOT_DECLARED:response" };
    }
    return { target: "response", source: "natural-language", reason, requestedPaths: paths, ambiguous, requiresClarification: ambiguous, candidates };
  };
  if (NEGATED_FILE.test(goal) && positiveGoal.trim().length === 0) {
    return acceptResponseTarget("negated file save intent", false, []);
  }
  if (requestedPaths.length > 1) {
    return { target: "project-file", source: "natural-language", reason: "multiple delivery files require separate reviewed artifacts; clarify a single target path", requestedPaths, ambiguous: true, requiresClarification: true, candidates };
  }
  if (EXPLAIN_ONLY.test(goal)) {
    const laterText = clauseParts.slice(1).join(" ").trim();
    const laterQuestion = QUESTION_PREFIX.test(laterText);
    const laterExplicitSave = IMPERATIVE_SAVE.test(laterText);
    const laterPaths = extractRequestedPaths(laterText);
    const laterSave = SAVE_ACTION.test(laterText);
    const laterWrite = WRITE_ACTION.test(laterText);
    const laterFormat = FORMAT_ONLY.test(laterText);
    const laterFileWord = FILE_WORD.test(laterText);
    const laterOutput = /(?:输出|output|生成|generate)/iu.test(laterText);
    const laterFileIntent = laterExplicitSave || !laterQuestion && (laterPaths.length > 0 || laterSave || laterWrite && (laterFileWord || laterFormat || laterOutput));
    if (!laterFileIntent)
      return acceptResponseTarget("explanation-only request has no file delivery intent", false, []);
  }
  if (hasPath && (saveAction || writeAction || outputAction || /(?:输出|output|生成|generate)/iu.test(positiveGoal))) {
    return acceptFileTarget(`file/path intent: ${requestedPaths.join(", ")}`, false);
  }
  if (saveAction) {
    return acceptFileTarget(hasPath ? `file/path intent: ${requestedPaths.join(", ")}` : "save/write to file intent without explicit path", !hasPath);
  }
  if (writeAction && (fileWord || hasPath)) {
    return acceptFileTarget("file delivery intent without explicit path", !hasPath);
  }
  if ((writeAction || outputAction) && format && !fileWord && !hasPath) {
    return acceptResponseTarget("output format mentioned without explicit save file/path; clarify response vs project-file", true);
  }
  if (!legal.includes("response")) {
    return { target: "project-file", source: "default", reason: "workflow declares project-file only", requestedPaths, ambiguous: false, requiresClarification: requestedPaths.length === 0, candidates };
  }
  return acceptResponseTarget("no explicit file delivery intent");
}

// src/workflow/revision.ts
function samePaths(left, right) {
  if (left.length !== right.length)
    return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((entry, index) => entry === b[index]);
}
function analyzeRevision(input) {
  const old = input.old;
  const nextGoal = input.next.goal ?? old.goal;
  const nextTarget = input.next.target ?? old.target;
  const nextAllowed = input.next.allowedPaths ?? old.allowedPaths;
  const nextRequested = input.next.requestedPaths ?? old.requestedPaths ?? [];
  const oldRequested = old.requestedPaths ?? [];
  const nextRisk = input.next.risk ?? old.risk;
  const nextDefinition = input.next.definitionDigest ?? old.definitionDigest;
  const changes = {
    goal: nextGoal !== old.goal,
    target: nextTarget !== old.target,
    scope: !samePaths(nextAllowed, old.allowedPaths) || !samePaths(nextRequested, oldRequested),
    risk: nextRisk !== old.risk,
    definition: nextDefinition !== old.definitionDigest
  };
  const changed = Object.values(changes).some(Boolean);
  const artifacts = input.artifacts ?? [];
  if (!changed) {
    const artifactDecisions2 = {};
    for (const artifact of artifacts)
      artifactDecisions2[artifact.id] = { decision: "reuse", reason: "revision_unchanged" };
    return {
      changed: false,
      changes,
      requiresG0: false,
      artifacts: artifactDecisions2,
      reuseIds: artifacts.map((artifact) => artifact.id),
      invalidatedIds: [],
      replayRequiredIds: [],
      approvalsDecision: "reuse",
      reviewsDecision: "reuse",
      checksDecision: "reuse",
      reason: "no_effective_revision"
    };
  }
  const reason = changes.target ? "target_changed" : changes.scope ? "scope_changed" : changes.risk ? "risk_changed" : changes.definition ? "definition_changed" : "goal_changed";
  const requiresG0 = changes.target || changes.scope || changes.risk || changes.definition;
  const artifactDecisions = {};
  const reuseIds = [];
  const invalidatedIds = [];
  const replayRequiredIds = [];
  for (const artifact of artifacts) {
    if (requiresG0) {
      artifactDecisions[artifact.id] = { decision: "invalidated", reason };
      invalidatedIds.push(artifact.id);
      continue;
    }
    const hasInputs = artifact.inputDigests !== undefined && Object.keys(artifact.inputDigests).length > 0;
    if (artifact.type === "requirements" || artifact.type === "spec" || artifact.type === "plan" || artifact.type === "review") {
      artifactDecisions[artifact.id] = { decision: "invalidated", reason: "goal_changed" };
      invalidatedIds.push(artifact.id);
    } else if (hasInputs) {
      artifactDecisions[artifact.id] = { decision: "replayRequired", reason: "goal_inputs_replay_required" };
      replayRequiredIds.push(artifact.id);
    } else {
      artifactDecisions[artifact.id] = { decision: "invalidated", reason: "goal_changed" };
      invalidatedIds.push(artifact.id);
    }
  }
  return {
    changed: true,
    changes,
    requiresG0,
    artifacts: artifactDecisions,
    reuseIds,
    invalidatedIds,
    replayRequiredIds,
    approvalsDecision: "invalidated",
    reviewsDecision: "invalidated",
    checksDecision: requiresG0 ? "invalidated" : "replayRequired",
    reason
  };
}

// src/workflow/engine.ts
function checkReportPath(check) {
  if (check.report === undefined)
    return;
  const cwd = check.cwd.replace(/\\/gu, "/").replace(/^\.\//u, "");
  const report = check.report.path.replace(/\\/gu, "/").replace(/^\.\//u, "");
  return path10.posix.normalize(path10.posix.join(cwd === "." ? "" : cwd, report)).replace(/^\.\//u, "");
}
function parseRecoveredJson(value) {
  try {
    return JSON.parse(value);
  } catch {}
  const fenced = value.match(/```(?:json)?\s*([\s\S]*?)```/iu);
  if (fenced !== null) {
    try {
      return JSON.parse(fenced[1] ?? "");
    } catch {}
  }
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(value.slice(start, end + 1));
    } catch {}
  }
  return;
}
var RUNTIME_TERMINAL_STATES = new Set(["succeeded", "failed", "cancelled", "interrupted"]);
function isRecord2(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function legacyRunProblem(value) {
  if (!isRecord2(value))
    return "LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:state_missing";
  if (typeof value.id !== "string" || typeof value.workflowId !== "string")
    return "LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:identity_missing";
  if (value.version !== 3)
    return "LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:version_unsupported";
  if (!Array.isArray(value.stages) || value.stages.length === 0)
    return "LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:stages_missing";
  if (!isRecord2(value.cursor) || typeof value.cursor.stageId !== "string" || typeof value.cursor.step !== "string")
    return "LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:cursor_missing";
  if (!Array.isArray(value.artifacts) || !Array.isArray(value.checkRecords) || !Array.isArray(value.reviews) || !Array.isArray(value.approvals) || !Array.isArray(value.taskBindings))
    return "LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:ledger_missing";
  if (!isRecord2(value.checks) || !isRecord2(value.base))
    return "LEGACY_RUN_EXPLICIT_RESTART_REQUIRED:baseline_missing";
  return;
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
function parsePlanTasks(content, requireChecks = true) {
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
    if (requireChecks && task.checkIds.length === 0)
      throw new Error(`TASK_CHECKS_MISSING:${task.id}`);
    acceptanceIds(task.acceptance, `TASK_ACCEPTANCE_INVALID:${task.id}`, true);
  });
  return tasks;
}
function derivedOperationUuid(parent, suffix) {
  const bytes = createHash11("sha256").update(`pi-workflow:fanout:${parent}:${suffix}`).digest();
  bytes[6] = bytes[6] & 15 | 80;
  bytes[8] = bytes[8] & 63 | 128;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
function contentDigest2(content) {
  return createHash11("sha256").update(canonicalJson(content)).digest("hex");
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
  operationLookup;
  onRunChanged;
  commitLockTimeoutMs;
  conflictedRuns = new WeakSet;
  constructor(deps) {
    this.agentDir = deps.agentDir;
    this.reviewer = deps.reviewer;
    this.agentPort = deps.agentPort;
    this.gateLease = deps.gateLease;
    this.workspaceClose = deps.workspaceClose;
    this.operationLookup = deps.operationLookup;
    this.onRunChanged = deps.onRunChanged;
    this.commitLockTimeoutMs = deps.commitLockTimeoutMs ?? 30000;
  }
  runDir(runId) {
    return path10.join(this.agentDir, "workflows", "v3", "runs", runId);
  }
  persistedState(runId) {
    const dir = this.runDir(runId);
    const checkpointPath = path10.join(dir, "state.json");
    if (!existsSync8(checkpointPath) && !existsSync8(path10.join(dir, "events.jsonl")))
      return;
    if (existsSync8(checkpointPath)) {
      try {
        const parsed = JSON.parse(readFileSync9(checkpointPath, "utf8"));
        if (parsed.v === 1 && "state" in parsed && typeof parsed.stateHash === "string") {
          const actual = createHash11("sha256").update(canonicalJson(parsed.state)).digest("hex");
          if (actual === parsed.stateHash)
            return parsed.state;
        }
      } catch {}
    }
    return new Journal(dir).restore().state;
  }
  isPidAlive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code !== "ESRCH";
    }
  }
  acquireRunCommitLock(runId) {
    const dir = this.runDir(runId);
    mkdirSync2(dir, { recursive: true, mode: 448 });
    const lockPath = path10.join(dir, "commit.lock");
    const token = randomUUID2();
    const tempPath = path10.join(dir, `.commit.claim.${process.pid}.${token}.tmp`);
    writeFileSync(tempPath, JSON.stringify({ pid: process.pid, token, startedAt: Date.now() }), { mode: 384 });
    const deadline = Date.now() + this.commitLockTimeoutMs;
    try {
      for (;; ) {
        try {
          linkSync(tempPath, lockPath);
          return {
            release: () => {
              try {
                const owner = JSON.parse(readFileSync9(lockPath, "utf8"));
                if (owner.token === token)
                  unlinkSync2(lockPath);
              } catch {}
            }
          };
        } catch (error) {
          if (error.code !== "EEXIST")
            throw error;
          let owner;
          try {
            owner = JSON.parse(readFileSync9(lockPath, "utf8"));
          } catch {
            owner = undefined;
          }
          if (owner !== undefined && typeof owner.pid === "number" && !this.isPidAlive(owner.pid)) {
            const ownerToken = typeof owner.token === "string" ? owner.token : `pid-${owner.pid}`;
            const reapPath = path10.join(dir, `.commit.reap.${ownerToken}`);
            let reaperOwned = false;
            let reaperProgress = false;
            try {
              const reaperTemp = path10.join(dir, `.commit.reap.claim.${process.pid}.${token}.tmp`);
              writeFileSync(reaperTemp, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), { mode: 384 });
              try {
                linkSync(reaperTemp, reapPath);
                reaperOwned = true;
              } finally {
                try {
                  unlinkSync2(reaperTemp);
                } catch {}
              }
            } catch (reapError) {
              if (reapError.code !== "EEXIST")
                throw reapError;
              try {
                const reaper = JSON.parse(readFileSync9(reapPath, "utf8"));
                if (typeof reaper.pid === "number" && !this.isPidAlive(reaper.pid)) {
                  try {
                    unlinkSync2(reapPath);
                    reaperProgress = true;
                  } catch {}
                }
              } catch {
                try {
                  const stat = statSync4(reapPath);
                  if (Date.now() - stat.mtimeMs > 1000) {
                    unlinkSync2(reapPath);
                    reaperProgress = true;
                  }
                } catch {}
              }
            }
            if (reaperOwned) {
              try {
                const current = JSON.parse(readFileSync9(lockPath, "utf8"));
                if (current.pid === owner.pid && current.token === owner.token && !this.isPidAlive(current.pid)) {
                  try {
                    unlinkSync2(lockPath);
                  } catch {}
                }
              } catch {} finally {
                try {
                  unlinkSync2(reapPath);
                } catch {}
              }
              continue;
            }
            if (reaperProgress)
              continue;
          }
          if (Date.now() >= deadline)
            throw new Error(`RUN_COMMIT_LOCK_TIMEOUT:${runId}`);
          throw new Error(`RUN_COMMIT_LOCK_TIMEOUT:${runId}`);
        }
      }
    } finally {
      try {
        unlinkSync2(tempPath);
      } catch {}
    }
  }
  lockedPersistedState(runId) {
    const lock = this.acquireRunCommitLock(runId);
    try {
      return this.persistedState(runId);
    } finally {
      lock.release();
    }
  }
  persist(run, event) {
    if (this.conflictedRuns.has(run))
      throw new Error(`RUN_STATE_CONFLICT:${run.id}`);
    const lock = this.acquireRunCommitLock(run.id);
    try {
      const dir = this.runDir(run.id);
      const authoritative = this.persistedState(run.id);
      if (authoritative !== undefined && authoritative.id === run.id) {
        const persistedVersion = authoritative.stateVersion ?? 0;
        const localVersion = run.stateVersion ?? 0;
        if (persistedVersion !== localVersion) {
          this.conflictedRuns.add(run);
          throw new Error(`RUN_STATE_CONFLICT:${run.id}:expected=${localVersion}:persisted=${persistedVersion}`);
        }
      }
      const journal = new Journal(dir);
      run.stateVersion = (run.stateVersion ?? 0) + 1;
      run.updatedAt = Date.now();
      journal.append(event, run);
      journal.checkpoint(run, { durable: false });
      this.onRunChanged?.(run);
    } finally {
      lock.release();
    }
  }
  load(runId) {
    const dir = this.runDir(runId);
    if (!existsSync8(path10.join(dir, "state.json")) && !existsSync8(path10.join(dir, "events.jsonl")))
      return;
    const restored = new Journal(dir).restore();
    return restored.state;
  }
  runIds() {
    const runsDir = path10.join(this.agentDir, "workflows", "v3", "runs");
    if (!existsSync8(runsDir))
      return [];
    return readdirSync3(runsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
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
  finishCancelAfterEffect(run) {
    const intent = run.cancelIntent;
    if (intent === undefined)
      return;
    if (run.pendingLease !== undefined) {
      run.status = "blocked";
      run.blockReason = `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`;
      this.persist(run, { type: "BLOCKED", runId: run.id, reason: run.blockReason });
      return;
    }
    if (run.workspaceRef !== undefined && (run.workspaceClosed === undefined || run.workspaceClosed.workspaceId !== run.workspaceRef.workspaceId || run.workspaceClosed.generation !== run.workspaceRef.generation)) {
      run.status = "blocked";
      run.blockReason = `CANCEL_RECONCILE_REQUIRED:workspace:${run.workspaceRef.workspaceId}`;
      this.persist(run, { type: "BLOCKED", runId: run.id, reason: run.blockReason });
      return;
    }
    this.finalizeCancel(run, intent.reason);
  }
  effectSubmissionGate(run, operationId) {
    return async () => {
      try {
        const authoritative = this.lockedPersistedState(run.id);
        if (authoritative === undefined)
          return false;
        if (authoritative.cancelIntent !== undefined || authoritative.status === "cancelled" || authoritative.status === "blocked")
          return false;
        return authoritative.inflight?.operationId === operationId;
      } catch {
        return false;
      }
    };
  }
  settleRevokedOperation(run, effect, operationId, error) {
    let target = run;
    let authoritative;
    try {
      authoritative = this.lockedPersistedState(run.id);
    } catch {
      authoritative = undefined;
    }
    if (authoritative !== undefined && authoritative.id === run.id)
      target = authoritative;
    if (target.inflight?.operationId === operationId)
      delete target.inflight;
    this.persist(target, { type: "EFFECT_RECEIPT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: "revoked", error: error instanceof Error ? error.message : String(error) });
    if (target.cancelIntent !== undefined)
      this.finishCancelAfterEffect(target);
    if (target !== run) {
      this.conflictedRuns.add(run);
      run.status = target.status;
      if (target.blockReason !== undefined)
        run.blockReason = target.blockReason;
      if (target.cancelReason !== undefined)
        run.cancelReason = target.cancelReason;
      if (target.cancelIntent !== undefined)
        run.cancelIntent = target.cancelIntent;
      if (target.stateVersion !== undefined)
        run.stateVersion = target.stateVersion;
      delete run.inflight;
    }
  }
  recordObservedEvidence(run, refs) {
    if (refs.length === 0)
      return;
    const normalizedRefs = [];
    for (const raw of refs) {
      const ref = raw.trim();
      if (ref.length === 0)
        continue;
      if (/^https?:\/\//iu.test(ref)) {
        try {
          normalizedRefs.push(new URL(ref).href);
        } catch {}
        continue;
      }
      const pathRef = normalizeProjectPath(run.root, ref);
      if (pathRef === undefined)
        continue;
      const state = captureFileState(run.root, pathRef);
      if (!state.exists)
        continue;
      normalizedRefs.push(`file:${pathRef}:${state.sha256}`);
    }
    if (normalizedRefs.length === 0)
      return;
    const existing = new Set(run.observedEvidence ?? []);
    const added = normalizedRefs.filter((ref) => !existing.has(ref));
    if (added.length === 0)
      return;
    run.observedEvidence = [...run.observedEvidence ?? [], ...added];
    this.persist(run, { type: "EVIDENCE_OBSERVED", runId: run.id, refs: added });
  }
  async withEffect(run, effect, action, after) {
    const operationId = effect.operationId ?? randomUUID2();
    run.inflight = { kind: effect.kind, operationId, stageId: effect.stageId, ...effect.taskId === undefined ? {} : { taskId: effect.taskId }, ...effect.childOperations === undefined || effect.childOperations.length === 0 ? {} : { childOperations: effect.childOperations }, startedAt: Date.now() };
    this.persist(run, { type: "EFFECT_INTENT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, ...effect.childOperations === undefined ? {} : { childOperations: effect.childOperations } });
    const submissionGate = this.effectSubmissionGate(run, operationId);
    let actionReturned = false;
    let settledCancel = false;
    const settleCancelled = (outcome, error) => {
      delete run.inflight;
      this.persist(run, { type: "EFFECT_RECEIPT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome, ...error === undefined ? {} : { error: error instanceof Error ? error.message : String(error) } });
      this.finishCancelAfterEffect(run);
    };
    try {
      const value = await action(submissionGate);
      actionReturned = true;
      let authoritative;
      try {
        authoritative = this.lockedPersistedState(run.id);
      } catch (error) {
        this.conflictedRuns.add(run);
        settledCancel = true;
        throw new Error(`RUN_STATE_UNREADABLE:${run.id}:${error instanceof Error ? error.message : String(error)}`);
      }
      if (authoritative !== undefined && (authoritative.stateVersion ?? 0) !== (run.stateVersion ?? 0)) {
        this.conflictedRuns.add(run);
        run.status = authoritative.status;
        if (authoritative.blockReason !== undefined)
          run.blockReason = authoritative.blockReason;
        if (authoritative.cancelReason !== undefined)
          run.cancelReason = authoritative.cancelReason;
        if (authoritative.cancelIntent !== undefined)
          run.cancelIntent = authoritative.cancelIntent;
        if (authoritative.stateVersion !== undefined)
          run.stateVersion = authoritative.stateVersion;
        settledCancel = true;
        throw new Error(`RUN_STATE_CONFLICT:${run.id}`);
      }
      if (run.cancelIntent !== undefined) {
        settledCancel = true;
        settleCancelled("cancelled_late");
        throw new Error("CANCELLED_BY_USER");
      }
      if (after !== undefined)
        after(value);
      delete run.inflight;
      this.persist(run, { type: "EFFECT_RECEIPT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: "completed" });
      return value;
    } catch (error) {
      const code = error !== null && typeof error === "object" && typeof error.code === "string" ? error.code : "";
      const message = error instanceof Error ? error.message : String(error);
      const revoked = code === "OPERATION_CANCELLED" || message.includes("OPERATION_CANCELLED");
      if (settledCancel) {} else if (this.conflictedRuns.has(run) || message.startsWith("RUN_STATE_CONFLICT") || message.startsWith("RUN_STATE_UNREADABLE")) {
        this.conflictedRuns.add(run);
      } else if (revoked) {
        try {
          this.settleRevokedOperation(run, effect, operationId, error);
        } catch {}
      } else if (actionReturned) {
        delete run.inflight;
        try {
          this.persist(run, { type: "EFFECT_RECEIPT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: "failed", error: message });
        } catch {}
      } else {
        try {
          this.persist(run, { type: "EFFECT_RECEIPT", runId: run.id, effectKind: effect.kind, operationId, stageId: effect.stageId, outcome: "unknown", error: message });
        } catch {}
      }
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
    if (input.loaded.definition.delivery === "code" && compiled.stages.some((stage) => stage.kind === "task-loop") && redGreen.length === 0)
      throw new Error("CHECK_MANIFEST_REQUIRED");
    const rawRequestedPaths = input.requestedPaths ?? (input.loaded.definition.delivery === "document" ? extractRequestedPaths(input.goal) : []);
    const requestedPaths = [...new Set(rawRequestedPaths.map((candidate) => normalizeProjectPath(input.root, candidate) ?? candidate))];
    const target = input.target ?? "response";
    const reportPaths = Object.values(checks).flatMap((check) => {
      const reportPath = checkReportPath(check);
      return reportPath === undefined ? [] : [reportPath];
    });
    let base = captureGitBaseline(input.root, {
      includeEntries: true,
      entryPaths: input.loaded.definition.access === "read-only" || input.loaded.definition.delivery === "document" && target === "response" ? ["**"] : [...input.allowedPaths, ...requestedPaths],
      excludePaths: reportPaths
    });
    let originBase;
    if (input.loaded.definition.delivery === "code" && base.kind === "non-git")
      throw new Error("G0_GIT_REQUIRED");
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
        const wt = path10.join(this.agentDir, "workflows", "v3", "worktrees", runId);
        mkdirSync2(path10.dirname(wt), { recursive: true, mode: 448 });
        execFileSync2("git", ["-C", input.root, "worktree", "add", "--detach", wt, base.head], { stdio: "ignore" });
        root = wt;
        worktree = { path: wt, baseOid: base.head };
      }
      if (root !== input.root) {
        originBase = base;
        base = captureGitBaseline(root, {
          includeEntries: true,
          entryPaths: [...input.allowedPaths, ...requestedPaths],
          excludePaths: reportPaths
        });
      }
    }
    const now = Date.now();
    const run = {
      version: 3,
      id: runId,
      ...input.admissionId === undefined ? {} : { admissionId: input.admissionId },
      sessionId: input.sessionId,
      workflowId: input.loaded.id,
      definitionDigest: digestWorkflowDefinition(input.loaded.definition),
      definition: input.loaded.definition,
      ...input.goalSnapshot === undefined ? {} : { goalSnapshot: input.goalSnapshot },
      ...input.g0Receipt === undefined ? {} : { g0Receipt: input.g0Receipt },
      ...input.roleDigests === undefined ? {} : { roleDigests: input.roleDigests },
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
      requestedPaths: [...requestedPaths],
      stages: compiled.stages,
      checks,
      base,
      ...originBase === undefined ? {} : { originBase },
      status: "ready",
      cursor: { stageId: first.id, step: "enter", round: 0, taskIndex: 0 },
      artifacts: [],
      checkRecords: [],
      reviews: [],
      rejectedReviewAttempts: [],
      approvals: [],
      epoch: 1,
      revision: 1,
      revisions: [],
      taskBindings: [],
      taskReceipts: [],
      repairs: 0,
      maxRepairs: Math.min(input.maxRepairs ?? compiled.variant.budget?.maxRepairRounds ?? 3, 10),
      delegations: 0,
      maxDelegations: Math.min(compiled.variant.budget?.maxDelegations ?? 32, 64),
      maxParallel: Math.min(compiled.variant.budget?.maxParallel ?? 4, 4),
      createdAt: now,
      updatedAt: now
    };
    this.persist(run, { type: "RUN_CREATED", runId: run.id, goal: run.goal, workflowId: run.workflowId, variant: run.variant, baseDigest: base.digest, strategy: run.strategy, target: run.target, ...requestedPaths.length === 0 ? {} : { requestedPaths }, ...run.goalSnapshot === undefined ? {} : { goalSnapshot: run.goalSnapshot }, ...run.g0Receipt === undefined ? {} : { g0Receipt: run.g0Receipt }, ...worktree === undefined ? {} : { worktree: worktree.path } });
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
    return Object.values(run.checks).flatMap((check) => {
      const reportPath = checkReportPath(check);
      return reportPath === undefined ? [] : [reportPath];
    });
  }
  captureRunBaseline(run) {
    return captureGitBaseline(run.root, {
      includeEntries: true,
      entryPaths: run.strategy === "readonly" || run.delivery === "document" && run.target === "response" ? ["**"] : [...run.allowedPaths, ...run.requestedPaths ?? []],
      excludePaths: this.reportPaths(run)
    });
  }
  changedPathsFrom(run, after) {
    const reportFiles = this.reportPaths(run);
    const delta = run.base.entries !== undefined && after.entries !== undefined ? diffWorkspaceBaseline(run.base, after) : run.delivery === "document" || run.base.kind === "non-git" || after.kind === "non-git" ? diffWorkspaceBaseline(run.base, after) : [...new Set([...run.base.changedPaths, ...after.changedPaths])];
    const committed = run.base.kind === "git" && run.base.head !== null ? committedChangedPaths(run.root, run.base.head) : [];
    const statusDelta = [];
    if (run.base.kind === "git" && after.kind === "git") {
      const parse2 = (statusZ) => {
        const map = new Map;
        const records = statusZ.split("\x00").filter((record) => record.length > 0);
        for (let index = 0;index < records.length; index += 1) {
          const record = records[index];
          const code = record.slice(0, 2);
          const target = record.slice(3);
          if (target.length > 0)
            map.set(target, code);
          if (code.includes("R") || code.includes("C"))
            index += 1;
        }
        return map;
      };
      const beforeStatus = parse2(run.base.statusZ);
      const afterStatus = parse2(after.statusZ);
      for (const [pathKey, code] of afterStatus)
        if (beforeStatus.get(pathKey) !== code)
          statusDelta.push(pathKey);
      for (const pathKey of beforeStatus.keys())
        if (!afterStatus.has(pathKey))
          statusDelta.push(pathKey);
    }
    return [...new Set([...delta, ...committed, ...statusDelta])].filter((entry) => !reportFiles.includes(entry)).sort();
  }
  currentChangedPaths(run) {
    return this.changedPathsFrom(run, this.captureRunBaseline(run));
  }
  runEpoch(run) {
    return run.epoch ?? 1;
  }
  validateAgentResult(run, role, result) {
    if (result === null || typeof result !== "object")
      throw new Error("AGENT_RECEIPT_INVALID");
    const rawAttempt = result.attempt;
    if (rawAttempt !== undefined && (rawAttempt === null || typeof rawAttempt !== "object"))
      throw new Error("AGENT_RECEIPT_ATTEMPT_INVALID");
    if (this.agentPort?.requiresReceiptFields === true) {
      if (result.role === undefined || result.epoch === undefined || result.agentDigest === undefined || result.state === undefined || result.attempt === undefined) {
        throw new Error("AGENT_RECEIPT_FIELDS_MISSING");
      }
    }
    if (result.role !== undefined && result.role !== role)
      throw new Error(`AGENT_RECEIPT_ROLE_MISMATCH:expected=${role}:got=${result.role}`);
    if (result.epoch !== undefined && result.epoch !== this.runEpoch(run))
      throw new Error(`AGENT_RECEIPT_EPOCH_MISMATCH:expected=${this.runEpoch(run)}:got=${result.epoch}`);
    if (result.agentDigest !== undefined && !/^[0-9a-f]{64}$/u.test(result.agentDigest))
      throw new Error("AGENT_RECEIPT_DIGEST_INVALID");
    if (result.state !== undefined && result.state !== "succeeded")
      throw new Error(`AGENT_STATE_NOT_SUCCEEDED:${result.state}`);
    if (result.attempt !== undefined && (typeof result.attempt.runId !== "string" || result.attempt.runId.length === 0 || typeof result.attempt.attemptId !== "string" || result.attempt.attemptId.length === 0)) {
      throw new Error("AGENT_RECEIPT_ATTEMPT_INVALID");
    }
  }
  async invokeAgent(input) {
    if (this.agentPort === undefined)
      throw new Error("AGENT_PORT_UNAVAILABLE");
    if (input.run.delegations >= input.run.maxDelegations)
      throw new Error("DELEGATION_BUDGET_EXHAUSTED");
    input.run.delegations += 1;
    this.persist(input.run, { type: "DELEGATION_CHARGED", runId: input.run.id, operationId: input.operationId, delegations: input.run.delegations });
    const expectedAgentDigest = input.expectedAgentDigest ?? input.run.roleDigests?.[input.agent];
    const result = await this.agentPort.run({ ...input, ...expectedAgentDigest === undefined ? {} : { expectedAgentDigest } });
    this.validateAgentResult(input.run, input.agent, result);
    return result;
  }
  recordTaskReceipt(run, stageId, role, result, startedAt, taskId, phase) {
    if (result.attempt === undefined && result.role === undefined && result.agentDigest === undefined)
      return;
    if (result.attempt === undefined)
      return;
    const receipt = {
      ...taskId === undefined ? {} : { taskId },
      stageId,
      role: result.role ?? role,
      attempt: result.attempt,
      epoch: result.epoch ?? this.runEpoch(run),
      ...result.agentDigest === undefined ? {} : { agentDigest: result.agentDigest },
      state: "succeeded",
      ...phase === undefined ? {} : { phase },
      startedAt,
      endedAt: Date.now()
    };
    run.taskReceipts = [...run.taskReceipts ?? [], receipt];
    this.persist(run, { type: "TASK_RECEIPT", runId: run.id, stageId, taskId: taskId ?? null, role: receipt.role, attempt: receipt.attempt, epoch: receipt.epoch, state: receipt.state, ...receipt.phase === undefined ? {} : { phase: receipt.phase }, ...receipt.agentDigest === undefined ? {} : { agentDigest: receipt.agentDigest } });
  }
  fatalAgentReason(error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = error !== null && typeof error === "object" && typeof error.code === "string" ? error.code : "";
    const combined = code.length > 0 ? `${code}:${message}` : message;
    if (/AGENT_RECEIPT_|AGENT_STATE_|NOT_FOUND|UNAVAILABLE|TIMEOUT|ATTEMPT_MISMATCH|INVALID_RESPONSE|INVALID_REQUEST|CONFLICT|ROLE_UNAVAILABLE|DELEGATION_BUDGET_EXHAUSTED/u.test(combined))
      return `AGENT_FATAL:${combined}`;
    return;
  }
  isFatalReviewReason(reason) {
    return reason.startsWith("REVIEW_RECEIPT_") || reason.startsWith("REVIEWER_") || reason === "DELEGATION_BUDGET_EXHAUSTED";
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
        const red = [...run.checkRecords].reverse().find((record2) => record2.phase === "red" && record2.stageId === stageId && record2.checkId === check.id && record2.passed && (record2.epoch === undefined || record2.epoch === this.runEpoch(run)));
        if (red === undefined)
          return { ok: false, reason: `RED_CHECK_MISSING:${check.id}` };
        if (red.inputDigests === undefined)
          return { ok: false, reason: `REGRESSION_BINDING_MISSING:${check.id}` };
        if (contentDigest2(red.inputDigests) !== contentDigest2(this.checkInputDigests(run, check))) {
          return { ok: false, reason: `REGRESSION_INPUT_CHANGED:${check.id}` };
        }
      }
      const checkInputDigests = this.checkInputDigests(run, check);
      const redInputDigests = phase === "red" ? checkInputDigests : undefined;
      if (run.status === "cancelled" || run.cancelIntent !== undefined)
        return { ok: false, reason: "RUN_CANCELLED" };
      let leaseId;
      let leaseToken;
      let cleanupConfirmed = true;
      if (this.gateLease !== undefined) {
        const rawRequestId = `${run.id}_${stageId}_${phase}_${check.id}_${run.checkRecords.length + 1}`;
        const cleaned = rawRequestId.replace(/[^A-Za-z0-9._-]/gu, "_");
        const requestId = cleaned.slice(0, 128);
        run.pendingLease = { leaseId: `pending:${requestId}`, requestId, state: "acquiring" };
        this.persist(run, { type: "CHECK_LEASE_REQUESTED", runId: run.id, stageId, checkId: check.id, requestId });
        let grant;
        try {
          grant = await this.gateLease.tryAcquire({ ownerRef: run.id, requestId });
        } catch (error) {
          return { ok: false, reason: `GATE_LEASE_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}` };
        }
        if (!grant.granted || grant.leaseId === undefined || grant.token === undefined) {
          delete run.pendingLease;
          this.persist(run, { type: "CHECK_LEASE_NOT_GRANTED", runId: run.id, stageId, checkId: check.id, requestId });
          return { ok: false, reason: `GATE_LEASE_BUSY:${grant.reason ?? "busy"}` };
        }
        leaseId = grant.leaseId;
        leaseToken = grant.token;
        const releaseUnusedGrant = async () => {
          try {
            const released = await this.gateLease.release({ leaseId, token: leaseToken });
            if (!released.released)
              return "GATE_LEASE_RELEASE_UNKNOWN:release_false";
            return;
          } catch (error) {
            return `GATE_LEASE_RELEASE_UNKNOWN:${error instanceof Error ? error.message : String(error)}`;
          }
        };
        let authoritative;
        try {
          authoritative = this.lockedPersistedState(run.id);
        } catch (error) {
          authoritative = undefined;
        }
        const cancelledNow = run.status === "cancelled" || run.cancelIntent !== undefined || authoritative?.cancelIntent !== undefined || authoritative?.status === "cancelled";
        const staleNow = authoritative !== undefined && (authoritative.stateVersion ?? 0) !== (run.stateVersion ?? 0);
        if (cancelledNow || staleNow) {
          const releaseError = await releaseUnusedGrant();
          if (releaseError !== undefined) {
            run.pendingLease = { leaseId, requestId, state: "active" };
            this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: releaseError });
            return { ok: false, reason: releaseError };
          }
          if (cancelledNow && authoritative?.cancelIntent !== undefined) {
            run.cancelIntent = authoritative.cancelIntent;
          }
          delete run.pendingLease;
          if (cancelledNow) {
            this.finishCancelAfterEffect(run);
            return { ok: false, reason: "RUN_CANCELLED" };
          }
          return { ok: false, reason: "RUN_STATE_CONFLICT" };
        }
        run.pendingLease = { leaseId, requestId, state: "active" };
        this.persist(run, { type: "CHECK_LEASE_ACQUIRED", runId: run.id, stageId, checkId: check.id, requestId });
      }
      let passed = false;
      let record;
      try {
        await this.withEffect(run, { kind: "check", stageId, ...check.id === undefined ? {} : { taskId: check.id } }, () => runCheck({ definition: check, root: run.root }), (evidence) => {
          cleanupConfirmed = evidence.cleanup === "confirmed";
          passed = cleanupConfirmed && (phase === "red" ? redAssertionObserved(evidence, check) : greenPassed(evidence, check));
          record = { id: randomUUID2(), checkId: check.id, phase, stageId, evidence, passed, inputDigests: redInputDigests ?? checkInputDigests, epoch: this.runEpoch(run) };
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
          if (run.inflight !== undefined) {
            return { ok: false, reason: `CHECK_EXECUTION_UNKNOWN:${error instanceof Error ? error.message : String(error)}` };
          }
          try {
            const released = await this.gateLease.release({ leaseId, token: leaseToken });
            if (released.released) {
              delete run.pendingLease;
              this.persist(run, { type: "CHECK_LEASE_RELEASED", runId: run.id, stageId, checkId: check.id });
            } else {
              if (run.pendingLease !== undefined)
                this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: "release_false" });
              return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
            }
          } catch {
            if (run.pendingLease !== undefined)
              this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: "release_threw" });
            return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
          }
        }
        return { ok: false, reason: `CHECK_EXECUTION_ERROR:${error instanceof Error ? error.message : String(error)}` };
      }
      if (leaseId !== undefined && leaseToken !== undefined && this.gateLease !== undefined) {
        if (!cleanupConfirmed) {
          return { ok: false, reason: `CHECK_CLEANUP_UNKNOWN:${check.id}` };
        }
        if (run.pendingLease?.leaseId === leaseId) {
          run.pendingLease = { leaseId, requestId: run.pendingLease.requestId, state: "cleanup_confirmed" };
          this.persist(run, { type: "CHECK_LEASE_CLEANUP_CONFIRMED", runId: run.id, stageId, checkId: check.id, leaseId });
        }
        try {
          const released = await this.gateLease.release({ leaseId, token: leaseToken });
          if (!released.released) {
            if (run.pendingLease !== undefined)
              this.persist(run, { type: "CHECK_LEASE_RELEASE_UNKNOWN", runId: run.id, stageId, checkId: check.id, reason: "release_false" });
            return { ok: false, reason: "GATE_LEASE_RELEASE_UNKNOWN" };
          }
          delete run.pendingLease;
          this.persist(run, { type: "CHECK_LEASE_RELEASED", runId: run.id, stageId, checkId: check.id });
        } catch (error) {
          if (run.pendingLease !== undefined)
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
    const after = this.captureRunBaseline(run);
    const changedPaths = this.changedPathsFrom(run, after);
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok)
      return { ok: false, reason: `SCOPE_VIOLATION:${scope.outOfScope.join(",")}` };
    const targetArtifact = this.findArtifact(run, target);
    const inputArtifacts = (options.inputs ?? []).map((id) => this.findArtifact(run, id)).filter((artifact) => artifact !== undefined).map((artifact) => ({ id: artifact.id, digest: artifact.digest, content: artifact.content }));
    const reviewTargetKind = options.changeset === true ? "changeset" : targetArtifact === undefined ? "external" : targetArtifact.type;
    const effectiveTarget = options.taskId === undefined ? target : `${target}@${options.taskId}`;
    const packageDigest = this.reviewPackageDigest(run, stageId, effectiveTarget, after);
    const reviewKind = reviewTargetKind === "document" || run.delivery === "document" ? "document" : "code";
    let outcome = { ok: false, reason: "REVIEW_NOT_COMPLETED" };
    const operationId = randomUUID2();
    try {
      const expectedReviewerDigest = run.roleDigests?.[agent];
      await this.withEffect(run, { kind: "review", stageId, operationId }, (gate) => this.reviewer.review({ run, stageId, agent, target: effectiveTarget, packageDigest, changedPaths, ...inputArtifacts.length === 0 ? {} : { inputs: inputArtifacts }, operationId, authorizeOperation: gate, ...expectedReviewerDigest === undefined ? {} : { expectedAgentDigest: expectedReviewerDigest } }), (result) => {
        if (this.reviewer?.requiresReceiptFields === true && (result.role === undefined || result.epoch === undefined || result.reviewerDigest === undefined)) {
          outcome = { ok: false, reason: "REVIEW_RECEIPT_FIELDS_MISSING" };
          return;
        }
        if (typeof result.attempt?.runId !== "string" || result.attempt.runId.length === 0 || typeof result.attempt?.attemptId !== "string" || result.attempt.attemptId.length === 0) {
          outcome = { ok: false, reason: "REVIEW_RECEIPT_ATTEMPT_INVALID" };
          return;
        }
        if (result.role !== undefined && result.role !== agent) {
          outcome = { ok: false, reason: `REVIEW_RECEIPT_ROLE_MISMATCH:expected=${agent}:got=${result.role}` };
          return;
        }
        if (result.epoch !== undefined && result.epoch !== this.runEpoch(run)) {
          outcome = { ok: false, reason: `REVIEW_RECEIPT_EPOCH_MISMATCH:expected=${this.runEpoch(run)}:got=${result.epoch}` };
          return;
        }
        if (result.reviewerDigest !== undefined && !/^[0-9a-f]{64}$/u.test(result.reviewerDigest)) {
          outcome = { ok: false, reason: "REVIEW_RECEIPT_DIGEST_INVALID" };
          return;
        }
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
        const snapshotDigest = this.reviewSnapshotDigest(run, effectiveTarget, after);
        if (priorSameTarget !== undefined && (priorSameTarget.snapshotDigest ?? priorSameTarget.packageDigest) !== snapshotDigest) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "DUAL_PASS_SNAPSHOT_MISMATCH");
          return;
        }
        if (!this.reviewCoverageValid(report, effectiveTarget, targetArtifact, changedPaths)) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_COVERAGE_MISSING");
          return;
        }
        const afterReview = this.captureRunBaseline(run);
        if (afterReview.digest !== after.digest) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_SNAPSHOT_DRIFT");
          return;
        }
        if (!result.fresh) {
          outcome = this.recordRejectedReview(run, stageId, result.attempt, "REVIEW_NOT_FRESH");
          return;
        }
        const record = {
          id: randomUUID2(),
          stageId,
          target: effectiveTarget,
          attempt: result.attempt,
          fresh: result.fresh,
          packageDigest,
          snapshotDigest,
          report,
          ...result.role === undefined ? {} : { reviewerRole: result.role },
          ...result.reviewerDigest === undefined ? {} : { reviewerDigest: result.reviewerDigest },
          epoch: result.epoch ?? this.runEpoch(run)
        };
        run.reviews.push(record);
        run.updatedAt = Date.now();
        this.persist(run, {
          type: "REVIEW_RECORDED",
          runId: run.id,
          stageId,
          reviewId: record.id,
          verdict: report.verdict,
          attempt: result.attempt,
          fresh: result.fresh,
          packageDigest,
          ...record.reviewerRole === undefined ? {} : { reviewerRole: record.reviewerRole },
          ...record.reviewerDigest === undefined ? {} : { reviewerDigest: record.reviewerDigest },
          epoch: record.epoch ?? this.runEpoch(run)
        });
        const allowFailedReport = run.strategy === "readonly" && run.delivery === "report";
        if (report.verdict !== "pass") {
          outcome = allowFailedReport ? { ok: true, failed: true } : { ok: false, reason: `REVIEW_${report.verdict.toUpperCase()}` };
          if (outcome.ok)
            options.onAccepted?.(record);
          return;
        }
        if (report.dimensions.spec === "fail" || reviewKind === "code" && report.dimensions.quality !== "pass" || reviewKind === "document" && report.dimensions.quality === "fail") {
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
  reviewContext(run, after) {
    const spec = [...run.artifacts].reverse().find((entry) => entry.type === "spec");
    const plan = [...run.artifacts].reverse().find((entry) => entry.type === "plan");
    const requirements = [...run.artifacts].reverse().find((entry) => entry.type === "requirements");
    const latestChecks = new Map;
    for (const record of run.checkRecords)
      latestChecks.set(`${record.stageId}:${record.checkId}:${record.phase}`, record);
    const checks = [...latestChecks.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, record]) => ({
      key,
      checkId: record.checkId,
      phase: record.phase,
      passed: record.passed,
      exitCode: record.evidence.exitCode,
      signal: record.evidence.signal,
      timedOut: record.evidence.timedOut,
      cleanup: record.evidence.cleanup,
      ...record.inputDigests === undefined ? {} : { inputDigests: record.inputDigests },
      ...record.evidence.commandDigest === undefined ? {} : { commandDigest: record.evidence.commandDigest },
      ...record.evidence.report === undefined ? {} : {
        report: {
          stale: record.evidence.report.stale,
          parseError: record.evidence.report.parseError ?? null,
          cases: record.evidence.report.cases.map((entry) => ({ name: entry.name, status: entry.status }))
        }
      }
    }));
    return {
      changedPaths: this.changedPathsFrom(run, after),
      allowedPaths: [...run.allowedPaths],
      acceptance: this.requiredAcceptance(run),
      ...requirements === undefined ? {} : { requirements: { id: requirements.id, digest: requirements.digest, content: requirements.content } },
      ...spec === undefined ? {} : { spec: { id: spec.id, digest: spec.digest, content: spec.content } },
      ...plan === undefined ? {} : { plan: { id: plan.id, digest: plan.digest, content: plan.content } },
      checks
    };
  }
  reviewSnapshotDigest(run, target, after) {
    const baseTarget = target.split("@")[0] ?? target;
    const targetArtifact = this.findArtifact(run, baseTarget);
    return contentDigest2({
      snapshot: after.digest,
      targetRef: target,
      ...targetArtifact === undefined ? {} : { target: { id: targetArtifact.id, digest: targetArtifact.digest, content: targetArtifact.content } }
    });
  }
  reviewPackageDigest(run, stageId, target, after) {
    const baseTarget = target.split("@")[0] ?? target;
    const targetArtifact = this.findArtifact(run, baseTarget);
    const stage = run.stages.find((entry) => entry.id === stageId);
    const inputArtifacts = (stage?.kind === "review" ? stage.inputs ?? [] : []).map((id) => this.findArtifact(run, id)).filter((artifact) => artifact !== undefined).map((artifact) => ({ id: artifact.id, digest: artifact.digest, content: artifact.content }));
    return contentDigest2({
      snapshot: after.digest,
      targetRef: target,
      ...targetArtifact === undefined ? {} : { target: { id: targetArtifact.id, digest: targetArtifact.digest, content: targetArtifact.content } },
      ...inputArtifacts.length === 0 ? {} : { inputs: inputArtifacts },
      context: this.reviewContext(run, after)
    });
  }
  reviewMatchesSnapshot(run, review, after) {
    if (review.epoch !== undefined && review.epoch !== this.runEpoch(run))
      return false;
    const expected = this.reviewPackageDigest(run, review.stageId, review.target, after);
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
        if (run.repairs >= run.maxRepairs)
          return this.block(run, `REPAIR_LIMIT:${reason}`);
        run.repairs += 1;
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
    if (this.conflictedRuns.has(run))
      return { run, action: "blocked", reason: "RUN_STATE_CONFLICT" };
    if (run.cancelIntent !== undefined && run.status === "blocked")
      return { run, action: "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    if (reason.includes("DELEGATION_BUDGET_EXHAUSTED"))
      return this.block(run, reason);
    run.repairs += 1;
    if (run.repairs > run.maxRepairs) {
      run.status = "blocked";
      run.blockReason = `REPAIR_LIMIT:${reason}`;
      this.persist(run, { type: "BLOCKED", runId: run.id, reason: run.blockReason });
      return { run, action: "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    }
    const currentIndex = this.stageIndex(run, run.cursor.stageId);
    const taskLoop = run.stages.find((stage) => stage.kind === "task-loop" && this.stageIndex(run, stage.id) <= currentIndex);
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
    const epoch = this.runEpoch(run);
    return [...run.artifacts].reverse().find((entry) => entry.id === id && (entry.epoch === undefined || entry.epoch === epoch));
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
      return { ...content, tasks: parsePlanTasks(content, run?.delivery !== "document") };
    } else if (output.type === "report" || output.type === "document") {
      if (typeof content.body !== "string" || content.body.trim().length === 0 || !Array.isArray(content.coverage) || !Array.isArray(content.evidenceRefs))
        throw new Error(`INVALID_ARTIFACT:${output.type} shape`);
      if (run?.workflowId === "investigation" && output.type === "report") {
        if (content.coverage.length === 0 || content.evidenceRefs.length === 0)
          throw new Error("INVALID_ARTIFACT:report EVIDENCE_MISSING: coverage and evidenceRefs required");
        const coverage = content.coverage;
        const evidenceRefs = content.evidenceRefs;
        if (coverage.some((entry) => typeof entry !== "string" || entry.trim().length === 0))
          throw new Error("INVALID_ARTIFACT:report EVIDENCE_INVALID: coverage entries must be non-empty strings");
        for (const rawRef of evidenceRefs) {
          if (typeof rawRef !== "string" || rawRef.trim().length === 0)
            throw new Error("INVALID_ARTIFACT:report EVIDENCE_REF_INVALID: empty evidence ref");
          const ref = rawRef.trim();
          if (/^https?:\/\//iu.test(ref)) {
            let parsed;
            try {
              parsed = new URL(ref);
            } catch {
              throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_INVALID:${ref}`);
            }
            const host = parsed.hostname.toLowerCase().replace(/\.$/u, "");
            const reserved = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".invalid") || host.endsWith(".example") || host.endsWith(".test") || host === "example.com" || host === "example.org" || host === "example.net";
            if (reserved || !host.includes("."))
              throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_UNVERIFIED:${ref}`);
            const observed2 = new Set((run.observedEvidence ?? []).map((entry) => {
              try {
                return new URL(entry).href;
              } catch {
                return entry;
              }
            }));
            if (!observed2.has(parsed.href))
              throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_UNOBSERVED:${ref}`);
            continue;
          }
          let normalized = normalizeProjectPath(run.root, ref);
          if (normalized !== undefined && !existsSync8(path10.join(run.root, normalized))) {
            const lineSuffix = /^(.+?):\d+(?:[-,]\d+)?(?::\d+)?$/u.exec(ref);
            if (lineSuffix !== null)
              normalized = normalizeProjectPath(run.root, lineSuffix[1]);
          }
          if (normalized === undefined)
            throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_INVALID:${ref}`);
          const state = captureFileState(run.root, normalized);
          if (!state.exists)
            throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_INVALID:${ref}`);
          const observed = new Set(run.observedEvidence ?? []);
          const withinAllowed = validateScope({ allowedPaths: run.allowedPaths, changedPaths: [normalized] }).ok;
          if (!observed.has(`file:${normalized}:${state.sha256}`) && !withinAllowed)
            throw new Error(`INVALID_ARTIFACT:report EVIDENCE_REF_UNOBSERVED:${ref}`);
        }
      }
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
    const record = [...run.checkRecords].reverse().find((entry) => entry.phase === phase && entry.checkId === checkId && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
    if (record === undefined || !record.passed)
      return;
    if (record.evidence === undefined || record.evidence.cleanup !== "confirmed")
      return;
    if (phase === "red" && check !== undefined) {
      if (record.inputDigests === undefined)
        return;
      if (contentDigest2(record.inputDigests) !== contentDigest2(this.checkInputDigests(run, check)))
        return;
    }
    return record;
  }
  documentFinalCopy(run) {
    const named = [...run.artifacts].reverse().find((entry) => entry.type === "document" && entry.id === "final-copy");
    return named ?? [...run.artifacts].reverse().find((entry) => entry.type === "document");
  }
  documentReviewed(run, finalCopy, after) {
    const reviewedDigests = [];
    let reviewedBySnapshot = false;
    const finalCopyIndex = this.stageIndex(run, finalCopy.stageId);
    for (const review of run.reviews) {
      if (!review.fresh || review.report.verdict !== "pass")
        continue;
      const baseTarget = review.target.split("@")[0] ?? review.target;
      if (baseTarget === "review-input" || baseTarget === "changeset") {
        if (this.stageIndex(run, review.stageId) > finalCopyIndex && this.reviewMatchesSnapshot(run, review, after))
          reviewedBySnapshot = true;
        continue;
      }
      const artifact = this.findArtifact(run, baseTarget);
      if (artifact !== undefined && artifact.type === "document")
        reviewedDigests.push(artifact.digest);
    }
    return { reviewedDigests: [...new Set(reviewedDigests)], reviewedBySnapshot };
  }
  validateDocumentStage(run, requireReviewed) {
    const finalCopy = this.documentFinalCopy(run);
    if (finalCopy === undefined)
      return { ok: false, reason: "FINAL_COPY_MISSING" };
    const after = this.captureRunBaseline(run);
    let reviewedDigests;
    if (requireReviewed) {
      const reviewed = this.documentReviewed(run, finalCopy, after);
      if (!reviewed.reviewedBySnapshot && !reviewed.reviewedDigests.includes(finalCopy.digest))
        return { ok: false, reason: "FINAL_COPY_UNREVIEWED" };
      reviewedDigests = [...new Set([...reviewed.reviewedDigests, ...reviewed.reviewedBySnapshot ? [finalCopy.digest] : []])];
    }
    const validation = validateDocumentDelivery({
      root: run.root,
      target: run.target,
      goal: run.goal,
      requestedPaths: run.requestedPaths ?? [],
      allowedPaths: run.allowedPaths,
      finalCopy: { digest: finalCopy.digest, content: finalCopy.content },
      ...reviewedDigests === undefined ? {} : { reviewedDigests },
      checkedIds: ["document-structure", "utf8", "readback"],
      runId: run.id,
      epoch: run.epoch ?? 1
    });
    if (!validation.ok)
      return validation;
    return { ok: true, receipt: validation.receipt, contentDigest: validation.contentDigest };
  }
  verifyRequirements(run) {
    if (run.definition === undefined)
      return { ok: true };
    const required = variantRequires(run.definition, run.risk);
    if (required.length === 0)
      return { ok: true };
    const epoch = this.runEpoch(run);
    const fresh = run.reviews.filter((entry) => entry.fresh && (entry.epoch === undefined || entry.epoch === epoch));
    const accepted = run.delivery === "report" && run.workflowId === "review" ? fresh : run.delivery === "document" ? fresh.filter((entry) => entry.report.verdict === "pass" && entry.report.dimensions.quality === "pass") : fresh.filter((entry) => entry.report.verdict === "pass" && entry.report.dimensions.spec === "pass");
    const currentRecords = run.checkRecords.filter((record) => record.passed && (record.epoch === undefined || record.epoch === epoch) && record.evidence.cleanup === "confirmed");
    for (const requirement of required) {
      if (requirement === "independent-review") {
        if (accepted.length === 0)
          return { ok: false, reason: "REQUIREMENT_EVIDENCE_MISSING:independent-review" };
      } else if (requirement === "dual-pass-review") {
        const counts = new Map;
        for (const review of accepted)
          counts.set(review.target, (counts.get(review.target) ?? 0) + 1);
        if (![...counts.values()].some((count) => count >= 2))
          return { ok: false, reason: "REQUIREMENT_EVIDENCE_MISSING:dual-pass-review" };
      } else if (requirement === "regression") {
        const hasRed = currentRecords.some((record) => record.phase === "red");
        const hasGreen = currentRecords.some((record) => record.phase === "green");
        const hasIntegration = currentRecords.some((record) => record.phase === "integration");
        const hasRegressionBinding = currentRecords.some((record) => record.phase === "red" && run.checks[record.checkId]?.regression !== undefined);
        if (!hasRed || !hasGreen || !hasIntegration || !hasRegressionBinding)
          return { ok: false, reason: "REQUIREMENT_EVIDENCE_MISSING:regression" };
      } else if (requirement === "equivalence") {
        const hasGreen = currentRecords.some((record) => record.phase === "green");
        const hasIntegration = currentRecords.some((record) => record.phase === "integration");
        const hasPassingReport = currentRecords.some((record) => record.evidence.report !== undefined && !record.evidence.report.stale && record.evidence.report.cases.length > 0 && record.evidence.report.cases.every((entry) => entry.status === "passed" || entry.status === "xfail"));
        if (!hasGreen || !hasIntegration || !hasPassingReport)
          return { ok: false, reason: "REQUIREMENT_EVIDENCE_MISSING:equivalence" };
      } else if (requirement === "benchmark") {
        const benchmarkChecks = Object.entries(run.checks).filter(([, check]) => check.purpose === "benchmark");
        if (benchmarkChecks.length === 0)
          return { ok: false, reason: "REQUIREMENT_EVIDENCE_MISSING:benchmark" };
        for (const [checkId, check] of benchmarkChecks) {
          const contract = check.benchmark;
          if (contract === undefined)
            return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:missing_contract` };
          const record = [...currentRecords].reverse().find((entry) => entry.checkId === checkId);
          if (record === undefined)
            return { ok: false, reason: `REQUIREMENT_EVIDENCE_MISSING:benchmark:${checkId}` };
          const report = record.evidence.report;
          if (report === undefined || report.stale)
            return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:report_missing_or_stale` };
          const value = report.metrics?.[contract.metric];
          if (value === undefined || !Number.isFinite(value))
            return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:metric_missing:${contract.metric}` };
          const okValue = contract.direction === "lower" ? value <= contract.threshold : value >= contract.threshold;
          if (!okValue)
            return { ok: false, reason: `REQUIREMENT_EVIDENCE_INVALID:benchmark:${checkId}:threshold:${value}` };
        }
      }
    }
    return { ok: true };
  }
  verifyAcceptanceEvidence(run, snapshotDigest) {
    const required = this.requiredAcceptance(run);
    if (required.length === 0)
      return { ok: true, records: [] };
    if (run.delivery === "document") {
      const reviews = run.reviews.filter((entry) => entry.fresh && entry.report.verdict === "pass" && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
      if (reviews.length === 0)
        return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${required[0]}` };
      const artifactRefs = run.artifacts.filter((entry) => ["research", "outline", "draft", "final-copy", "spec", "plan"].includes(entry.id)).map((entry) => entry.id);
      const records2 = required.map((acceptanceId) => ({
        acceptanceId,
        verificationMethod: "review",
        checkIds: [],
        evidenceRefs: [...new Set([...reviews.map((entry) => entry.id), ...artifactRefs])],
        snapshotDigest,
        verified: true,
        verifiedAt: Date.now()
      }));
      return { ok: true, records: records2 };
    }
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
            if (binding.manifestDigest !== this.manifestDigest() || contentDigest2(binding.checkDigests) !== contentDigest2(this.taskCheckDigests(run, task)) || this.taskInputsChanged(binding, this.taskInputDigests(run, task))) {
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_STALE:${acceptanceId}:${task.id}` };
            }
            if (this.agentPort?.requiresReceiptFields === true && (binding.role === undefined || binding.attempt === undefined || binding.agentDigest === undefined || binding.epoch === undefined)) {
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_RECEIPT:${acceptanceId}:${task.id}` };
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
            const passes = run.reviews.filter((entry) => entry.fresh && entry.report.verdict === "pass" && entry.target === `changeset@${task.id}` && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
            const requiredPasses = run.risk === "complex" ? 2 : 1;
            if (passes.length < requiredPasses)
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_MISSING_REVIEW:${acceptanceId}:${task.id}` };
            const chosen = passes.slice(-requiredPasses);
            const snapshots = new Set(chosen.map((entry) => entry.snapshotDigest ?? entry.packageDigest));
            if (snapshots.size > 1)
              return { ok: false, reason: `ACCEPTANCE_EVIDENCE_STALE:${acceptanceId}:${task.id}:review_snapshot` };
            for (const review of chosen)
              evidenceRefs2.add(review.id);
          }
        }
        records.push({ acceptanceId, verificationMethod: "plan-task", checkIds: [...checkIds2].sort(), evidenceRefs: [...evidenceRefs2], snapshotDigest, verified: true, verifiedAt: Date.now(), taskIds });
        continue;
      }
      const reviews = run.reviews.filter((entry) => entry.fresh && entry.report.verdict === "pass" && (entry.epoch === undefined || entry.epoch === this.runEpoch(run)));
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
        const tasks = parsePlanTasks(validated, run.delivery !== "document");
        const covered = new Set(tasks.flatMap((task) => task.acceptance));
        for (const id of required)
          if (!covered.has(id))
            throw new Error(`ACCEPTANCE_UNCOVERED:${id}`);
      }
    }
    const digest = contentDigest2(validated);
    const stage = run.stages.find((entry) => entry.id === stageId);
    const inputDigests = {};
    const stageInputs = stage !== undefined && "inputs" in stage ? stage.inputs ?? [] : [];
    for (const inputId of stageInputs) {
      const input = this.findArtifact(run, inputId);
      if (input !== undefined)
        inputDigests[inputId] = input.digest;
    }
    const epoch = run.epoch ?? 1;
    run.artifacts.push({
      id: output.id,
      type: output.type,
      digest,
      content: validated,
      stageId,
      producer: stageId,
      runId: run.id,
      epoch,
      ...Object.keys(inputDigests).length === 0 ? {} : { inputDigests }
    });
    this.persist(run, { type: "ARTIFACT", runId: run.id, stageId, artifactId: output.id, artifactType: output.type, digest, producer: stageId, epoch });
  }
  async runFanout(run, stage, memberOperationIds = [], verifierOperationId, authorizeOperation) {
    if (this.agentPort === undefined)
      return { ok: false, reason: "AGENT_PORT_UNAVAILABLE" };
    if (run.delegations + stage.agents.length + 1 > run.maxDelegations)
      return { ok: false, reason: "DELEGATION_BUDGET_EXHAUSTED" };
    const members = [];
    const memberResults = new Array(stage.agents.length);
    const startedAt = Date.now();
    let fatalReason;
    let firstError;
    let nextMember = 0;
    const concurrency = Math.max(1, Math.min(run.maxParallel ?? 1, stage.agents.length));
    const worker = async () => {
      for (;; ) {
        const index = nextMember;
        nextMember += 1;
        if (index >= stage.agents.length)
          return;
        const agent = stage.agents[index];
        const task = stage.tasks[index];
        try {
          memberResults[index] = await this.invokeAgent({ run, stageId: stage.id, agent, task, output: { id: `member-${index}`, type: "findings" }, inputs: [], access: "read", ...memberOperationIds[index] === undefined ? {} : { operationId: memberOperationIds[index] }, ...authorizeOperation === undefined ? {} : { authorizeOperation } });
        } catch (error) {
          const fatal = this.fatalAgentReason(error);
          if (fatal !== undefined)
            fatalReason ??= fatal;
          else
            firstError ??= `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`;
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    if (fatalReason !== undefined)
      return { ok: false, reason: fatalReason };
    if (firstError !== undefined)
      return { ok: false, reason: firstError };
    const findingIds = [];
    for (let index = 0;index < stage.agents.length; index += 1) {
      const result = memberResults[index];
      if (result === undefined)
        return { ok: false, reason: "FANOUT_MEMBER_MISSING" };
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
    const verifierStartedAt = Date.now();
    try {
      verifier = await this.invokeAgent({ run, stageId: stage.id, agent: stage.verifier, task: `verify findings ${findingIds.join(", ")}`, output: { id: stage.output.id, type: "findings" }, inputs: members.map((member) => member.content), access: "read", ...verifierOperationId === undefined ? {} : { operationId: verifierOperationId }, ...authorizeOperation === undefined ? {} : { authorizeOperation } });
    } catch (error) {
      const fatal = this.fatalAgentReason(error);
      return { ok: false, reason: fatal ?? `VERIFIER_ERROR:${error instanceof Error ? error.message : String(error)}` };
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
    const commit = { startedAt, verifierStartedAt, memberResults, verifier, artifact: { members, verifier: { results }, globalIds: findingIds, confirmedIds, dispositions: results } };
    if (unresolved.length > 0)
      return { ok: false, reason: `FANOUT_UNRESOLVED:${unresolved.join(",")}`, commit };
    return { ok: true, commit };
  }
  taskItems(run) {
    const plan = [...run.artifacts].reverse().find((entry) => entry.type === "plan");
    if (plan === undefined)
      throw new Error("TASKS_MISSING");
    return parsePlanTasks(plan.content, run.delivery !== "document");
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
    const previousEpoch = run.epoch ?? 1;
    const previousRevision = run.revision ?? run.goalRevision ?? 1;
    let nextRisk = maxRiskValue(run.risk, riskFloorFromGoalText(goal));
    if (run.definition !== undefined)
      nextRisk = maxRiskValue(nextRisk, run.definition.risk.minimum);
    const nextTarget = input.target ?? run.target;
    const nextAllowedPaths = input.allowedPaths === undefined ? run.allowedPaths : [...input.allowedPaths];
    const rawRequested = input.requestedPaths ?? (nextTarget === "project-file" ? extractRequestedPaths(goal) : []);
    const normalizedRequested = nextTarget === "project-file" ? rawRequested.map((candidate) => normalizeProjectPath(run.root, candidate)) : [];
    if (normalizedRequested.some((candidate) => candidate === undefined))
      return this.block(run, "GOAL_REVISION_PATH_OUTSIDE_ROOT");
    const nextRequestedPaths = nextTarget === "project-file" ? [...new Set(normalizedRequested)] : [];
    if (nextTarget === "project-file" && nextRequestedPaths.length === 0)
      return this.block(run, "GOAL_REVISION_PATH_REQUIRED");
    const riskUpgraded = nextRisk !== run.risk;
    const definitionDigest = run.definitionDigest;
    const previousChangedPaths = this.changedPathsFrom(run, this.captureRunBaseline(run)).filter((entry) => !this.reportPaths(run).includes(entry));
    const oldSnapshot = { goal: run.goal, target: run.target, allowedPaths: [...run.allowedPaths], requestedPaths: [...run.requestedPaths ?? []], risk: run.risk, definitionDigest };
    const nextSnapshot = { goal, target: nextTarget, allowedPaths: [...nextAllowedPaths], requestedPaths: [...nextRequestedPaths], risk: nextRisk, definitionDigest };
    const impact = analyzeRevision({
      old: oldSnapshot,
      next: nextSnapshot,
      artifacts: run.artifacts.map((artifact) => ({
        id: artifact.id,
        type: artifact.type,
        ...artifact.digest === undefined ? {} : { digest: artifact.digest },
        ...artifact.epoch === undefined ? {} : { epoch: artifact.epoch },
        ...artifact.inputDigests === undefined ? {} : { inputDigests: artifact.inputDigests }
      }))
    });
    if (!impact.changed)
      return { run, action: "awaiting-submit", prompt: "no revision changes" };
    if (run.definition !== undefined) {
      let compiled;
      try {
        compiled = compileVariant(run.definition, nextRisk, nextTarget);
      } catch (error) {
        return this.block(run, `GOAL_REVISION_VARIANT_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}`);
      }
      if (compiled.effectiveStrategy === "serial-sdd" && run.strategy !== "serial-sdd" && run.worktree === undefined) {
        const base = captureGitBaseline(run.originRoot, { includeEntries: true });
        if (base.head === null)
          return this.block(run, "GOAL_REVISION_GIT_REQUIRED");
        if (base.statusZ.length > 0)
          return this.block(run, "GOAL_REVISION_ORIGIN_DIRTY");
        run.originBase = base;
        if (input.worktree !== undefined && input.workspaceRef !== undefined) {
          run.root = input.worktree.path;
          run.worktree = { path: input.worktree.path, baseOid: input.worktree.baseOid };
          run.workspaceRef = input.workspaceRef;
        } else {
          const worktreePath = path10.join(this.agentDir, "workflows", "v3", "worktrees", run.id);
          if (!existsSync8(worktreePath)) {
            mkdirSync2(path10.dirname(worktreePath), { recursive: true, mode: 448 });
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
      run.maxDelegations = Math.min(compiled.variant.budget?.maxDelegations ?? 32, 64);
      run.maxParallel = Math.min(compiled.variant.budget?.maxParallel ?? 4, 4);
    } else {
      run.risk = nextRisk;
      run.variant = nextRisk;
    }
    const nextEpoch = previousEpoch + 1;
    const nextRevision = previousRevision + 1;
    const matchingHistory = [...run.revisions ?? []].reverse().find((record) => {
      const archived = record.archivedSnapshot;
      return archived !== undefined && archived.goal === nextSnapshot.goal && archived.target === nextSnapshot.target && JSON.stringify(archived.allowedPaths) === JSON.stringify(nextSnapshot.allowedPaths) && JSON.stringify(archived.requestedPaths ?? []) === JSON.stringify(nextSnapshot.requestedPaths) && archived.risk === nextSnapshot.risk && archived.definitionDigest === nextSnapshot.definitionDigest;
    });
    let reusedArtifacts = [];
    let appliedImpact = impact;
    if (matchingHistory?.archivedArtifacts !== undefined) {
      const firstReviewIndex = run.stages.findIndex((stage) => stage.kind === "review");
      const candidates = matchingHistory.archivedArtifacts.filter((artifact) => {
        if (artifact.type === "review")
          return false;
        const index = run.stages.findIndex((stage) => stage.id === artifact.stageId);
        if (index < 0)
          return false;
        return firstReviewIndex < 0 || index < firstReviewIndex;
      });
      let selected = [...candidates];
      for (;; ) {
        const ids = new Set(selected.map((artifact) => artifact.id));
        const nextSelected = selected.filter((artifact) => artifact.inputDigests === undefined || Object.keys(artifact.inputDigests).every((key) => ids.has(key)));
        if (nextSelected.length === selected.length)
          break;
        selected = nextSelected;
      }
      reusedArtifacts = selected.map((artifact) => ({
        ...artifact,
        runId: run.id,
        epoch: nextEpoch,
        ...artifact.epoch === undefined ? {} : { reusedFromEpoch: artifact.epoch }
      }));
      if (reusedArtifacts.length > 0) {
        const reusedIds = new Set(reusedArtifacts.map((artifact) => artifact.id));
        const artifactDecisions = {};
        for (const [id, decision] of Object.entries(impact.artifacts)) {
          artifactDecisions[id] = reusedIds.has(id) ? { decision: "reuse", reason: "history_reuse" } : decision;
        }
        for (const artifact of reusedArtifacts) {
          artifactDecisions[artifact.id] = { decision: "reuse", reason: "history_reuse" };
        }
        appliedImpact = {
          ...impact,
          artifacts: artifactDecisions,
          reuseIds: reusedArtifacts.map((artifact) => artifact.id),
          invalidatedIds: impact.invalidatedIds.filter((id) => !reusedIds.has(id)),
          replayRequiredIds: impact.replayRequiredIds.filter((id) => !reusedIds.has(id))
        };
      }
    }
    const revisionRecord = {
      revision: nextRevision,
      epoch: nextEpoch,
      previousRevision,
      previousEpoch,
      goal,
      target: nextTarget,
      allowedPaths: [...nextAllowedPaths],
      requestedPaths: [...nextRequestedPaths],
      risk: nextRisk,
      reason: input.reason ?? "user_revision",
      decision: appliedImpact,
      archivedSnapshot: { ...oldSnapshot, target: run.target },
      archivedArtifacts: [...run.artifacts],
      residualPaths: previousChangedPaths,
      recordedAt: Date.now()
    };
    run.target = nextTarget;
    run.allowedPaths = [...nextAllowedPaths];
    run.requestedPaths = [...nextRequestedPaths];
    run.goal = goal;
    run.epoch = nextEpoch;
    run.revision = nextRevision;
    run.goalRevision = nextRevision;
    if (run.goalSnapshot !== undefined) {
      run.goalSnapshot = {
        ...run.goalSnapshot,
        goal,
        target: nextTarget,
        requestedPaths: [...nextRequestedPaths],
        risk: nextRisk,
        revision: nextRevision,
        scope: { root: run.originRoot, allowedPaths: [...nextAllowedPaths] }
      };
    }
    run.revisions = [...run.revisions ?? [], revisionRecord];
    run.artifacts = reusedArtifacts;
    run.checkRecords = [];
    run.reviews = [];
    run.rejectedReviewAttempts = [];
    run.approvals = [];
    run.taskBindings = [];
    run.taskReceipts = [];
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
    let cursorStage = first;
    if (reusedArtifacts.length > 0) {
      const maxReusedIndex = Math.max(...reusedArtifacts.map((artifact) => run.stages.findIndex((stage) => stage.id === artifact.stageId)));
      const reusedIds = new Set(reusedArtifacts.map((artifact) => artifact.id));
      let cursorIndex = maxReusedIndex + 1;
      for (let index = 0;index <= maxReusedIndex; index += 1) {
        const candidate = run.stages[index];
        if (candidate?.kind === "approval" && reusedIds.has(candidate.target)) {
          cursorIndex = index;
          break;
        }
      }
      const nextStage = run.stages[cursorIndex];
      if (nextStage !== undefined)
        cursorStage = nextStage;
    }
    run.cursor = { stageId: cursorStage.id, step: "enter", round: 0, taskIndex: 0 };
    run.base = this.captureRunBaseline(run);
    run.updatedAt = Date.now();
    this.persist(run, {
      type: "GOAL_REVISED",
      runId: run.id,
      goal: run.goal,
      revision: nextRevision,
      epoch: nextEpoch,
      reason: input.reason ?? "user_revision",
      risk: run.risk,
      variant: run.variant,
      strategy: run.strategy,
      previousRisk,
      riskUpgraded,
      requiresG0: appliedImpact.requiresG0,
      decision: appliedImpact,
      requestedPaths: nextRequestedPaths,
      residualPaths: previousChangedPaths
    });
    return this.advance(run);
  }
  async approve(run, stageId, expectedChallengeId) {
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
    const boundary = this.codeBoundaryViolation(run);
    if (boundary !== undefined)
      return this.block(run, boundary);
    const artifact = this.findArtifact(run, stage.target);
    if (artifact === undefined)
      return { run, action: "blocked", reason: `APPROVAL_TARGET_MISSING:${stage.target}` };
    const digest = contentDigest2(artifact.content);
    if (digest !== artifact.digest)
      return this.block(run, `APPROVAL_ARTIFACT_DRIFT:${stage.target}`);
    let challenge = run.approvalChallenge;
    if (challenge === undefined && run.stateVersion === undefined) {
      challenge = { challengeId: randomUUID2(), stageId, target: stage.target, digest, epoch: this.runEpoch(run), createdAt: Date.now() };
      run.approvalChallenge = challenge;
    }
    if (challenge === undefined || challenge.stageId !== stageId || challenge.target !== stage.target || challenge.epoch !== this.runEpoch(run) || challenge.digest !== digest) {
      return this.block(run, `APPROVAL_CHALLENGE_MISMATCH:${stage.target}`);
    }
    if (expectedChallengeId === undefined) {
      return this.block(run, `APPROVAL_CHALLENGE_REQUIRED:${stage.target}:${challenge.challengeId}`);
    }
    if (expectedChallengeId !== challenge.challengeId) {
      return this.block(run, `APPROVAL_CHALLENGE_MISMATCH:${stage.target}`);
    }
    delete run.approvalChallenge;
    run.approvals.push({ stageId, target: stage.target, digest, approvedAt: Date.now(), epoch: this.runEpoch(run) });
    this.persist(run, { type: "APPROVED", runId: run.id, stageId, target: stage.target, digest, epoch: this.runEpoch(run) });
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
    const boundary = this.codeBoundaryViolation(run);
    if (boundary !== undefined)
      return this.block(run, boundary);
    delete run.approvalChallenge;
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
      digests[check.id] = contentDigest2(check);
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
      const full = path10.join(run.root, file);
      digests[file] = existsSync8(full) ? contentDigest2(readFileSync9(full, "utf8")) : "MISSING";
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
      const full = path10.join(run.root, file);
      digests[file] = existsSync8(full) ? contentDigest2(readFileSync9(full, "utf8")) : "MISSING";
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
      if (contentDigest2(record.inputDigests) !== contentDigest2(this.checkInputDigests(run, check)))
        return `REGRESSION_INPUT_CHANGED:${record.checkId}`;
    }
    return;
  }
  manifestDigest() {
    return contentDigest2(readCheckDefinitions(this.agentDir));
  }
  taskInputsChanged(binding, current) {
    const keys = new Set([...Object.keys(binding.inputDigests), ...Object.keys(current)]);
    for (const key of keys)
      if (binding.inputDigests[key] !== current[key])
        return true;
    return false;
  }
  recordTaskBinding(run, stageId, task, agentResult, role) {
    const fallbackReceipt = agentResult?.attempt === undefined ? [...run.taskReceipts ?? []].reverse().find((entry) => entry.taskId === task.id && entry.phase === "green" && (role === undefined || entry.role === role)) : undefined;
    const attempt = agentResult?.attempt ?? fallbackReceipt?.attempt;
    const agentDigest = agentResult?.agentDigest ?? fallbackReceipt?.agentDigest;
    const binding = {
      taskId: task.id,
      stageId,
      checkDigests: this.taskCheckDigests(run, task),
      inputDigests: this.taskInputDigests(run, task),
      manifestDigest: this.manifestDigest(),
      ...role === undefined ? {} : { role },
      ...attempt === undefined ? {} : { attempt },
      ...agentDigest === undefined ? {} : { agentDigest },
      epoch: this.runEpoch(run)
    };
    run.taskBindings = [...run.taskBindings.filter((entry) => entry.taskId !== task.id), binding];
    this.persist(run, { type: "TASK_BINDING", runId: run.id, taskId: task.id, checkDigests: binding.checkDigests, inputDigests: binding.inputDigests, manifestDigest: binding.manifestDigest, ...binding.role === undefined ? {} : { role: binding.role }, ...binding.attempt === undefined ? {} : { attempt: binding.attempt }, ...binding.agentDigest === undefined ? {} : { agentDigest: binding.agentDigest }, epoch: binding.epoch });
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
      if (binding.manifestDigest !== currentManifest || contentDigest2(this.taskCheckDigests(run, task)) !== contentDigest2(binding.checkDigests))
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
      let greenAgentResult;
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
          const redStartedAt = Date.now();
          const operationId = randomUUID2();
          try {
            await this.withEffect(run, { kind: "agent", stageId: stage.id, taskId: task.id, operationId }, (gate) => this.invokeAgent({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] write failing test and report red: ${task.brief}`, output: { id: `task-${task.id}`, type: "report" }, inputs: [], access: "write", operationId, authorizeOperation: gate }), (result) => {
              this.recordTaskReceipt(run, stage.id, stage.agent, result, redStartedAt, task.id, "red");
              run.taskPhase = "red-check";
              this.persist(run, { type: "TASK_PHASE", runId: run.id, phase: "red-check", taskIndex });
            });
          } catch (error) {
            const fatal = this.fatalAgentReason(error);
            if (fatal !== undefined)
              return this.block(run, fatal);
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
        const greenStartedAt = Date.now();
        const operationId = randomUUID2();
        try {
          await this.withEffect(run, { kind: "agent", stageId: stage.id, taskId: task.id, operationId }, (gate) => this.invokeAgent({ run, stageId: stage.id, agent: stage.agent, task: `[${task.id}] implement green: ${task.brief}`, output: { id: `task-${task.id}`, type: "report" }, inputs: [], access: "write", operationId, authorizeOperation: gate }), (result) => {
            greenAgentResult = result;
            this.recordTaskReceipt(run, stage.id, stage.agent, result, greenStartedAt, task.id, "green");
            run.taskPhase = "green-check";
            this.persist(run, { type: "TASK_PHASE", runId: run.id, phase: "green-check", taskIndex });
          });
        } catch (error) {
          const fatal = this.fatalAgentReason(error);
          if (fatal !== undefined)
            return this.block(run, fatal);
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
        const afterReviewBaseline = this.captureRunBaseline(run);
        const taskReviews = run.reviews.filter((entry) => entry.stageId === stage.id && entry.target === `changeset@${task.id}` && entry.fresh && this.reviewMatchesSnapshot(run, entry, afterReviewBaseline));
        const acceptedReport = (report) => report.verdict === "pass" && report.dimensions.spec === "pass" && report.dimensions.quality === "pass" && !report.findings.some((finding) => finding.severity === "critical" || finding.severity === "high");
        const latestReview = taskReviews.at(-1);
        if (latestReview !== undefined && !acceptedReport(latestReview.report)) {
          return this.repairOrBlock(run, latestReview.report.verdict !== "pass" ? `REVIEW_${latestReview.report.verdict.toUpperCase()}` : "REVIEW_FAILED", "green");
        }
        const requiredPasses = run.risk === "complex" ? 2 : 1;
        let passing = taskReviews.filter((entry) => acceptedReport(entry.report)).length;
        let referenceSnapshot = taskReviews.find((entry) => acceptedReport(entry.report))?.snapshotDigest;
        while (passing < requiredPasses) {
          const review = await this.runReview(run, stage.id, "changeset", stage.reviewer ?? "reviewer", { changeset: true, taskId: task.id });
          if (!review.ok) {
            const reason = review.reason ?? "REVIEW_FAILED";
            return this.isFatalReviewReason(reason) ? this.block(run, reason) : this.repairOrBlock(run, reason, "green");
          }
          const newest = run.reviews.at(-1);
          if (newest !== undefined) {
            if (referenceSnapshot === undefined)
              referenceSnapshot = newest.snapshotDigest;
            else if (newest.snapshotDigest !== referenceSnapshot)
              return this.repairOrBlock(run, "DUAL_PASS_SNAPSHOT_MISMATCH", "green");
          }
          passing += 1;
        }
      }
      this.recordTaskBinding(run, stage.id, task, greenAgentResult, stage.agent);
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
      if (approval.epoch !== undefined && approval.epoch !== this.runEpoch(run))
        return `APPROVAL_EPOCH_STALE:${approval.target}`;
      const artifact = this.findArtifact(run, approval.target);
      if (artifact === undefined)
        return `APPROVAL_TARGET_MISSING:${approval.target}`;
      const actual = contentDigest2(artifact.content);
      if (actual !== artifact.digest || artifact.digest !== approval.digest)
        return `APPROVAL_ARTIFACT_TAMPERED:${approval.target}`;
    }
    return;
  }
  async reconcilePendingLease(run) {
    if (run.pendingLease === undefined)
      return;
    if (run.pendingLease.state !== "cleanup_confirmed") {
      return `RECONCILE_REQUIRED:lease_active:${run.pendingLease.leaseId}:${run.pendingLease.state ?? "unknown"}`;
    }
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
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    if (this.conflictedRuns.has(run))
      return { run, action: "blocked", reason: "RUN_STATE_CONFLICT" };
    run.status = "blocked";
    run.blockReason = reason;
    this.persist(run, { type: "BLOCKED", runId: run.id, reason });
    return { run, action: "blocked", reason };
  }
  finalizeCancel(run, reason) {
    run.status = "cancelled";
    run.cancelReason = reason;
    delete run.inflight;
    const lockPath = path10.join(this.runDir(run.id), "finalize.lock");
    if (existsSync8(lockPath)) {
      try {
        const owner = JSON.parse(readFileSync9(lockPath, "utf8"));
        if (owner.pid === process.pid && owner.runId === run.id)
          unlinkSync2(lockPath);
      } catch {}
    }
    this.persist(run, { type: "CANCELLED", runId: run.id, reason });
    return { run, action: "cancelled", reason };
  }
  recordCancelIntent(run, reason) {
    if (run.cancelIntent !== undefined)
      return;
    run.cancelIntent = { reason, requestedAt: Date.now(), ...run.inflight === undefined ? {} : { operationId: run.inflight.operationId } };
    this.persist(run, { type: "CANCEL_REQUESTED", runId: run.id, reason, ...run.inflight === undefined ? {} : { operationId: run.inflight.operationId } });
  }
  cancel(run, reason = "user_cancelled") {
    if (run.status === "completed" || run.status === "cancelled")
      return { run, action: "cancelled", reason };
    if (run.inflight !== undefined) {
      this.recordCancelIntent(run, reason);
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}`);
    }
    if (run.pendingLease !== undefined) {
      this.recordCancelIntent(run, reason);
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`);
    }
    if (run.workspaceRef !== undefined && run.workspaceClosed === undefined) {
      this.recordCancelIntent(run, reason);
      return this.block(run, `WORKSPACE_RECONCILE_REQUIRED:cancel:${run.workspaceRef.workspaceId}`);
    }
    return this.finalizeCancel(run, reason);
  }
  async cancelWithWorkspace(run, reason = "user_cancelled") {
    if (run.status === "completed" || run.status === "cancelled")
      return { run, action: "cancelled", reason };
    if (run.inflight !== undefined) {
      this.recordCancelIntent(run, reason);
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:inflight:${run.inflight.kind}:${run.inflight.operationId}`);
    }
    if (run.pendingLease !== undefined) {
      this.recordCancelIntent(run, reason);
      return this.block(run, `CANCEL_RECONCILE_REQUIRED:lease:${run.pendingLease.leaseId}`);
    }
    if (run.workspaceRef !== undefined && run.workspaceClosed === undefined) {
      const closed = await this.closeWorkspace(run, "cancel");
      if (!closed.ok) {
        this.recordCancelIntent(run, reason);
        return this.block(run, closed.reason);
      }
    }
    return this.finalizeCancel(run, run.cancelIntent?.reason ?? reason);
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
  recordResponseDelivery(runId, input) {
    const run = this.load(runId);
    if (run === undefined || run.deliveryReceipt?.kind !== "response" && run.deliveryReceipt?.kind !== "report")
      return run;
    if (run.status === "completed" || run.status === "cancelled" || run.status === "blocked" || run.deliveryReceipt.deliveryStatus !== "pending")
      return run;
    const receipt = run.deliveryReceipt;
    const normalizeText = (value) => value.replace(/\r\n/gu, `
`).trim();
    const allowedStopReasons = new Set(["stop", "end_turn", "stop_sequence"]);
    const invalidStopReason = input.stopReason !== undefined && input.stopReason.length > 0 && !allowedStopReasons.has(input.stopReason);
    if (!input.delivered || invalidStopReason) {
      const reason = input.reason ?? (input.stopReason === "aborted" || input.stopReason === "error" ? "DELIVERY_ABORTED" : invalidStopReason ? `DELIVERY_STOP_REASON:${input.stopReason}` : "RESPONSE_DELIVERY_FAILED");
      run.deliveryReceipt = { ...receipt, deliveryStatus: "failed", deliveryReason: reason, readback: false, ...input.messageRef.length === 0 ? {} : { messageRef: input.messageRef }, verifiedAt: Date.now() };
      run.status = "blocked";
      run.blockReason = `RESPONSE_DELIVERY_FAILED:${reason}`;
      delete run.finalize;
      this.persist(run, { type: "RESPONSE_DELIVERY_FAILED", runId: run.id, reason: run.blockReason, receipt: run.deliveryReceipt });
      return run;
    }
    const deliveredText = normalizeText(input.text);
    const finalCopy = this.documentFinalCopy(run);
    const reportArtifact = receipt.kind === "report" ? [...run.artifacts].reverse().find((entry) => entry.type === "report" || entry.type === "document") ?? [...run.artifacts].reverse().find((entry) => entry.type !== "review" && entry.type !== "findings") : undefined;
    const deliveryBody = finalCopy !== undefined ? extractDocumentBody(finalCopy.content) : reportArtifact === undefined ? undefined : extractDocumentBody(reportArtifact.content);
    const expectedBody = deliveryBody === undefined ? undefined : normalizeText(deliveryBody);
    if (deliveredText.length === 0 || expectedBody !== undefined && expectedBody.length > 0 && deliveredText !== expectedBody) {
      run.deliveryReceipt = { ...receipt, deliveryStatus: "failed", deliveryReason: "RESPONSE_CONTENT_MISMATCH", readback: false, messageRef: input.messageRef, verifiedAt: Date.now() };
      run.status = "blocked";
      run.blockReason = "RESPONSE_DELIVERY_FAILED:RESPONSE_CONTENT_MISMATCH";
      delete run.finalize;
      this.persist(run, { type: "RESPONSE_DELIVERY_FAILED", runId: run.id, reason: run.blockReason, receipt: run.deliveryReceipt });
      return run;
    }
    const finalize = run.finalize;
    const completedAt = Date.now();
    if (finalize !== undefined && (run.delivery === "document" || run.delivery === "report") && run.target === "response") {
      const after = this.captureRunBaseline(run);
      const changedPaths = diffWorkspaceBaseline(run.base, after).filter((entry) => !this.reportPaths(run).includes(entry));
      if (after.digest !== finalize.snapshotDigest || changedPaths.length > 0) {
        const reason = changedPaths.length > 0 ? `RESPONSE_TARGET_FILE_WRITE:${changedPaths.join(",")}` : "FINALIZE_RECONCILE_REQUIRED:snapshot_drift";
        run.deliveryReceipt = { ...receipt, deliveryStatus: "failed", deliveryReason: reason, readback: false, messageRef: input.messageRef, verifiedAt: completedAt };
        delete run.finalize;
        this.persist(run, { type: "RESPONSE_DELIVERY_FAILED", runId: run.id, reason, receipt: run.deliveryReceipt });
        this.block(run, reason);
        return run;
      }
    }
    run.deliveryReceipt = {
      ...receipt,
      messageRef: input.messageRef,
      contentDigest: sha256Text(deliveredText),
      deliveryStatus: "delivered",
      readback: true,
      verifiedAt: completedAt
    };
    run.status = "completed";
    delete run.blockReason;
    run.terminal = {
      snapshotDigest: finalize?.snapshotDigest ?? this.captureRunBaseline(run).digest,
      changedPaths: finalize?.changedPaths ?? run.terminal?.changedPaths ?? [],
      completedAt
    };
    delete run.finalize;
    this.persist(run, {
      type: "FINALIZE_RECEIPT",
      runId: run.id,
      snapshotDigest: run.terminal.snapshotDigest,
      changedPaths: run.terminal.changedPaths,
      deliveryReceipt: run.deliveryReceipt,
      ...run.workspaceClosed === undefined ? {} : { workspaceClosed: run.workspaceClosed }
    });
    return run;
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
    const legacyProblem = legacyRunProblem(run);
    if (legacyProblem !== undefined) {
      if (!isRecord2(run) || typeof run.id !== "string") {
        return { run, action: "blocked", reason: legacyProblem };
      }
      const legacyRun = run;
      if (legacyRun.status === "completed" || legacyRun.status === "cancelled") {
        return { run: legacyRun, action: legacyRun.status === "completed" ? "completed" : "cancelled", ...legacyRun.cancelReason === undefined ? {} : { reason: legacyRun.cancelReason } };
      }
      return this.block(legacyRun, legacyProblem);
    }
    if (run.status === "completed" || run.status === "cancelled") {
      if (run.pendingLease !== undefined) {
        if (run.pendingLease.state !== "cleanup_confirmed")
          return { run, action: "blocked", reason: `RECONCILE_REQUIRED:lease_active:${run.pendingLease.leaseId}:${run.pendingLease.state ?? "unknown"}` };
        const terminalLeaseError = await this.reconcilePendingLease(run);
        if (terminalLeaseError !== undefined)
          return { run, action: "blocked", reason: terminalLeaseError };
      }
      return { run, action: run.status === "completed" ? "completed" : "cancelled", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    }
    if (run.inflight !== undefined) {
      const inflight = run.inflight;
      if (this.operationLookup !== undefined) {
        try {
          let targets;
          if (inflight.kind === "fanout") {
            let children = inflight.childOperations;
            if (children === undefined || children.length === 0) {
              const stage = run.stages.find((entry) => entry.id === inflight.stageId);
              if (stage?.kind === "fanout") {
                const parent = inflight.operationId;
                children = [
                  ...stage.agents.map((_, index) => ({ operationId: `${parent}:member:${index}`, kind: "fanout-member", taskIndex: index })),
                  { operationId: `${parent}:verifier`, kind: "fanout-verifier" }
                ];
              }
            }
            if (children === undefined || children.length === 0)
              return this.block(run, `RECONCILE_REQUIRED:fanout:${inflight.operationId}:missing_child_operations`);
            targets = children.map((entry) => ({ operationId: entry.operationId, kind: entry.kind }));
          } else {
            targets = [{ operationId: inflight.operationId, kind: inflight.kind }];
          }
          const states = [];
          let recoveredAgentResult;
          let allConverged = true;
          for (const target of targets) {
            const status = await this.operationLookup.getByOperation(target.operationId, run.sessionId);
            const state = status.state ?? "unknown";
            if (state === "proven_absent") {
              states.push({ ...target, state });
              allConverged = false;
              continue;
            }
            if (state !== "found") {
              states.push({ ...target, state });
              allConverged = false;
              continue;
            }
            const members = status.receipt?.members ?? [];
            if (members.length === 0) {
              states.push({ ...target, state: "found" });
              allConverged = false;
              continue;
            }
            let targetConverged = true;
            for (const [memberIndex, member] of members.entries()) {
              const ref = member.ref;
              if (this.operationLookup.cancel !== undefined && run.cancelIntent !== undefined) {
                await this.operationLookup.cancel(ref, `${run.id}:cancel:${target.operationId}:${memberIndex}`);
              }
              if (this.operationLookup.wait === undefined || this.operationLookup.confirmCleanup === undefined) {
                targetConverged = false;
                continue;
              }
              const finalResult = await this.operationLookup.wait(ref);
              const finalState = typeof finalResult.state === "string" ? finalResult.state : "unknown";
              if (target.kind === "agent" && finalState === "succeeded")
                recoveredAgentResult = { ref, result: finalResult };
              if (!RUNTIME_TERMINAL_STATES.has(finalState)) {
                targetConverged = false;
                continue;
              }
              const cleanupResult = await this.operationLookup.confirmCleanup(ref);
              const cleanup = typeof cleanupResult.cleanup === "string" ? cleanupResult.cleanup : "unknown";
              if (cleanup !== "confirmed") {
                targetConverged = false;
              }
            }
            states.push({ ...target, state: targetConverged ? "terminal_cleaned" : "found" });
            if (!targetConverged)
              allConverged = false;
          }
          for (const entry of states) {
            this.persist(run, { type: "OPERATION_RECONCILED", runId: run.id, operationId: entry.operationId, kind: entry.kind, state: entry.state, ownerRef: run.sessionId });
          }
          if (!allConverged) {
            const active = states.find((entry) => entry.state !== "proven_absent");
            if (active !== undefined && active.state !== "terminal_cleaned") {
              return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${active.operationId}:${active.state}`);
            }
            return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${inflight.operationId}:absent_unconfirmed`);
          }
          if (run.cancelIntent === undefined && inflight.kind === "agent" && recoveredAgentResult !== undefined) {
            const stage = run.stages.find((entry) => entry.id === inflight.stageId);
            if (stage === undefined || stage.kind !== "agent" && stage.kind !== "task-loop")
              return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:stage_mismatch`);
            if (stage.kind === "agent" && stage.agent === "main")
              return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:stage_mismatch`);
            const agentRole = stage.kind === "agent" ? stage.agent : stage.agent;
            const raw = recoveredAgentResult.result;
            let content = raw.structured;
            if (content === undefined && typeof raw.output === "string")
              content = parseRecoveredJson(raw.output);
            if (content === undefined)
              return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:terminal_result_missing`);
            if (typeof raw.agentId === "string" && raw.agentId !== agentRole)
              return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:role_mismatch`);
            const expectedDigest = run.roleDigests?.[agentRole];
            if (expectedDigest !== undefined && typeof raw.agentDigest === "string" && raw.agentDigest !== expectedDigest)
              return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:digest_mismatch`);
            const recoveredResult = {
              content,
              attempt: recoveredAgentResult.ref,
              role: agentRole,
              state: "succeeded",
              ...typeof raw.agentDigest === "string" ? { agentDigest: raw.agentDigest } : {}
            };
            try {
              delete run.inflight;
              delete run.blockReason;
              run.status = "running";
              const recoveredAttemptKey = recoveredResult.attempt === undefined ? undefined : typeof recoveredResult.attempt === "string" ? recoveredResult.attempt : `${recoveredResult.attempt.runId}:${recoveredResult.attempt.attemptId}`;
              const alreadyReceipted = (run.taskReceipts ?? []).some((receipt) => {
                const key = receipt.attempt === undefined ? undefined : typeof receipt.attempt === "string" ? receipt.attempt : `${receipt.attempt.runId}:${receipt.attempt.attemptId}`;
                return key !== undefined && key === recoveredAttemptKey && receipt.stageId === stage.id;
              });
              if (stage.kind === "task-loop") {
                const phase = run.taskPhase === "green-agent" ? "green" : run.taskPhase === "red-agent" || run.taskPhase === undefined ? "red" : undefined;
                if (phase === undefined) {
                  this.persist(run, { type: "OPERATION_RECONCILED", runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: "terminal_result_already_advanced", ownerRef: run.sessionId });
                  return this.advance(run);
                }
                const taskId = inflight.taskId;
                if (taskId === undefined) {
                  run.inflight = inflight;
                  return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:task_identity_missing`);
                }
                if (!alreadyReceipted) {
                  this.recordTaskReceipt(run, stage.id, agentRole, recoveredResult, inflight.startedAt, taskId, phase);
                }
                const nextPhase = phase === "red" ? "red-check" : "green-check";
                run.taskPhase = nextPhase;
                this.persist(run, { type: "OPERATION_RECONCILED", runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: "terminal_result_applied", ownerRef: run.sessionId });
                this.persist(run, { type: "TASK_PHASE", runId: run.id, phase: nextPhase, taskIndex: run.cursor.taskIndex });
                return this.advance(run);
              }
              const artifactRecorded = run.artifacts?.some((entry) => entry.stageId === stage.id && entry.id === stage.output.id) === true;
              if (run.cursor.stageId !== inflight.stageId || artifactRecorded) {
                this.persist(run, { type: "OPERATION_RECONCILED", runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: "terminal_result_already_advanced", ownerRef: run.sessionId });
                return this.advance(run);
              }
              if (!alreadyReceipted) {
                this.recordTaskReceipt(run, stage.id, stage.agent, recoveredResult, inflight.startedAt);
              }
              this.storeArtifact(run, stage.id, stage.output, recoveredResult.content);
              this.nextStage(run);
              this.persist(run, { type: "OPERATION_RECONCILED", runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: "terminal_result_applied", ownerRef: run.sessionId });
              this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
              return this.advance(run);
            } catch (error) {
              return this.block(run, `RECONCILE_REQUIRED:agent:${inflight.operationId}:result_invalid:${error instanceof Error ? error.message : String(error)}`);
            }
          }
          delete run.inflight;
          this.persist(run, { type: "OPERATION_RECONCILED", runId: run.id, operationId: inflight.operationId, kind: inflight.kind, state: "terminal_cleaned", ownerRef: run.sessionId });
          if (run.cancelIntent === undefined) {
            delete run.blockReason;
            this.persist(run, { type: "RECOVERED", runId: run.id, cursor: run.cursor, status: run.status });
            return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${inflight.operationId}:result_not_applied`);
          }
        } catch (error) {
          return this.block(run, `RECONCILE_REQUIRED:${inflight.kind}:${inflight.operationId}:lookup_failed:${error instanceof Error ? error.message : String(error)}`);
        }
      } else {
        return this.block(run, `RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
      }
    }
    if (run.pendingLease !== undefined) {
      const leaseError = await this.reconcilePendingLease(run);
      if (leaseError !== undefined)
        return this.block(run, leaseError);
    }
    if (run.cancelIntent !== undefined)
      return this.cancelWithWorkspace(run, run.cancelIntent.reason);
    if (run.status === "blocked" && run.finalize === undefined)
      return { run, action: "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    if (run.status === "running" || run.status === "repairing") {
      if (run.cursor.step === "review" || run.cursor.step === "integration")
        return this.block(run, `RECONCILE_REQUIRED:phase_${run.cursor.step}`);
    }
    if (run.status === "finalizing" || run.status === "blocked" && run.finalize !== undefined) {
      if (run.finalize === undefined)
        return this.block(run, "FINALIZE_RECONCILE_REQUIRED:missing_intent");
      const after = this.captureRunBaseline(run);
      if (after.digest !== run.finalize.snapshotDigest)
        return this.block(run, "FINALIZE_RECONCILE_REQUIRED:snapshot_drift");
      const lockPath = path10.join(dir, "finalize.lock");
      if (existsSync8(lockPath)) {
        let stale = false;
        try {
          const owner = JSON.parse(readFileSync9(lockPath, "utf8"));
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
      if (this.pendingResponseDelivery(run)) {
        run.status = "finalizing";
        delete run.blockReason;
        this.persist(run, { type: "RESPONSE_DELIVERY_PENDING", runId: run.id, receipt: run.deliveryReceipt });
        return { run, action: "awaiting-delivery", prompt: "awaiting visible assistant response delivery" };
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
  pendingResponseDelivery(run) {
    if (run.target !== "response")
      return false;
    const receipt = run.deliveryReceipt;
    if (receipt?.deliveryStatus !== "pending")
      return false;
    return run.delivery === "document" && receipt.kind === "response" || run.delivery === "report" && receipt.kind === "report";
  }
  codeBoundaryViolation(run) {
    if (run.delivery !== "code")
      return;
    const after = this.captureRunBaseline(run);
    const changedPaths = [...this.changedPathsFrom(run, after)];
    if (run.root !== run.originRoot) {
      const originBefore = run.originBase ?? run.base;
      const originAfter = captureGitBaseline(run.originRoot, {
        includeEntries: true,
        entryPaths: [...run.allowedPaths, ...run.requestedPaths ?? []],
        excludePaths: this.reportPaths(run)
      });
      const reportFiles = this.reportPaths(run);
      const originChanges = (originBefore.entries !== undefined && originAfter.entries !== undefined ? diffWorkspaceBaseline(originBefore, originAfter) : originAfter.changedPaths.filter((entry) => !originBefore.changedPaths.includes(entry))).filter((entry) => !reportFiles.includes(entry));
      if (originChanges.length > 0) {
        const originIndex = this.stageIndex(run, run.cursor.stageId);
        const taskLoopIndex = run.stages.findIndex((entry) => entry.kind === "task-loop");
        if (originIndex >= 0 && taskLoopIndex >= 0 && originIndex < taskLoopIndex)
          return `PREMATURE_CODE_CHANGE:${originChanges.join(",")}`;
        return `ORIGIN_ROOT_MODIFIED:${originChanges.join(",")}`;
      }
    }
    if (changedPaths.length === 0)
      return;
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok)
      return `SCOPE_VIOLATION:${scope.outOfScope.join(",")}`;
    const implementIndex = run.stages.findIndex((entry) => entry.kind === "task-loop");
    if (implementIndex < 0)
      return;
    const testPaths = new Set(Object.values(run.checks).filter((check) => check.phase === "red-green").flatMap((check) => [...check.dispatchInputs, ...check.regression?.testInputs ?? []]));
    const testDirs = [...new Set([...testPaths].map((entry) => entry.includes("/") ? `${entry.slice(0, entry.lastIndexOf("/"))}/` : "").filter(Boolean))];
    const nonTestChanges = changedPaths.filter((entry) => !testPaths.has(entry) && !testDirs.some((dir) => entry.startsWith(dir)));
    const currentIndex = this.stageIndex(run, run.cursor.stageId);
    if (currentIndex < implementIndex)
      return nonTestChanges.length > 0 ? `PREMATURE_CODE_CHANGE:${nonTestChanges.join(",")}` : undefined;
    const current = this.currentStage(run);
    if (current.kind !== "task-loop")
      return;
    const epoch = this.runEpoch(run);
    const redPassed = run.checkRecords.some((record) => record.phase === "red" && record.passed && record.stageId === current.id && (record.epoch === undefined || record.epoch === epoch));
    if (redPassed)
      return;
    if (run.cursor.step === "green")
      return `TDD_RED_MISSING:${current.id}`;
    if (run.cursor.step === "enter")
      return nonTestChanges.length > 0 ? `PREMATURE_CODE_CHANGE:${nonTestChanges.join(",")}` : undefined;
    if (nonTestChanges.length > 0)
      return `PREMATURE_CODE_CHANGE:${nonTestChanges.join(",")}`;
    return;
  }
  documentBoundaryViolation(run) {
    if (run.delivery !== "document")
      return;
    const after = this.captureRunBaseline(run);
    const changedPaths = diffWorkspaceBaseline(run.base, after).filter((entry) => !this.reportPaths(run).includes(entry));
    const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
    if (!scope.ok)
      return `SCOPE_VIOLATION:${scope.outOfScope.join(",")}`;
    if (run.target !== "project-file")
      return;
    const taskLoop = run.stages.find((entry) => entry.kind === "task-loop");
    if (taskLoop === undefined)
      return;
    const current = this.currentStage(run);
    if (this.stageIndex(run, current.id) > this.stageIndex(run, taskLoop.id))
      return;
    const requested = run.requestedPaths ?? [];
    const premature = requested.map((candidate) => normalizeProjectPath(run.root, candidate) ?? candidate).filter((candidate) => changedPaths.includes(candidate));
    if (premature.length > 0)
      return `PREMATURE_DELIVERY_WRITE:${premature.join(",")}`;
    return;
  }
  async advance(run) {
    if (run.status === "completed")
      return { run, action: "completed" };
    if (run.status === "cancelled")
      return { run, action: "cancelled", ...run.cancelReason === undefined ? {} : { reason: run.cancelReason } };
    if (run.status === "blocked")
      return { run, action: "blocked", ...run.blockReason === undefined ? {} : { reason: run.blockReason } };
    if (run.inflight !== undefined)
      return this.block(run, `RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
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
      if (run.cursor.step === "enter" && run.delivery === "document") {
        const violation = this.documentBoundaryViolation(run);
        if (violation !== undefined)
          return this.block(run, violation);
      }
      if (run.cursor.step === "enter" && run.delivery === "code") {
        const violation = this.codeBoundaryViolation(run);
        if (violation !== undefined)
          return this.block(run, violation);
      }
      if (stage.kind === "task-loop" && run.delivery !== "document" && stage.strategy === "serial-sdd" && (run.cursor.step === "red" || run.cursor.step === "green")) {
        return this.serialTaskLoop(run, stage);
      }
      if (run.cursor.step === "enter") {
        if (stage.kind === "agent") {
          const existing = this.findArtifact(run, stage.output.id);
          if (existing !== undefined) {
            this.persist(run, { type: "REUSED_ARTIFACT", runId: run.id, stageId: stage.id, artifactId: existing.id, epoch: this.runEpoch(run) });
            this.nextStage(run);
            this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
            continue;
          }
          if (stage.agent === "main") {
            const inputs2 = (stage.inputs ?? []).map((id) => ({ id, content: this.findArtifact(run, id)?.content }));
            return { run, action: "awaiting-submit", prompt: inputs2.length === 0 ? stage.task : `${stage.task}
INPUTS:${JSON.stringify(inputs2)}` };
          }
          if (this.agentPort === undefined)
            return this.block(run, "AGENT_PORT_UNAVAILABLE");
          const inputs = (stage.inputs ?? []).map((id) => this.findArtifact(run, id)?.content).filter((value) => value !== undefined);
          let blockReason;
          const agentStartedAt = Date.now();
          const operationId = randomUUID2();
          try {
            await this.withEffect(run, { kind: "agent", stageId: stage.id, operationId }, (gate) => this.invokeAgent({ run, stageId: stage.id, agent: stage.agent, task: stage.task, output: stage.output, inputs, access: "read", operationId, authorizeOperation: gate }), (result) => {
              this.recordTaskReceipt(run, stage.id, stage.agent, result, agentStartedAt);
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
            const fatal = this.fatalAgentReason(error);
            if (fatal !== undefined)
              return this.block(run, fatal);
            return this.repairOrBlock(run, `AGENT_ERROR:${error instanceof Error ? error.message : String(error)}`);
          }
          continue;
        }
        if (stage.kind === "approval") {
          run.cursor = { ...run.cursor, step: "await-approval" };
          const targetArtifact = this.findArtifact(run, stage.target);
          if (targetArtifact !== undefined)
            run.approvalChallenge = { challengeId: randomUUID2(), stageId: stage.id, target: stage.target, digest: targetArtifact.digest, epoch: this.runEpoch(run), createdAt: Date.now() };
          this.persist(run, { type: "AWAIT_APPROVAL", runId: run.id, stageId: stage.id, target: stage.target, ...run.approvalChallenge === undefined ? {} : { challengeDigest: run.approvalChallenge.digest, challengeId: run.approvalChallenge.challengeId } });
          return { run, action: "awaiting-approval", prompt: `approval required for ${stage.target}` };
        }
        if (stage.kind === "fanout") {
          let fanoutResult = { ok: false, reason: "FANOUT_NOT_COMPLETED" };
          try {
            const fanoutOperationId = randomUUID2();
            const childOperations = [
              ...stage.agents.map((_, index) => ({ operationId: derivedOperationUuid(fanoutOperationId, `member:${index}`), kind: "fanout-member", taskIndex: index })),
              { operationId: derivedOperationUuid(fanoutOperationId, "verifier"), kind: "fanout-verifier" }
            ];
            const memberOperationIds = childOperations.filter((entry) => entry.kind === "fanout-member").map((entry) => entry.operationId);
            const verifierOperationId = childOperations.find((entry) => entry.kind === "fanout-verifier").operationId;
            await this.withEffect(run, { kind: "fanout", stageId: stage.id, operationId: fanoutOperationId, childOperations }, (gate) => this.runFanout(run, stage, memberOperationIds, verifierOperationId, gate), (result) => {
              fanoutResult = { ok: result.ok, ...result.reason === undefined ? {} : { reason: result.reason } };
              if (result.commit !== undefined) {
                const commit = result.commit;
                for (let index = 0;index < commit.memberResults.length; index += 1) {
                  const memberResult = commit.memberResults[index];
                  if (memberResult !== undefined)
                    this.recordTaskReceipt(run, stage.id, stage.agents[index], memberResult, commit.startedAt);
                }
                this.recordTaskReceipt(run, stage.id, stage.verifier, commit.verifier, commit.verifierStartedAt);
                try {
                  this.storeArtifact(run, stage.id, stage.output, commit.artifact);
                } catch (error) {
                  fanoutResult = { ok: false, reason: error instanceof Error ? error.message : String(error) };
                  return;
                }
                if (result.ok) {
                  this.nextStage(run);
                  this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
                }
              }
            });
          } catch (error) {
            return this.block(run, error instanceof Error ? error.message : String(error));
          }
          if (!fanoutResult.ok) {
            const reason = fanoutResult.reason ?? "FANOUT_FAILED";
            return reason.startsWith("AGENT_FATAL:") || reason === "AGENT_PORT_UNAVAILABLE" ? this.block(run, reason) : this.repairOrBlock(run, reason);
          }
          continue;
        }
        if (stage.kind === "task-loop") {
          if (run.delivery === "document") {
            run.cursor = { ...run.cursor, step: "green" };
            this.persist(run, { type: "STEP", runId: run.id, stageId: stage.id, step: "green" });
            return { run, action: "awaiting-submit", prompt: "write the final deliverable to the approved path and submit" };
          }
          if (stage.strategy === "serial-sdd")
            return this.serialTaskLoop(run, stage);
          run.cursor = { ...run.cursor, step: "red" };
          this.persist(run, { type: "STEP", runId: run.id, stageId: stage.id, step: "red" });
          return { run, action: "awaiting-submit", prompt: "write a failing test and submit phase=red" };
        }
        if (stage.kind === "verify") {
          if (run.delivery === "document") {
            const validation = this.validateDocumentStage(run, false);
            if (!validation.ok)
              return this.block(run, validation.reason);
            run.deliveryReceipt = validation.receipt;
            this.persist(run, { type: "DELIVERY_VERIFIED", runId: run.id, receipt: validation.receipt });
            this.nextStage(run);
            this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
            continue;
          }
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
          const result = await this.runReview(run, stage.id, stage.target, stage.agent, { ...stage.inputs === undefined ? {} : { inputs: stage.inputs }, onAccepted: (record) => {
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
          if (!result.ok) {
            const reason = result.reason ?? "REVIEW_FAILED";
            return this.isFatalReviewReason(reason) ? this.block(run, reason) : this.handleReviewFailure(run, stage, stage.target, reason);
          }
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
          const lockPath = path10.join(this.runDir(run.id), "finalize.lock");
          mkdirSync2(this.runDir(run.id), { recursive: true, mode: 448 });
          let lockFd;
          try {
            lockFd = openSync2(lockPath, "wx", 384);
            writeFileSync(lockFd, JSON.stringify({ pid: process.pid, runId: run.id, startedAt: Date.now() }));
          } catch {
            return this.block(run, "FINALIZE_LEASE_BUSY");
          }
          try {
            const isDocument = run.delivery === "document";
            const after = this.captureRunBaseline(run);
            const changedPaths = isDocument ? diffWorkspaceBaseline(run.base, after).filter((entry) => !this.reportPaths(run).includes(entry)) : this.changedPathsFrom(run, after);
            const scope = validateScope({ allowedPaths: run.allowedPaths, changedPaths });
            if (!scope.ok)
              return this.repairOrBlock(run, `SCOPE_VIOLATION:${scope.outOfScope.join(",")}`);
            if (isDocument) {
              if (run.target === "response" && changedPaths.length > 0)
                return this.block(run, `RESPONSE_TARGET_FILE_WRITE:${changedPaths.join(",")}`);
              const previousReceipt = run.deliveryReceipt;
              const validation = this.validateDocumentStage(run, true);
              if (!validation.ok)
                return this.block(run, validation.reason);
              if (previousReceipt !== undefined) {
                const drift = verifyFileDeliveryReceipt(previousReceipt, run.root);
                if (!drift.ok)
                  return this.block(run, drift.reason ?? "DELIVERY_SNAPSHOT_DRIFT");
              }
              this.persist(run, {
                type: "DELIVERY_RECHECKED",
                runId: run.id,
                previousFinalCopyDigest: previousReceipt?.finalCopyDigest ?? null,
                currentFinalCopyDigest: validation.receipt.finalCopyDigest ?? null,
                previousFiles: previousReceipt?.files ?? null,
                currentFiles: validation.receipt.files ?? null,
                formatChanged: JSON.stringify((previousReceipt?.files ?? []).map((file) => [file.path, file.format])) !== JSON.stringify((validation.receipt.files ?? []).map((file) => [file.path, file.format])),
                receipt: validation.receipt
              });
              run.deliveryReceipt = validation.receipt;
              this.persist(run, { type: "DELIVERY_RECEIPT", runId: run.id, receipt: validation.receipt });
            } else if (run.delivery === "report") {
              const reportArtifact = [...run.artifacts].reverse().find((entry) => entry.type === "report" || entry.type === "document") ?? [...run.artifacts].reverse().find((entry) => entry.type !== "review" && entry.type !== "findings");
              if (reportArtifact === undefined)
                return this.block(run, "REPORT_DELIVERY_BODY_MISSING");
              if ((reportArtifact.type === "report" || reportArtifact.type === "document") && extractDocumentBody(reportArtifact.content) === undefined) {
                return this.block(run, "REPORT_DELIVERY_BODY_MISSING");
              }
              const reportReceipt = buildReportDeliveryReceipt({
                runId: run.id,
                epoch: run.epoch ?? 1,
                contentDigest: reportArtifact.digest,
                artifactId: reportArtifact.id
              });
              this.persist(run, {
                type: "DELIVERY_RECHECKED",
                runId: run.id,
                previousFinalCopyDigest: null,
                currentFinalCopyDigest: reportArtifact.digest,
                previousFiles: null,
                currentFiles: null,
                formatChanged: false,
                receipt: reportReceipt
              });
              run.deliveryReceipt = reportReceipt;
              this.persist(run, { type: "DELIVERY_RECEIPT", runId: run.id, receipt: run.deliveryReceipt });
            }
            const hasTaskLoop = run.stages.some((entry) => entry.kind === "task-loop");
            if (!isDocument && hasTaskLoop) {
              const epoch = this.runEpoch(run);
              const currentRecord = (record) => record.epoch === undefined || record.epoch === epoch;
              if (!run.checkRecords.some((record) => currentRecord(record) && record.phase === "red" && record.passed))
                return this.repairOrBlock(run, "RED_CHECK_MISSING");
              if (!run.checkRecords.some((record) => currentRecord(record) && record.phase === "green" && record.passed))
                return this.repairOrBlock(run, "GREEN_CHECK_MISSING");
              if (!run.checkRecords.some((record) => currentRecord(record) && record.phase === "integration" && record.passed))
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
            if (!isDocument) {
              const inputDrift = this.regressionInputDrift(run);
              if (inputDrift !== undefined)
                return this.repairOrBlock(run, inputDrift, "red");
            }
            const requiredAcceptance = this.requiredAcceptance(run);
            if (requiredAcceptance.length > 0) {
              const planArtifact = [...run.artifacts].reverse().find((entry) => entry.type === "plan");
              if (planArtifact !== undefined) {
                const tasks = parsePlanTasks(planArtifact.content, run.delivery !== "document");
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
            const acceptanceResult = this.verifyAcceptanceEvidence(run, after.digest);
            if (!acceptanceResult.ok)
              return this.repairOrBlock(run, acceptanceResult.reason);
            run.acceptanceEvidence = acceptanceResult.records;
            this.persist(run, { type: "ACCEPTANCE_VERIFIED", runId: run.id, acceptanceIds: acceptanceResult.records.map((entry) => entry.acceptanceId), snapshotDigest: after.digest });
            const requirementResult = this.verifyRequirements(run);
            if (!requirementResult.ok)
              return this.repairOrBlock(run, requirementResult.reason);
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
            run.status = "finalizing";
            run.cursor = { ...run.cursor, step: "complete" };
            run.finalize = { snapshotDigest: after.digest, changedPaths, beganAt: Date.now() };
            this.persist(run, { type: "BEGIN_FINALIZE", runId: run.id, snapshotDigest: after.digest });
            const workspaceResult = await this.closeWorkspace(run, "finalize");
            if (!workspaceResult.ok) {
              this.persist(run, { type: "WORKSPACE_CLOSE_UNKNOWN", runId: run.id, reason: workspaceResult.reason });
              return this.block(run, workspaceResult.reason);
            }
            if (this.pendingResponseDelivery(run)) {
              this.persist(run, { type: "RESPONSE_DELIVERY_PENDING", runId: run.id, receipt: run.deliveryReceipt });
              return { run, action: "awaiting-delivery", prompt: "awaiting visible assistant response delivery" };
            }
            run.status = "completed";
            run.terminal = { snapshotDigest: after.digest, changedPaths, completedAt: Date.now() };
            delete run.finalize;
            this.persist(run, { type: "FINALIZE_RECEIPT", runId: run.id, snapshotDigest: after.digest, changedPaths, ...run.deliveryReceipt === undefined ? {} : { deliveryReceipt: run.deliveryReceipt }, ...run.workspaceClosed === undefined ? {} : { workspaceClosed: run.workspaceClosed } });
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
    if (run.inflight !== undefined)
      return this.block(run, `RECONCILE_REQUIRED:${run.inflight.kind}:${run.inflight.operationId}`);
    const submitLeaseError = await this.reconcilePendingLease(run);
    if (submitLeaseError !== undefined)
      return { run, action: "blocked", reason: submitLeaseError };
    if (run.status === "finalizing" && this.pendingResponseDelivery(run)) {
      return { run, action: "awaiting-delivery", prompt: "awaiting visible assistant response delivery" };
    }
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
    if (stage.kind === "task-loop" && (stage.strategy === "inline" || run.delivery === "document")) {
      if (run.delivery === "code") {
        const boundary = this.codeBoundaryViolation(run);
        if (boundary !== undefined)
          return this.block(run, boundary);
      }
      if (run.delivery === "document") {
        this.nextStage(run);
        this.persist(run, { type: "ADVANCE", runId: run.id, stageId: run.cursor.stageId });
        return this.advance(run);
      }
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
        if (!review.ok) {
          const reason = review.reason ?? "REVIEW_FAILED";
          return this.isFatalReviewReason(reason) ? this.block(run, reason) : this.repairOrBlock(run, reason);
        }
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
  async cancel(ref, commandId) {
    const reply = await this.transport.request("cancel", { runId: ref.runId, attemptId: ref.attemptId, commandId });
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "cancel failed");
    return reply.result;
  }
  async confirmCleanup(ref) {
    const reply = await this.transport.request("confirmCleanup", { runId: ref.runId, attemptId: ref.attemptId });
    if (!reply.ok)
      throw new RuntimeContractError(reply.error?.code ?? "UNAVAILABLE", reply.error?.message ?? "confirmCleanup failed");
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

// src/workflow/capabilities.ts
var PLAN_READ_ONLY_TOOLS = new Set([
  "read",
  "grep",
  "find",
  "glob",
  "ls",
  "web_search",
  "workflow",
  "research_read",
  "surf_read",
  "surf_oracle_status",
  "surf_oracle_result",
  "surf_oracle_ask"
]);
function classifyToolCapability(input) {
  if (input.externalDenied !== undefined) {
    return { status: "external-denied", allowed: false, reason: `external policy denied ${input.toolName}: ${input.externalDenied}` };
  }
  if (input.missing === true) {
    return { status: "missing", allowed: false, reason: `tool capability missing: ${input.toolName}` };
  }
  if (input.planMode === true) {
    const allowed = (input.planReadOnlyTools ?? PLAN_READ_ONLY_TOOLS).has(input.toolName);
    return allowed ? { status: "available", allowed: true } : { status: "formal-action-unauthorized", allowed: false, reason: `plan mode blocks tool ${input.toolName} in current workflow state` };
  }
  return { status: "available", allowed: true };
}

// node_modules/get-east-asian-width/lookup-data.js
var ambiguousMinimalCodePoint = 161;
var ambiguousMaximumCodePoint = 1114109;
var ambiguousRanges = [161, 161, 164, 164, 167, 168, 170, 170, 173, 174, 176, 180, 182, 186, 188, 191, 198, 198, 208, 208, 215, 216, 222, 225, 230, 230, 232, 234, 236, 237, 240, 240, 242, 243, 247, 250, 252, 252, 254, 254, 257, 257, 273, 273, 275, 275, 283, 283, 294, 295, 299, 299, 305, 307, 312, 312, 319, 322, 324, 324, 328, 331, 333, 333, 338, 339, 358, 359, 363, 363, 462, 462, 464, 464, 466, 466, 468, 468, 470, 470, 472, 472, 474, 474, 476, 476, 593, 593, 609, 609, 708, 708, 711, 711, 713, 715, 717, 717, 720, 720, 728, 731, 733, 733, 735, 735, 768, 879, 913, 929, 931, 937, 945, 961, 963, 969, 1025, 1025, 1040, 1103, 1105, 1105, 8208, 8208, 8211, 8214, 8216, 8217, 8220, 8221, 8224, 8226, 8228, 8231, 8240, 8240, 8242, 8243, 8245, 8245, 8251, 8251, 8254, 8254, 8308, 8308, 8319, 8319, 8321, 8324, 8364, 8364, 8451, 8451, 8453, 8453, 8457, 8457, 8467, 8467, 8470, 8470, 8481, 8482, 8486, 8486, 8491, 8491, 8531, 8532, 8539, 8542, 8544, 8555, 8560, 8569, 8585, 8585, 8592, 8601, 8632, 8633, 8658, 8658, 8660, 8660, 8679, 8679, 8704, 8704, 8706, 8707, 8711, 8712, 8715, 8715, 8719, 8719, 8721, 8721, 8725, 8725, 8730, 8730, 8733, 8736, 8739, 8739, 8741, 8741, 8743, 8748, 8750, 8750, 8756, 8759, 8764, 8765, 8776, 8776, 8780, 8780, 8786, 8786, 8800, 8801, 8804, 8807, 8810, 8811, 8814, 8815, 8834, 8835, 8838, 8839, 8853, 8853, 8857, 8857, 8869, 8869, 8895, 8895, 8978, 8978, 9312, 9449, 9451, 9547, 9552, 9587, 9600, 9615, 9618, 9621, 9632, 9633, 9635, 9641, 9650, 9651, 9654, 9655, 9660, 9661, 9664, 9665, 9670, 9672, 9675, 9675, 9678, 9681, 9698, 9701, 9711, 9711, 9733, 9734, 9737, 9737, 9742, 9743, 9756, 9756, 9758, 9758, 9792, 9792, 9794, 9794, 9824, 9825, 9827, 9829, 9831, 9834, 9836, 9837, 9839, 9839, 9886, 9887, 9919, 9919, 9926, 9933, 9935, 9939, 9941, 9953, 9955, 9955, 9960, 9961, 9963, 9969, 9972, 9972, 9974, 9977, 9979, 9980, 9982, 9983, 10045, 10045, 10102, 10111, 11094, 11097, 12872, 12879, 57344, 63743, 65024, 65039, 65533, 65533, 127232, 127242, 127248, 127277, 127280, 127337, 127344, 127373, 127375, 127376, 127387, 127404, 917760, 917999, 983040, 1048573, 1048576, 1114109];
var fullwidthMinimalCodePoint = 12288;
var fullwidthMaximumCodePoint = 65510;
var fullwidthRanges = [12288, 12288, 65281, 65376, 65504, 65510];
var wideMinimalCodePoint = 4352;
var wideMaximumCodePoint = 262141;
var wideRanges = [4352, 4447, 8986, 8987, 9001, 9002, 9193, 9196, 9200, 9200, 9203, 9203, 9725, 9726, 9748, 9749, 9776, 9783, 9800, 9811, 9855, 9855, 9866, 9871, 9875, 9875, 9889, 9889, 9898, 9899, 9917, 9918, 9924, 9925, 9934, 9934, 9940, 9940, 9962, 9962, 9970, 9971, 9973, 9973, 9978, 9978, 9981, 9981, 9989, 9989, 9994, 9995, 10024, 10024, 10060, 10060, 10062, 10062, 10067, 10069, 10071, 10071, 10133, 10135, 10160, 10160, 10175, 10175, 11035, 11036, 11088, 11088, 11093, 11093, 11904, 11929, 11931, 12019, 12032, 12245, 12272, 12287, 12289, 12350, 12353, 12438, 12441, 12543, 12549, 12591, 12593, 12686, 12688, 12773, 12783, 12830, 12832, 12871, 12880, 42124, 42128, 42182, 43360, 43388, 44032, 55203, 63744, 64255, 65040, 65049, 65072, 65106, 65108, 65126, 65128, 65131, 94176, 94180, 94192, 94198, 94208, 101589, 101631, 101662, 101760, 101874, 110576, 110579, 110581, 110587, 110589, 110590, 110592, 110882, 110898, 110898, 110928, 110930, 110933, 110933, 110948, 110951, 110960, 111355, 119552, 119638, 119648, 119670, 126980, 126980, 127183, 127183, 127374, 127374, 127377, 127386, 127488, 127490, 127504, 127547, 127552, 127560, 127568, 127569, 127584, 127589, 127744, 127776, 127789, 127797, 127799, 127868, 127870, 127891, 127904, 127946, 127951, 127955, 127968, 127984, 127988, 127988, 127992, 128062, 128064, 128064, 128066, 128252, 128255, 128317, 128331, 128334, 128336, 128359, 128378, 128378, 128405, 128406, 128420, 128420, 128507, 128591, 128640, 128709, 128716, 128716, 128720, 128722, 128725, 128728, 128732, 128735, 128747, 128748, 128756, 128764, 128992, 129003, 129008, 129008, 129292, 129338, 129340, 129349, 129351, 129535, 129648, 129660, 129664, 129674, 129678, 129734, 129736, 129736, 129741, 129756, 129759, 129770, 129775, 129784, 131072, 196605, 196608, 262141];

// node_modules/get-east-asian-width/utilities.js
var isInRange = (ranges, codePoint) => {
  let low = 0;
  let high = Math.floor(ranges.length / 2) - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const i = mid * 2;
    if (codePoint < ranges[i]) {
      high = mid - 1;
    } else if (codePoint > ranges[i + 1]) {
      low = mid + 1;
    } else {
      return true;
    }
  }
  return false;
};

// node_modules/get-east-asian-width/lookup.js
var commonCjkCodePoint = 19968;
var [wideFastPathStart, wideFastPathEnd] = /* @__PURE__ */ findWideFastPathRange(wideRanges);
function findWideFastPathRange(ranges) {
  let fastPathStart = ranges[0];
  let fastPathEnd = ranges[1];
  for (let index = 0;index < ranges.length; index += 2) {
    const start = ranges[index];
    const end = ranges[index + 1];
    if (commonCjkCodePoint >= start && commonCjkCodePoint <= end) {
      return [start, end];
    }
    if (end - start > fastPathEnd - fastPathStart) {
      fastPathStart = start;
      fastPathEnd = end;
    }
  }
  return [fastPathStart, fastPathEnd];
}
var isAmbiguous = (codePoint) => {
  if (codePoint < ambiguousMinimalCodePoint || codePoint > ambiguousMaximumCodePoint) {
    return false;
  }
  return isInRange(ambiguousRanges, codePoint);
};
var isFullWidth = (codePoint) => {
  if (codePoint < fullwidthMinimalCodePoint || codePoint > fullwidthMaximumCodePoint) {
    return false;
  }
  return isInRange(fullwidthRanges, codePoint);
};
var isWide = (codePoint) => {
  if (codePoint >= wideFastPathStart && codePoint <= wideFastPathEnd) {
    return true;
  }
  if (codePoint < wideMinimalCodePoint || codePoint > wideMaximumCodePoint) {
    return false;
  }
  return isInRange(wideRanges, codePoint);
};

// node_modules/get-east-asian-width/index.js
function validate(codePoint) {
  if (!Number.isSafeInteger(codePoint)) {
    throw new TypeError(`Expected a code point, got \`${typeof codePoint}\`.`);
  }
}
function eastAsianWidth(codePoint, { ambiguousAsWide = false } = {}) {
  validate(codePoint);
  if (isFullWidth(codePoint) || isWide(codePoint) || ambiguousAsWide && isAmbiguous(codePoint)) {
    return 2;
  }
  return 1;
}

// node_modules/@jackice/pi-ui/dist/core/pi-tui-compat.js
var graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
var wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
function couldBeEmoji(segment) {
  const cp = segment.codePointAt(0);
  return cp >= 126976 && cp <= 130047 || cp >= 8960 && cp <= 9215 || cp >= 9728 && cp <= 10175 || cp >= 11088 && cp <= 11093 || segment.includes("️") || segment.length > 2;
}
var zeroWidthRegex = /^(?:\p{Default_Ignorable_Code_Point}|\p{Control}|\p{Mark}|\p{Surrogate})+$/v;
var leadingNonPrintingRegex = /^[\p{Default_Ignorable_Code_Point}\p{Control}\p{Format}\p{Mark}\p{Surrogate}]+/v;
var nonPrintingCharRegex = /^(?:\p{Default_Ignorable_Code_Point}|\p{Control}|\p{Format}|\p{Mark}|\p{Surrogate})$/v;
var markCharRegex = /^\p{Mark}$/v;
var terminalSpacingMarkRegex = /^(?:[\p{Spacing_Mark}--[\u1734\u302E\u302F]]|[\u065F\u0F7F\u102B\u102C\u1031\u1033-\u1035\u1038\u103A-\u103E])+$/v;
var rgiEmojiRegex = /^\p{RGI_Emoji}$/v;
var WIDTH_CACHE_SIZE = 512;
var widthCache = new Map;
var cjkBreakRegex = /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Hangul}\p{Script_Extensions=Bopomofo}]/u;
var cjkPunctuationRegex = new RegExp(`(?:(?=\\p{Punctuation})${cjkBreakRegex.source}|[，．：；！？（）［］｛｝“”‘’…—])`, "u");
var autocompleteSeparatorRegex = new RegExp(`(?:\\s|${cjkPunctuationRegex.source})`, "u");
var autocompleteBoundaryRegex = new RegExp(`(?:^|${autocompleteSeparatorRegex.source})`, "u");
function isPrintableAscii(str) {
  for (let i = 0;i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 32 || code > 126) {
      return false;
    }
  }
  return true;
}
function truncateFragmentToWidth(text3, maxWidth) {
  if (maxWidth <= 0 || text3.length === 0) {
    return { text: "", width: 0 };
  }
  if (isPrintableAscii(text3)) {
    const clipped = text3.slice(0, maxWidth);
    return { text: clipped, width: clipped.length };
  }
  const hasAnsi = text3.includes("\x1B");
  const hasTabs = text3.includes("\t");
  if (!hasAnsi && !hasTabs) {
    let result2 = "";
    let width2 = 0;
    for (const { segment } of graphemeSegmenter.segment(text3)) {
      const w = graphemeWidth(segment);
      if (width2 + w > maxWidth) {
        break;
      }
      result2 += segment;
      width2 += w;
    }
    return { text: result2, width: width2 };
  }
  let result = "";
  let width = 0;
  let i = 0;
  let pendingAnsi = "";
  while (i < text3.length) {
    const ansi = extractAnsiCode(text3, i);
    if (ansi) {
      pendingAnsi += ansi.code;
      i += ansi.length;
      continue;
    }
    if (text3[i] === "\t") {
      if (width + 3 > maxWidth) {
        break;
      }
      if (pendingAnsi) {
        result += pendingAnsi;
        pendingAnsi = "";
      }
      result += "\t";
      width += 3;
      i++;
      continue;
    }
    let end = i;
    while (end < text3.length && text3[end] !== "\t") {
      const nextAnsi = extractAnsiCode(text3, end);
      if (nextAnsi) {
        break;
      }
      end++;
    }
    for (const { segment } of graphemeSegmenter.segment(text3.slice(i, end))) {
      const w = graphemeWidth(segment);
      if (width + w > maxWidth) {
        return { text: result, width };
      }
      if (pendingAnsi) {
        result += pendingAnsi;
        pendingAnsi = "";
      }
      result += segment;
      width += w;
    }
    i = end;
  }
  return { text: result, width };
}
function finalizeTruncatedResult(prefix, prefixWidth, ellipsis, ellipsisWidth, maxWidth, pad) {
  const reset = "\x1B[0m";
  const hyperlinkClose = getActiveOsc8Close(prefix);
  const visibleWidth = prefixWidth + ellipsisWidth;
  let result;
  if (ellipsis.length > 0) {
    result = `${prefix}${hyperlinkClose}${reset}${ellipsis}${reset}`;
  } else {
    result = `${prefix}${hyperlinkClose}${reset}`;
  }
  return pad ? result + " ".repeat(Math.max(0, maxWidth - visibleWidth)) : result;
}
function isStandaloneGraphemeUnit(code) {
  if (code >= 32 && code <= 126)
    return true;
  if (code >= 160 && code <= 767)
    return code !== 173;
  if (code >= 8208 && code <= 11263) {
    return !(code >= 8232 && code <= 8238) && !(code >= 8288 && code <= 8303) && !(code >= 8400 && code <= 8447);
  }
  return code >= 12352 && code <= 12438 || code >= 12448 && code <= 12543 || code >= 19968 && code <= 40959 || code >= 65281 && code <= 65376;
}
function isStandaloneGraphemeRun(text3) {
  for (let i = 0;i < text3.length; i++) {
    if (!isStandaloneGraphemeUnit(text3.charCodeAt(i)))
      return false;
  }
  return true;
}
function* segmentGraphemes(text3) {
  const standalone = (index) => index < 0 || index >= text3.length || isStandaloneGraphemeUnit(text3.charCodeAt(index));
  let complexStart = -1;
  for (let i = 0;i < text3.length; i++) {
    if (standalone(i) && standalone(i - 1) && standalone(i + 1)) {
      if (complexStart >= 0) {
        for (const { segment } of graphemeSegmenter.segment(text3.slice(complexStart, i)))
          yield segment;
        complexStart = -1;
      }
      yield text3[i];
    } else if (complexStart < 0) {
      complexStart = i;
    }
  }
  if (complexStart >= 0) {
    for (const { segment } of graphemeSegmenter.segment(text3.slice(complexStart)))
      yield segment;
  }
}
function graphemesOf(text3) {
  return isStandaloneGraphemeRun(text3) ? text3 : segmentGraphemes(text3);
}
var singleUnitWidths = new Map;
function graphemeWidth(segment) {
  if (segment.length !== 1)
    return clusterWidth(segment);
  const code = segment.charCodeAt(0);
  if (code >= 32 && code <= 126)
    return 1;
  if (code === 9)
    return 3;
  let width = singleUnitWidths.get(code);
  if (width === undefined) {
    width = clusterWidth(segment);
    singleUnitWidths.set(code, width);
  }
  return width;
}
function clusterWidth(segment) {
  if (terminalSpacingMarkRegex.test(segment)) {
    return [...segment].length;
  }
  if (zeroWidthRegex.test(segment)) {
    return 0;
  }
  if (couldBeEmoji(segment) && rgiEmojiRegex.test(segment)) {
    return 2;
  }
  const base = segment.replace(leadingNonPrintingRegex, "");
  const cp = base.codePointAt(0);
  if (cp === undefined) {
    return 0;
  }
  if (cp >= 127462 && cp <= 127487) {
    return 2;
  }
  let width = eastAsianWidth(cp);
  let followsMark = false;
  const chars = [...base];
  for (const char of chars.slice(1)) {
    if (terminalSpacingMarkRegex.test(char)) {
      width += 1;
      followsMark = false;
    } else if (markCharRegex.test(char)) {
      followsMark = true;
    } else if (!nonPrintingCharRegex.test(char)) {
      const c = char.codePointAt(0);
      if (followsMark || c >= 65280 && c <= 65519) {
        width += eastAsianWidth(c);
      } else if (c === 3635 || c === 3763) {
        width += 1;
      }
      followsMark = false;
    }
  }
  return width;
}
function visibleWidth(str) {
  if (str.length === 0) {
    return 0;
  }
  const asciiWidth = asciiVisibleWidth(str);
  if (asciiWidth !== -1) {
    return asciiWidth;
  }
  const cached = widthCache.get(str);
  if (cached !== undefined) {
    return cached;
  }
  let clean = str;
  if (str.includes("\t")) {
    clean = clean.replace(/\t/g, "   ");
  }
  let escapeIndex = clean.indexOf("\x1B");
  if (escapeIndex !== -1) {
    let stripped = "";
    let copyFrom = 0;
    while (escapeIndex !== -1) {
      const length = ansiCodeLength(clean, escapeIndex);
      if (length > 0) {
        stripped += clean.slice(copyFrom, escapeIndex);
        escapeIndex += length;
        copyFrom = escapeIndex;
      } else {
        escapeIndex++;
      }
      escapeIndex = clean.indexOf("\x1B", escapeIndex);
    }
    clean = stripped + clean.slice(copyFrom);
  }
  let width = 0;
  for (const { segment } of graphemeSegmenter.segment(clean)) {
    width += graphemeWidth(segment);
  }
  if (widthCache.size >= WIDTH_CACHE_SIZE) {
    const firstKey = widthCache.keys().next().value;
    if (firstKey !== undefined) {
      widthCache.delete(firstKey);
    }
  }
  widthCache.set(str, width);
  return width;
}
function stripTerminalSequences(str) {
  if (!str.includes("\x1B"))
    return str;
  let result = "";
  let i = 0;
  while (i < str.length) {
    const ansi = extractAnsiCode(str, i);
    if (ansi) {
      i += ansi.length;
      continue;
    }
    result += str[i];
    i++;
  }
  return result;
}
var CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]+/g;
function replaceControlCharacters(str) {
  return str.replace(CONTROL_CHARACTERS, " ");
}
function extractAnsiCode(str, pos) {
  const length = ansiCodeLength(str, pos);
  return length > 0 ? { code: str.substring(pos, pos + length), length } : null;
}
function asciiVisibleWidth(str) {
  let width = 0;
  let i = 0;
  while (i < str.length) {
    const code = str.charCodeAt(i);
    if (code >= 32 && code <= 126) {
      width++;
      i++;
    } else if (code === 9) {
      width += 3;
      i++;
    } else if (code === 27) {
      const length = ansiCodeLength(str, i);
      if (length === 0)
        return -1;
      i += length;
    } else {
      return -1;
    }
  }
  return width;
}
function ansiCodeLength(str, pos) {
  if (pos >= str.length || str.charCodeAt(pos) !== 27)
    return 0;
  const next = str[pos + 1];
  if (next === "[") {
    for (let j = pos + 2;j < str.length; j++) {
      const c = str.charCodeAt(j);
      if (c === 109 || c === 71 || c === 75 || c === 72 || c === 74)
        return j + 1 - pos;
    }
    return 0;
  }
  if (next === "]" || next === "_") {
    for (let j = pos + 2;j < str.length; j++) {
      const c = str.charCodeAt(j);
      if (c === 7)
        return j + 1 - pos;
      if (c === 27 && str[j + 1] === "\\")
        return j + 2 - pos;
    }
    return 0;
  }
  return 0;
}
function parseOsc8Hyperlink(ansiCode) {
  if (!ansiCode.startsWith("\x1B]8;")) {
    return;
  }
  const terminator = ansiCode.endsWith("\x07") ? "\x07" : "\x1B\\";
  const body = ansiCode.slice(4, terminator === "\x07" ? -1 : -2);
  const separatorIndex = body.indexOf(";");
  if (separatorIndex === -1) {
    return;
  }
  const params = body.slice(0, separatorIndex);
  const url = body.slice(separatorIndex + 1);
  if (!url) {
    return null;
  }
  return { params, url, terminator };
}
function formatOsc8Hyperlink(hyperlink) {
  return `\x1B]8;${hyperlink.params};${hyperlink.url}${hyperlink.terminator}`;
}
function formatOsc8Close(terminator) {
  return `\x1B]8;;${terminator}`;
}
function getActiveOsc8Close(prefix) {
  if (!prefix.includes("\x1B]8;")) {
    return "";
  }
  let activeHyperlink = null;
  let i = 0;
  while (i < prefix.length) {
    const ansi = extractAnsiCode(prefix, i);
    if (ansi) {
      const hyperlink = parseOsc8Hyperlink(ansi.code);
      if (hyperlink !== undefined) {
        activeHyperlink = hyperlink;
      }
      i += ansi.length;
    } else {
      i++;
    }
  }
  return activeHyperlink ? formatOsc8Close(activeHyperlink.terminator) : "";
}

class AnsiCodeTracker {
  bold = false;
  dim = false;
  italic = false;
  underline = false;
  blink = false;
  inverse = false;
  hidden = false;
  strikethrough = false;
  fgColor = null;
  bgColor = null;
  activeHyperlink = null;
  process(ansiCode) {
    const hyperlink = parseOsc8Hyperlink(ansiCode);
    if (hyperlink !== undefined) {
      this.activeHyperlink = hyperlink;
      return;
    }
    if (!ansiCode.endsWith("m")) {
      return;
    }
    const match = ansiCode.match(/\x1b\[([\d;]*)m/);
    if (!match)
      return;
    const params = match[1];
    if (params === "" || params === "0") {
      this.reset();
      return;
    }
    const parts = params.split(";");
    let i = 0;
    while (i < parts.length) {
      const code = Number.parseInt(parts[i], 10);
      if (code === 38 || code === 48) {
        if (parts[i + 1] === "5" && parts[i + 2] !== undefined) {
          const colorCode = `${parts[i]};${parts[i + 1]};${parts[i + 2]}`;
          if (code === 38) {
            this.fgColor = colorCode;
          } else {
            this.bgColor = colorCode;
          }
          i += 3;
          continue;
        } else if (parts[i + 1] === "2" && parts[i + 4] !== undefined) {
          const colorCode = `${parts[i]};${parts[i + 1]};${parts[i + 2]};${parts[i + 3]};${parts[i + 4]}`;
          if (code === 38) {
            this.fgColor = colorCode;
          } else {
            this.bgColor = colorCode;
          }
          i += 5;
          continue;
        }
      }
      switch (code) {
        case 0:
          this.reset();
          break;
        case 1:
          this.bold = true;
          break;
        case 2:
          this.dim = true;
          break;
        case 3:
          this.italic = true;
          break;
        case 4:
          this.underline = true;
          break;
        case 5:
          this.blink = true;
          break;
        case 7:
          this.inverse = true;
          break;
        case 8:
          this.hidden = true;
          break;
        case 9:
          this.strikethrough = true;
          break;
        case 21:
          this.bold = false;
          break;
        case 22:
          this.bold = false;
          this.dim = false;
          break;
        case 23:
          this.italic = false;
          break;
        case 24:
          this.underline = false;
          break;
        case 25:
          this.blink = false;
          break;
        case 27:
          this.inverse = false;
          break;
        case 28:
          this.hidden = false;
          break;
        case 29:
          this.strikethrough = false;
          break;
        case 39:
          this.fgColor = null;
          break;
        case 49:
          this.bgColor = null;
          break;
        default:
          if (code >= 30 && code <= 37 || code >= 90 && code <= 97) {
            this.fgColor = String(code);
          } else if (code >= 40 && code <= 47 || code >= 100 && code <= 107) {
            this.bgColor = String(code);
          }
          break;
      }
      i++;
    }
  }
  reset() {
    this.bold = false;
    this.dim = false;
    this.italic = false;
    this.underline = false;
    this.blink = false;
    this.inverse = false;
    this.hidden = false;
    this.strikethrough = false;
    this.fgColor = null;
    this.bgColor = null;
  }
  clear() {
    this.reset();
    this.activeHyperlink = null;
  }
  getActiveCodes() {
    const codes = [];
    if (this.bold)
      codes.push("1");
    if (this.dim)
      codes.push("2");
    if (this.italic)
      codes.push("3");
    if (this.underline)
      codes.push("4");
    if (this.blink)
      codes.push("5");
    if (this.inverse)
      codes.push("7");
    if (this.hidden)
      codes.push("8");
    if (this.strikethrough)
      codes.push("9");
    if (this.fgColor)
      codes.push(this.fgColor);
    if (this.bgColor)
      codes.push(this.bgColor);
    let result = codes.length > 0 ? `\x1B[${codes.join(";")}m` : "";
    if (this.activeHyperlink) {
      result += formatOsc8Hyperlink(this.activeHyperlink);
    }
    return result;
  }
  getActiveBackgroundCode() {
    return this.bgColor ? `\x1B[${this.bgColor}m` : "";
  }
  hasActiveCodes() {
    return this.bold || this.dim || this.italic || this.underline || this.blink || this.inverse || this.hidden || this.strikethrough || this.fgColor !== null || this.bgColor !== null || this.activeHyperlink !== null;
  }
  getLineEndReset() {
    let result = "";
    if (this.underline) {
      result += "\x1B[24m";
    }
    if (this.strikethrough) {
      result += "\x1B[29m";
    }
    if (this.activeHyperlink) {
      result += formatOsc8Close(this.activeHyperlink.terminator);
    }
    return result;
  }
}
function truncateToWidth(text3, maxWidth, ellipsis = "...", pad = false) {
  if (maxWidth <= 0) {
    return "";
  }
  if (text3.length === 0) {
    return pad ? " ".repeat(maxWidth) : "";
  }
  const ellipsisWidth = visibleWidth(ellipsis);
  if (ellipsisWidth >= maxWidth) {
    const textWidth = visibleWidth(text3);
    if (textWidth <= maxWidth) {
      return pad ? text3 + " ".repeat(maxWidth - textWidth) : text3;
    }
    const clippedEllipsis = truncateFragmentToWidth(ellipsis, maxWidth);
    if (clippedEllipsis.width === 0) {
      return pad ? " ".repeat(maxWidth) : "";
    }
    return finalizeTruncatedResult("", 0, clippedEllipsis.text, clippedEllipsis.width, maxWidth, pad);
  }
  if (isPrintableAscii(text3)) {
    if (text3.length <= maxWidth) {
      return pad ? text3 + " ".repeat(maxWidth - text3.length) : text3;
    }
    const targetWidth2 = maxWidth - ellipsisWidth;
    return finalizeTruncatedResult(text3.slice(0, targetWidth2), targetWidth2, ellipsis, ellipsisWidth, maxWidth, pad);
  }
  const targetWidth = maxWidth - ellipsisWidth;
  let result = "";
  let pendingAnsi = "";
  let visibleSoFar = 0;
  let keptWidth = 0;
  let keepContiguousPrefix = true;
  let overflowed = false;
  let exhaustedInput = false;
  const hasAnsi = text3.includes("\x1B");
  const hasTabs = text3.includes("\t");
  if (!hasAnsi && !hasTabs) {
    for (const { segment } of graphemeSegmenter.segment(text3)) {
      const width = graphemeWidth(segment);
      if (keepContiguousPrefix && keptWidth + width <= targetWidth) {
        result += segment;
        keptWidth += width;
      } else {
        keepContiguousPrefix = false;
      }
      visibleSoFar += width;
      if (visibleSoFar > maxWidth) {
        overflowed = true;
        break;
      }
    }
    exhaustedInput = !overflowed;
  } else {
    let i = 0;
    while (i < text3.length) {
      const ansi = extractAnsiCode(text3, i);
      if (ansi) {
        pendingAnsi += ansi.code;
        i += ansi.length;
        continue;
      }
      if (text3[i] === "\t") {
        if (keepContiguousPrefix && keptWidth + 3 <= targetWidth) {
          if (pendingAnsi) {
            result += pendingAnsi;
            pendingAnsi = "";
          }
          result += "\t";
          keptWidth += 3;
        } else {
          keepContiguousPrefix = false;
          pendingAnsi = "";
        }
        visibleSoFar += 3;
        if (visibleSoFar > maxWidth) {
          overflowed = true;
          break;
        }
        i++;
        continue;
      }
      let end = i;
      while (end < text3.length && text3[end] !== "\t") {
        const nextAnsi = extractAnsiCode(text3, end);
        if (nextAnsi) {
          break;
        }
        end++;
      }
      for (const { segment } of graphemeSegmenter.segment(text3.slice(i, end))) {
        const width = graphemeWidth(segment);
        if (keepContiguousPrefix && keptWidth + width <= targetWidth) {
          if (pendingAnsi) {
            result += pendingAnsi;
            pendingAnsi = "";
          }
          result += segment;
          keptWidth += width;
        } else {
          keepContiguousPrefix = false;
          pendingAnsi = "";
        }
        visibleSoFar += width;
        if (visibleSoFar > maxWidth) {
          overflowed = true;
          break;
        }
      }
      if (overflowed) {
        break;
      }
      i = end;
    }
    exhaustedInput = i >= text3.length;
  }
  if (!overflowed && exhaustedInput) {
    return pad ? text3 + " ".repeat(Math.max(0, maxWidth - visibleSoFar)) : text3;
  }
  return finalizeTruncatedResult(result, keptWidth, ellipsis, ellipsisWidth, maxWidth, pad);
}
function sliceByColumn(line, startCol, length, strict = false) {
  return sliceWithWidth(line, startCol, length, strict).text;
}
function sliceWithWidth(line, startCol, length, strict = false) {
  if (length <= 0)
    return { text: "", width: 0 };
  const endCol = startCol + length;
  let result = "", resultWidth = 0, currentCol = 0, i = 0, pendingAnsi = "";
  while (i < line.length) {
    const ansi = extractAnsiCode(line, i);
    if (ansi) {
      if (currentCol >= startCol && currentCol < endCol) {
        result += pendingAnsi + ansi.code;
        pendingAnsi = "";
      } else if (currentCol < startCol && !ansi.code.startsWith("\x1B_"))
        pendingAnsi += ansi.code;
      i += ansi.length;
      continue;
    }
    let textEnd = i;
    while (textEnd < line.length && !extractAnsiCode(line, textEnd))
      textEnd++;
    const text3 = line.slice(i, textEnd);
    if (isPrintableAscii(text3)) {
      const from = Math.max(0, startCol - currentCol);
      const to = Math.min(text3.length, endCol - currentCol);
      if (to > from) {
        result += pendingAnsi + text3.slice(from, to);
        pendingAnsi = "";
        resultWidth += to - from;
      }
      currentCol += text3.length;
      i = textEnd;
      if (currentCol >= endCol)
        break;
      continue;
    }
    for (const segment of graphemesOf(text3)) {
      const w = graphemeWidth(segment);
      const inRange = currentCol >= startCol && currentCol < endCol;
      const fits = !strict || currentCol + w <= endCol;
      if (inRange && fits) {
        if (pendingAnsi) {
          result += pendingAnsi;
          pendingAnsi = "";
        }
        result += segment;
        resultWidth += w;
      }
      currentCol += w;
      if (currentCol >= endCol)
        break;
    }
    i = textEnd;
    if (currentCol >= endCol)
      break;
  }
  return { text: result, width: resultWidth };
}
var pooledStyleTracker = new AnsiCodeTracker;

// node_modules/@jackice/pi-ui/dist/core/ansi.js
var ELLIPSIS = "…";
var ESCAPE = "\x1B";
function simpleStyledWidth(text3) {
  if (!/[│✓]/.test(text3))
    return -1;
  let width = 0;
  for (let i = 0;i < text3.length; i++) {
    const code = text3.charCodeAt(i);
    if (code >= 32 && code <= 126 || code === 9474 || code === 8618 || code === 8594 || code === 183 || code === 10003) {
      width++;
      continue;
    }
    if (code !== 27 || text3.charCodeAt(i + 1) !== 91)
      return -1;
    i += 2;
    while (text3.charCodeAt(i) >= 48 && text3.charCodeAt(i) <= 59)
      i++;
    if (text3.charCodeAt(i) !== 109)
      return -1;
  }
  return width;
}
function displayWidth(text3) {
  const width = simpleStyledWidth(text3);
  return width === -1 ? visibleWidth(text3) : width;
}
function sanitizeLine(text3) {
  return sanitizeText(text3);
}
function sanitizeText(text3) {
  const withoutDcs = stripTerminalSequences(text3).replace(/\x1bP[\s\S]*?(?:\x1b\\|\x07|$)/g, "").replace(/\x90[\s\S]*?(?:\x9c|\x07|$)/g, "").replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, "");
  return withoutDcs.split(`
`).map((line) => replaceControlCharacters(line)).join(`
`);
}
function truncate(text3, width, ellipsis = ELLIPSIS) {
  const limit = normalizeWidth(width);
  if (limit === 0)
    return "";
  if (displayWidth(text3) <= limit)
    return text3;
  if (text3.includes(ESCAPE))
    return truncateToWidth(text3, limit, ellipsis);
  const ellipsisWidth = displayWidth(ellipsis);
  if (ellipsisWidth >= limit)
    return sliceByColumn(ellipsis, 0, limit, true);
  return sliceByColumn(text3, 0, limit - ellipsisWidth, true) + ellipsis;
}
function pad(text3, width, align = "left") {
  const limit = normalizeWidth(width);
  if (limit === 0)
    return "";
  const simpleWidth = simpleStyledWidth(text3);
  if (simpleWidth === limit && text3.includes(ESCAPE))
    return text3;
  const current = simpleWidth === -1 ? visibleWidth(text3) : simpleWidth;
  if (current >= limit)
    return hardTruncate(text3, limit);
  const missing = limit - current;
  if (align === "right")
    return " ".repeat(missing) + text3;
  if (align === "center") {
    const left = Math.floor(missing / 2);
    return " ".repeat(left) + text3 + " ".repeat(missing - left);
  }
  return text3 + " ".repeat(missing);
}
function hardTruncate(text3, width) {
  if (text3.includes(ESCAPE))
    return truncateToWidth(text3, width, "");
  return sliceByColumn(text3, 0, width, true);
}
function normalizeWidth(width) {
  if (!Number.isFinite(width) || width <= 0)
    return 0;
  return Math.floor(width);
}
// node_modules/@jackice/pi-ui/dist/core/theme.js
var TONE_TO_TOKEN = {
  text: "text",
  muted: "muted",
  accent: "accent",
  success: "success",
  warning: "warning",
  error: "error",
  border: "border",
  added: "success",
  removed: "error"
};
function fromPiTheme(theme) {
  return {
    fg(tone, text3) {
      try {
        return theme.fg(TONE_TO_TOKEN[tone], text3);
      } catch {
        return text3;
      }
    },
    bold(text3) {
      try {
        return theme.bold(text3);
      } catch {
        return text3;
      }
    }
  };
}
function plainTheme() {
  return {
    fg: (_tone, text3) => text3,
    bold: (text3) => text3
  };
}
// node_modules/@jackice/pi-ui/dist/core/safe-sgr.js
var FOREGROUND = new Set([39]);
var SIMPLE = new Set([0, 1, 2, 3, 4, 22, 23, 24]);
// node_modules/@jackice/pi-ui/dist/core/limits.js
var UI_MAX_BYTES = 1024 * 1024;

// node_modules/@jackice/pi-ui/dist/components/code-block.js
var HIGHLIGHT_MAX_BYTES = 256 * 1024;
// node_modules/@jackice/pi-ui/dist/components/tree-list.js
var EMPTY_RENDER = { lines: [], rows: [] };

class TreeList {
  props;
  theme;
  revision = 0;
  cache;
  constructor(theme, props) {
    this.theme = theme;
    this.props = props;
  }
  setProps(props) {
    this.props = { ...this.props, ...props };
    this.invalidate();
  }
  setTheme(theme) {
    this.theme = theme;
    this.invalidate();
  }
  invalidate() {
    this.revision++;
    this.cache = undefined;
  }
  render(width) {
    return this.renderRows(width).lines;
  }
  renderRows(width) {
    const limit = normalizeWidth(width);
    if (limit === 0)
      return EMPTY_RENDER;
    if (this.cache && this.cache.width === limit && this.cache.revision === this.revision) {
      return this.cache.render;
    }
    const render = this.build(limit);
    this.cache = { width: limit, revision: this.revision, render };
    return render;
  }
  build(width) {
    const ascii = this.props.ascii === true;
    const collapsed = this.props.collapsed ?? new Set;
    const selectedId = this.props.selectedId;
    const selectedActive = this.props.selectedActive !== false;
    const labelFirst = this.props.labelFirst === true;
    const preserveLabelTone = this.props.preserveLabelTone === true;
    const maxLines = positive(this.props.maxLines, Number.POSITIVE_INFINITY);
    const lines = [];
    const rows = [];
    let overflow = false;
    const push = (line, rowId) => {
      if (lines.length < maxLines) {
        lines.push(truncate(line, width));
        rows.push(rowId);
        return;
      }
      overflow = true;
    };
    const walk = (nodes, ancestors) => {
      nodes.forEach((node, index) => {
        if (overflow)
          return;
        const isLast = index === nodes.length - 1;
        const connector = ascii ? isLast ? "`- " : "|- " : isLast ? "└─ " : "├─ ";
        const pipe = ascii ? "|  " : "│  ";
        const indent = ancestors.map((last) => last ? "   " : pipe).join("");
        const hasChildren = node.children !== undefined && node.children.length > 0;
        const isCollapsed = collapsed.has(node.id);
        const marker = hasChildren ? isCollapsed ? ascii ? "> " : "▸ " : ascii ? "v " : "▾ " : "  ";
        const selectable = node.selectable !== false;
        const selected = selectable && selectedId !== undefined && node.id === selectedId;
        const prefix = selectedId === undefined ? "" : selected ? "› " : "  ";
        const lead = prefix + this.theme.fg("border", indent + connector) + this.theme.fg("muted", marker);
        const available = Math.max(0, width - displayWidth(lead));
        let meta = node.meta === undefined ? undefined : truncate(node.meta, Math.max(0, available - 1));
        if (labelFirst && meta !== undefined) {
          const identity = Math.min(displayWidth(node.label), Math.max(8, Math.floor(available * 0.6)));
          meta = truncate(meta, Math.max(0, available - identity - 1));
        }
        const metaWidth = meta === undefined ? 0 : displayWidth(meta);
        const labelBudget = Math.max(0, available - (metaWidth > 0 ? metaWidth + 1 : 0));
        const label = truncate(node.label, labelBudget);
        const labelText = selected && !preserveLabelTone ? this.theme.fg(selectedActive ? "accent" : "text", label) : label;
        const line = meta === undefined || metaWidth === 0 ? lead + labelText : lead + labelText + " ".repeat(Math.max(1, available - displayWidth(label) - metaWidth)) + meta;
        push(line, selectable ? node.id : undefined);
        if (hasChildren && !isCollapsed && node.children !== undefined) {
          walk(node.children, [...ancestors, isLast]);
        }
      });
    };
    walk(this.props.nodes, []);
    if (overflow && lines.length > 0) {
      lines[lines.length - 1] = truncate(this.theme.fg("muted", "…"), width);
      rows[rows.length - 1] = undefined;
    }
    return { lines, rows };
  }
}
function positive(value, fallback) {
  if (value === undefined || !Number.isFinite(value) || value <= 0)
    return fallback;
  return Math.floor(value);
}
// node_modules/@jackice/pi-ui/dist/views/bash.js
var HIGHLIGHT_MAX_BYTES2 = 256 * 1024;
// node_modules/@jackice/pi-ui/dist/views/write.js
var HIGHLIGHT_CONTEXT_MAX_CHARS = 64 * 1024;
// node_modules/@jackice/pi-ui/dist/views/ask.js
var GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// src/workflow/ui/tokens.ts
var STATUS = Object.freeze({
  pending: { unicode: "○", ascii: ".", glyphTone: "muted", labelTone: "muted", inspector: "Pending" },
  running: { unicode: "◉", ascii: "*", glyphTone: "accent", labelTone: "accent", bold: true, inspector: "Running" },
  "awaiting-approval": { unicode: "!", ascii: "!", glyphTone: "warning", labelTone: "warning", inspector: "Awaiting approval" },
  "awaiting-authorization": { unicode: "!", ascii: "!", glyphTone: "warning", labelTone: "warning", inspector: "Awaiting authorization" },
  waiting: { unicode: "◌", ascii: ":", glyphTone: "accent", labelTone: "text", inspector: "Waiting" },
  passed: { unicode: "✓", ascii: "+", glyphTone: "success", labelTone: "text", inspector: "Passed" },
  blocked: { unicode: "!", ascii: "!", glyphTone: "warning", labelTone: "warning", inspector: "Blocked" },
  failed: { unicode: "×", ascii: "x", glyphTone: "error", labelTone: "error", inspector: "Failed" },
  paused: { unicode: "‖", ascii: "=", glyphTone: "warning", labelTone: "muted", inspector: "Paused" },
  repairing: { unicode: "↻", ascii: "~", glyphTone: "accent", labelTone: "accent", inspector: "Repairing" },
  recovering: { unicode: "↻", ascii: "~", glyphTone: "warning", labelTone: "warning", inspector: "Recovering" },
  finalizing: { unicode: "◉", ascii: "*", glyphTone: "accent", labelTone: "accent", inspector: "Finalizing" },
  completed: { unicode: "✓", ascii: "+", glyphTone: "success", labelTone: "text", inspector: "Completed" },
  cancelled: { unicode: "×", ascii: "x", glyphTone: "muted", labelTone: "muted", inspector: "Cancelled" },
  skipped: { unicode: "–", ascii: "-", glyphTone: "muted", labelTone: "muted", inspector: "Skipped" },
  invalidated: { unicode: "↻", ascii: "~", glyphTone: "warning", labelTone: "muted", inspector: "Invalidated" },
  unknown: { unicode: "?", ascii: "?", glyphTone: "warning", labelTone: "text", inspector: "Unknown" }
});
var ICONS = Object.freeze({
  code: { unicode: "‹", ascii: "C", nerdCodepoint: "U+F121" },
  bug: { unicode: "※", ascii: "B", nerdCodepoint: "U+F188" },
  branch: { unicode: "↳", ascii: "R", nerdCodepoint: "U+F126" },
  gauge: { unicode: "≈", ascii: "P", nerdCodepoint: "U+F0E4" },
  pen: { unicode: "✎", ascii: "W", nerdCodepoint: "U+F040" },
  search: { unicode: "⌕", ascii: "I", nerdCodepoint: "U+F002" },
  shield: { unicode: "◇", ascii: "V", nerdCodepoint: "U+F132" },
  workflow: { unicode: "◈", ascii: "F", nerdCodepoint: "U+F0E8" }
});
var SPACING = Object.freeze({
  hudPaddingX: 0,
  groupSeparatorUnicode: " · ",
  groupSeparatorAscii: " | ",
  flowConnectorUnicode: " ─ ",
  flowConnectorAscii: " - ",
  selectedPrefixUnicode: "›",
  selectedPrefixAscii: ">",
  selectedPrefixCells: 2,
  statusGlyphCells: 1,
  treeIndent: 3,
  dashboardFrameUnicode: { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│" },
  dashboardFrameAscii: { tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" },
  panelPaddingX: 1,
  panelPaddingXBelow50: 0,
  headerLines: 1,
  footerLines: 1,
  subtitleMaxLines: 2,
  truncationUnicode: "…",
  truncationAscii: "..."
});
var SIZES = Object.freeze({
  widths: [30, 50, 80, 120, 160],
  heights: [5, 10, 18, 30, 45],
  hudWidthSegments: [[1, 29], [30, 69], [70, 99], [100, 160]],
  compactHeightThreshold: 12,
  minimumHeightThreshold: 5,
  activeHudRows: [[100, 160, 3], [30, 99, 2], [1, 29, 1]],
  overlayMaxWidth: 140,
  dashboardMinUsableWidth: 30,
  twoColumnMinWidth: 100,
  minLeft: 38,
  minRight: 50
});
var ACRONYMS = new Set(["TDD", "SDD", "HTML", "G0", "API", "UI", "RPC", "ID", "LSP", "DAP"]);
function titleOf(id) {
  return id.split("-").map((part) => {
    if (part.length === 0)
      return part;
    const upper = part.toUpperCase();
    if (ACRONYMS.has(upper))
      return upper;
    return `${upper[0]}${part.slice(1)}`;
  }).join(" ");
}
function statusGlyph(state, profile = "unicode") {
  const entry = STATUS[state] ?? STATUS.unknown;
  return profile === "ascii" ? entry.ascii : entry.unicode;
}
function iconGlyph(key, profile = "unicode") {
  const entry = ICONS[key] ?? ICONS.workflow;
  if (profile === "ascii")
    return entry.ascii;
  if (profile === "nerd") {
    const parsed = Number.parseInt(entry.nerdCodepoint.slice(2), 16);
    return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : entry.unicode;
  }
  return entry.unicode;
}
function separator(profile = "unicode") {
  return profile === "ascii" ? SPACING.groupSeparatorAscii : SPACING.groupSeparatorUnicode;
}
function flowSeparator(profile = "unicode") {
  return profile === "ascii" ? SPACING.flowConnectorAscii : SPACING.flowConnectorUnicode;
}
function safeText(value) {
  if (typeof value !== "string")
    return "";
  return sanitizeLine(value.replace(/[\u0000-\u001f\u007f]/gu, " "));
}
function displayWidth2(text3) {
  return displayWidth(text3);
}
function truncateTo(text3, width, profile = "unicode") {
  if (width <= 0)
    return "";
  const safe = safeText(text3);
  if (displayWidth2(safe) <= width)
    return safe;
  const suffix = profile === "ascii" ? "..." : "…";
  if (width <= suffix.length)
    return truncate(safe, width);
  return truncate(safe, width - displayWidth2(suffix)) + suffix;
}
function padTo(text3, width) {
  return pad(text3, width);
}
function flowProfile(fixtureOrProfile) {
  const raw = typeof fixtureOrProfile === "string" ? fixtureOrProfile : fixtureOrProfile?.iconProfile ?? fixtureOrProfile?.profile;
  return raw === "ascii" || raw === "nerd" ? raw : "unicode";
}

// src/workflow/ui/view-model.ts
function runtimeStateOf(status, hasG0) {
  switch (status) {
    case "ready":
      return hasG0 ? "waiting" : "awaiting-authorization";
    case "running":
      return "running";
    case "repairing":
      return "repairing";
    case "blocked":
      return "blocked";
    case "finalizing":
      return "finalizing";
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    default:
      return "unknown";
  }
}
function currentEpoch(run) {
  return run.epoch ?? 1;
}
function currentArtifacts(run, epoch) {
  const map = new Map;
  for (const artifact of run.artifacts) {
    if ((artifact.epoch ?? 1) !== epoch)
      continue;
    map.set(artifact.id, { digest: artifact.digest, stageId: artifact.stageId, reused: artifact.reusedFromEpoch !== undefined });
  }
  return map;
}
function stageOutputId(stage) {
  return stage.kind === "agent" || stage.kind === "review" || stage.kind === "fanout" ? stage.output?.id : undefined;
}
function nodeStateForStage(run, stage, index, cursorIndex, epoch, artifacts) {
  const approvals = run.approvals.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? 1) === epoch);
  const reviews = run.reviews.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? 1) === epoch);
  const checks = run.checkRecords.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? 1) === epoch);
  const outputId = stageOutputId(stage);
  const artifact = outputId === undefined ? undefined : artifacts.get(outputId);
  const evidenceRefs = [];
  if (artifact !== undefined)
    evidenceRefs.push(outputId);
  for (const review of reviews)
    evidenceRefs.push(`review:${review.id}`);
  for (const check of checks)
    evidenceRefs.push(`check:${check.checkId}:${check.phase}`);
  if (approvals.length > 0)
    evidenceRefs.push(`approval:${stage.id}`);
  if (stage.id === run.cursor.stageId) {
    if (run.status === "blocked") {
      return { state: "blocked", reused: false, evidenceRefs, ...run.blockReason === undefined ? {} : { reason: { code: run.blockReason, summary: safeText(run.blockReason) } } };
    }
    if (run.status === "repairing")
      return { state: "repairing", reused: false, evidenceRefs };
    if (run.status === "finalizing")
      return { state: stage.kind === "complete" ? "finalizing" : "finalizing", reused: false, evidenceRefs };
    if (run.status === "cancelled")
      return { state: "cancelled", reused: false, evidenceRefs };
    if (run.status === "completed")
      return { state: stage.kind === "complete" ? run.terminal !== undefined ? "completed" : "finalizing" : artifact !== undefined ? "passed" : "unknown", reused: artifact?.reused === true, evidenceRefs };
    if (stage.kind === "approval") {
      if (approvals.some((entry) => entry.stageId === stage.id))
        return { state: "passed", reused: false, evidenceRefs };
      return { state: "awaiting-approval", reused: false, evidenceRefs, reason: { code: "APPROVAL_REQUIRED", summary: `Awaiting approval: ${titleOf(stage.id)}` } };
    }
    if (artifact !== undefined && run.cursor.step === "enter" && stage.kind === "agent") {
      return { state: "waiting", reused: artifact.reused, evidenceRefs };
    }
    if (stage.kind === "verify") {
      if (run.delivery === "document" && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch) {
        if (run.deliveryReceipt.deliveryStatus === "failed")
          return { state: "failed", reused: false, evidenceRefs, reason: { code: run.deliveryReceipt.deliveryReason ?? "DELIVERY_FAILED", summary: run.deliveryReceipt.deliveryReason ?? "delivery failed" } };
        if (run.deliveryReceipt.kind === "project-file")
          return run.deliveryReceipt.readback ? { state: "passed", reused: false, evidenceRefs } : { state: "failed", reused: false, evidenceRefs, reason: { code: "DELIVERY_READBACK_REQUIRED", summary: "delivery readback required" } };
        if (run.deliveryReceipt.deliveryStatus === "delivered")
          return { state: "passed", reused: false, evidenceRefs };
      }
      const latest = latestCheckStates(checks);
      if (latest.latest.length > 0)
        return { state: latest.allPassed ? "passed" : "failed", reused: false, evidenceRefs, ...latest.allPassed ? {} : { reason: { code: "CHECK_FAILED", summary: "verification failed" } } };
    }
    return { state: "running", reused: artifact?.reused === true, evidenceRefs };
  }
  if (index > cursorIndex) {
    if (run.status === "cancelled")
      return { state: "pending", reused: false, evidenceRefs };
    return { state: "pending", reused: false, evidenceRefs };
  }
  if (index < cursorIndex) {
    if (stage.kind === "approval") {
      return approvals.length > 0 ? { state: "passed", reused: false, evidenceRefs } : { state: "unknown", reused: false, evidenceRefs };
    }
    if (stage.kind === "review") {
      const latest = reviews.at(-1);
      if (latest === undefined)
        return { state: "unknown", reused: false, evidenceRefs };
      if (!latest.fresh)
        return { state: "invalidated", reused: false, evidenceRefs };
      return latest.report.verdict === "pass" ? { state: "passed", reused: false, evidenceRefs } : { state: "failed", reused: false, evidenceRefs, reason: { code: latest.report.findings[0]?.id ?? "REVIEW_FAILED", summary: latest.report.findings[0]?.message ?? "review failed" } };
    }
    if (stage.kind === "verify") {
      if (run.delivery === "document" && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch) {
        if (run.deliveryReceipt.deliveryStatus === "failed")
          return { state: "failed", reused: false, evidenceRefs, reason: { code: run.deliveryReceipt.deliveryReason ?? "DELIVERY_FAILED", summary: run.deliveryReceipt.deliveryReason ?? "delivery failed" } };
        if (run.deliveryReceipt.kind === "project-file")
          return run.deliveryReceipt.readback ? { state: "passed", reused: false, evidenceRefs } : { state: "failed", reused: false, evidenceRefs, reason: { code: "DELIVERY_READBACK_REQUIRED", summary: "delivery readback required" } };
        if (run.deliveryReceipt.deliveryStatus === "delivered")
          return { state: "passed", reused: false, evidenceRefs };
      }
      const latest = latestCheckStates(checks);
      if (latest.latest.length === 0)
        return { state: "unknown", reused: false, evidenceRefs };
      return latest.allPassed ? { state: "passed", reused: false, evidenceRefs } : { state: "failed", reused: false, evidenceRefs, reason: { code: "CHECK_FAILED", summary: "verification failed" } };
    }
    if (stage.kind === "task-loop") {
      if (run.delivery === "document" && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch && run.deliveryReceipt.kind !== "response" && run.deliveryReceipt.deliveryStatus !== "failed") {
        if (run.deliveryReceipt.kind === "project-file" && !run.deliveryReceipt.readback)
          return { state: "failed", reused: false, evidenceRefs, reason: { code: "DELIVERY_READBACK_REQUIRED", summary: "delivery readback required" } };
        return { state: "passed", reused: false, evidenceRefs };
      }
      const receipts = (run.taskReceipts ?? []).filter((entry) => entry.stageId === stage.id && entry.epoch === epoch);
      const bindings = run.taskBindings.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? epoch) === epoch);
      if (receipts.length > 0 || bindings.length > 0) {
        return { state: run.taskFailure === undefined ? "passed" : "failed", reused: false, evidenceRefs };
      }
      return { state: "unknown", reused: false, evidenceRefs };
    }
    if (artifact !== undefined) {
      return { state: "passed", reused: artifact.reused, evidenceRefs };
    }
    return { state: "unknown", reused: false, evidenceRefs };
  }
  return { state: "unknown", reused: false, evidenceRefs };
}
function latestCheckStates(checks) {
  const map = new Map;
  for (const check of checks)
    map.set(`${check.checkId}:${check.phase}`, check);
  const latest = [...map.values()];
  return { allPassed: latest.length > 0 && latest.every((entry) => entry.passed), latest };
}
function taskChildren(run, stage, stageIndex, cursorIndex, epoch) {
  const stageActive = stageIndex === cursorIndex && run.status !== "completed" && run.status !== "cancelled";
  const activeStageId = run.cursor.stageId;
  if (stage.kind === "fanout") {
    const receipts = (run.taskReceipts ?? []).filter((entry) => entry.stageId === stage.id && entry.epoch === epoch && entry.role !== stage.verifier);
    const children = receipts.map((receipt, index) => {
      const childId = `${stage.id}/${receipt.taskId ?? `${receipt.role}#${index + 1}`}`;
      const passed = receipt.state === "succeeded";
      const active = stageActive && activeStageId === stage.id && !passed;
      return {
        id: childId,
        stageId: stage.id,
        kind: "task",
        label: receipt.role,
        state: passed ? "passed" : active ? "running" : "failed",
        active,
        agent: receipt.role,
        ...receipt.taskId === undefined ? {} : { taskId: receipt.taskId },
        startedAt: receipt.startedAt,
        endedAt: receipt.endedAt,
        evidenceRefs: [`task:${receipt.attempt.runId}:${receipt.attempt.attemptId}`]
      };
    });
    if (stageActive) {
      for (let index = children.length;index < stage.agents.length; index += 1) {
        const agent = stage.agents[index];
        children.push({
          id: `${stage.id}/${agent}#${index + 1}`,
          stageId: stage.id,
          kind: "task",
          label: agent,
          state: "waiting",
          active: true,
          agent,
          evidenceRefs: []
        });
      }
    }
    return children;
  }
  if (run.delivery === "document")
    return [];
  const planArtifact = [...run.artifacts].reverse().find((entry) => entry.type === "plan" && (entry.epoch ?? 1) === epoch);
  const planTasks = [];
  if (planArtifact !== undefined && planArtifact.content !== null && typeof planArtifact.content === "object" && !Array.isArray(planArtifact.content)) {
    const rawTasks = planArtifact.content.tasks;
    if (Array.isArray(rawTasks)) {
      for (const item of rawTasks) {
        if (item !== null && typeof item === "object" && typeof item.id === "string") {
          const record2 = item;
          planTasks.push({ id: record2.id, ...typeof record2.title === "string" ? { title: record2.title } : {} });
        }
      }
    }
  }
  const receiptGroups = new Map;
  for (const receipt of (run.taskReceipts ?? []).filter((entry) => entry.stageId === stage.id && entry.epoch === epoch)) {
    const key = receipt.taskId ?? `${receipt.role}:${receipt.attempt.runId}`;
    const list = receiptGroups.get(key) ?? [];
    list.push(receipt);
    receiptGroups.set(key, list);
  }
  const bindingIds = run.taskBindings.filter((entry) => entry.stageId === stage.id && (entry.epoch ?? epoch) === epoch).map((entry) => entry.taskId);
  const ids = [];
  const seen = new Set;
  for (const task of planTasks) {
    if (!seen.has(task.id)) {
      seen.add(task.id);
      ids.push(task);
    }
  }
  for (const id of bindingIds) {
    if (!seen.has(id)) {
      seen.add(id);
      ids.push({ id });
    }
  }
  for (const [key] of receiptGroups) {
    const id = key.includes(":") ? key.split(":")[0] : key;
    if (!seen.has(id)) {
      seen.add(id);
      ids.push({ id });
    }
  }
  return ids.map((task, index) => {
    const receipts = [...receiptGroups.get(task.id) ?? [], ...receiptGroups.get(`${task.id}:`) ?? []].sort((a, b) => a.endedAt - b.endedAt);
    const latest = receipts.at(-1);
    const failed = run.taskFailure !== undefined && run.taskFailure.taskIndex === index && (stageActive || stageIndex <= cursorIndex);
    const passed = latest?.state === "succeeded" && !failed && (run.cursor.taskIndex > index || stageIndex < cursorIndex);
    const hasExecution = run.inflight?.taskId === task.id || run.inflight !== undefined && run.inflight.stageId === stage.id && run.inflight.taskId === undefined && run.cursor.taskIndex === index || receipts.length > 0 && run.cursor.taskIndex === index || run.taskBindings.some((binding) => binding.stageId === stage.id && binding.taskId === task.id) && run.cursor.taskIndex === index;
    const active = stageActive && !passed && !failed && hasExecution;
    const state = failed ? "failed" : passed ? "passed" : active ? "running" : stageActive ? receipts.length > 0 ? "waiting" : "pending" : "pending";
    const children = receipts.map((receipt) => ({
      id: `${stage.id}/${task.id}/${receipt.phase ?? receipt.role}`,
      stageId: stage.id,
      kind: "task-phase",
      label: receipt.phase === undefined ? receipt.role : titleOf(receipt.phase),
      state: receipt.state === "succeeded" ? "passed" : "unknown",
      active: false,
      taskId: task.id,
      startedAt: receipt.startedAt,
      endedAt: receipt.endedAt,
      evidenceRefs: [`task:${receipt.attempt.runId}:${receipt.attempt.attemptId}`]
    }));
    return {
      id: `${stage.id}/${task.id}`,
      stageId: stage.id,
      kind: "task",
      label: task.title ?? task.id,
      state,
      active,
      ...latest?.role !== undefined ? { agent: latest.role } : ("agent" in stage) && stage.agent !== undefined ? { agent: stage.agent } : {},
      taskId: task.id,
      ...latest === undefined ? {} : { startedAt: latest.startedAt, endedAt: latest.endedAt },
      evidenceRefs: receipts.map((receipt) => `task:${receipt.attempt.runId}:${receipt.attempt.attemptId}`),
      ...children.length === 0 ? {} : { children },
      ...failed && run.taskFailure !== undefined ? { reason: { code: run.taskFailure.reason, summary: run.taskFailure.reason } } : {}
    };
  });
}
function buildFlowV320(run, seq = 0) {
  const epoch = currentEpoch(run);
  const artifacts = currentArtifacts(run, epoch);
  const cursorIndex = Math.max(0, run.stages.findIndex((stage) => stage.id === run.cursor.stageId));
  const nodes = run.stages.map((stage, index) => {
    const state = nodeStateForStage(run, stage, index, cursorIndex, epoch, artifacts);
    const children = stage.kind === "task-loop" || stage.kind === "fanout" ? taskChildren(run, stage, index, cursorIndex, epoch) : undefined;
    const active = stage.id === run.cursor.stageId && run.status !== "completed" && run.status !== "cancelled";
    return {
      id: stage.id,
      stageId: stage.id,
      kind: stage.kind,
      label: titleOf(stage.id),
      state: state.state,
      active,
      ..."agent" in stage && stage.agent !== undefined ? { agent: stage.agent } : {},
      ...active && run.inflight?.taskId !== undefined ? { taskId: run.inflight.taskId } : {},
      ...active ? { startedAt: run.inflight?.startedAt ?? run.createdAt } : {},
      evidenceRefs: state.evidenceRefs,
      ...state.reason === undefined ? {} : { reason: state.reason },
      ...state.reused ? { reused: true } : {},
      ...children === undefined || children.length === 0 ? {} : { children }
    };
  });
  const variantStages = run.definition?.variants[run.risk]?.stages ?? [];
  const baseNodeMap = new Map(nodes.map((node) => [node.id, node]));
  const orderedNodes = [];
  const consumed = new Set;
  for (const declared of variantStages) {
    const existing = baseNodeMap.get(declared.id);
    if (existing !== undefined) {
      orderedNodes.push(existing);
      consumed.add(declared.id);
      continue;
    }
    if (declared.kind === "complete")
      continue;
    orderedNodes.push({
      id: declared.id,
      stageId: declared.id,
      kind: declared.kind,
      label: titleOf(declared.id),
      state: "skipped",
      active: false,
      evidenceRefs: [],
      reason: { code: "SKIPPED_CONDITION", summary: `${run.target} target` }
    });
  }
  for (const node of nodes)
    if (!consumed.has(node.id) && node.id !== "complete")
      orderedNodes.push(node);
  if (!orderedNodes.some((node) => node.id === "complete")) {
    const complete = baseNodeMap.get("complete");
    if (complete !== undefined)
      orderedNodes.push(complete);
  }
  nodes.splice(0, nodes.length, ...orderedNodes);
  const effectiveNodes = nodes.filter((node) => node.state !== "skipped");
  const completedSealed = run.status === "completed" && run.terminal !== undefined;
  const passedCount = effectiveNodes.filter((node) => node.state === "passed" || node.state === "completed" && completedSealed).length;
  const activeIds = [
    ...nodes.filter((node) => node.active).map((node) => node.id),
    ...nodes.flatMap((node) => (node.children ?? []).filter((child) => child.active).map((child) => child.id))
  ];
  const currentStage = run.stages[cursorIndex];
  const stageReviews = currentStage === undefined ? [] : run.reviews.filter((entry) => entry.stageId === currentStage.id && (entry.epoch ?? 1) === epoch);
  const rejection = stageReviews.flatMap((entry) => entry.report.findings).find((finding) => finding.severity === "high" || finding.severity === "critical");
  let currentGate;
  if (run.g0Receipt === undefined) {
    currentGate = { kind: "g0", receiptStatus: "pending", reason: "Awaiting authorization" };
  } else if (currentStage?.kind === "approval") {
    const approval = run.approvals.find((entry) => entry.stageId === currentStage.id && (entry.epoch ?? 1) === epoch);
    currentGate = { kind: "approval", stageId: currentStage.id, receiptStatus: approval === undefined ? "pending" : "valid", ...approval === undefined ? {} : { artifactDigest: approval.digest } };
  } else if (currentStage?.kind === "review") {
    currentGate = { kind: "review", stageId: currentStage.id, receiptStatus: reviewsPending(run, currentStage.id, epoch, rejection === undefined) };
  } else if (currentStage?.kind === "verify") {
    const verifyChecks = latestCheckStates(run.checkRecords.filter((entry) => entry.stageId === currentStage.id && (entry.epoch ?? 1) === epoch));
    const receipt = run.delivery === "document" && run.deliveryReceipt !== undefined && (run.deliveryReceipt.epoch ?? 1) === epoch ? run.deliveryReceipt : undefined;
    const valid = receipt !== undefined ? receipt.deliveryStatus === "delivered" && (receipt.kind !== "project-file" || receipt.readback) : verifyChecks.allPassed;
    const invalid = receipt?.deliveryStatus === "failed" || receipt?.kind === "project-file" && !receipt.readback || verifyChecks.latest.length > 0 && !verifyChecks.allPassed;
    currentGate = { kind: "verify", stageId: currentStage.id, receiptStatus: valid ? "valid" : invalid ? "invalid" : "pending", ...receipt?.deliveryReason === undefined ? {} : { reason: receipt.deliveryReason } };
  } else if (run.delivery === "document" && run.target === "project-file" && currentStage?.kind === "task-loop" && currentStage.id.includes("deliver")) {
    currentGate = { kind: "delivery", stageId: currentStage.id, receiptStatus: "pending" };
  }
  const edges = [];
  for (let index = 0;index < run.stages.length - 1; index += 1) {
    edges.push({ from: run.stages[index].id, to: run.stages[index + 1].id, kind: "next" });
  }
  const icon = run.definition?.ui?.icon ?? "workflow";
  const taskChildrenAll = nodes.flatMap((node) => node.children ?? []);
  const taskProgress = taskChildrenAll.length === 0 ? undefined : { active: taskChildrenAll.filter((entry) => entry.active).length, total: taskChildrenAll.length };
  return {
    runId: run.id,
    epoch,
    seq,
    definitionDigest: run.definitionDigest,
    name: run.definition?.name ?? titleOf(run.workflowId),
    icon,
    ...run.target === undefined ? {} : { target: run.target },
    risk: run.risk,
    goalSummary: safeText(run.goal).slice(0, 240),
    ...run.allowedPaths.length === 0 ? {} : { scopeSummary: run.allowedPaths.join(", ") },
    runtimeState: runtimeStateOf(run.status, run.g0Receipt !== undefined),
    stageIds: run.stages.map((stage) => stage.id),
    nodes,
    edges,
    activeIds,
    ...effectiveNodes.length === 0 ? {} : { progress: { passed: passedCount, total: effectiveNodes.length } },
    ...taskProgress === undefined ? {} : { taskProgress },
    startedAt: run.createdAt,
    ...run.status === "completed" || run.status === "cancelled" ? { endedAt: run.terminal?.completedAt ?? run.updatedAt } : {},
    ...currentGate === undefined ? {} : { currentGate }
  };
}
function reviewsPending(run, stageId, epoch, noHighFinding) {
  const review = [...run.reviews].reverse().find((entry) => entry.stageId === stageId && (entry.epoch ?? 1) === epoch);
  if (review === undefined)
    return "pending";
  return review.fresh && noHighFinding ? "valid" : "invalid";
}
function nodeById(flow2, id) {
  if (id === undefined)
    return;
  for (const node of flow2.nodes) {
    if (node.id === id)
      return node;
    for (const child of node.children ?? []) {
      if (child.id === id)
        return child;
      for (const grand of child.children ?? [])
        if (grand.id === id)
          return grand;
    }
  }
  return;
}
function currentNode(flow2) {
  return flow2.nodes.find((node) => node.state === "running" || node.state === "blocked" || node.state === "failed" || node.state === "repairing" || node.state === "finalizing" || node.state === "awaiting-approval") ?? flow2.nodes.find((node) => node.state === "completed" || node.state === "cancelled") ?? flow2.nodes.find((node) => flow2.activeIds.includes(node.id));
}
function visibleRows(flow2, options = {}) {
  const rows = [];
  const walk = (nodes, depth, parentId) => {
    for (const node of nodes) {
      if (options.includeSkipped !== true && node.state === "skipped")
        continue;
      rows.push({ node, depth, ...parentId === undefined ? {} : { parentId } });
      if ((node.children?.length ?? 0) > 0 && options.collapsed?.has(node.id) !== true)
        walk(node.children ?? [], depth + 1, node.id);
    }
  };
  walk(flow2.nodes, 0);
  return rows;
}
function nextId(flow2, id, direction, options = {}) {
  const selectable = visibleRows(flow2, options).map((row) => row.node);
  if (selectable.length === 0)
    return;
  const index = selectable.findIndex((node) => node.id === id);
  if (index < 0)
    return (direction > 0 ? selectable[0] : selectable.at(-1))?.id;
  const next = Math.min(selectable.length - 1, Math.max(0, index + direction));
  return selectable[next]?.id;
}
function safeIconKey(icon) {
  return icon !== undefined && icon in ICONS ? icon : "workflow";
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
    ...run.terminal === undefined ? {} : { terminal: { snapshotDigest: run.terminal.snapshotDigest, completedAt: run.terminal.completedAt } },
    flowV320: buildFlowV320(run, context.seq ?? revision)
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

// src/workflow/ui/hud.ts
function profileOf(options) {
  return options.profile ?? flowProfile({ profile: options.iconProfile ?? "unicode", ...options.iconProfile === undefined ? {} : { iconProfile: options.iconProfile } });
}
function progressOf(flow2) {
  if (flow2.progress === undefined || flow2.progress.total <= 0)
    return;
  return `${flow2.progress.passed}/${flow2.progress.total}`;
}
function titleOfState(state) {
  return STATUS[state]?.inspector ?? "Unknown";
}
function timePart(options) {
  if (options.time !== undefined)
    return options.time;
  return "";
}
function renderFlowWindow(stages, currentIndex, width, profile, flowSep) {
  if (stages.length === 0)
    return "";
  const index = Math.max(0, Math.min(stages.length - 1, currentIndex));
  const build = (left2, right2) => {
    const leftHidden = left2;
    const rightHidden = stages.length - 1 - right2;
    const body = stages.slice(left2, right2 + 1).map((stage) => `${statusGlyph(stage.state, profile)} ${stage.label}`).join(flowSep);
    return `${leftHidden > 0 ? `${profile === "ascii" ? "<" : "«"}${leftHidden} ` : ""}${body}${rightHidden > 0 ? ` +${rightHidden}` : ""}`;
  };
  let left = index;
  let right = index;
  let best = build(left, right);
  if (displayWidth2(best) > width)
    return truncateTo(best, width, profile);
  while (true) {
    const canLeft = left > 0;
    const canRight = right < stages.length - 1;
    if (!canLeft && !canRight)
      break;
    const leftDistance = canLeft ? index - (left - 1) : Number.POSITIVE_INFINITY;
    const rightDistance = canRight ? right + 1 - index : Number.POSITIVE_INFINITY;
    const candidates = [];
    if (leftDistance <= rightDistance && canLeft) {
      candidates.push([left - 1, right]);
      if (canRight)
        candidates.push([left, right + 1]);
    } else {
      if (canRight)
        candidates.push([left, right + 1]);
      if (canLeft)
        candidates.push([left - 1, right]);
    }
    let expanded = false;
    for (const [nextLeft, nextRight] of candidates) {
      const candidate = build(nextLeft, nextRight);
      if (displayWidth2(candidate) <= width) {
        left = nextLeft;
        right = nextRight;
        best = candidate;
        expanded = true;
        break;
      }
    }
    if (!expanded)
      break;
  }
  return best;
}
function activeLines(flow2, options, profile) {
  const width = Math.max(1, options.width ?? 80);
  const sep = separator(profile);
  const flowSep = flowSeparator(profile);
  const icon = iconGlyph(flow2.icon, profile);
  const name = safeText(flow2.name);
  const target = flow2.target ?? "";
  const risk = titleOf(flow2.risk);
  const progress = progressOf(flow2);
  const time = timePart(options);
  const current = currentNode(flow2);
  const currentTitle = current === undefined ? titleOf(flow2.stageIds[0] ?? "") : current.label;
  if (options.previousTarget !== undefined) {
    const previous = options.previousTarget ?? "response";
    const lines = [`${name}${sep}rev ${flow2.epoch}${sep}${previous} → ${target}`];
    for (const node of flow2.nodes.filter((entry) => entry.kind === "artifact")) {
      if (node.state === "passed")
        lines.push(`${statusGlyph("passed", profile)} ${node.label}            Reused`);
      else
        lines.push(`${statusGlyph("invalidated", profile)} ${node.label}            Invalidated (old epoch)`);
    }
    if (flow2.currentGate?.kind === "g0" || flow2.runtimeState === "awaiting-authorization") {
      lines.push(`${statusGlyph("awaiting-authorization", profile)} ${safeText(options.gateLabel ?? "Authorize workflow")}          Awaiting authorization`);
    }
    return lines;
  }
  if (flow2.runtimeState === "awaiting-authorization" || flow2.currentGate?.kind === "g0" && flow2.currentGate.receiptStatus === "pending") {
    const path11 = options.path ?? flow2.scopeSummary ?? "";
    const row1 = `${icon} ${name}${flow2.epoch > 1 ? ` · rev ${flow2.epoch}` : ""}${sep}! Awaiting authorization`;
    const row2 = path11.length > 0 ? `${target}${sep}${safeText(path11)}` : target;
    return [row1, row2].filter((line) => line.length > 0);
  }
  if (flow2.runtimeState === "finalizing" || flow2.runtimeState === "recovering" || flow2.runtimeState === "cancelled" || flow2.runtimeState === "completed") {
    const defaultDetail = flow2.runtimeState === "finalizing" ? "awaiting delivery receipt" : flow2.runtimeState === "recovering" ? "checking task and lease status" : flow2.runtimeState === "cancelled" ? "requested by user" : "";
    const detail = options.detail ?? flow2.currentGate?.reason ?? defaultDetail ?? flow2.scopeSummary ?? "";
    return [`${titleOfState(flow2.runtimeState)}${sep}${safeText(detail)}`];
  }
  if (current?.state === "awaiting-approval" || flow2.currentGate?.kind === "approval" && flow2.currentGate.receiptStatus === "pending") {
    const line1 = `${icon} ${name}${flow2.epoch > 1 ? ` · rev ${flow2.epoch}` : ""}${sep}! ${currentTitle}${risk.length > 0 ? `   ${risk}` : ""}${progress === undefined ? "" : `${sep}${progress}`}${time.length === 0 ? "" : `${sep}${time}`}`;
    return [line1, `Awaiting approval: ${currentTitle}`];
  }
  if (current?.state === "blocked" || flow2.runtimeState === "blocked") {
    const reason = current?.reason?.code ?? flow2.currentGate?.reason ?? "Blocked";
    const line1 = `${icon} ${name}${flow2.epoch > 1 ? ` · rev ${flow2.epoch}` : ""}${sep}! ${currentTitle}${target.length > 0 ? `   ${target}` : ""}${progress === undefined ? "" : `${sep}${progress}`}`;
    return [line1, `Blocked: ${safeText(reason)}`];
  }
  if (current?.state === "failed" || current?.state === "repairing") {
    const stageTitle = currentTitle;
    const finding = options.finding ?? current?.reason?.code ?? "failed";
    const lines = [`${statusGlyph(current?.state === "repairing" ? "repairing" : "failed", profile)} ${stageTitle}`];
    lines.push(`  Blocking finding: ${safeText(finding)}`);
    if (options.repair !== undefined)
      lines.push(`  Repair round: ${options.repair.round}/${options.repair.max}`);
    lines.push(`  Next: ${safeText(options.next ?? current?.reason?.summary ?? "repair and re-review")}`);
    return lines;
  }
  const skipped = flow2.nodes.find((node) => node.state === "skipped");
  if (skipped !== undefined && options.includeSkipped === true) {
    const reason = skipped.reason?.summary ?? "conditional";
    return [`${statusGlyph("skipped", profile)} ${skipped.label}                 Skipped (${safeText(reason)})`];
  }
  const stages = flow2.nodes.filter((node) => node.state !== "skipped");
  const currentIndex = Math.max(0, stages.findIndex((stage) => stage.id === current?.id));
  const revLabel = flow2.epoch > 1 ? ` · rev ${flow2.epoch}` : "";
  if (width >= 100) {
    const line1 = `${icon} ${name}${revLabel}${sep}${currentTitle}   ${risk}${sep}${target}${sep}${progress ?? ""}${time.length > 0 ? `${sep}${time}` : ""}`;
    const flowLine = renderFlowWindow(stages, currentIndex, width, profile, flowSep);
    const activeTasks = flow2.taskProgress !== undefined && flow2.taskProgress.total > 0 ? `${flow2.taskProgress.active} active tasks` : undefined;
    const detail = options.role !== undefined && options.path !== undefined ? `${safeText(options.role)}${sep}${safeText(options.path)}` : options.path !== undefined ? safeText(options.path) : activeTasks ?? `${flow2.risk}${sep}${flow2.target ?? ""}`;
    return [truncateTo(line1, width, profile), truncateTo(flowLine, width, profile), truncateTo(detail, width, profile)];
  }
  const narrowTitle = current?.state !== undefined && current?.state !== "running" ? `${statusGlyph(current.state, profile)} ` : `${statusGlyph("running", profile)} `;
  const fitNarrow = (suffix) => {
    const headerCurrent = width >= 70 ? currentTitle : `${narrowTitle}${currentTitle}`;
    const full = `${icon} ${name}${revLabel}${sep}${headerCurrent}${suffix}`;
    if (displayWidth2(full) <= width)
      return full;
    const currentFirst = `${icon} ${narrowTitle}${currentTitle}${suffix}`;
    if (displayWidth2(currentFirst) <= width)
      return currentFirst;
    return truncateTo(`${narrowTitle}${currentTitle}${suffix}`, width, profile);
  };
  if (width >= 70) {
    const line1 = fitNarrow(target.length > 0 ? `   ${target}${sep}${progress ?? ""}` : progress === undefined ? "" : `   ${progress}`);
    const flowLine = renderFlowWindow(stages, currentIndex, width, profile, flowSep);
    return [line1, truncateTo(flowLine, width, profile)];
  }
  if (width < 30)
    return [fitNarrow("")];
  return [fitNarrow(""), truncateTo(`${target}${sep}${progress ?? ""}`, width, profile)];
}
function renderHud(flow2, options = {}) {
  const profile = profileOf(options);
  const width = Math.max(1, options.width ?? 80);
  if (options.pending !== undefined) {
    const sep = separator(profile);
    const icon = iconGlyph(options.pending.icon ?? "workflow", profile);
    return [notExceeded(`${icon} ${safeText(options.pending.workflowName)}${sep}${options.pending.mode === "pin" ? "Pinned" : "Next request"}`, width, profile)];
  }
  if (flow2 === undefined || flow2.runtimeState === "pending")
    return [];
  if (options.headless === true)
    return renderHeadless(flow2);
  const lines = activeLines(flow2, { ...options, width, profile }, profile);
  return lines.map((line) => notExceeded(line, width, profile));
}
function notExceeded(line, width, profile) {
  if (displayWidth2(line) <= width)
    return line;
  return truncateTo(line, width, profile);
}
function renderHeadless(flow2, state = "active") {
  if (state === "unavailable")
    return ["Workflow status unavailable"];
  if (flow2 === undefined || state === "no-active")
    return ["No active workflow."];
  const current = currentNode(flow2);
  const lines = [
    `Workflow ${safeText(flow2.name)} · rev ${flow2.epoch} · ${titleOfState(flow2.runtimeState)}`,
    `Stage: ${current?.label ?? titleOf(flow2.stageIds[0] ?? "")}`,
    ...flow2.target === undefined ? [] : [`Target: ${safeText(flow2.target)}`],
    ...flow2.progress === undefined ? [] : [`Progress: ${flow2.progress.passed}/${flow2.progress.total}`],
    ...current?.taskId === undefined ? [] : [`Task: ${safeText(current.taskId)}`]
  ];
  return lines;
}
function renderPendingHud(workflowName, icon, mode, width = 80, profile = "unicode") {
  return renderHud(undefined, { width, profile, pending: { workflowName, icon, mode } });
}
function styleHudLines(lines, theme, profile = "unicode") {
  return lines.map((line, row) => {
    if (row === 0) {
      let out = "";
      let index = 0;
      while (index < line.length) {
        const char = line[index];
        const entry = Object.values(STATUS).find((candidate) => candidate.unicode === char || candidate.ascii === char);
        if (entry !== undefined && (index === 0 || /[\s·|]/u.test(line[index - 1] ?? "")) && (index + 1 >= line.length || /\s/u.test(line[index + 1] ?? ""))) {
          const styled = entry.bold === true ? theme.bold(theme.fg(entry.glyphTone, char)) : theme.fg(entry.glyphTone, char);
          out += styled;
        } else if (index === 0) {
          out += theme.fg("accent", char);
        } else {
          out += char;
        }
        index += 1;
      }
      return out;
    }
    return line;
  });
}

// src/workflow/ui/inspector.ts
function inspectorLines(flow2, selectedId, options = {}) {
  const width = Math.max(1, options.width ?? 56);
  const selected = nodeById(flow2, selectedId) ?? currentNode(flow2) ?? flow2.nodes[0];
  const lines = [];
  if (selected === undefined) {
    lines.push("Stage / Unknown", "Status       Unknown", "Evidence     Not available");
  } else {
    const stateText = STATUS[selected.state]?.inspector ?? "Unknown";
    const statusLabel = `${stateText}${selected.active ? " (Current)" : ""}`;
    lines.push(`Stage / ${safeText(selected.label)}`);
    lines.push(`ID         ${safeText(selected.id)}`);
    lines.push(`Status     ${statusLabel}`);
    lines.push(`Executor   ${safeText(selected.agent ?? "Unknown")}`);
    lines.push(`Model      ${safeText(options.model ?? selected.model ?? "Unknown")}`);
    if (selected.taskId !== undefined)
      lines.push(`Task       ${safeText(selected.taskId)}`);
    lines.push(`Inputs     ${safeText((options.inputs ?? []).join(", ") || "Not available")}`);
    if (flow2.currentGate !== undefined)
      lines.push(`Gate       ${safeText(options.gateSummary ?? flow2.currentGate.kind)}`);
    lines.push(`Evidence   ${safeText(selected.evidenceRefs.join(", ") || "Not available")}`);
    if (selected.reason !== undefined)
      lines.push(`Reason     ${safeText(selected.reason.code)}: ${safeText(selected.reason.summary)}`);
    lines.push(`Next       ${safeText(options.next ?? selected.reason?.summary ?? "Wait for next step")}`);
    if (selected.children !== undefined && selected.children.length > 0) {
      lines.push("Children:");
      for (const child of selected.children) {
        lines.push(`  ${statusGlyph(child.state, options.profile ?? "unicode")} ${safeText(child.label)}${child.taskId === undefined ? "" : ` (${safeText(child.taskId)})`}`);
      }
    }
  }
  const wrapped = lines.flatMap((line) => wrapText(line, width));
  const height = options.height === undefined ? wrapped.length : Math.max(1, Math.floor(options.height));
  const maxOffset = Math.max(0, wrapped.length - height);
  const offset = Math.min(maxOffset, Math.max(0, Math.floor(options.scrollOffset ?? 0)));
  return wrapped.slice(offset, offset + height).map((line) => padTo(truncateTo(line, width), width));
}
function wrapText(text3, width) {
  const rows = [];
  let current = "";
  for (const char of safeText(text3)) {
    if (current.length > 0 && displayWidth2(current + char) > width) {
      rows.push(current);
      current = "";
    }
    current += char;
  }
  if (current.length > 0 || rows.length === 0)
    rows.push(current);
  return rows;
}

// src/workflow/ui/flow-view.ts
function profileOf2(options) {
  return options.profile ?? flowProfile({ profile: options.iconProfile ?? "unicode", ...options.iconProfile === undefined ? {} : { iconProfile: options.iconProfile } });
}
function stateTone(state) {
  if (state === "passed")
    return "success";
  if (state === "running" || state === "finalizing")
    return "accent";
  if (state === "failed" || state === "blocked")
    return "error";
  if (state === "repairing" || state === "awaiting-approval" || state === "awaiting-authorization")
    return "warning";
  return "muted";
}
function padRight(text3, width) {
  const clipped = truncateTo(text3, width, "unicode");
  return clipped + " ".repeat(Math.max(0, width - displayWidth2(clipped)));
}
function progressOf2(flow2) {
  if (flow2.progress === undefined || flow2.progress.total <= 0)
    return "";
  return `${flow2.progress.passed}/${flow2.progress.total}`;
}
function runtimeText(state) {
  return STATUS[state]?.inspector ?? "Unknown";
}
function inspectorRows(flow2, selected, options) {
  const custom = options.inspector;
  if (custom !== undefined) {
    const stageTitle2 = titleOf(custom.stageId ?? selected?.id ?? "");
    return [
      `Stage / ${stageTitle2}`,
      `Status     ${custom.status ?? ""}`,
      `Executor   ${custom.executor ?? ""}`,
      `Evidence   ${custom.evidence ?? ""}`,
      ...custom.sources === undefined ? [] : [`Sources    ${custom.sources}`],
      ...custom.output === undefined ? [] : [`Output     ${custom.output}`],
      "",
      `Selected: ${stageTitle2}`,
      custom.next ?? ""
    ];
  }
  const stageId = selected?.id ?? "";
  const stageTitle = titleOf(stageId);
  const stateLabel = selected === undefined ? "Unknown" : runtimeText(selected.state);
  const status = selected === undefined ? "Unknown" : `${stateLabel}${selected.active ? " (Current)" : ""}`;
  const executor = selected?.agent ?? "Unknown";
  const evidence = selected?.evidenceRefs.join(", ") || "Not available";
  return [
    `Stage / ${stageTitle}`,
    `ID         ${stageId}`,
    `Status     ${status}`,
    `Executor   ${executor}`,
    ...selected?.model === undefined ? [] : [`Model      ${selected.model}`],
    ...selected?.taskId === undefined ? [] : [`Task       ${selected.taskId}`],
    `Evidence   ${evidence}`,
    ...selected?.reason === undefined ? [] : [`Reason     ${selected.reason.code}: ${selected.reason.summary}`],
    `Next       ${selected?.reason?.summary ?? "Wait for next step"}`,
    ...selected?.children === undefined || selected.children.length === 0 ? [] : ["Children:", ...selected.children.map((child) => `  ${statusGlyph(child.state, "unicode")} ${child.label}${child.taskId === undefined ? "" : ` (${child.taskId})`}`)]
  ];
}
function renderTwoColumn(flow2, options, profile) {
  const width = Math.max(30, options.width ?? 120);
  const height = options.height ?? 30;
  const inner = width - 2;
  const ascii = profile === "ascii";
  const v = ascii ? "|" : "│";
  const h = ascii ? "-" : "─";
  const tl = ascii ? "+" : "╭";
  const tr = ascii ? "+" : "╮";
  const bl = ascii ? "+" : "╰";
  const br = ascii ? "+" : "╯";
  const ml = ascii ? "+" : "├";
  const mr = ascii ? "+" : "┤";
  const tm = ascii ? "+" : "┬";
  const bm = ascii ? "+" : "┴";
  const line = (content) => `${v}${padRight(` ${content}`, inner)}${v}`;
  const dividerL = Math.max(38, Math.floor(inner * 0.42));
  const safeDividerL = Math.min(dividerL, inner - 1);
  const dividerR = inner - safeDividerL - 1;
  const row = (left, right) => `${v}${padRight(` ${left}`, safeDividerL)}${v}${padRight(` ${right}`, dividerR)}${v}`;
  const theme = options.theme ?? plainTheme();
  const selectedId = options.selection ?? currentNode(flow2)?.id;
  const rows = visibleRows(flow2, { ...options.collapsed === undefined ? {} : { collapsed: options.collapsed }, ...options.includeSkipped === undefined ? {} : { includeSkipped: options.includeSkipped } });
  const nodes = rows.map((entry) => entry.node);
  const collapsed = options.collapsed ?? new Set;
  const allLeftRows = ["Flow", ...rows.flatMap((row2) => {
    const node = row2.node;
    const prefix = selectedId === node.id ? profile === "ascii" ? ">" : "›" : " ";
    const indent = row2.depth === 0 ? "" : `${"  ".repeat(row2.depth)}${profile === "ascii" ? "|- " : "├─ "}`;
    const role = node.agent === undefined ? "" : `  ${node.agent}`;
    const rowsOut = [`${prefix} ${indent}${theme.fg(stateTone(node.state), statusGlyph(node.state, profile))} ${node.label}${role}`];
    if (collapsed.has(node.id))
      rowsOut.push(`${"  ".repeat(row2.depth + 1)}… ${node.children?.length ?? 0} hidden`);
    return rowsOut;
  })];
  const selected = nodes.find((node) => node.id === selectedId) ?? nodes[0];
  const rightRows = inspectorRows(flow2, selected, options);
  const maxBody = Math.max(1, height - 7);
  const bodyRows = Math.max(allLeftRows.length, rightRows.length);
  const visibleBody = bodyRows > maxBody ? Math.max(1, maxBody - 1) : bodyRows;
  const maxLeftOffset = Math.max(0, allLeftRows.length - visibleBody);
  const leftOffset = Math.max(0, Math.min(maxLeftOffset, Math.floor(options.scrollOffset ?? 0)));
  const leftWindow = allLeftRows.slice(leftOffset, leftOffset + visibleBody);
  const body = Array.from({ length: visibleBody }, (_, index) => row(leftWindow[index] ?? "", rightRows[index] ?? ""));
  if (bodyRows > visibleBody)
    body.push(row(`… ${bodyRows - visibleBody} more`, ""));
  const titleLine = `${h} Workflow / ${safeText(flow2.name)} `;
  const top = `${tl}${titleLine}${h.repeat(Math.max(0, width - displayWidth2(titleLine) - 2))}${tr}`;
  const headerRow = `Use · Managed · ${titleOf(flow2.risk)} · ${flow2.target ?? ""} · rev ${flow2.epoch}   ${progressOf2(flow2)} · ${runtimeText(flow2.runtimeState)}`;
  const footer = `↑↓ Navigate  Tab ${options.focusPane === "details" ? "Flow" : "Details"}  f Current  r History  ? Help  Esc Close`;
  return [
    top,
    line(`Goal: ${safeText(flow2.goalSummary)}`),
    line(headerRow),
    `${ml}${h.repeat(safeDividerL)}${tm}${h.repeat(dividerR)}${mr}`,
    ...body,
    `${ml}${h.repeat(safeDividerL)}${bm}${h.repeat(dividerR)}${mr}`,
    line(footer),
    `${bl}${h.repeat(Math.max(0, width - 2))}${br}`
  ];
}
function renderTaskGraph(flow2, options, profile) {
  const width = Math.max(1, options.width ?? 80);
  const height = options.height ?? 18;
  const theme = options.theme ?? plainTheme();
  const current = currentNode(flow2);
  if (current === undefined)
    return [];
  const stages = flow2.nodes.filter((node) => options.includeSkipped === true || node.state !== "skipped");
  const activeIndex = Math.max(0, stages.findIndex((node) => node.id === current.id));
  const collapsed = options.collapsed ?? new Set;
  const lines = [];
  for (const stage of stages.slice(0, activeIndex))
    lines.push(`${theme.fg(stateTone(stage.state), statusGlyph(stage.state, profile))} ${stage.label}`);
  const activeStage = stages[activeIndex] ?? current;
  const tasks = activeStage.children ?? [];
  const hasSubtasks = tasks.some((task) => (task.children?.length ?? 0) > 0);
  if (hasSubtasks) {
    const activeCount = tasks.filter((task) => task.active).length;
    const activeText = `${activeCount} active task${activeCount === 1 ? "" : "s"}`;
    lines.push(`${theme.fg(stateTone(activeStage.state), statusGlyph(activeStage.state, profile))} ${activeStage.label}`.padEnd(31) + activeText);
  } else {
    lines.push(`${theme.fg(stateTone(activeStage.state), statusGlyph(activeStage.state, profile))} ${activeStage.label}`);
  }
  if (!collapsed.has(activeStage.id)) {
    tasks.forEach((task, index) => {
      const last = index === tasks.length - 1;
      const prefix = profile === "ascii" ? last ? "`- " : "|- " : last ? "└─ " : "├─ ";
      const label = hasSubtasks ? `Task ${String(index + 1).padStart(2, "0")} · ${task.label}` : task.label;
      const selectedMark = options.selection === task.id || options.selection === task.id.split("/").at(-1) ? profile === "ascii" ? "> " : "› " : "  ";
      const taskCollapsed = collapsed.has(task.id) && (task.children?.length ?? 0) > 0;
      const collapseMark = taskCollapsed ? profile === "ascii" ? "v " : "▸ " : "";
      lines.push(`${selectedMark}${collapseMark}${prefix}${theme.fg(stateTone(task.state), statusGlyph(task.state, profile))} ${label}${hasSubtasks ? "        " : "     "}${task.taskId ?? task.id}`);
      if (taskCollapsed) {
        lines.push(`    … ${task.children?.length ?? 0} checks hidden`);
        return;
      }
      for (const [subIndex, subtask] of (task.children ?? []).entries()) {
        const subLast = subIndex === (task.children?.length ?? 0) - 1;
        const indent = profile === "ascii" ? last ? "   " : "  |" : last ? "   " : "  │";
        const connector = profile === "ascii" ? subLast ? "`- " : "|- " : subLast ? "└─ " : "├─ ";
        const subSelected = options.selection === subtask.id || options.selection === subtask.id.split("/").at(-1) ? profile === "ascii" ? "> " : "› " : "";
        lines.push(`${subSelected}${indent}  ${connector}${theme.fg(stateTone(subtask.state), statusGlyph(subtask.state, profile))} ${subtask.label}`);
      }
    });
    const passed = tasks.filter((task) => task.state === "passed").length;
    const join = options.join ?? { waiting: passed, total: tasks.length };
    lines.push(`  Join waiting ${join.waiting}/${join.total}`);
  } else {
    lines.push(`  … ${tasks.length} tasks hidden`);
  }
  for (const stage of stages.slice(activeIndex + 1))
    lines.push(`${theme.fg(stateTone(stage.state), statusGlyph(stage.state, profile))} ${stage.label}`);
  const capped = Math.max(1, height);
  if (lines.length <= capped)
    return lines.map((line) => truncateTo(line, width, profile));
  const maxStart = Math.max(0, lines.length - capped);
  const requestedOffset = Math.max(0, Math.floor(options.scrollOffset ?? 0));
  const activeLine = Math.max(0, lines.findIndex((line) => line.includes(activeStage.label)));
  const start = requestedOffset > 0 ? Math.min(maxStart, requestedOffset) : Math.max(0, Math.min(maxStart, activeLine - Math.floor(capped / 2)));
  return lines.slice(start, start + capped).map((line) => truncateTo(line, width, profile));
}
function renderHistory(entries, options) {
  const width = Math.max(1, options.width ?? 100);
  const lines = [`History / ${safeText(options.name)}`];
  for (const entry of entries) {
    lines.push(`rev ${entry.revision}   ${entry.displayStatus.padEnd(12)} ${safeText(entry.target)}`);
  }
  if (options.selectedRevision !== undefined)
    lines.push(`Selected revision: ${options.selectedRevision} · Read-only`);
  const maxLines = options.height === undefined ? lines.length : Math.max(0, Math.floor(options.height));
  return lines.slice(0, maxLines).map((line) => truncateTo(line, width, options.profile ?? "unicode"));
}
function renderHelp(width, profile = "unicode") {
  const lines = [
    "↑↓/j k  Navigate      ←/h Collapse/Flow    →/l Expand/Details",
    "Enter   Select/Details (never approves)    Tab Flow ↔ Details",
    "f       Follow current    r Revision/History    s Show/hide skipped",
    "?       Help             Esc Close/Return       PgUp/PgDn Page"
  ];
  return lines.map((line) => truncateTo(line, width, profile));
}
function renderDashboard(flow2, options = {}) {
  const profile = profileOf2(options);
  const width = Math.max(1, options.width ?? 120);
  const height = Math.max(1, options.height ?? 30);
  if (options.focus === "history") {
    return renderHistory(options.history ?? [], { name: flow2.name, ...options.selectedRevision === undefined ? {} : { selectedRevision: options.selectedRevision }, width, height, profile });
  }
  if (options.focus === "help")
    return renderHelp(width, profile).slice(0, height);
  const selectedId = options.selection ?? currentNode(flow2)?.id;
  const current = currentNode(flow2);
  const selected = flow2.nodes.find((entry) => entry.id === selectedId) ?? current;
  if (options.focus === "details") {
    const lines = inspectorLines(flow2, selectedId, {
      width: Math.max(1, width),
      height: Math.max(1, height - 1),
      profile,
      ...options.scrollOffset === undefined ? {} : { scrollOffset: options.scrollOffset },
      ...options.inspector?.next === undefined ? {} : { next: options.inspector.next }
    });
    return [truncateTo(`Workflow / ${safeText(flow2.name)} · Details`, width, profile), ...lines].slice(0, height);
  }
  if (height < 12 || width < 30) {
    const header = truncateTo(`Workflow / ${safeText(flow2.name)}   ${progressOf2(flow2)} · ${runtimeText(flow2.runtimeState)}`, width, profile);
    if (height < 5)
      return [header, truncateTo(current ? `${statusGlyph(current.state, profile)} ${current.label}` : "No active stage", width, profile)].slice(0, height);
    const goal = truncateTo(`Goal: ${safeText(flow2.goalSummary)}`, width, profile);
    const treeRows = visibleRows(flow2, { ...options.collapsed === undefined ? {} : { collapsed: options.collapsed }, ...options.includeSkipped === undefined ? {} : { includeSkipped: options.includeSkipped } });
    const rows = treeRows.map((row) => {
      const entry = row.node;
      const indent = row.depth === 0 ? "" : `${"  ".repeat(row.depth)}${profile === "ascii" ? "|- " : "├─ "}`;
      return `${selectedId === entry.id ? profile === "ascii" ? "> " : "› " : "  "}${indent}${statusGlyph(entry.state, profile)} ${truncateTo(entry.label, Math.max(1, width - 4 - indent.length), profile)}`;
    });
    const footer = truncateTo("↑↓ Navigate  Tab Details  f Current  r History  ? Help  Esc Close", width, profile);
    const maxRows = Math.max(1, height - 3);
    const selectedIndex = Math.max(0, treeRows.findIndex((row) => row.node.id === selectedId));
    const maxOffset = Math.max(0, rows.length - maxRows);
    let offset = Math.max(0, Math.min(maxOffset, Math.floor(options.scrollOffset ?? 0)));
    if (offset === 0 && (selectedIndex < offset || selectedIndex >= offset + maxRows))
      offset = Math.max(0, Math.min(maxOffset, selectedIndex - maxRows + 1));
    return [header, goal, ...rows.slice(offset, offset + maxRows), footer].slice(0, height);
  }
  if (flow2.nodes.some((node) => node.children !== undefined && node.children.length > 0)) {
    return renderTaskGraph(flow2, options, profile);
  }
  if (width < 100) {
    const nodes = flow2.nodes.filter((entry) => options.includeSkipped === true || entry.state !== "skipped");
    const lines = [
      truncateTo(`Workflow / ${safeText(flow2.name)}   ${progressOf2(flow2)} · ${runtimeText(flow2.runtimeState)}`, width, profile),
      truncateTo(`Goal: ${safeText(flow2.goalSummary)}`, width, profile)
    ];
    const tree = new TreeList(options.theme ?? plainTheme(), {
      nodes: nodes.map((entry) => ({
        id: entry.id,
        label: `${statusGlyph(entry.state, profile)} ${entry.label}`,
        ...entry.agent === undefined ? {} : { meta: entry.agent },
        selectable: entry.state !== "skipped",
        ...entry.children === undefined ? {} : { children: entry.children.map((child) => ({ id: child.id, label: `${statusGlyph(child.state, profile)} ${child.label}` })) }
      })),
      collapsed: options.collapsed ?? new Set,
      ...selectedId === undefined ? {} : { selectedId },
      ascii: profile === "ascii",
      maxLines: Math.max(1, height - 3)
    });
    return [...lines, ...tree.render(Math.max(1, width))].slice(0, height);
  }
  return renderTwoColumn(flow2, options, profile);
}

// src/workflow/ui/controller.ts
function normalizeKey(data) {
  switch (data) {
    case "\x1BOA":
    case "\x1B[A":
      return "ArrowUp";
    case "\x1BOB":
    case "\x1B[B":
      return "ArrowDown";
    case "\x1BOC":
    case "\x1B[C":
      return "ArrowRight";
    case "\x1BOD":
    case "\x1B[D":
      return "ArrowLeft";
    case "\x1B[5~":
      return "PageUp";
    case "\x1B[6~":
      return "PageDown";
    default:
      break;
  }
  if (data.startsWith("\x1B[")) {
    const arrow = /^\x1b\[(?:1;)?(\d+)?(?::(\d+))?([ABCD])$/u.exec(data);
    if (arrow !== null) {
      if (arrow[2] === "3")
        return "";
      return { A: "ArrowUp", B: "ArrowDown", C: "ArrowRight", D: "ArrowLeft" }[arrow[3]];
    }
    const tilde = /^\x1b\[(\d+)(?:;(\d+))?(?::(\d+))?~$/u.exec(data);
    if (tilde !== null) {
      if (tilde[3] === "3")
        return "";
      if (tilde[1] === "5")
        return "PageUp";
      if (tilde[1] === "6")
        return "PageDown";
      return data;
    }
    const csiU = /^\x1b\[(\d+)(?:;(\d+))?(?::(\d+))?u$/u.exec(data);
    if (csiU !== null) {
      if (csiU[3] === "3")
        return "";
      const code = Number.parseInt(csiU[1], 10);
      const modifier = csiU[2] === undefined ? 1 : Number.parseInt(csiU[2], 10);
      const ctrl = (modifier - 1 & 4) !== 0;
      if (ctrl && (code === 67 || code === 99))
        return "\x03";
      if (code === 27)
        return "\x1B";
      if (code === 13)
        return "\r";
      if (code === 9)
        return "\t";
      if (code === 32)
        return " ";
      return data;
    }
  }
  return data;
}
function initialState(flow2) {
  return {
    open: false,
    view: "flow",
    ...flow2 === undefined ? {} : { selectedId: currentNode(flow2)?.id ?? flow2.nodes[0]?.id },
    focusPane: "flow",
    collapsed: new Set,
    scrollOffset: 0,
    followCurrent: true,
    includeSkipped: false,
    history: []
  };
}

class WorkflowUiController {
  state;
  flow;
  unsubscribe;
  timer;
  renderCallback;
  lastRenderAt = 0;
  lastWidth = 120;
  lastHeight = 24;
  uiTheme;
  coalesceMs;
  profile;
  boundRunId;
  constructor(flow2, options = {}) {
    this.state = initialState(flow2);
    this.flow = flow2;
    this.coalesceMs = Math.max(0, options.coalesceMs ?? 0);
    this.profile = options.profile ?? "unicode";
    this.uiTheme = options.theme;
    this.boundRunId = flow2?.runId;
  }
  setFlow(flow2) {
    if (flow2 !== undefined && this.boundRunId !== undefined && flow2.runId !== this.boundRunId)
      return false;
    if (flow2 !== undefined && this.flow !== undefined && flow2.runId === this.flow.runId) {
      if (flow2.epoch < this.flow.epoch)
        return false;
      if (flow2.epoch === this.flow.epoch && flow2.seq <= this.flow.seq)
        return false;
    }
    this.flow = flow2;
    const exists = flow2 === undefined ? false : nodeById(flow2, this.state.selectedId) !== undefined;
    if (!exists)
      this.state.selectedId = flow2 === undefined ? undefined : currentNode(flow2)?.id ?? flow2.nodes[0]?.id;
    if (this.state.followCurrent && flow2 !== undefined)
      this.state.selectedId = currentNode(flow2)?.id ?? this.state.selectedId;
    return true;
  }
  applyProjection(flow2) {
    if (!this.setFlow(flow2))
      return false;
    this.scheduleRender();
    return true;
  }
  setRenderer(callback) {
    this.renderCallback = callback;
  }
  scheduleRender() {
    if (this.renderCallback === undefined)
      return;
    if (this.coalesceMs === 0) {
      this.lastRenderAt = Date.now();
      this.renderCallback(this.flow);
      return;
    }
    if (this.timer !== undefined)
      return;
    const delay = Math.max(0, this.coalesceMs - (Date.now() - this.lastRenderAt));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.lastRenderAt = Date.now();
      this.renderCallback?.(this.flow);
    }, delay);
    this.timer.unref?.();
  }
  attach(events) {
    this.detach();
    const handler = (data) => {
      if (data === null || typeof data !== "object")
        return;
      const flow2 = data.flowV320;
      if (flow2 === undefined)
        return;
      this.applyProjection(flow2);
      return;
    };
    const result = events.on("workflow:projection:v2", handler);
    this.unsubscribe = typeof result === "function" ? result : () => {
      return;
    };
    return this.unsubscribe;
  }
  detach() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
  setTheme(theme) {
    this.uiTheme = theme;
  }
  open(view = "flow") {
    this.state.open = true;
    this.state.view = view;
    if (view === "flow")
      this.state.focusPane = "flow";
  }
  close() {
    this.state.open = false;
    this.state.view = "flow";
  }
  handleKey(rawKey) {
    const key = normalizeKey(rawKey);
    const flow2 = this.flow;
    if (key === "q" || key === "\x03" || key === "ctrl+c")
      return { handled: true, close: true };
    if (key === "\x1B" || key === "escape") {
      if (this.state.view !== "flow") {
        this.state.view = "flow";
        this.state.focusPane = "flow";
        this.state.scrollOffset = 0;
        return { handled: true, view: "flow" };
      }
      return { handled: true, close: true };
    }
    if (key === "?") {
      this.state.view = this.state.view === "help" ? "flow" : "help";
      this.state.scrollOffset = 0;
      return { handled: true, view: this.state.view };
    }
    if (key === "r") {
      this.state.view = "history";
      this.state.scrollOffset = 0;
      return { handled: true, view: "history" };
    }
    if (key === "s") {
      this.state.includeSkipped = !this.state.includeSkipped;
      return { handled: true };
    }
    if (key === "f") {
      this.state.followCurrent = true;
      this.state.selectedId = flow2 === undefined ? undefined : currentNode(flow2)?.id ?? this.state.selectedId;
      this.state.view = "flow";
      return { handled: true, selectedId: this.state.selectedId, view: "flow" };
    }
    if (key === "\t" || key === "tab") {
      if (this.state.view === "details") {
        this.state.view = "flow";
        this.state.focusPane = "flow";
      } else {
        this.state.focusPane = this.state.focusPane === "flow" ? "details" : "flow";
        this.state.view = this.state.focusPane === "details" ? "details" : "flow";
      }
      this.state.scrollOffset = 0;
      return { handled: true, view: this.state.view };
    }
    if (key === "\r" || key === "enter") {
      if (this.state.view === "history" || this.state.view === "help")
        return { handled: true };
      if (flow2 === undefined)
        return { handled: true };
      const selected = this.state.selectedId ?? currentNode(flow2)?.id;
      this.state.selectedId = selected;
      this.state.focusPane = "details";
      this.state.view = "details";
      this.state.scrollOffset = 0;
      return { handled: true, selectedId: selected, view: "details" };
    }
    if (key === "ArrowUp" || key === "\x1B[A" || key === "k") {
      if (this.state.view === "history") {
        const revisions = this.state.history.map((entry) => entry.revision);
        const index = this.state.selectedRevision === undefined ? 0 : revisions.indexOf(this.state.selectedRevision);
        const next = revisions[Math.max(0, index - 1)];
        if (next !== undefined)
          this.state.selectedRevision = next;
        return { handled: true, view: "history" };
      }
      if (this.state.view === "details") {
        this.state.scrollOffset = Math.max(0, this.state.scrollOffset - 1);
      } else if (flow2 !== undefined) {
        this.state.followCurrent = false;
        this.state.selectedId = nextId(flow2, this.state.selectedId, -1, { collapsed: this.state.collapsed, includeSkipped: this.state.includeSkipped });
      }
      return { handled: true, ...this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId } };
    }
    if (key === "ArrowDown" || key === "\x1B[B" || key === "j") {
      if (this.state.view === "history") {
        const revisions = this.state.history.map((entry) => entry.revision);
        const index = this.state.selectedRevision === undefined ? 0 : revisions.indexOf(this.state.selectedRevision);
        const next = revisions[Math.min(revisions.length - 1, index + 1)];
        if (next !== undefined)
          this.state.selectedRevision = next;
        return { handled: true, view: "history" };
      }
      if (this.state.view === "details") {
        this.state.scrollOffset += 1;
      } else if (flow2 !== undefined) {
        this.state.followCurrent = false;
        this.state.selectedId = nextId(flow2, this.state.selectedId, 1, { collapsed: this.state.collapsed, includeSkipped: this.state.includeSkipped });
      }
      return { handled: true, ...this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId } };
    }
    const page = Math.max(1, this.lastHeight - 7);
    if (key === "PageUp") {
      this.state.scrollOffset = Math.max(0, this.state.scrollOffset - page);
      return { handled: true };
    }
    if (key === "PageDown") {
      this.state.scrollOffset += page;
      return { handled: true };
    }
    if (key === "ArrowLeft" || key === "h") {
      if (this.state.view === "details" || this.state.view === "history") {
        this.state.view = "flow";
        this.state.focusPane = "flow";
        this.state.scrollOffset = 0;
        return { handled: true, view: "flow" };
      }
      const selected = flow2 === undefined || this.state.selectedId === undefined ? undefined : nodeById(flow2, this.state.selectedId);
      if (selected !== undefined && (selected.children?.length ?? 0) > 0)
        this.state.collapsed.add(selected.id);
      else if (flow2 !== undefined && this.state.selectedId !== undefined) {
        const row = visibleRows(flow2, { collapsed: this.state.collapsed, includeSkipped: this.state.includeSkipped }).find((entry) => entry.node.id === this.state.selectedId);
        if (row?.parentId !== undefined)
          this.state.selectedId = row.parentId;
      }
      return { handled: true, ...this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId } };
    }
    if (key === "ArrowRight" || key === "l") {
      const selected = flow2 === undefined || this.state.selectedId === undefined ? undefined : nodeById(flow2, this.state.selectedId);
      if (selected !== undefined && (selected.children?.length ?? 0) > 0) {
        if (this.state.collapsed.has(selected.id))
          this.state.collapsed.delete(selected.id);
        else {
          this.state.focusPane = "details";
          this.state.view = "details";
          this.state.scrollOffset = 0;
        }
      } else {
        this.state.focusPane = "details";
        this.state.view = "details";
        this.state.scrollOffset = 0;
      }
      return { handled: true, ...this.state.selectedId === undefined ? {} : { selectedId: this.state.selectedId }, view: this.state.view };
    }
    return { handled: false };
  }
  render(width, height) {
    this.lastWidth = width;
    this.lastHeight = height;
    const flow2 = this.flow;
    if (flow2 === undefined)
      return ["No active workflow."];
    const options = {
      width,
      height,
      profile: this.profile,
      ...this.uiTheme === undefined ? {} : { theme: this.uiTheme },
      ...this.state.selectedId === undefined ? {} : { selection: this.state.selectedId },
      focus: this.state.view === "help" ? "help" : this.state.view === "history" ? "history" : this.state.view === "details" ? "details" : "flow",
      focusPane: this.state.focusPane,
      collapsed: this.state.collapsed,
      scrollOffset: this.state.scrollOffset,
      includeSkipped: this.state.includeSkipped,
      history: this.state.history,
      ...this.state.selectedRevision === undefined ? {} : { selectedRevision: this.state.selectedRevision }
    };
    if (this.state.view === "history")
      return renderHistory(this.state.history, { name: flow2.name, ...this.state.selectedRevision === undefined ? {} : { selectedRevision: this.state.selectedRevision }, width, height, profile: this.profile });
    return renderDashboard(flow2, options);
  }
}
function createOverlayComponent(controller, done, tui) {
  let disposed = false;
  const terminalRows = () => {
    const rows = tui?.terminal?.rows;
    return typeof rows === "number" && Number.isFinite(rows) && rows > 0 ? Math.floor(rows) : undefined;
  };
  return {
    render(width, height) {
      const available = height ?? terminalRows() ?? 30;
      const budget = height === undefined && terminalRows() !== undefined ? Math.max(1, Math.floor(available * 0.8)) : Math.max(1, available);
      return controller.render(Math.min(width, 140), budget);
    },
    handleInput(data) {
      const result = controller.handleKey(data);
      if (result.handled && result.close === true)
        done("closed");
    },
    invalidate() {},
    dispose() {
      if (disposed)
        return;
      disposed = true;
      controller.close();
    }
  };
}

// src/workflow/host.ts
var READ_ONLY_TOOLS = new Set(["read", "grep", "find", "glob", "ls", "web_search"]);
var RESEARCH_TOOLS = new Set(["surf_read", "surf_oracle_status", "surf_oracle_result", "surf_oracle_ask"]);
var WORKFLOW_TOOLS = new Set(["workflow"]);
var RESEARCH_READ_TOOL = "research_read";
var SURF_ORACLE_ALLOWED_KEYS = new Set(["prompt", "model", "effort", "follow"]);
function settings(agentDir) {
  try {
    const raw = JSON.parse(readFileSync10(path11.join(agentDir, "workflows", "settings.json"), "utf8"));
    const projectRoots = Array.isArray(raw.projectRoots) ? raw.projectRoots.filter((root) => typeof root === "string") : [];
    const mode = raw.mode === "native" || raw.mode === "auto" || raw.mode === "pinned" ? raw.mode : undefined;
    const pinnedId = typeof raw.pinnedId === "string" ? raw.pinnedId : typeof raw.pinnedWorkflowId === "string" ? raw.pinnedWorkflowId : undefined;
    const uiRaw = raw.ui !== null && typeof raw.ui === "object" && !Array.isArray(raw.ui) ? raw.ui : undefined;
    const iconProfileRaw = uiRaw?.iconProfile ?? raw.iconProfile;
    const iconProfile = iconProfileRaw === "unicode" || iconProfileRaw === "ascii" || iconProfileRaw === "nerd" ? iconProfileRaw : undefined;
    const preauthorizedScopes = Array.isArray(raw.preauthorizedScopes) ? raw.preauthorizedScopes.flatMap((entry) => {
      if (entry === null || typeof entry !== "object")
        return [];
      const value = entry;
      if (typeof value.root !== "string" || !Array.isArray(value.allowedPaths) || value.allowedPaths.some((item) => typeof item !== "string"))
        return [];
      const maxRisk = value.maxRisk === "simple" || value.maxRisk === "standard" || value.maxRisk === "complex" ? value.maxRisk : undefined;
      return [{ root: value.root, allowedPaths: value.allowedPaths, ...maxRisk === undefined ? {} : { maxRisk } }];
    }) : [];
    return { projectRoots, preauthorizedScopes, ...mode === undefined ? {} : { mode }, ...pinnedId === undefined ? {} : { pinnedId }, ...iconProfile === undefined ? {} : { iconProfile } };
  } catch {
    return { projectRoots: [], preauthorizedScopes: [] };
  }
}
function canonical(value) {
  try {
    return realpathSync4(value);
  } catch {
    return;
  }
}
function normalizeProjectPath2(root, raw) {
  const cleaned = raw.trim().replace(/\\/gu, "/");
  if (cleaned.length === 0 || cleaned.includes("\x00"))
    return;
  const absolute = path11.isAbsolute(cleaned) ? path11.resolve(cleaned) : path11.resolve(root, cleaned);
  const relative = path11.relative(root, absolute);
  if (relative.length === 0 || relative === ".." || relative.startsWith(`..${path11.sep}`) || path11.isAbsolute(relative))
    return;
  return relative.split(path11.sep).join("/");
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
  const dir = path11.join(agentDir, "workflows", "v3", "workspace-intents");
  mkdirSync3(dir, { recursive: true, mode: 448 });
  writeFileSync2(path11.join(dir, `${intent.operationId}.json`), `${JSON.stringify(intent, null, 2)}
`, { mode: 384 });
}
function createEventTransport(pi) {
  if (pi.events?.emit === undefined || pi.events?.on === undefined)
    return;
  let epoch = "";
  const send = (method, params) => new Promise((resolve) => {
    const callId = randomUUID3();
    const topic = `jackice:subagents:v2:reply:${callId}`;
    let settled = false;
    let timer;
    let unsubscribe;
    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (typeof unsubscribe === "function")
        unsubscribe();
      unsubscribe = undefined;
    };
    const finish = (reply) => {
      if (settled)
        return;
      settled = true;
      cleanup();
      const value = reply;
      if (typeof value.epoch === "string" && value.epoch.length > 0)
        epoch = value.epoch;
      resolve({
        ok: value.ok === true,
        ...value.result === undefined ? {} : { result: value.result },
        ...value.error === undefined ? {} : { error: { code: value.error.code ?? "UNKNOWN", message: value.error.message ?? "runtime error" } }
      });
    };
    unsubscribe = pi.events.on(topic, (data) => finish(data));
    timer = setTimeout(() => finish({ ok: false, error: { code: "UNAVAILABLE", message: `runtime timeout: ${method}` } }), 120000);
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
  return {
    async request(method, params) {
      if (method !== "hello" && epoch === "") {
        const hello = await send("hello", {});
        if (!hello.ok)
          return hello;
      }
      return send(method, params);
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
    let timer;
    let unsubscribe;
    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (typeof unsubscribe === "function")
        unsubscribe();
      unsubscribe = undefined;
    };
    const finishOnce = (done) => {
      cleanup();
      finish(done);
    };
    unsubscribe = pi.events.on(`jackice:approval-gate:activity:v1:reply:${id}`, (data) => {
      finishOnce(() => {
        const reply = data;
        if (reply.ok === true)
          resolve(reply.result);
        else
          reject(new Error(`${reply.error?.code ?? "GATE_LEASE_ERROR"}: ${reply.error?.message ?? method}`));
      });
    });
    timer = setTimeout(() => finishOnce(() => reject(new Error("GATE_LEASE_TIMEOUT"))), 1e4);
    timer.unref?.();
    try {
      pi.events.emit("jackice:approval-gate:activity:v1:request", { v: 1, id, method, params });
    } catch (error) {
      finishOnce(() => reject(error instanceof Error ? error : new Error(String(error))));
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
    async open(_root, baseOid, operationId) {
      const opened = await client.workspaceOpen({ operationId: operationId ?? randomUUID3(), baseOid });
      return { path: opened.root, baseOid, workspaceRef: opened.workspaceRef };
    },
    async close(input) {
      return client.workspaceClose({ operationId: input.operationId, ref: input.ref, disposition: input.disposition });
    }
  };
}
function createRuntimeOperationLookup(pi) {
  const transport = createEventTransport(pi);
  if (transport === undefined)
    return;
  const client = new WorkflowRuntimeClient(transport);
  return {
    async getByOperation(operationId, ownerRef) {
      const result = await client.getByOperation(operationId, ownerRef);
      if (result.state === "found") {
        return {
          state: result.state,
          receipt: {
            members: result.receipt.members.map((entry) => ({ index: entry.index, ref: entry.ref }))
          }
        };
      }
      return { state: result.state, ...result.state === "unknown" && result.reason !== undefined ? { reason: result.reason } : {} };
    },
    async cancel(ref, commandId) {
      const result = await client.cancel(ref, commandId);
      return result !== null && typeof result === "object" && !Array.isArray(result) ? result : {};
    },
    async wait(ref) {
      const result = await client.wait(ref);
      return result !== null && typeof result === "object" && !Array.isArray(result) ? result : {};
    },
    async confirmCleanup(ref) {
      const result = await client.confirmCleanup(ref);
      return result !== null && typeof result === "object" && !Array.isArray(result) ? result : {};
    }
  };
}
var RUNTIME_ACTIVE_STATES = new Set(["queued", "starting", "running", "cancelling"]);
var RUNTIME_TERMINAL_STATES2 = new Set(["succeeded", "failed", "cancelled", "interrupted"]);
async function waitRuntimeTerminal(client, ref, timeoutMs = 120000) {
  const startedAt = Date.now();
  for (let round = 0;round < 1e4; round += 1) {
    const raw = await client.wait(ref);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw))
      throw new RuntimeContractError("INVALID_RESPONSE", "wait result must be an object");
    const result = raw;
    const state = typeof result.state === "string" ? result.state : "";
    if (RUNTIME_TERMINAL_STATES2.has(state)) {
      if (result.runId !== ref.runId || result.attemptId !== ref.attemptId) {
        throw new RuntimeContractError("ATTEMPT_MISMATCH", `ATTEMPT_MISMATCH: terminal result identity mismatch: ${String(result.runId)}/${String(result.attemptId)}`);
      }
      return result;
    }
    if (!RUNTIME_ACTIVE_STATES.has(state))
      throw new RuntimeContractError("INVALID_RESPONSE", `INVALID_RESPONSE: unexpected task state: ${state || "missing"}`);
    if (Date.now() - startedAt > timeoutMs)
      throw new RuntimeContractError("TIMEOUT", `TIMEOUT: agent task timeout: ${ref.runId}/${ref.attemptId}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new RuntimeContractError("TIMEOUT", `TIMEOUT: agent task wait limit: ${ref.runId}/${ref.attemptId}`);
}
function createRuntimeAgentPort(pi) {
  const transport = createEventTransport(pi);
  if (transport === undefined)
    return;
  const client = new WorkflowRuntimeClient(transport);
  return {
    requiresReceiptFields: true,
    async listRoles() {
      const agents = await client.listAgents();
      return agents.map((agent) => agent.agentId);
    },
    async listBindings() {
      const agents = await client.listAgents();
      return agents.map((agent) => ({ agentId: agent.agentId, agentDigest: agent.agentDigest, ...agent.resourceManifestDigest === undefined ? {} : { resourceManifestDigest: agent.resourceManifestDigest } }));
    },
    async run(input) {
      const agents = await client.listAgents(input.agent);
      const binding = agents[0];
      if (binding === undefined)
        throw new RuntimeContractError("NOT_FOUND", `agent role not available: ${input.agent}`);
      if (binding.agentId !== input.agent)
        throw new RuntimeContractError("CONFLICT", "AGENT_BINDING_ROLE_MISMATCH: listAgents returned another role");
      if (input.expectedAgentDigest !== undefined && binding.agentDigest !== input.expectedAgentDigest)
        throw new RuntimeContractError("ROLE_DIGEST_DRIFT", `agent digest drifted for ${input.agent}`);
      if (input.agent === "main")
        throw new RuntimeContractError("INVALID_REQUEST", "main must not be delegated");
      const operationId = input.operationId ?? randomUUID3();
      const redGreenCheckIds = Object.entries(input.run.checks).filter(([, check]) => check.phase === "red-green").map(([id]) => id);
      const availableChecks = input.output.type === "plan" ? redGreenCheckIds.join(", ") : Object.keys(input.run.checks).join(", ");
      const editRequirement = input.task.includes("implement green") ? `
You MUST modify only the implementation source files for the current task using edit/write so the named checks pass. Do NOT modify or add test files unless the current task explicitly requires test changes; keep existing tests unchanged when they already define the expected behavior. Do NOT implement behavior belonging to other plan tasks.` : input.task.includes("write failing test") ? `
This is the RED phase: do NOT modify implementation source files. Keep all files unchanged when the existing test already fails; if a failing test is missing, create only the test file and never implementation code. Report red.` : "";
      const requirementInput = input.inputs.find((value) => value !== null && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.acceptance));
      const exactAcceptance = (input.output.type === "spec" || input.output.type === "plan") && requirementInput !== undefined ? input.output.type === "spec" ? ` The spec acceptance array MUST contain exactly these requirement strings verbatim (same wording, no paraphrase): ${JSON.stringify(requirementInput.acceptance)}.` : ` Plan tasks MUST cover acceptance strings verbatim (same wording, no paraphrase) across tasks[].acceptance: ${JSON.stringify(requirementInput.acceptance)}.${input.run.delivery === "code" ? " Plan tasks MUST also assign each available checkId to exactly one task in tasks[].checkIds (never assign the same red-green checkId to multiple tasks); keep integration checkIds only on the final integration task if available." : ""}` : "";
      const planRule = input.output.type === "plan" ? input.run.delivery === "code" ? ` Allowed paths: ${JSON.stringify(input.run.allowedPaths)}. Every task ownedPaths must stay within allowedPaths and use existing repository paths. Do NOT create test-only tasks or put test-only ownedPaths; every task must implement behavior in an implementation source path and include at least one red-green checkId. Do not instruct tasks to add or modify tests unless the user goal explicitly requires test changes. Use ONLY these red-green checkIds in plan tasks: ${redGreenCheckIds.join(", ") || "(none)"}; assign each red-green checkId to exactly one task and never reuse one checkId across tasks. Do NOT mention or require integration verification, integration checks, or integration.tap in plan task acceptance/checkIds; the verify stage runs integration checks.` : ` Allowed paths: ${JSON.stringify(input.run.allowedPaths)}. This is a document delivery plan; list concrete document delivery tasks with acceptance criteria and keep ownedPaths within allowedPaths. Do not invent code test checkIds for document delivery.` : "";
      const prompt = `${input.task}${editRequirement}
Return only a JSON object for artifact type ${input.output.type} with shape ${artifactShape(input.output.type)}${availableChecks.length === 0 ? "" : `. Available checkIds: ${availableChecks}`}${input.inputs.length === 0 ? "" : `. Inputs: ${JSON.stringify(input.inputs)}`}.${planRule}${exactAcceptance} Do not add markdown fences.`;
      if (input.access === "write" && input.run.workspaceRef === undefined)
        throw new RuntimeContractError("INVALID_REQUEST", "write delegation requires managed workspaceRef");
      if (input.authorizeOperation !== undefined && !await input.authorizeOperation()) {
        throw new RuntimeContractError("OPERATION_CANCELLED", "operation admission revoked before delegate");
      }
      const receipt = await client.delegate({
        operationId,
        goal: `${input.run.workflowId} ${input.stageId}`,
        mode: "foreground",
        ...input.run.workspaceRef === undefined ? {} : { workspace: input.run.workspaceRef },
        tasks: [{ agent: input.agent, task: prompt, access: input.access, expectedAgentDigest: input.expectedAgentDigest ?? binding.agentDigest }]
      });
      const member = receipt.members[0];
      if (member === undefined)
        throw new RuntimeContractError("INVALID_RESPONSE", "agent delegation receipt missing member");
      const run = await waitRuntimeTerminal(client, member.ref);
      if (run.runId !== member.ref.runId || run.attemptId !== member.ref.attemptId || run.agentId !== undefined && run.agentId !== input.agent) {
        throw new RuntimeContractError("AGENT_RECEIPT_ATTEMPT_MISMATCH", `agent attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.state !== "succeeded") {
        throw new RuntimeContractError(run.state === "failed" ? "AGENT_STATE_FAILED" : run.state === "cancelled" || run.state === "interrupted" ? "AGENT_STATE_CANCELLED" : "AGENT_STATE_UNKNOWN", `agent attempt ${String(run.state)}: ${String(run.error ?? "")}`);
      }
      if (run.agentId !== input.agent) {
        throw new RuntimeContractError("AGENT_RECEIPT_ATTEMPT_MISMATCH", `agent attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.agentDigest !== undefined && run.agentDigest !== binding.agentDigest)
        throw new RuntimeContractError("AGENT_RECEIPT_DIGEST_MISMATCH", "agent digest drifted");
      let content = run.structured;
      if (content === undefined && typeof run.output === "string")
        content = parseJsonOutput(run.output);
      return {
        content,
        attempt: member.ref,
        role: input.agent,
        epoch: input.run.epoch ?? 1,
        agentDigest: binding.agentDigest,
        state: "succeeded"
      };
    }
  };
}
function createRuntimeReviewer(pi) {
  const transport = createEventTransport(pi);
  if (transport === undefined)
    return;
  const client = new WorkflowRuntimeClient(transport);
  return {
    requiresReceiptFields: true,
    async review(input) {
      const reviewerId = input.agent;
      const agents = await client.listAgents(reviewerId);
      const reviewer = agents[0];
      if (reviewer === undefined)
        throw new RuntimeContractError("NOT_FOUND", `reviewer role not available: ${reviewerId}`);
      if (reviewer.agentId !== reviewerId)
        throw new RuntimeContractError("CONFLICT", "REVIEWER_BINDING_ROLE_MISMATCH: listAgents returned another role");
      if (input.expectedAgentDigest !== undefined && reviewer.agentDigest !== input.expectedAgentDigest)
        throw new RuntimeContractError("ROLE_DIGEST_DRIFT", `reviewer digest drifted for ${reviewerId}`);
      const operationId = input.operationId ?? randomUUID3();
      const targetArtifact = input.run.artifacts.find((entry) => entry.id === input.target);
      const targetBytes = targetArtifact === undefined ? "" : ` targetArtifact=${JSON.stringify({ id: targetArtifact.id, type: targetArtifact.type, digest: targetArtifact.digest, content: targetArtifact.content })}`;
      const inputBytes = input.inputs === undefined || input.inputs.length === 0 ? "" : ` inputs=${JSON.stringify(input.inputs)}`;
      const spec = [...input.run.artifacts].reverse().find((entry) => entry.type === "spec");
      const plan = [...input.run.artifacts].reverse().find((entry) => entry.type === "plan");
      const requirements = [...input.run.artifacts].reverse().find((entry) => entry.type === "requirements");
      const reviewContext = JSON.stringify({
        allowedPaths: input.run.allowedPaths,
        acceptance: requirements?.content ?? null,
        spec: spec?.content ?? null,
        plan: plan?.content ?? null,
        checks: input.run.checkRecords.slice(-30).map((record2) => ({
          checkId: record2.checkId,
          phase: record2.phase,
          passed: record2.passed,
          exitCode: record2.evidence.exitCode,
          cleanup: record2.evidence.cleanup,
          ...record2.evidence.commandDigest === undefined ? {} : { commandDigest: record2.evidence.commandDigest },
          ...record2.inputDigests === undefined ? {} : { inputDigests: record2.inputDigests }
        }))
      }).slice(0, 16000);
      const planReviewRule = input.target.split("@")[0] === "plan" ? " Plan review rule: integration-phase checks are executed by the verify stage after the task loop; plan tasks must assign only red-green checks and must not be failed merely for omitting integration-phase checks from tasks. Do not require integration tap during task execution." : input.target.split("@")[0] === "changeset" ? " Changeset/task review rule: integration-phase checks are executed by the verify stage after all plan tasks complete. Do not fail a task changeset review because integration.tap or integration check is not yet present; evaluate the task implementation and its assigned red-green checks only." : "";
      const contextBytes = ` reviewContext=${reviewContext}`;
      const prompt = `Independently review ${input.target} at ${input.run.root}. packageDigest=${input.packageDigest}. changedPaths=${input.changedPaths.join(", ")}.${targetBytes}${inputBytes}${contextBytes}${planReviewRule} Return only JSON: {"version":1,"verdict":"pass|fail|blocked","dimensions":{"spec":"pass|fail|not_applicable","quality":"pass|fail|not_applicable"},"summary":"...","findings":[{"id":"string","severity":"low|medium|high|critical","message":"string","evidenceRefs":["string"]}],"coverage":[${input.changedPaths.map((entry) => JSON.stringify(entry)).join(",")}${input.changedPaths.length === 0 ? "" : ","}"${input.target.split("@")[0]}"],"reviewedPackageDigest":"${input.packageDigest}"}. findings severity must be exactly one of low|medium|high|critical; findings must be [] when there are no problems. coverage must contain the target id and every changed path; if there are no problems use verdict pass, both dimensions pass (quality may be not_applicable only for document review), and findings MUST be exactly []. If you include any finding, every finding object MUST contain non-empty string id, severity, message, evidenceRefs array; findings without id are invalid.`;
      if (input.authorizeOperation !== undefined && !await input.authorizeOperation()) {
        throw new RuntimeContractError("OPERATION_CANCELLED", "operation admission revoked before delegate");
      }
      const receipt = await client.delegate({
        operationId,
        goal: `independent review ${input.stageId}`,
        mode: "foreground",
        ...input.run.workspaceRef === undefined ? {} : { workspace: input.run.workspaceRef },
        tasks: [{ agent: reviewerId, task: prompt, access: "read", expectedAgentDigest: input.expectedAgentDigest ?? reviewer.agentDigest }]
      });
      const member = receipt.members[0];
      if (member === undefined)
        throw new RuntimeContractError("INVALID_RESPONSE", "review delegation receipt missing member");
      const run = await waitRuntimeTerminal(client, member.ref);
      if (run.runId !== member.ref.runId || run.attemptId !== member.ref.attemptId || run.agentId !== undefined && run.agentId !== reviewerId) {
        throw new RuntimeContractError("REVIEW_RECEIPT_ATTEMPT_MISMATCH", `review attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.state !== "succeeded") {
        throw new RuntimeContractError(run.state === "failed" ? "REVIEWER_FAILED" : run.state === "cancelled" || run.state === "interrupted" ? "REVIEWER_CANCELLED" : "REVIEWER_UNKNOWN", `review attempt ${String(run.state)}: ${String(run.error ?? "")}`);
      }
      if (run.agentId !== reviewerId) {
        throw new RuntimeContractError("REVIEW_RECEIPT_ATTEMPT_MISMATCH", `review attempt identity mismatch: ${String(run.error ?? run.state)}`);
      }
      if (run.agentDigest !== undefined && run.agentDigest !== reviewer.agentDigest) {
        throw new RuntimeContractError("REVIEW_RECEIPT_DIGEST_MISMATCH", "reviewer agent digest drifted");
      }
      let raw = run.structured;
      if (raw === undefined && typeof run.output === "string")
        raw = parseJsonOutput(run.output);
      return {
        raw,
        attempt: member.ref,
        fresh: true,
        role: reviewerId,
        epoch: input.run.epoch ?? 1,
        reviewerDigest: reviewer.agentDigest
      };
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
  const moduleDir = path11.dirname(fileURLToPath(import.meta.url));
  const candidates = [path11.resolve(moduleDir, "..", "..", "workflows"), path11.resolve(moduleDir, "..", "workflows"), path11.resolve(moduleDir, "workflows")];
  const defaultPackageWorkflows = candidates.find((candidate) => existsSync9(candidate)) ?? candidates[0];
  const packageWorkflows = deps.packageWorkflows ?? defaultPackageWorkflows;
  let snapshot = buildRegistrySnapshot({ layers: [{ source: "bundled", directory: packageWorkflows }, { source: "global", directory: path11.join(deps.agentDir, "workflows") }], projectTrusted: false });
  let executionConstraint = "default";
  let explicitlyOff = false;
  let sessionSettings = settings(deps.agentDir);
  const initialMode = sessionSettings.mode ?? deps.mode ?? "native";
  const initialPinned = sessionSettings.pinnedId ?? deps.pinnedId;
  let selection = initialMode === "pinned" ? { kind: "pinned", workflowId: initialPinned ?? "" } : initialMode === "auto" ? { kind: "auto" } : { kind: "native" };
  let modeBeforePin = initialMode === "auto" ? "auto" : "native";
  let pendingUse;
  let activeAdmission;
  let autoNativeRequest;
  let explicitUseGuard = false;
  let pinnedMismatchGuard = false;
  let selectionBlockedGuard = false;
  let currentRequest;
  let requestSequence = 0;
  let sessionGeneration = 0;
  const seenRequestIdentities = new Set;
  let batchHasSelect = false;
  let batchHasNativeSideEffect = false;
  let sessionId = "unknown-session";
  let activeRun;
  let stagePrompt;
  const terminalNotified = new Set;
  let widgetShown = false;
  let projectionSeq = 0;
  let pendingGoal;
  let selectedRisk;
  let selectedTarget;
  let activeCtx;
  const presentedApprovals = new Map;
  let managedObligation;
  const acquireDurableRequestAdmission = (admissionId) => {
    const identity = currentRequest?.identity;
    if (identity === undefined)
      return { ok: false, reason: "REQUEST_IDENTITY_UNAVAILABLE" };
    const key = createHash12("sha256").update(`${sessionId}\x00${identity}`).digest("hex");
    const dir = path11.join(deps.agentDir, "workflows", "v3", "admissions");
    mkdirSync3(dir, { recursive: true, mode: 448 });
    const admissionPath = path11.join(dir, `${key}.json`);
    const token = admissionId ?? randomUUID3();
    const tempPath = path11.join(dir, `.${key}.${process.pid}.${token}.tmp`);
    writeFileSync2(tempPath, JSON.stringify({ schema: 1, key, sessionId, identity, admissionId: token, pid: process.pid, status: "pending", createdAt: Date.now() }), { mode: 384 });
    try {
      for (let attempt = 0;attempt < 2; attempt += 1) {
        try {
          linkSync2(tempPath, admissionPath);
          return {
            ok: true,
            handle: {
              key,
              token,
              complete: (runId) => {
                try {
                  const raw = JSON.parse(readFileSync10(admissionPath, "utf8"));
                  if (raw.admissionId !== token)
                    return;
                  const next = { ...raw, status: "active", runId, updatedAt: Date.now() };
                  const tmp = `${admissionPath}.${process.pid}.${token}.tmp`;
                  writeFileSync2(tmp, JSON.stringify(next), { mode: 384 });
                  renameSync2(tmp, admissionPath);
                } catch {}
              },
              release: () => {
                try {
                  const raw = JSON.parse(readFileSync10(admissionPath, "utf8"));
                  if (raw.admissionId === token)
                    unlinkSync3(admissionPath);
                } catch {}
              }
            }
          };
        } catch (error) {
          if (error.code !== "EEXIST")
            throw error;
          let existing;
          try {
            existing = JSON.parse(readFileSync10(admissionPath, "utf8"));
          } catch {
            existing = undefined;
          }
          if (existing?.runId !== undefined)
            return { ok: false, reason: `REQUEST_ALREADY_ADMITTED:${existing.runId}` };
          if (existing?.pid !== undefined && typeof existing.pid === "number") {
            let alive = true;
            try {
              process.kill(existing.pid, 0);
            } catch (killError) {
              alive = killError.code !== "ESRCH";
            }
            if (!alive && attempt === 0) {
              let matchingRun;
              let uncertainRun = false;
              try {
                for (const entry of engine.runIds()) {
                  try {
                    const candidate = engine.load(entry);
                    if (candidate !== undefined && candidate.admissionId === existing.admissionId && typeof candidate.id === "string") {
                      matchingRun = candidate.id;
                      break;
                    }
                  } catch {
                    uncertainRun = true;
                    break;
                  }
                }
              } catch {
                uncertainRun = true;
              }
              if (uncertainRun)
                return { ok: false, reason: "REQUEST_ALREADY_ADMITTED:pending_reconcile_required" };
              if (matchingRun !== undefined)
                return { ok: false, reason: `REQUEST_ALREADY_ADMITTED:${matchingRun}` };
              try {
                const current = JSON.parse(readFileSync10(admissionPath, "utf8"));
                if (current.runId === undefined && current.admissionId === existing.admissionId)
                  unlinkSync3(admissionPath);
              } catch {}
              continue;
            }
          }
          return { ok: false, reason: existing?.runId !== undefined ? `REQUEST_ALREADY_ADMITTED:${existing.runId}` : "REQUEST_ALREADY_ADMITTED:pending" };
        }
      }
      return { ok: false, reason: "REQUEST_ALREADY_ADMITTED:pending" };
    } finally {
      try {
        unlinkSync3(tempPath);
      } catch {}
    }
  };
  let pendingCustomReport;
  let pendingDeliveryCandidate;
  const recordUrlsFromToolResult = (event) => {
    if (activeRun === undefined)
      return;
    const urls = new Set;
    const collect = (value) => {
      if (typeof value === "string") {
        for (const match of value.matchAll(/https?:\/\/[^\s"'<>]+/giu))
          urls.add(match[0].replace(/[),.;]+$/u, ""));
      } else if (Array.isArray(value)) {
        for (const entry of value)
          collect(entry);
      } else if (value !== null && typeof value === "object") {
        for (const entry of Object.values(value))
          collect(entry);
      }
    };
    const toolName = String(event?.toolName ?? "");
    const refs = [];
    for (const candidate of urls) {
      try {
        refs.push(new URL(candidate).href);
      } catch {}
    }
    if (["read", "grep", "find", "glob", "ls"].includes(toolName) && event?.input !== null && typeof event?.input === "object" && !Array.isArray(event.input)) {
      const input = event.input;
      for (const key of ["path", "filePath", "file_path", "filename", "file"]) {
        const value = input[key];
        if (typeof value === "string" && value.trim().length > 0)
          refs.push(value);
      }
    }
    if (refs.length > 0)
      engine.recordObservedEvidence(activeRun, refs);
  };
  const assistantTextOf = (message) => {
    if (message === null || typeof message !== "object")
      return "";
    const content = Array.isArray(message.content) ? message.content : [];
    return content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => String(part.text)).join(`
`).trim();
  };
  const persistedAssistantEntry = (ctx, expectedNormalized, afterLeafId) => {
    const manager = ctx?.sessionManager;
    let entries = [];
    try {
      if (typeof manager?.getBranch === "function")
        entries = manager.getBranch();
      else if (typeof manager?.getEntries === "function")
        entries = manager.getEntries();
    } catch {
      entries = [];
    }
    let searchEntries = entries;
    if (afterLeafId !== undefined) {
      const boundary = entries.findIndex((entry) => entry !== null && typeof entry === "object" && entry.id === afterLeafId);
      if (boundary >= 0)
        searchEntries = entries.slice(boundary + 1);
    }
    const assistants = searchEntries.filter((entry) => entry !== null && typeof entry === "object" && (entry.message?.role === "assistant" || entry.role === "assistant"));
    if (assistants.length === 0)
      return { found: true };
    const match = [...assistants].reverse().find((entry) => {
      const message = entry.message ?? entry;
      return assistantTextOf(message).replace(/\r\n/gu, `
`) === expectedNormalized;
    });
    if (match !== undefined) {
      const message = match.message ?? match;
      return {
        found: true,
        ...typeof match.id === "string" && match.id.length > 0 ? { id: match.id } : {},
        text: assistantTextOf(message),
        ...typeof message.stopReason === "string" ? { stopReason: message.stopReason } : {}
      };
    }
    const latest = assistants[assistants.length - 1];
    const latestMessage = latest.message ?? latest;
    return {
      found: true,
      ...typeof latest.id === "string" && latest.id.length > 0 ? { id: latest.id } : {},
      text: assistantTextOf(latestMessage),
      ...typeof latestMessage.stopReason === "string" ? { stopReason: latestMessage.stopReason } : {}
    };
  };
  const currentSessionSnapshot = () => ({ sessionId, generation: sessionGeneration });
  const sessionStillCurrent = (snapshot2) => sessionId === snapshot2.sessionId && sessionGeneration === snapshot2.generation;
  const reviewer = deps.reviewer ?? createRuntimeReviewer(pi);
  const agentPort = deps.agentPort ?? createRuntimeAgentPort(pi);
  const workspacePort = deps.workspacePort ?? createRuntimeWorkspace(pi);
  const gateLease = deps.gateLease ?? createGateLeasePort(pi);
  const operationLookup = deps.operationLookup ?? createRuntimeOperationLookup(pi);
  const engine = deps.engine ?? new WorkflowEngine({
    agentDir: deps.agentDir,
    ...reviewer === undefined ? {} : { reviewer },
    ...agentPort === undefined ? {} : { agentPort },
    ...gateLease === undefined ? {} : { gateLease },
    ...workspacePort?.close === undefined ? {} : { workspaceClose: { close: workspacePort.close.bind(workspacePort) } },
    ...operationLookup === undefined ? {} : { operationLookup },
    onRunChanged: (run) => {
      if (activeCtx === undefined || run.sessionId !== sessionId)
        return;
      if (legacyRunProblem(run) !== undefined)
        return;
      emitProjection(activeCtx, run);
    }
  });
  const riskAllowed = (preauth, risk) => {
    const order = ["simple", "standard", "complex"];
    const max = preauth.maxRisk ?? "simple";
    return order.indexOf(risk) <= order.indexOf(max);
  };
  const finalCopyBodyOf = (run) => {
    const finalCopy = [...run.artifacts].reverse().find((entry) => entry.id === "final-copy" && entry.type === "document") ?? [...run.artifacts].reverse().find((entry) => entry.type === "document") ?? [...run.artifacts].reverse().find((entry) => entry.type === "report") ?? [...run.artifacts].reverse().find((entry) => entry.type !== "review" && entry.type !== "findings");
    const raw = finalCopy?.content !== null && typeof finalCopy?.content === "object" && !Array.isArray(finalCopy.content) ? finalCopy.content.body : undefined;
    return typeof raw === "string" ? raw.replace(/\r\n/gu, `
`) : undefined;
  };
  const pendingDeliveryPrompt = (run) => {
    const body = finalCopyBodyOf(run);
    return `awaiting visible assistant response delivery. Reply with the approved final-copy body verbatim${body === undefined ? "." : `:
${body}`}`;
  };
  const promptForStage = (run, result) => {
    if (run.status === "completed" || run.status === "cancelled")
      return result.prompt;
    const stagePrompt2 = stagePromptOf(run);
    if (result.action === "awaiting-approval")
      return `${result.prompt ?? stagePrompt2}
STOP_AND_WAIT_FOR_APPROVAL: end your turn now without calling tools or editing files. Wait for /workflow approve ${run.cursor.stageId}.`;
    const reason = result.prompt !== undefined && result.prompt !== stagePrompt2 && !result.prompt.startsWith("stage ") ? `${result.prompt}
` : "";
    return `${reason}${stagePrompt2}`;
  };
  const isPendingResponseDelivery = (run) => run !== undefined && (run.delivery === "document" || run.delivery === "report") && run.target === "response" && run.status === "finalizing" && run.deliveryReceipt?.deliveryStatus === "pending" && (run.delivery === "document" && run.deliveryReceipt?.kind === "response" || run.delivery === "report" && run.deliveryReceipt?.kind === "report");
  const stagePromptOf = (run) => {
    const stage = run.stages.find((entry) => entry.id === run.cursor.stageId);
    if (stage === undefined)
      return "workflow stage unavailable";
    if (stage.kind === "task-loop") {
      if (run.delivery === "document") {
        const htmlTarget = (run.requestedPaths ?? []).some((item) => item.toLowerCase().endsWith(".html"));
        return `stage ${stage.id}: document delivery. Write the approved final-copy content to the authorized requested path with edit/write tools, then call workflow submit to continue. The written file content must match the final-copy body exactly after newline normalization; do not wrap, reformat, or add content during file writing.${htmlTarget ? " Because the requested path is HTML, the final-copy body itself must already be the complete HTML document." : ""}`;
      }
      if (stage.agent !== "main") {
        const nextPhase = run.cursor.step === "green" ? " with phase=green" : run.cursor.step === "red" ? " with phase=red" : "";
        return `stage ${stage.id}: delegated task-loop ${stage.strategy} (executor ${stage.agent}, step=${run.cursor.step}). Call workflow tool action=submit${nextPhase} to run or continue this delegated stage; do not implement this delegated stage directly in main.`;
      }
      return `stage ${stage.id}: task-loop ${stage.strategy}. Inline main must use edit/write tools as needed, then call workflow submit with phase=red when the failing test exists, and phase=green after implementation; non-main stages run automatically.`;
    }
    if (stage.kind === "agent" && stage.agent !== "main") {
      const inputs = (stage.inputs ?? []).map((id) => ({ id, content: run.artifacts.find((a) => a.id === id)?.content }));
      return `stage ${stage.id}: ${stage.task} (delegated executor ${stage.agent}). Call workflow tool action=submit to execute or retry this delegated stage; do not implement this stage directly in main.${inputs.length === 0 ? "" : ` INPUTS:${JSON.stringify(inputs)}`}`;
    }
    if (stage.kind === "agent" && stage.agent === "main") {
      const inputs = (stage.inputs ?? []).map((id) => ({ id, content: run.artifacts.find((a) => a.id === id)?.content }));
      const htmlTarget = (run.requestedPaths ?? []).some((item) => item.toLowerCase().endsWith(".html"));
      const documentRule = run.delivery === "document" ? ` Do not create or modify the final deliverable file in this stage; return the artifact content via workflow submit only. The file may be written only in deliver-file after review.${htmlTarget ? " The final-copy document body must be the exact complete HTML document required by the goal." : ""}` : "";
      const polishRule = stage.id === "polish" && run.delivery === "document" ? " If the independent editorial review produced no blocking findings, copy the reviewed draft body verbatim as final-copy; the subsequent review/final-review stage verifies the final-copy digest before delivery, so changes after polish cannot bypass review." : "";
      const shape = artifactShape(stage.output.type);
      return `stage ${stage.id}: ${stage.task}${inputs.length === 0 ? "" : ` INPUTS:${JSON.stringify(inputs)}`}. Call workflow tool action=submit with content strictly matching ${shape}; every listed field is required and extra alternative shapes are invalid.${documentRule}${polishRule}`;
    }
    if (stage.kind === "review")
      return `stage ${stage.id}: independent review (runs automatically)`;
    if (stage.kind === "approval") {
      const challengeId = run.approvalChallenge?.challengeId;
      if (challengeId !== undefined)
        presentedApprovals.set(`${run.id}:${stage.id}`, challengeId);
      return `stage ${stage.id}: approval required for ${stage.target} approvalDigest=${run.approvalChallenge?.digest ?? "missing"} approvalChallenge=${challengeId ?? "missing"}; STOP_AND_WAIT_FOR_APPROVAL: end your turn now without calling tools or editing files; wait for /workflow approve ${stage.id} ${challengeId ?? ""}`.trim();
    }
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
      return;
    const enforceRequested = activeRun.delivery === "document" && activeRun.target === "project-file" && activeRun.requestedPaths !== undefined && activeRun.requestedPaths.length > 0;
    const validation = validateFormalWritePaths({
      root: activeRun.root,
      paths: [rawPath],
      allowedPaths: activeRun.allowedPaths,
      ...enforceRequested ? { requestedPaths: activeRun.requestedPaths } : {}
    });
    if (!validation.ok)
      return { block: true, reason: `v3 workflow guard: inline write path rejected: ${validation.reason}` };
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
        projectDirectory = path11.join(ctx.cwd, ".pi", "workflows");
    }
    snapshot = buildRegistrySnapshot({
      layers: [
        { source: "bundled", directory: packageWorkflows },
        { source: "global", directory: path11.join(deps.agentDir, "workflows") },
        ...projectDirectory === undefined ? [] : [{ source: "project", directory: projectDirectory }]
      ],
      projectTrusted: trusted,
      revision: snapshot.revision + 1
    });
  };
  const activeSelection = () => {
    if (pendingUse !== undefined)
      return snapshot.select({ selection: { kind: "explicit", workflowId: pendingUse.workflowId } });
    if (selection.kind === "pinned")
      return snapshot.select({ selection });
    return;
  };
  const uiProfile = () => sessionSettings.iconProfile ?? "unicode";
  const historyEntriesOf = (run) => {
    const currentRevision = run.goalRevision ?? run.revision ?? 1;
    const entries = new Map;
    for (const revision of run.revisions ?? []) {
      entries.set(revision.revision, { revision: revision.revision, displayStatus: "Superseded", target: revision.target });
    }
    entries.set(currentRevision, {
      revision: currentRevision,
      displayStatus: run.status === "completed" ? "Completed" : run.status === "cancelled" ? "Cancelled" : "In progress",
      target: run.target
    });
    return [...entries.values()].sort((a, b) => b.revision - a.revision);
  };
  const clearHud = (ctx) => {
    if (typeof ctx.ui?.setWidget === "function") {
      if (widgetShown)
        ctx.ui.setWidget("workflow", undefined);
      widgetShown = false;
      ctx.ui.setStatus?.("workflow", undefined);
      return;
    }
    ctx.ui?.setStatus?.("workflow", undefined);
  };
  const hudLinesFor = (flow2, width) => {
    const profile = uiProfile();
    if (flow2 === undefined) {
      if (pendingUse !== undefined) {
        const loaded = snapshot.get(pendingUse.workflowId);
        const icon = safeIconKey(loaded?.definition.ui?.icon);
        return renderPendingHud(loaded?.definition.name ?? titleOf(pendingUse.workflowId), icon, "use", width, profile);
      }
      if (selection.kind === "pinned") {
        const loaded = snapshot.get(selection.workflowId);
        const icon = safeIconKey(loaded?.definition.ui?.icon);
        return renderPendingHud(loaded?.definition.name ?? titleOf(selection.workflowId), icon, "pin", width, profile);
      }
      return [];
    }
    const elapsed = flow2.startedAt === undefined ? undefined : Date.now() - flow2.startedAt;
    const time = elapsed === undefined ? undefined : formatElapsedHud(elapsed);
    return renderHud(flow2, { width, profile, now: Date.now(), ...time === undefined ? {} : { time }, ...activeRun?.target === "project-file" && activeRun.requestedPaths !== undefined && activeRun.requestedPaths.length > 0 ? { path: activeRun.requestedPaths.join(", ") } : {} });
  };
  const updateHud = (ctx, overrideFlow) => {
    const flow2 = overrideFlow ?? (activeRun === undefined || activeRun.status === "completed" || activeRun.status === "cancelled" ? undefined : buildFlowV320(activeRun, snapshot.revision));
    const terminal = activeRun !== undefined && (activeRun.status === "completed" || activeRun.status === "cancelled");
    const hasPending = pendingUse !== undefined || selection.kind === "pinned";
    if (terminal && !hasPending) {
      clearHud(ctx);
      return;
    }
    if (flow2 === undefined && !hasPending) {
      clearHud(ctx);
      return;
    }
    if (typeof ctx.ui?.setWidget === "function") {
      const profile = uiProfile();
      if (ctx.mode === "tui") {
        ctx.ui.setWidget("workflow", (tui, theme) => {
          let timer;
          const ensureTimer = () => {
            if (timer !== undefined || flow2 === undefined || !ctx.hasUI)
              return;
            timer = setInterval(() => {
              tui?.requestRender?.();
            }, 1000);
            timer.unref?.();
          };
          return {
            render(width) {
              ensureTimer();
              const lines2 = hudLinesFor(flow2, width);
              try {
                const themeLike = theme;
                if (themeLike !== undefined && typeof themeLike.fg === "function" && typeof themeLike.bold === "function") {
                  return styleHudLines(lines2, fromPiTheme(themeLike), profile);
                }
              } catch {}
              return lines2;
            },
            invalidate() {},
            dispose() {
              if (timer !== undefined) {
                clearInterval(timer);
                timer = undefined;
              }
            },
            requestRender() {
              tui?.requestRender?.();
            }
          };
        }, { placement: "aboveEditor" });
      } else {
        ctx.ui.setWidget("workflow", hudLinesFor(flow2, 120), { placement: "aboveEditor" });
      }
      widgetShown = true;
      ctx.ui.setStatus?.("workflow", undefined);
      return;
    }
    const lines = hudLinesFor(flow2, 120);
    ctx.ui?.setStatus?.("workflow", lines.length === 0 ? undefined : lines.join(" | "));
  };
  const formatElapsedHud = (ms) => {
    const total = Math.max(0, Math.floor(ms / 1000));
    const pad2 = (value) => String(value).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    return hours > 0 ? `${pad2(hours)}:${pad2(Math.floor(total % 3600 / 60))}:${pad2(total % 60)}` : `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
  };
  const emitProjection = (ctx, run = activeRun) => {
    if (run === undefined)
      return;
    const projection = projectRun(run, snapshot.revision, {
      selection: selection.kind === "pinned" ? `pinned:${selection.workflowId}` : selection.kind,
      executionConstraint,
      definitionSource: run.workflowId,
      seq: projectionSeq += 1
    });
    pi.events?.emit?.("workflow:projection:v2", projection);
    if (run.status === "completed" || run.status === "cancelled") {
      if (!terminalNotified.has(run.id)) {
        terminalNotified.add(run.id);
        const summary = run.status === "completed" ? run.target === "project-file" && run.requestedPaths !== undefined && run.requestedPaths.length > 0 ? run.requestedPaths.join(", ") : "response" : run.cancelReason ?? "requested by user";
        notify(ctx, `${run.status === "completed" ? "Completed" : "Cancelled"} · ${summary}`);
      }
      updateHud(ctx, undefined);
      return;
    }
    updateHud(ctx, projection.flowV320);
  };
  const statusLine = (ctx) => {
    const base = `workflow: mode=${selection.kind}${selection.kind === "pinned" ? `(${selection.workflowId})` : ""} plan=${executionConstraint} revision=${snapshot.revision}`;
    if (activeRun === undefined)
      return base;
    const projection = projectRun(activeRun, snapshot.revision, { selection: selection.kind, executionConstraint });
    return `${base} ${renderProjectionLines(projection, 120)[0] ?? ""}`;
  };
  const withUiTimeout = (start, timeoutMs) => new Promise((resolve) => {
    let settled = false;
    let timer;
    const finish = (value) => {
      if (settled)
        return;
      settled = true;
      if (timer !== undefined)
        clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => finish(undefined), timeoutMs);
    Promise.resolve().then(start).then((value) => finish(value), () => finish(undefined));
  });
  const g0TimeoutMs = () => {
    const parsed = Number(process.env.PI_WORKFLOW_G0_TIMEOUT_MS ?? "");
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 300000;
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
    let normalizedGoal = goal.trim();
    const frames = [
      /^(?:(?:please|kindly)\s+)?(?:(?:can|could|would|will)\s+you(?:\s+please)?)\s+/iu,
      /^how\s+about\s+/iu,
      /^what\s+about\s+/iu,
      /^(?:请问\s*)?(?:能不能|可不可以|能否|可以)(?:帮我|帮忙)?\s*/iu,
      /^(?:请帮我|请帮忙|麻烦你?|帮我)\s*/iu,
      /^请问\s*/iu
    ];
    for (let round = 0;round < 4; round += 1) {
      let changed = false;
      for (const frame of frames) {
        const next = normalizedGoal.replace(frame, "");
        if (next !== normalizedGoal) {
          normalizedGoal = next;
          changed = true;
        }
      }
      if (!changed)
        break;
    }
    const actionAfterReadOnly = /(?:\bafter|\bfollowing)\s+(?:fixing|modifying|updating|implementing|refactoring|changing|editing|optimizing|writing)\b|(?:修改|修复|重构|优化|实现|改造).{0,8}(?:后|之后)|(?:整个项目|项目).{0,8}代码质量|\b(?:codebase|project)\s+code\s+quality\b/iu.test(normalizedGoal);
    if (actionAfterReadOnly)
      return "write_intent_requires_managed_workflow";
    const readOnlyIntent = /^\s*(?:(?:please|请帮我|麻烦你|可以帮我|请问|请|麻烦|你能|能否|可以|帮我)\s*)*(?:(?:(?:can|could|would|will)\s+you\s+)?(?:what|why|how|explain|describe|summari[sz]e|compare|clarify|answer|question|hello|hi|thanks?|thank\s+you|ordinary|tell|show|list|read|is|are|does|do|who|when|where|which)\b|(?:问|解释|说明|介绍|总结|分析|查看|看看|什么|为什么|怎么|如何|是否|你好|谢谢|回答|列举|列出|比较|多少|哪里|哪个|是什么))/iu;
    const writeIntent = /(?:\b(?:add|adding|update|updating|remove|change|improve|modify|modifying|rename|patch|build|configure|deploy|install|upgrade|downgrade|setup|create|creating|delete|implement|implementing|fix|fixing|refactor|optimi[sz]e|feature|api|endpoint|component|page|script|config|file|test|code|write|writing|edit|editing|migrate|replace|integrate|support|draft|generate|develop|enhance|extend|make|adjust|tweak|insert|move|copy|put|set|apply|run|execute|launch|rewrite|rework|restructure|simplify|cleanup|clean\s+up|tidy|organize|organise|polish)\b)|(?:添加|新增|更新|修改|删除|移除|创建|写入|实现|修复|重构|迁移|改造|优化|配置|部署|安装|升级|接入|替换|支持|构建|开发|增强|扩展|生成|起草|编写|补丁|功能|接口|端点|页面|组件|脚本|测试|代码|文件|写|加|改|删|做|画|建|移|装|修|跑|调整|去掉|清理|补充|完善|合并|拆分|改写|整理|简化|格式化|复制|重命名|减少|导入|导出)/iu;
    const saveIntent = /(?:\b(?:save|export|store|dump|write\s+(?:to|into)|output\s+to)\b|保存到|保存|存入|存到|存为|写到|写入|落盘|另存)/iu;
    const clauseParts = normalizedGoal.split(/(?:并(?:且)?|然后|同时|接着|顺便|再|[,，;；]|\b(?:and|then)\b)/iu);
    if (readOnlyIntent.test(normalizedGoal)) {
      if (clauseParts.slice(1).some((part) => writeIntent.test(part) || saveIntent.test(part)))
        return "mixed_intent_requires_managed_workflow";
      return;
    }
    if (writeIntent.test(normalizedGoal))
      return "write_intent_requires_managed_workflow";
    if (clauseParts.slice(1).some((part) => writeIntent.test(part)))
      return "mixed_intent_requires_managed_workflow";
    if (!readOnlyIntent.test(normalizedGoal))
      return "uncertain_intent_requires_managed_workflow";
    return;
  };
  const activateManagedSelection = async (chosen, goal, ctx, trustedGoal = goal, requestRisk, targetOverride) => {
    if (activeAdmission !== undefined)
      return { ok: false, reason: "ACTIVATION_IN_PROGRESS" };
    if (activeRun !== undefined && activeRun.status !== "completed" && activeRun.status !== "cancelled")
      return { ok: false, reason: `ACTIVE_RUN_EXISTS:${activeRun.id}` };
    const admission = { sessionId, generation: sessionGeneration, requestId: currentRequest?.id ?? 0, admissionId: randomUUID3() };
    let durableAdmission;
    if (currentRequest?.identity !== undefined) {
      try {
        durableAdmission = acquireDurableRequestAdmission(admission.admissionId);
      } catch (error) {
        return { ok: false, reason: `REQUEST_ADMISSION_ERROR:${error instanceof Error ? error.message : String(error)}` };
      }
      if (!durableAdmission.ok)
        return { ok: false, reason: durableAdmission.reason };
    } else {
      durableAdmission = { ok: false, reason: "REQUEST_IDENTITY_UNAVAILABLE" };
    }
    activeAdmission = admission;
    try {
      const result = await activateManagedSelectionWithAdmission(admission, chosen, goal, ctx, trustedGoal, requestRisk, targetOverride);
      if (durableAdmission.ok) {
        if (result.ok)
          durableAdmission.handle.complete(result.run.id);
        else
          durableAdmission.handle.release();
      }
      return result;
    } catch (error) {
      if (durableAdmission.ok)
        durableAdmission.handle.release();
      throw error;
    } finally {
      if (activeAdmission === admission)
        activeAdmission = undefined;
    }
  };
  const activateManagedSelectionWithAdmission = async (admission, chosen, goal, ctx, trustedGoal = goal, requestRisk, targetOverride) => {
    const ownershipError = (allowActiveRunId) => {
      if (sessionId !== admission.sessionId || sessionGeneration !== admission.generation)
        return "SESSION_CHANGED";
      if ((currentRequest?.id ?? 0) !== admission.requestId)
        return "REQUEST_CHANGED";
      if (activeRun !== undefined && activeRun.status !== "completed" && activeRun.status !== "cancelled" && activeRun.id !== allowActiveRunId)
        return `ACTIVE_RUN_EXISTS:${activeRun.id}`;
      return;
    };
    const initialOwnership = ownershipError();
    if (initialOwnership !== undefined)
      return { ok: false, reason: initialOwnership };
    const root = canonical(ctx.cwd) ?? ctx.cwd;
    const definition = chosen.loaded.definition;
    const isDocumentWrite = definition.delivery === "document" && definition.access === "write";
    const explicitUserTarget = isDocumentWrite ? selectedTarget : undefined;
    selectedTarget = undefined;
    const riskOrder = ["simple", "standard", "complex"];
    const baseRisk = maxRisk(definition.risk.minimum, maxRisk(selectedRisk ?? definition.risk.minimum, requestRisk ?? definition.risk.minimum));
    const requestedRisk = maxRisk(maxRisk(baseRisk, riskFloorFromGoal(trustedGoal)), riskFloorFromGoal(goal));
    const chosenRisk = riskOrder.includes(requestedRisk) ? requestedRisk : definition.risk.minimum;
    const frozenGoal = trustedGoal.trim().length > 0 ? trustedGoal : goal;
    const targetResolution = targetOverride ?? resolveTarget({
      goal: frozenGoal,
      definition,
      ...explicitUserTarget === undefined ? {} : { explicitTarget: explicitUserTarget }
    });
    if (targetResolution.error !== undefined)
      return { ok: false, reason: targetResolution.error };
    if (targetResolution.ambiguous || targetResolution.requiresClarification) {
      const candidateText = targetResolution.candidates.length === 0 ? "" : ` candidates=${targetResolution.candidates.join("|")}`;
      const pathText = targetResolution.requestedPaths.length === 0 ? "" : ` requestedPaths=${JSON.stringify(targetResolution.requestedPaths)}`;
      return { ok: false, reason: `TARGET_CLARIFICATION_REQUIRED:${targetResolution.reason}${candidateText}${pathText}` };
    }
    const resolvedTarget = targetResolution.target;
    const normalizedRequestedPaths = [];
    const seenRequestedPaths = new Set;
    for (const requested of targetResolution.requestedPaths) {
      const normalized = normalizeProjectPath2(root, requested);
      if (normalized === undefined)
        return { ok: false, reason: `REQUESTED_PATH_OUTSIDE_ROOT:${requested}` };
      if (!seenRequestedPaths.has(normalized)) {
        seenRequestedPaths.add(normalized);
        normalizedRequestedPaths.push(normalized);
      }
    }
    let codeUnparsedCandidates = false;
    if (definition.delivery === "code" && normalizedRequestedPaths.length === 0) {
      for (const candidate of extractFileLikeTokens(frozenGoal)) {
        const normalized = normalizeProjectPath2(root, candidate);
        if (normalized === undefined) {
          codeUnparsedCandidates = true;
          continue;
        }
        if (!seenRequestedPaths.has(normalized)) {
          seenRequestedPaths.add(normalized);
          normalizedRequestedPaths.push(normalized);
        }
      }
    }
    const compiledPreview = compileVariant(definition, chosenRisk, resolvedTarget);
    const requiredRoles = rolesUsedByStages(compiledPreview.stages);
    if (requiredRoles.length > 0) {
      let availableRoles;
      try {
        if (deps.roleRegistry !== undefined)
          availableRoles = typeof deps.roleRegistry === "function" ? await deps.roleRegistry() : deps.roleRegistry;
        else if (agentPort?.listRoles !== undefined)
          availableRoles = await agentPort.listRoles();
      } catch (error) {
        return { ok: false, reason: `ROLE_REGISTRY_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}` };
      }
      const ownership = ownershipError();
      if (ownership !== undefined)
        return { ok: false, reason: ownership };
      if (availableRoles === undefined)
        return { ok: false, reason: `ROLE_REGISTRY_UNAVAILABLE:${requiredRoles.join(",")}` };
      const available = new Set(availableRoles);
      const missingRoles = requiredRoles.filter((role) => !available.has(role));
      if (missingRoles.length > 0)
        return { ok: false, reason: `ROLE_UNAVAILABLE:${missingRoles.join(",")}` };
    }
    let roleDigests;
    if (requiredRoles.length > 0 && agentPort?.listBindings !== undefined) {
      let bindings;
      try {
        bindings = await agentPort.listBindings();
      } catch (error) {
        return { ok: false, reason: `ROLE_BINDING_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}` };
      }
      const ownership = ownershipError();
      if (ownership !== undefined)
        return { ok: false, reason: ownership };
      const byRole = new Map(bindings.map((entry) => [entry.agentId, entry.agentDigest]));
      const frozen = {};
      for (const role of requiredRoles) {
        const digest = byRole.get(role);
        if (digest === undefined || !/^[0-9a-f]{64}$/u.test(digest))
          return { ok: false, reason: `ROLE_BINDING_MISSING:${role}` };
        frozen[role] = digest;
      }
      roleDigests = frozen;
    }
    const planDigest = createHash12("sha256").update(JSON.stringify({
      definitionDigest: chosen.loaded.definitionDigest,
      risk: chosenRisk,
      target: resolvedTarget,
      effectiveStrategy: compiledPreview.effectiveStrategy,
      stages: compiledPreview.stages.map((stage) => ({ id: stage.id, kind: stage.kind })),
      ...roleDigests === undefined ? {} : { roleDigests }
    })).digest("hex");
    const scopes = deps.preauthorizedScopes ?? sessionSettings.preauthorizedScopes;
    const rootScopes = scopes.filter((scope) => canonical(scope.root) === root);
    const normalizeAllowedPattern2 = (pattern) => {
      if (pattern === "." || pattern === "**")
        return pattern;
      if (pattern.endsWith("/**")) {
        const base = normalizeProjectPath2(root, pattern.slice(0, -3));
        return base === undefined ? pattern : `${base}/**`;
      }
      return normalizeProjectPath2(root, pattern) ?? pattern;
    };
    const requirePathCoverage = resolvedTarget === "project-file" || definition.delivery === "code";
    const coversRequested = (scope) => {
      if (codeUnparsedCandidates)
        return false;
      if (!requirePathCoverage)
        return true;
      if (normalizedRequestedPaths.length === 0)
        return true;
      return validateScope({ allowedPaths: scope.allowedPaths.map(normalizeAllowedPattern2), changedPaths: normalizedRequestedPaths }).ok;
    };
    let preauth = rootScopes.find((scope) => riskAllowed(scope, chosenRisk) && coversRequested(scope));
    let g0Source = "settings-preauthorized";
    if (preauth === undefined) {
      const proposedPaths = rootScopes.length === 0 ? normalizedRequestedPaths.length > 0 ? [...normalizedRequestedPaths] : ["."] : [...new Set([...rootScopes.flatMap((scope) => scope.allowedPaths), ...normalizedRequestedPaths])];
      const hasUI = ctx.hasUI !== false;
      const prompt = `G0 approval required: workflow=${definition.id} risk=${chosenRisk} root=${root} allowedPaths=${JSON.stringify(proposedPaths)} target=${resolvedTarget} targetSource=${targetResolution.source} targetReason=${targetResolution.reason} requestedPaths=${JSON.stringify(normalizedRequestedPaths)} definitionDigest=${chosen.loaded.definitionDigest} planDigest=${planDigest} goal=${frozenGoal}`;
      let approved = false;
      let interactionAttempted = false;
      if (hasUI && typeof ctx.ui?.select === "function") {
        interactionAttempted = true;
        const answer = await withUiTimeout(() => ctx.ui.select(prompt, ["approve", "reject"]), g0TimeoutMs());
        const ownership = ownershipError();
        if (ownership !== undefined)
          return { ok: false, reason: ownership };
        if (answer === "reject")
          return { ok: false, reason: "G0 approval rejected" };
        if (answer !== "approve")
          return { ok: false, reason: "G0 approval cancelled or timed out" };
        approved = true;
      } else if (hasUI && typeof ctx.ui?.confirm === "function") {
        interactionAttempted = true;
        const confirmed = await withUiTimeout(() => ctx.ui.confirm(prompt, "Approve this workflow scope?"), g0TimeoutMs());
        const ownership = ownershipError();
        if (ownership !== undefined)
          return { ok: false, reason: ownership };
        if (confirmed !== true)
          return { ok: false, reason: "G0 approval rejected" };
        approved = true;
      }
      if (!approved) {
        const reason = interactionAttempted ? "G0 approval rejected" : `Managed workflow requires G0 scope authorization for ${root} risk=${chosenRisk}`;
        return { ok: false, reason };
      }
      preauth = { root, allowedPaths: [...proposedPaths], maxRisk: chosenRisk };
      g0Source = "interactive-user";
    }
    const g0Receipt = {
      version: 1,
      receiptId: randomUUID3(),
      workflowId: chosen.loaded.id,
      definitionDigest: chosen.loaded.definitionDigest,
      goal: frozenGoal,
      risk: chosenRisk,
      target: resolvedTarget,
      requestedPaths: normalizedRequestedPaths,
      allowedPaths: [...preauth.allowedPaths],
      root,
      decision: "approve",
      source: g0Source,
      approvedAt: new Date().toISOString(),
      planDigest,
      ...roleDigests === undefined ? {} : { roleDigests }
    };
    const intent = definition.delivery === "code" ? "code-change" : definition.delivery === "document" ? resolvedTarget === "project-file" ? "deliver-document-file" : "deliver-document-response" : definition.id === "review" ? "review" : "report";
    const goalSnapshot = {
      goal: frozenGoal,
      intent,
      delivery: definition.delivery,
      target: resolvedTarget,
      requestedPaths: normalizedRequestedPaths,
      source: targetResolution.source,
      reason: targetResolution.reason,
      risk: chosenRisk,
      scope: { root, allowedPaths: [...preauth.allowedPaths] },
      revision: 1,
      definitionDigest: chosen.loaded.definitionDigest,
      planDigest
    };
    const createRun = (worktree, workspaceRef) => {
      const ownership = ownershipError();
      if (ownership !== undefined)
        return { ok: false, reason: ownership };
      activeRun = engine.create({
        sessionId: admission.sessionId,
        goal: frozenGoal,
        loaded: { id: chosen.loaded.id, definition },
        risk: chosenRisk,
        root,
        allowedPaths: preauth.allowedPaths,
        ...resolvedTarget === "project-file" ? { target: "project-file" } : {},
        requestedPaths: normalizedRequestedPaths,
        goalSnapshot,
        g0Receipt,
        ...roleDigests === undefined ? {} : { roleDigests },
        ...worktree === undefined ? {} : { worktree },
        ...workspaceRef === undefined ? {} : { workspaceRef },
        admissionId: admission.admissionId
      });
      selectedTarget = undefined;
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
        const ownership2 = ownershipError(advanced.run.id);
        if (ownership2 !== undefined)
          return { ok: false, reason: ownership2 };
        activeRun = advanced.run;
        stagePrompt = promptForStage(activeRun, advanced);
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
      const intent2 = { operationId, root, head, state: "opening", createdAt: new Date().toISOString() };
      writeWorkspaceIntent(deps.agentDir, intent2);
      if (process.env.R4_WORKSPACE_DEBUG)
        appendDebug(`${JSON.stringify({ opening: root, head, operationId })}
`);
      return workspacePort.open(root, head, operationId).then(async (ws) => {
        const ownership = ownershipError();
        if (ownership !== undefined) {
          try {
            await workspacePort.close?.({ operationId: randomUUID3(), ref: ws.workspaceRef, disposition: "retain" });
          } catch {}
          return { ok: false, reason: ownership };
        }
        intent2.state = "opened";
        intent2.path = ws.path;
        intent2.workspaceRef = ws.workspaceRef;
        writeWorkspaceIntent(deps.agentDir, intent2);
        if (process.env.R4_WORKSPACE_DEBUG)
          appendDebug(`${JSON.stringify({ opened: ws })}
`);
        try {
          const created = await Promise.resolve(createRun({ path: ws.path, baseOid: ws.baseOid }, ws.workspaceRef));
          intent2.state = "active";
          intent2.runId = activeRun?.id;
          writeWorkspaceIntent(deps.agentDir, intent2);
          return created;
        } catch (error) {
          intent2.state = "cleanup_pending";
          intent2.reason = error instanceof Error ? error.message : String(error);
          writeWorkspaceIntent(deps.agentDir, intent2);
          throw error;
        }
      }).catch((error) => {
        if (intent2.state !== "cleanup_pending") {
          intent2.state = "cleanup_pending";
          intent2.reason = error instanceof Error ? error.message : String(error);
          writeWorkspaceIntent(deps.agentDir, intent2);
        }
        return { ok: false, reason: `managed workspace unavailable: ${error instanceof Error ? error.message : String(error)}` };
      });
    } catch (error) {
      return { ok: false, reason: `G0 git/workspace error: ${error instanceof Error ? error.message : String(error)}` };
    }
  };
  const runIsUnresolved = (run) => run !== undefined && run.status !== "completed" && run.status !== "cancelled";
  const latestUnresolvedRun = () => {
    let latest;
    for (const id of engine.runIds()) {
      try {
        const run = engine.load(id);
        if (run === undefined)
          continue;
        const legacy = legacyRunProblem(run);
        if (legacy !== undefined) {
          const raw = run;
          const status = typeof raw.status === "string" ? raw.status : "unknown";
          if (status === "completed" || status === "cancelled")
            continue;
          if (status === "blocked" && typeof raw.blockReason === "string" && raw.blockReason.startsWith("LEGACY_RUN_EXPLICIT_RESTART_REQUIRED"))
            continue;
          if (typeof raw.sessionId === "string" && raw.sessionId !== sessionId)
            continue;
          const updatedAt = typeof raw.updatedAt === "number" ? raw.updatedAt : 0;
          if (latest === undefined || updatedAt > latest.updatedAt)
            latest = { run, id, updatedAt };
          continue;
        }
        if (run.sessionId !== sessionId || !runIsUnresolved(run))
          continue;
        if (latest === undefined || run.updatedAt > latest.updatedAt)
          latest = { run, id, updatedAt: run.updatedAt };
      } catch {}
    }
    return latest === undefined ? undefined : { run: latest.run, id: latest.id };
  };
  const activeRunIsOpen = () => runIsUnresolved(activeRun);
  const autoNativeRouted = () => selection.kind === "auto" && currentRequest !== undefined && autoNativeRequest === currentRequest.id && !activeRunIsOpen();
  const activeRunBlocked = () => activeRun !== undefined && activeRun.status === "blocked";
  const guardActive = () => executionConstraint === "plan" || explicitUseGuard || (selection.kind === "auto" || selection.kind === "pinned") && !autoNativeRouted() || activeRunIsOpen();
  const needsWorkflowTool = () => selection.kind !== "native" || activeRunIsOpen() || pendingUse !== undefined;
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
    activeCtx = ctx;
    const nextSessionId = ctx.sessionManager?.getSessionId?.() ?? sessionId;
    if (nextSessionId !== sessionId) {
      activeRun = undefined;
      stagePrompt = undefined;
      clearHud(ctx);
      pendingUse = undefined;
      pendingGoal = undefined;
      selectedTarget = undefined;
      selectedRisk = undefined;
      explicitUseGuard = false;
    }
    sessionId = nextSessionId;
    sessionGeneration += 1;
    const recoveryGuard = currentSessionSnapshot();
    seenRequestIdentities.clear();
    currentRequest = undefined;
    autoNativeRequest = undefined;
    pendingGoal = undefined;
    explicitUseGuard = false;
    rebuild(ctx);
    if (activeRun === undefined) {
      const candidate = latestUnresolvedRun();
      if (candidate !== undefined) {
        const legacy = legacyRunProblem(candidate.run);
        if (legacy !== undefined) {
          notify(ctx, `legacy workflow run blocked run=${candidate.id} reason=${legacy}; explicit restart required`, "error");
          try {
            await engine.recover(candidate.id);
          } catch {}
          if (!sessionStillCurrent(recoveryGuard))
            return;
        } else {
          let restoredRun = candidate.run;
          if (restoredRun.status === "finalizing" || restoredRun.status === "blocked" && restoredRun.finalize !== undefined || restoredRun.status === "running" && (restoredRun.inflight !== undefined || restoredRun.pendingLease !== undefined)) {
            try {
              const recovered = await engine.recover(candidate.id);
              if (!sessionStillCurrent(recoveryGuard) || recovered.run.sessionId !== sessionId)
                return;
              restoredRun = recovered.run;
              if (recovered.action === "blocked")
                notify(ctx, `workflow recover blocked run=${candidate.id} reason=${recovered.reason ?? restoredRun.blockReason ?? "unknown"}`, "error");
            } catch (error) {
              if (!sessionStillCurrent(recoveryGuard))
                return;
              notify(ctx, `workflow recover failed run=${candidate.id} reason=${error instanceof Error ? error.message : String(error)}`, "error");
            }
          }
          if (!sessionStillCurrent(recoveryGuard) || restoredRun.sessionId !== sessionId)
            return;
          activeRun = restoredRun;
          stagePrompt = isPendingResponseDelivery(restoredRun) ? pendingDeliveryPrompt(restoredRun) : stagePromptOf(restoredRun);
        }
      }
    }
    if (activeRun !== undefined)
      emitProjection(ctx);
    else
      updateHud(ctx);
    await syncToolVisibility();
    return;
  });
  pi.on("session_tree", async (_event, ctx) => {
    if (ctx !== undefined)
      activeCtx = ctx;
    sessionGeneration += 1;
    currentRequest = undefined;
    autoNativeRequest = undefined;
    pendingGoal = undefined;
    explicitUseGuard = false;
    managedObligation = undefined;
    activeRun = undefined;
    stagePrompt = undefined;
    pendingDeliveryCandidate = undefined;
    if (ctx !== undefined)
      clearHud(ctx);
    await syncToolVisibility();
    return;
  });
  pi.on("input", (event, ctx) => {
    activeCtx = ctx;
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
    managedObligation = undefined;
    autoNativeRequest = undefined;
    explicitUseGuard = false;
    pinnedMismatchGuard = false;
    selectionBlockedGuard = false;
    pendingGoal = undefined;
    pendingDeliveryCandidate = undefined;
    currentRequest = { id: requestSequence, ...identity === undefined ? {} : { identity }, source, consumed: false, trusted: identity !== undefined, text: typeof event?.text === "string" ? event.text : undefined };
    return;
  });
  pi.on("before_agent_start", (event, ctx) => {
    activeCtx = ctx;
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
        const activePrompt = isPendingResponseDelivery(activeRun) ? pendingDeliveryPrompt(activeRun) : stagePrompt ?? "";
        return { systemPrompt: `${base}

## Workflow: ${activeRun.workflowId} (active)
run=${activeRun.id} stage=${activeRun.cursor.stageId} step=${activeRun.cursor.step}
${context}
${activePrompt}` };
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
      const clarificationText = currentRequest.text !== undefined && !currentRequest.text.startsWith("/") ? currentRequest.text.trim() : "";
      const awaitingClarification = pendingUse?.awaitingClarification === true && pendingUse.goal !== undefined;
      if (awaitingClarification) {
        pendingGoal = pendingUse.goal;
      } else if (pendingUse?.goal !== undefined) {
        pendingGoal = clarificationText.length > 0 && !pendingUse.goal.includes(clarificationText) ? `${pendingUse.goal}
${clarificationText}` : pendingUse.goal;
      } else if (currentRequest.text !== undefined && !currentRequest.text.startsWith("/"))
        pendingGoal = currentRequest.text;
      if (selection.kind === "pinned" && pendingUse === undefined) {
        const pinned = snapshot.get(selection.workflowId);
        const goalText = pendingGoal ?? String(event.prompt ?? "");
        if (pinned !== undefined) {
          const mismatch = pinnedMismatchReason(pinned.definition, goalText);
          if (mismatch !== undefined) {
            pinnedMismatchGuard = true;
            pendingGoal = undefined;
            return { systemPrompt: `${base}

## Workflow pinned mismatch
${mismatch}. Clarify the task or run /workflow pin <id>; no run or write was started.` };
          }
        }
      }
      if (selection.kind === "auto" && pendingUse === undefined && !activeRunIsOpen()) {
        const autoGoalText = pendingGoal ?? currentRequest.text ?? String(event.prompt ?? "");
        const obligationReason = autoGoalText.length > 0 ? autoNativeBlockReason(autoGoalText) : undefined;
        if (autoGoalText.length > 0 && obligationReason === undefined) {
          autoNativeRequest = currentRequest.id;
          pendingGoal = undefined;
          managedObligation = undefined;
          return;
        }
        if (autoGoalText.length > 0 && obligationReason !== undefined) {
          managedObligation = { requestId: currentRequest.id, goal: autoGoalText, reason: obligationReason, sideEffect: false };
        }
      }
      if (pendingUse !== undefined)
        explicitUseGuard = true;
      let trustedGoal = pendingGoal ?? pendingUse?.goal ?? currentRequest.text;
      const chosen = activeSelection();
      if (chosen === undefined) {
        if (selection.kind !== "auto") {
          selectionBlockedGuard = true;
          pendingGoal = undefined;
          return { systemPrompt: `${base}

## Workflow: ${selection.kind}
No runnable selection; no managed workflow started.` };
        }
        const catalog = snapshot.catalog().map((entry) => `${entry.id}:${entry.access}:${entry.name}:${entry.description}`).join(", ").slice(0, 2000);
        pendingGoal = undefined;
        return { systemPrompt: `${base}

## Workflow Auto routing
Native tools (read/bash/write/task/skills/MCP) remain available and are governed by Pi and external permission extensions. Use workflow.select when you want to enter a managed workflow; before advancing a managed workflow deliverable, select the appropriate managed workflow. Only explicit ordinary non-write requests may select workflowId=native; complex or write-intent goals must select a managed workflow. Available workflows: ${catalog}` };
      }
      const goal = pendingGoal ?? String(event.prompt ?? "workflow goal");
      pendingGoal = undefined;
      let targetOverride;
      let activationGoal = goal;
      if (awaitingClarification && clarificationText.length > 0 && pendingUse?.goal !== undefined) {
        const mergedGoal = pendingUse.goal.includes(clarificationText) ? pendingUse.goal : `${pendingUse.goal}
${clarificationText}`;
        pendingUse = { ...pendingUse, goal: mergedGoal };
        activationGoal = mergedGoal;
        trustedGoal = mergedGoal;
        const clarificationResolution = resolveTarget({
          goal: clarificationText,
          definition: chosen.definition,
          ...selectedTarget === undefined ? {} : { explicitTarget: selectedTarget }
        });
        const projectFileDeclared = chosen.definition.targets?.includes("project-file") === true;
        const standalonePaths = extractFileLikeTokens(clarificationText);
        const explicitResponseIntent = /(?:直接回复|不用保存|不要保存|不需要保存|仅回复|只在对话|不落盘|不生成文件|^\s*response\s*$|no\s+file|without\s+saving|do\s+not\s+save|don't\s+save)/iu.test(clarificationText);
        const cleanedClarification = clarificationText.trim().replace(/^[\s"'`]+|[\s"'`、，。；;！!]+$/gu, "");
        const standalonePathOnly = standalonePaths.length === 1 && cleanedClarification === standalonePaths[0] && projectFileDeclared && /(?:\.[A-Za-z][A-Za-z0-9]{0,7}$|\/)/u.test(standalonePaths[0]);
        if (selectedTarget !== undefined) {
          targetOverride = clarificationResolution;
        } else if (clarificationResolution.target === "project-file" && clarificationResolution.error === undefined && !clarificationResolution.requiresClarification && !clarificationResolution.ambiguous && clarificationResolution.requestedPaths.length > 0) {
          targetOverride = clarificationResolution;
        } else if (explicitResponseIntent && clarificationResolution.target === "response" && !clarificationResolution.requiresClarification) {
          targetOverride = clarificationResolution;
        } else if (standalonePathOnly) {
          targetOverride = {
            target: "project-file",
            source: "natural-language",
            reason: `clarification path: ${standalonePaths[0]}`,
            requestedPaths: [standalonePaths[0]],
            ambiguous: false,
            requiresClarification: false,
            candidates: ["response", "project-file"]
          };
        }
      }
      const outcome = activateManagedSelection(chosen, activationGoal, ctx, trustedGoal ?? activationGoal, undefined, targetOverride);
      const render = async (result) => {
        if (result.ok) {
          pendingUse = undefined;
          explicitUseGuard = false;
          managedObligation = undefined;
          await syncToolVisibility();
          return { systemPrompt: `${base}

## Workflow: ${chosen.definition.id} (${chosen.source})
run=${result.run.id} stage=${result.run.cursor.stageId} step=${result.run.cursor.step}
${result.stagePrompt}` };
        }
        if (result.reason.startsWith("TARGET_CLARIFICATION_REQUIRED:") || result.reason.startsWith("REQUESTED_PATH_OUTSIDE_ROOT:")) {
          pendingUse = { workflowId: pendingUse?.workflowId ?? chosen.loaded.id, goal: pendingUse?.goal ?? activationGoal, awaitingClarification: true };
        } else {
          pendingUse = undefined;
        }
        selectionBlockedGuard = true;
        await syncToolVisibility();
        return { systemPrompt: `${base}

## Workflow: ${chosen.definition.id}
${result.reason}` };
      };
      return outcome.then(render);
    } catch (error) {
      selectionBlockedGuard = true;
      return { systemPrompt: `${base}

## Workflow: blocked
${error instanceof Error ? error.message : String(error)}` };
    }
  });
  const pendingResponseDeliveryRun = () => isPendingResponseDelivery(activeRun) ? activeRun : undefined;
  pi.on("message_end", (event, ctx) => {
    if (ctx !== undefined)
      activeCtx = ctx;
    const message = event?.message;
    if (message?.role === "assistant" && Array.isArray(message.content)) {
      const calls = message.content.filter((part) => part?.type === "toolCall" || part?.type === "tool_call");
      batchHasSelect = calls.some((call) => call?.name === "workflow" && (call.arguments?.action === "select" || call.arguments?.action === "submit"));
      batchHasNativeSideEffect = calls.some((call) => {
        const name = String(call?.name ?? "");
        return name !== "workflow" && !READ_ONLY_TOOLS.has(name);
      });
      const pending = pendingResponseDeliveryRun();
      if (pending !== undefined) {
        const textContent = message.content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => String(part.text)).join(`
`).trim();
        const normalizedTextContent = textContent.replace(/\r\n/gu, `
`);
        const rawBody = finalCopyBodyOf(pending);
        const expectedBody = rawBody === undefined ? undefined : rawBody.replace(/\r\n/gu, `
`).trim();
        const sideEffectingCalls = calls.filter((call) => {
          const name = String(call?.name ?? "");
          return !WORKFLOW_TOOLS.has(name) && !READ_ONLY_TOOLS.has(name);
        });
        const stopReason = typeof message.stopReason === "string" ? message.stopReason : undefined;
        const aborted = message.aborted === true || stopReason === "aborted" || stopReason === "error";
        const allowedStop = stopReason === undefined || stopReason === "" || ["stop", "end_turn", "stop_sequence"].includes(stopReason);
        const contentMatches = expectedBody === undefined || normalizedTextContent === expectedBody;
        const visibleFinal = sideEffectingCalls.length === 0;
        if (visibleFinal && textContent.length > 0) {
          let leafId;
          try {
            leafId = ctx?.sessionManager?.getLeafId?.() ?? undefined;
          } catch {
            leafId = undefined;
          }
          const failureReason = aborted ? "DELIVERY_ABORTED" : !allowedStop ? `DELIVERY_STOP_REASON:${stopReason}` : !contentMatches ? "RESPONSE_CONTENT_MISMATCH" : undefined;
          const hasSessionPersistenceApi = typeof ctx?.sessionManager?.getBranch === "function" || typeof ctx?.sessionManager?.getEntries === "function";
          if (failureReason !== undefined) {
            const messageRef = typeof message.id === "string" && message.id.length > 0 ? message.id : leafId !== undefined ? `leaf:${leafId}` : `session:${sessionId}:assistant`;
            const updated = engine.recordResponseDelivery(pending.id, { text: textContent, messageRef, delivered: false, reason: failureReason, ...stopReason === undefined ? {} : { stopReason } });
            if (updated !== undefined)
              activeRun = updated;
            if (ctx !== undefined)
              emitProjection(ctx);
            syncToolVisibility();
            if (updated?.status === "blocked" && ctx !== undefined)
              notify(ctx, updated.blockReason ?? "response delivery failed", "error");
          } else if (hasSessionPersistenceApi) {
            pendingDeliveryCandidate = {
              runId: pending.id,
              text: textContent,
              normalizedText: normalizedTextContent,
              ...stopReason === undefined ? {} : { stopReason },
              ...leafId === undefined ? {} : { leafId },
              sessionId,
              createdAt: Date.now()
            };
          } else {
            const messageRef = typeof message.id === "string" && message.id.length > 0 ? message.id : typeof message.entryId === "string" && message.entryId.length > 0 ? message.entryId : leafId !== undefined && leafId.length > 0 ? `leaf:${leafId}` : `session:${sessionId}:assistant`;
            const updated = engine.recordResponseDelivery(pending.id, { text: textContent, messageRef, delivered: true, ...stopReason === undefined ? {} : { stopReason } });
            if (updated !== undefined)
              activeRun = updated;
            if (ctx !== undefined)
              emitProjection(ctx);
            syncToolVisibility();
            if (updated?.status === "blocked" && ctx !== undefined)
              notify(ctx, updated.blockReason ?? "response delivery failed", "error");
          }
        }
      }
    }
    return;
  });
  const verifyPendingCustomReport = (ctx) => {
    if (pendingCustomReport === undefined || activeRun?.id !== pendingCustomReport.runId)
      return false;
    const report = pendingCustomReport;
    let entryId;
    try {
      const manager = ctx?.sessionManager;
      const entries = typeof manager?.getBranch === "function" ? manager.getBranch() : typeof manager?.getEntries === "function" ? manager.getEntries() : [];
      const boundary = report.beforeLeaf === undefined ? -1 : entries.findIndex((entry) => entry?.id === report.beforeLeaf);
      for (const entry of entries.slice(boundary + 1)) {
        const content = typeof entry?.content === "string" ? entry.content : Array.isArray(entry?.content) ? entry.content.map((part) => typeof part?.text === "string" ? part.text : "").join("") : "";
        if (entry?.customType === "workflow-report-delivery" && content === report.body && typeof entry?.id === "string")
          entryId = entry.id;
      }
    } catch {
      entryId = undefined;
    }
    if (entryId === undefined)
      return false;
    const updated = engine.recordResponseDelivery(activeRun.id, { text: report.body, messageRef: entryId, delivered: true, stopReason: "stop" });
    if (updated !== undefined)
      activeRun = updated;
    pendingCustomReport = undefined;
    if (ctx !== undefined)
      emitProjection(ctx);
    syncToolVisibility();
    return true;
  };
  pi.on("turn_end", (_event, ctx) => {
    verifyPendingCustomReport(ctx);
  });
  pi.on("agent_settled", (_event, ctx) => {
    if (ctx !== undefined)
      activeCtx = ctx;
    batchHasSelect = false;
    batchHasNativeSideEffect = false;
    if (pendingCustomReport !== undefined && activeRun?.id === pendingCustomReport.runId) {
      const report = pendingCustomReport;
      let entryId;
      try {
        const manager = ctx?.sessionManager;
        const entries = typeof manager?.getBranch === "function" ? manager.getBranch() : typeof manager?.getEntries === "function" ? manager.getEntries() : [];
        const boundary = report.beforeLeaf === undefined ? -1 : entries.findIndex((entry) => entry?.id === report.beforeLeaf);
        for (const entry of entries.slice(boundary + 1)) {
          const msg = entry?.message ?? entry;
          const content = typeof msg?.content === "string" ? msg.content : Array.isArray(msg?.content) ? msg.content.map((part) => typeof part?.text === "string" ? part.text : "").join("") : "";
          if ((entry?.customType === "workflow-report-delivery" || msg?.customType === "workflow-report-delivery") && content === report.body && typeof entry?.id === "string") {
            entryId = entry.id;
          }
        }
      } catch {
        entryId = undefined;
      }
      if (entryId !== undefined) {
        const updated = engine.recordResponseDelivery(activeRun.id, { text: report.body, messageRef: entryId, delivered: true, stopReason: "stop" });
        if (updated !== undefined)
          activeRun = updated;
        pendingCustomReport = undefined;
        if (ctx !== undefined)
          emitProjection(ctx);
        syncToolVisibility();
      }
    }
    if (managedObligation !== undefined && !activeRunIsOpen()) {
      const reason = managedObligation.reason;
      const obligation = managedObligation;
      managedObligation = undefined;
      if (ctx !== undefined) {
        notify(ctx, `Workflow UNVERIFIED: managed-required request (${reason}) completed without selecting a managed workflow: ${obligation.goal.slice(0, 200)}`, "error");
        ctx.ui?.setStatus?.("workflow", "UNVERIFIED · managed workflow not selected");
      }
    }
    const pending = pendingResponseDeliveryRun();
    if (pending !== undefined) {
      const candidate = pendingDeliveryCandidate !== undefined && pendingDeliveryCandidate.runId === pending.id ? pendingDeliveryCandidate : undefined;
      pendingDeliveryCandidate = undefined;
      let updated;
      if (candidate !== undefined) {
        const eventSessionId = (() => {
          try {
            return ctx?.sessionManager?.getSessionId?.() ?? sessionId;
          } catch {
            return sessionId;
          }
        })();
        if (eventSessionId !== candidate.sessionId) {
          updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: "", delivered: false, reason: "DELIVERY_FOREIGN_SESSION" });
        } else {
          const persisted = persistedAssistantEntry(ctx, candidate.normalizedText, candidate.leafId);
          const allowedStop = candidate.stopReason === undefined || ["stop", "end_turn", "stop_sequence"].includes(candidate.stopReason);
          const persistedStop = persisted.stopReason;
          const persistedStopAllowed = persistedStop !== undefined && ["stop", "end_turn", "stop_sequence"].includes(persistedStop);
          const persistedText = persisted.text?.replace(/\r\n/gu, `
`);
          if (persisted.id === undefined) {
            updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: "", delivered: false, reason: "DELIVERY_PERSISTED_ENTRY_MISSING" });
          } else if (persistedText !== candidate.normalizedText) {
            updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: persisted.id, delivered: false, reason: "DELIVERY_PERSISTED_ENTRY_MISMATCH" });
          } else if (!allowedStop || !persistedStopAllowed) {
            updated = engine.recordResponseDelivery(pending.id, { text: candidate.text, messageRef: persisted.id, delivered: false, reason: "DELIVERY_PERSISTED_STOP_REASON_INVALID", ...persistedStop === undefined ? {} : { stopReason: persistedStop } });
          } else {
            updated = engine.recordResponseDelivery(pending.id, { text: persistedText, messageRef: persisted.id, delivered: true, stopReason: persistedStop });
          }
        }
      } else {
        updated = engine.recordResponseDelivery(pending.id, { text: "", messageRef: `session:${sessionId}:no-visible-response`, delivered: false, reason: "NO_VISIBLE_ASSISTANT_MESSAGE" });
      }
      if (updated !== undefined)
        activeRun = updated;
      if (ctx !== undefined)
        emitProjection(ctx);
      if (updated?.status === "blocked" && ctx !== undefined)
        notify(ctx, updated.blockReason ?? "response delivery failed", "error");
      syncToolVisibility();
    }
    return;
  });
  const autoSelectionPending = () => selection.kind === "auto" && !autoNativeRouted() && !activeRunIsOpen() && executionConstraint !== "plan";
  const toolCapabilityDecision = (name) => classifyToolCapability({
    toolName: name,
    planMode: executionConstraint === "plan",
    autoPending: autoSelectionPending(),
    explicitUseGuard,
    workflowStateBlocked: pinnedMismatchGuard || selectionBlockedGuard || activeRunBlocked(),
    readOnlyTools: READ_ONLY_TOOLS,
    planReadOnlyTools: PLAN_READ_ONLY_TOOLS
  });
  pi.on("tool_call", (event, ctx) => {
    if (ctx !== undefined)
      activeCtx = ctx;
    const name = String(event?.toolName ?? "");
    if (WORKFLOW_TOOLS.has(name) || READ_ONLY_TOOLS.has(name))
      return;
    if (managedObligation !== undefined && !activeRunIsOpen())
      managedObligation.sideEffect = true;
    const decision = toolCapabilityDecision(name);
    if (executionConstraint === "plan") {
      if (!decision.allowed)
        return { block: true, reason: `v3 workflow guard: ${decision.reason ?? `tool ${name} is not allowed in current workflow state`}` };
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
          if (input === null || typeof input !== "object" || Array.isArray(input))
            return { block: true, reason: "v3 workflow guard: surf_oracle_ask requires an object input" };
          const record2 = input;
          if (typeof record2.prompt !== "string" || record2.prompt.trim().length === 0)
            return { block: true, reason: "v3 workflow guard: surf_oracle_ask requires a prompt" };
          for (const key of Object.keys(record2)) {
            if (!SURF_ORACLE_ALLOWED_KEYS.has(key))
              return { block: true, reason: `v3 workflow guard: surf_oracle_ask does not allow field ${key} in research mode` };
          }
        }
        return;
      }
      return;
    }
    if (canWriteInline() && (name === "write" || name === "edit" || name === "hashline" || name === "apply_edit")) {
      const blocked = inlineWriteBlocked(event?.input);
      if (blocked !== undefined)
        return blocked;
    }
    return;
  });
  pi.on("tool_result", (event, ctx) => {
    if (ctx !== undefined)
      activeCtx = ctx;
    if (event?.isError !== true)
      recordUrlsFromToolResult(event);
    return;
  });
  pi.on("user_bash", (event, ctx) => {
    if (ctx !== undefined)
      activeCtx = ctx;
    if (managedObligation !== undefined && !activeRunIsOpen())
      managedObligation.sideEffect = true;
    const decision = toolCapabilityDecision("bash");
    if (decision.allowed)
      return;
    return { result: { output: `Blocked: ${decision.reason ?? "workflow guard is active"}`, exitCode: 1, cancelled: true, truncated: false } };
  });
  const notify = (ctx, message, type = "info") => {
    ctx.ui?.notify?.(message, type);
  };
  const cancelRunWithDisposition = async (ctx, reason) => {
    if (activeRun === undefined)
      return false;
    const guard = currentSessionSnapshot();
    const runId = activeRun.id;
    const result = await engine.cancelWithWorkspace(activeRun, reason);
    if (!sessionStillCurrent(guard) || activeRun?.id !== runId) {
      notify(ctx, `cancel result ignored run=${runId} reason=SESSION_CHANGED`, "error");
      return false;
    }
    activeRun = result.run;
    stagePrompt = undefined;
    if (result.action !== "cancelled") {
      notify(ctx, `cancel blocked run=${activeRun.id} reason=${result.reason ?? activeRun.blockReason ?? "reconcile_required"}`, "error");
      emitProjection(ctx);
      return false;
    }
    if (activeRun.workspaceRef !== undefined) {
      const dir = path11.join(deps.agentDir, "workflows", "v3", "workspace-dispositions");
      mkdirSync3(dir, { recursive: true, mode: 448 });
      writeFileSync2(path11.join(dir, `${activeRun.id}.json`), JSON.stringify({ runId: activeRun.id, workspaceRef: activeRun.workspaceRef, workspaceClosed: activeRun.workspaceClosed, root: activeRun.root, disposition: activeRun.workspaceClosed?.disposition ?? "retain", reason, recordedAt: new Date().toISOString() }, null, 2));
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
      activeCtx = ctx;
      const [command = "status", ...rest] = String(rawArgs ?? "").trim().split(/\s+/u).filter(Boolean);
      try {
        if (command === "status" || command === "selector") {
          notify(ctx, statusLine(ctx));
          return;
        }
        if (command === "show" || command === "history") {
          const requestedId = rest[0];
          let statusUnavailable = false;
          const findRun = () => {
            if (requestedId !== undefined) {
              try {
                const loaded = engine.load(requestedId);
                if (loaded === undefined)
                  return;
                if (loaded.sessionId !== sessionId)
                  return;
                return loaded;
              } catch {
                statusUnavailable = true;
                return;
              }
            }
            if (activeRun !== undefined && activeRun.sessionId === sessionId)
              return activeRun;
            let latest;
            for (const id of engine.runIds()) {
              try {
                const candidate = engine.load(id);
                if (candidate === undefined)
                  continue;
                if (candidate.sessionId !== sessionId)
                  continue;
                if (latest === undefined || candidate.updatedAt > latest.updatedAt)
                  latest = candidate;
              } catch {}
            }
            return latest;
          };
          const run = findRun();
          if (run === undefined) {
            if (statusUnavailable && command === "show") {
              notify(ctx, "Workflow status unavailable", "error");
              return;
            }
            if (command === "show") {
              notify(ctx, "No active workflow.");
              return;
            }
            notify(ctx, `history unavailable: ${requestedId ?? "no runs"}`, "error");
            return;
          }
          let flow2;
          try {
            flow2 = buildFlowV320(run, snapshot.revision);
          } catch (error) {
            notify(ctx, `Workflow status unavailable${error instanceof Error ? `: ${error.message}` : ""}`, "error");
            return;
          }
          const entries = historyEntriesOf(run);
          if (ctx.mode === "tui" && typeof ctx.ui?.custom === "function") {
            const controller = new WorkflowUiController(activeRun !== undefined && run.id === activeRun.id ? { ...flow2, seq: projectionSeq } : flow2, { coalesceMs: 30, profile: uiProfile() });
            controller.state.history = entries;
            controller.open(command === "history" ? "history" : "flow");
            if (entries.length > 0)
              controller.state.selectedRevision = entries[0]?.revision;
            let unsubscribe;
            try {
              await ctx.ui.custom((tui, theme, _keybindings, done) => {
                if (theme !== null && typeof theme === "object" && typeof theme.fg === "function")
                  controller.setTheme(fromPiTheme(theme));
                const overlay = createOverlayComponent(controller, done, tui);
                const dispose = overlay.dispose.bind(overlay);
                overlay.dispose = () => {
                  unsubscribe?.();
                  controller.detach();
                  dispose();
                };
                controller.setRenderer(() => {
                  tui?.requestRender?.();
                });
                if (pi.events?.on !== undefined)
                  unsubscribe = controller.attach(pi.events);
                return overlay;
              }, { overlay: true, overlayOptions: { anchor: "center", width: "90%", maxHeight: "80%" } });
            } finally {
              unsubscribe?.();
            }
            return;
          }
          if (command === "history") {
            const selectedRevision = entries.length === 0 ? undefined : entries[0]?.revision;
            notify(ctx, renderHistory(entries, { name: flow2.name, ...selectedRevision === undefined ? {} : { selectedRevision }, width: 120 }).join(`
`));
          } else {
            notify(ctx, renderHeadless(flow2).join(`
`));
          }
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
          updateHud(ctx);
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
          updateHud(ctx);
          notify(ctx, `pinned ${id}`);
          return;
        }
        if (command === "unpin") {
          if (!await confirmModeSwitch(ctx, "unpin"))
            return;
          selection = { kind: modeBeforePin };
          await syncToolVisibility();
          updateHud(ctx);
          notify(ctx, `mode: ${modeBeforePin}`);
          return;
        }
        if (command === "auto") {
          explicitlyOff = false;
          selection = { kind: "auto" };
          modeBeforePin = "auto";
          await syncToolVisibility();
          updateHud(ctx);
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
          if (value === "clear") {
            selectedTarget = undefined;
            notify(ctx, "target cleared");
            return;
          }
          if (value !== "response" && value !== "project-file")
            throw new Error("usage: /workflow target <response|project-file|clear>");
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
          const revisionGuard = currentSessionSnapshot();
          const revisionRunId = activeRun.id;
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
          const root = canonical(activeRun.originRoot) ?? activeRun.originRoot;
          let proposedTarget = activeRun.target;
          let proposedRequestedPaths = [...activeRun.requestedPaths ?? []];
          let proposedAllowedPaths = [...activeRun.allowedPaths];
          if (activeRun.definition !== undefined) {
            const resolution = resolveTarget({ goal, definition: activeRun.definition });
            if (resolution.requiresClarification || resolution.error !== undefined) {
              notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_TARGET_CLARIFICATION:${resolution.reason}`, "error");
              return;
            }
            proposedTarget = resolution.target;
            if (activeRun.delivery === "document") {
              if (proposedTarget === "project-file") {
                const normalized = resolution.requestedPaths.map((candidate) => normalizeProjectPath2(root, candidate));
                if (normalized.some((candidate) => candidate === undefined)) {
                  notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_PATH_OUTSIDE_ROOT`, "error");
                  return;
                }
                proposedRequestedPaths = normalized;
              } else {
                proposedRequestedPaths = [];
              }
              if (proposedTarget === "project-file" && proposedRequestedPaths.length === 0) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=GOAL_REVISION_PATH_REQUIRED`, "error");
                return;
              }
              proposedAllowedPaths = proposedTarget === "project-file" ? [...new Set([...activeRun.allowedPaths, ...proposedRequestedPaths])] : [...activeRun.allowedPaths];
            }
          }
          const targetChanged = proposedTarget !== activeRun.target;
          const requestedChanged = JSON.stringify(proposedRequestedPaths) !== JSON.stringify(activeRun.requestedPaths ?? []);
          const scopeChanged = JSON.stringify(proposedAllowedPaths) !== JSON.stringify(activeRun.allowedPaths);
          if (proposedRisk !== currentRisk || targetChanged || requestedChanged || scopeChanged) {
            const scopes = deps.preauthorizedScopes ?? sessionSettings.preauthorizedScopes;
            const preauthorized = scopes.some((scope) => canonical(scope.root) === root && riskAllowed(scope, proposedRisk) && validateScope({ allowedPaths: scope.allowedPaths.map((pattern) => normalizeAllowedPattern(root, pattern)), changedPaths: proposedAllowedPaths }).ok);
            const prompt = `G0 approval required: workflow=${activeRun.workflowId} risk=${proposedRisk} root=${root} allowedPaths=${JSON.stringify(proposedAllowedPaths)} target=${proposedTarget} requestedPaths=${JSON.stringify(proposedRequestedPaths)} goal=${goal.slice(0, 200)}`;
            let approved = preauthorized;
            const hasUI = ctx.hasUI !== false;
            if (!preauthorized && hasUI && typeof ctx.ui?.select === "function") {
              approved = await withUiTimeout(() => ctx.ui.select(prompt, ["approve", "reject"]), g0TimeoutMs()) === "approve";
            } else if (!preauthorized && hasUI && typeof ctx.ui?.confirm === "function") {
              approved = await withUiTimeout(() => ctx.ui.confirm(prompt, "Approve this workflow scope?"), g0TimeoutMs()) === true;
            }
            if (!approved) {
              notify(ctx, `goal revision blocked run=${activeRun.id} reason=G0 approval rejected`, "error");
              return;
            }
          }
          if (!sessionStillCurrent(revisionGuard) || activeRun?.id !== revisionRunId) {
            notify(ctx, `goal revision blocked run=${revisionRunId} reason=SESSION_CHANGED`, "error");
            return;
          }
          let revisionWorktree;
          let revisionWorkspaceRef;
          let revisionIntent;
          if (activeRun.definition !== undefined) {
            const preview = compileVariant(activeRun.definition, proposedRisk, proposedTarget);
            const needsWorkspace = preview.effectiveStrategy === "serial-sdd" && activeRun.strategy !== "serial-sdd" && activeRun.workspaceRef === undefined;
            if (needsWorkspace) {
              if (workspacePort === undefined) {
                notify(ctx, `goal revision blocked run=${activeRun.id} reason=managed workspace unavailable for serial-sdd workflow`, "error");
                return;
              }
              const root2 = canonical(activeRun.originRoot) ?? activeRun.originRoot;
              const originBase = captureGitBaseline(root2);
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
                const intent = { operationId, root: root2, head, state: "opening", createdAt: new Date().toISOString(), runId: activeRun.id };
                writeWorkspaceIntent(deps.agentDir, intent);
                const ws = await workspacePort.open(root2, head, operationId);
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
            target: proposedTarget,
            allowedPaths: proposedAllowedPaths,
            requestedPaths: proposedRequestedPaths,
            reason: "user_revision",
            ...revisionWorktree === undefined || revisionWorkspaceRef === undefined ? {} : { worktree: revisionWorktree, workspaceRef: revisionWorkspaceRef }
          });
          if (!sessionStillCurrent(revisionGuard) || activeRun?.id !== revisionRunId) {
            notify(ctx, `goal revision result ignored run=${revisionRunId} reason=SESSION_CHANGED`, "error");
            return;
          }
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
          if (result.prompt === "no revision changes") {
            notify(ctx, "no revision changes");
            return;
          }
          stagePrompt = result.prompt ?? stagePromptOf(activeRun);
          emitProjection(ctx);
          await syncToolVisibility();
          const decision = activeRun.revisions?.at(-1)?.decision;
          const impactSummary = decision === undefined ? "" : ` reuse=${decision.reuseIds.length} invalidated=${decision.invalidatedIds.length} replayRequired=${decision.replayRequiredIds.length} target=${activeRun.target} requestedPaths=${JSON.stringify(activeRun.requestedPaths ?? [])}`;
          notify(ctx, `goal revised run=${activeRun.id} revision=${activeRun.goalRevision ?? 1} stage=${activeRun.cursor.stageId} status=${activeRun.status} action=${result.action}${impactSummary}`);
          return;
        }
        if (command === "cancel") {
          if (activeRun === undefined)
            throw new Error("no active managed workflow run");
          const reason = rest.length > 0 ? rest.join(" ") : "user_cancelled";
          const cancelled = await cancelRunWithDisposition(ctx, reason);
          await syncToolVisibility();
          if (!cancelled)
            return;
          return;
        }
        if (command === "recover" || command === "resume") {
          const recoverGuard = currentSessionSnapshot();
          const requested = rest[0];
          const runId = requested ?? engine.latestRunId(sessionId, true) ?? (activeRun === undefined ? undefined : activeRun.id);
          if (runId === undefined)
            throw new Error("no run to recover");
          let requestedRun;
          try {
            requestedRun = engine.load(runId);
          } catch {
            requestedRun = undefined;
          }
          if (requestedRun !== undefined && requestedRun.sessionId !== sessionId) {
            notify(ctx, `recover blocked run=${runId} reason=RUN_SESSION_MISMATCH`, "error");
            return;
          }
          const recovered = await engine.recover(runId, { repairTail: true });
          if (!sessionStillCurrent(recoverGuard) || recovered.run.sessionId !== sessionId) {
            notify(ctx, `recover blocked run=${runId} reason=RUN_SESSION_MISMATCH`, "error");
            return;
          }
          const legacyRecovered = legacyRunProblem(recovered.run);
          if (legacyRecovered !== undefined) {
            activeRun = undefined;
            stagePrompt = undefined;
            await syncToolVisibility();
            if (recovered.action === "completed" || recovered.action === "cancelled") {
              notify(ctx, `recovered run=${runId} action=${recovered.action} status=${recovered.run.status}; legacy terminal record preserved`);
            } else {
              notify(ctx, `recovered run=${runId} action=blocked reason=${legacyRecovered}; explicit restart required`, "error");
            }
            return;
          }
          activeRun = recovered.run;
          let finalResult = recovered;
          if (command === "resume" && (activeRun.status === "running" || activeRun.status === "repairing")) {
            const stage = activeRun.stages.find((entry) => entry.id === activeRun?.cursor.stageId);
            const needsAdvance = stage !== undefined && !(stage.kind === "agent" && stage.agent === "main") && !(stage.kind === "task-loop" && stage.strategy === "inline") && !(stage.kind === "approval");
            if (needsAdvance)
              finalResult = await engine.advance(activeRun);
          }
          if (!sessionStillCurrent(recoverGuard) || finalResult.run.sessionId !== sessionId) {
            notify(ctx, `recover result ignored run=${runId} reason=SESSION_CHANGED`, "error");
            return;
          }
          activeRun = finalResult.run;
          stagePrompt = promptForStage(activeRun, finalResult);
          explicitlyOff = false;
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `recovered run=${activeRun.id} action=${finalResult.action} status=${activeRun.status} stage=${activeRun.cursor.stageId} step=${activeRun.cursor.step}`);
          return;
        }
        if (command === "reject") {
          if (activeRun === undefined)
            throw new Error("no active managed workflow run");
          const rejectGuard = currentSessionSnapshot();
          const rejectRunId = activeRun.id;
          const stageId = rest[0] ?? activeRun.cursor.stageId;
          const result = await engine.reject(activeRun, stageId);
          if (!sessionStillCurrent(rejectGuard) || activeRun?.id !== rejectRunId) {
            notify(ctx, `approval reject result ignored run=${rejectRunId} reason=SESSION_CHANGED`, "error");
            return;
          }
          activeRun = result.run;
          stagePrompt = promptForStage(activeRun, result);
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `approval rejected: ${stageId} run=${activeRun.id} status=${activeRun.status}`);
          return;
        }
        if (command === "approve") {
          if (activeRun === undefined)
            throw new Error("no active managed workflow run");
          const approveGuard = currentSessionSnapshot();
          const approveRunId = activeRun.id;
          const stageId = rest[0] ?? activeRun.cursor.stageId;
          const expectedChallengeId = rest[1];
          const stage = activeRun.stages.find((entry) => entry.id === stageId);
          if (stage?.kind === "approval") {
            const artifact = [...activeRun.artifacts].reverse().find((entry) => entry.id === stage.target);
            notify(ctx, `approval ${stageId} target=${stage.target} digest=${artifact?.digest ?? "missing"} challenge=${activeRun.approvalChallenge?.challengeId ?? "missing"} bytes=${JSON.stringify(artifact?.content ?? null)}`);
          }
          const result = await engine.approve(activeRun, stageId, expectedChallengeId);
          if (!sessionStillCurrent(approveGuard) || activeRun?.id !== approveRunId) {
            notify(ctx, `approval result ignored run=${approveRunId} reason=SESSION_CHANGED`, "error");
            return;
          }
          activeRun = result.run;
          stagePrompt = promptForStage(activeRun, result);
          emitProjection(ctx);
          await syncToolVisibility();
          notify(ctx, `approval ${result.action}: ${stageId} run=${activeRun.id} status=${activeRun.status}`);
          return;
        }
        if (command === "off" || command === "native") {
          if (!await confirmModeSwitch(ctx, "off"))
            return;
          explicitlyOff = true;
          selection = { kind: "native" };
          modeBeforePin = "native";
          pendingUse = undefined;
          managedObligation = undefined;
          rebuild(ctx);
          clearHud(ctx);
          await syncToolVisibility();
          notify(ctx, "mode: native");
          return;
        }
        if (command === "on") {
          explicitlyOff = false;
          selection = { kind: "auto" };
          modeBeforePin = "auto";
          rebuild(ctx);
          clearHud(ctx);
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
        notify(ctx, "usage: /workflow [status|show [runId]|history [runId]|selector|use <id> [goal]|pin <id>|unpin|auto|plan on|off|approve <stageId> [challengeId]|reject [stageId]|revise <goal>|cancel [reason]|recover [runId]|resume [runId]|off|native|on|reload|inspect <id>|doctor]", "error");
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
      activeCtx = ctx;
      const action = String(params.action ?? "");
      if (Object.prototype.hasOwnProperty.call(params, "approved"))
        return text3("approved is user-only; model cannot authorize G0", null, true);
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
        if (batchHasNativeSideEffect)
          return text3("same-batch workflow action deferred: a native side-effecting tool ran in this batch; retry workflow.select in the next turn so workspace changes can be verified", null, true);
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
        managedObligation = undefined;
        await syncToolVisibility();
        return text3(JSON.stringify({ action: "started", workflowId, runId: outcome.run.id, status: outcome.run.status, risk: outcome.run.risk, cursor: outcome.run.cursor, prompt: outcome.stagePrompt }), { workflowId, runId: outcome.run.id, status: outcome.run.status, risk: outcome.run.risk, action: "started" });
      }
      if (action === "submit") {
        if (batchHasNativeSideEffect)
          return text3("same-batch workflow action deferred: a native side-effecting tool ran in this batch; retry workflow.submit in the next turn so workspace changes can be verified", null, true);
        if (executionConstraint === "plan")
          return text3("workflow plan mode is read-only; submit is blocked", null, true);
        if (explicitlyOff && activeRunIsOpen())
          return text3("workflow is off; active run submit is blocked until explicit resume", null, true);
        if (activeRun === undefined)
          return text3("no active managed workflow run", null, true);
        const submitGuard = currentSessionSnapshot();
        const submitRunId = activeRun.id;
        const result = await engine.submit(activeRun, {
          ...typeof params.phase === "string" ? { phase: params.phase } : {},
          ...params.content !== undefined ? { content: params.content } : {}
        });
        if (!sessionStillCurrent(submitGuard) || activeRun?.id !== submitRunId) {
          return text3(`workflow submit result ignored: SESSION_CHANGED run=${submitRunId}`, null, true);
        }
        activeRun = result.run;
        const reportArtifact = activeRun.deliveryReceipt?.kind === "report" ? [...activeRun.artifacts].reverse().find((entry) => entry.id === activeRun?.deliveryReceipt?.artifactId) : undefined;
        const reportStage = reportArtifact === undefined ? undefined : activeRun.stages.find((entry) => entry.id === reportArtifact.stageId);
        if (isPendingResponseDelivery(activeRun) && activeRun.delivery === "report" && reportStage?.kind === "agent" && reportStage.agent !== "main") {
          const body = finalCopyBodyOf(activeRun);
          if (body !== undefined) {
            let beforeLeaf;
            try {
              beforeLeaf = ctx?.sessionManager?.getLeafId?.() ?? undefined;
            } catch {
              beforeLeaf = undefined;
            }
            pi.sendMessage?.({ customType: "workflow-report-delivery", content: body, display: true }, { triggerTurn: false });
            let messageRef;
            try {
              const manager = ctx?.sessionManager;
              const entries = typeof manager?.getBranch === "function" ? manager.getBranch() : typeof manager?.getEntries === "function" ? manager.getEntries() : [];
              const boundary = beforeLeaf === undefined ? -1 : entries.findIndex((entry) => entry?.id === beforeLeaf);
              for (const entry of entries.slice(boundary + 1)) {
                const msg = entry?.message ?? entry;
                if ((entry?.customType === "workflow-report-delivery" || msg?.customType === "workflow-report-delivery") && String(msg?.content ?? entry?.content ?? "") === body && typeof entry?.id === "string") {
                  messageRef = entry.id;
                }
              }
            } catch {
              messageRef = undefined;
            }
            if (messageRef !== undefined) {
              const updated = engine.recordResponseDelivery(activeRun.id, { text: body, messageRef, delivered: true, stopReason: "stop" });
              if (updated !== undefined)
                activeRun = updated;
            } else {
              pendingCustomReport = { runId: activeRun.id, body, ...beforeLeaf === undefined ? {} : { beforeLeaf }, sessionId };
            }
          }
        }
        stagePrompt = isPendingResponseDelivery(activeRun) ? pendingDeliveryPrompt(activeRun) : promptForStage(activeRun, result);
        emitProjection(ctx);
        await syncToolVisibility();
        const effectivePrompt = stagePrompt;
        const approvalStop = result.action === "awaiting-approval" ? { stop: true, instruction: `STOP_AND_WAIT_FOR_APPROVAL: end your turn now without calling tools or editing files. Wait for /workflow approve ${activeRun.cursor.stageId}.` } : {};
        return text3(JSON.stringify({ runId: activeRun.id, status: activeRun.status, action: result.action, cursor: activeRun.cursor, ...result.reason === undefined ? {} : { reason: result.reason }, ...effectivePrompt === undefined ? {} : { prompt: effectivePrompt }, ...approvalStop }), { runId: activeRun.id, status: activeRun.status, action: result.action }, result.action === "blocked");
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
      const wrapper = process.env.PI_SOURCES_SURF_WRAPPER ?? path11.join(homedir(), ".pi", "agent", "npm", "node_modules", "@jackice", "pi-sources", "bin", "pi-sources-surf.mjs");
      if (!existsSync9(wrapper))
        return text3("research_read unavailable: pi-sources-surf wrapper missing", null, true);
      const dir = mkdtempSync(path11.join(tmpdir(), "pi-workflow-research-"));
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
        if (activeRun !== undefined) {
          try {
            engine.recordObservedEvidence(activeRun, [new URL(resolvedUrl).href]);
          } catch {}
        }
        return text3(JSON.stringify({
          url: resolvedUrl,
          title: typeof data.title === "string" ? data.title : null,
          contentBytes: Buffer.byteLength(content, "utf8"),
          contentSha256: createHash12("sha256").update(content).digest("hex"),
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
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? path12.join(homedir2(), ".pi", "agent");
  createV3WorkflowHost(pi, { agentDir });
}
export {
  piWorkflowExtension as default
};
