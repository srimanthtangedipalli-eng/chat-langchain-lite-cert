import { describe, expect, it } from "vitest";

import {
  AMBIGUITY_RULE_NAME,
  ambiguityRule,
  ANSWER_PATH,
  ASSERTIONS_RULE_NAME,
  assertionsRule,
  ensureRule,
  listRules,
  ONLINE_FILTER,
  PERCEIVED_ERROR_RULE_NAME,
  perceivedErrorRule,
  QUESTION_PATH,
  sharedRule,
  sharedThreadRule,
  sharedTrajectoryRule,
  TONE_LLM_RULE_NAME,
  toneLlmRule,
  toneRule,
  trajectoryRule,
} from "../src/evaluators.ts";
import { fakeApi } from "./fake-api.ts";

const judge = { id: "cfg-1", model: { lc: 1, type: "constructor", id: ["x"], kwargs: {} } };

describe("rule bodies", () => {
  it("names the Assertions rule so queue adds don't create a duplicate, and reads the final answer", () => {
    const rule = assertionsRule("ds-1", judge) as any;
    expect(rule.display_name).toBe(ASSERTIONS_RULE_NAME);
    expect(rule.evaluators[0].structured.variable_mapping.outputs).toBe(ANSWER_PATH);
    expect(rule.evaluators[0].structured.model).toBe(judge.model);
  });

  it("passes the Jev key as a secret reference, not a string", () => {
    const kwargs = (toneRule("ds-1") as any).evaluators[0].structured.model.kwargs;
    expect(kwargs.typesafe_api_key).toEqual({ lc: 1, type: "secret", id: ["LC_GATEWAY_KEY"] });
  });
});

describe("toneLlmRule", () => {
  const rule = toneLlmRule("ds-1") as any;
  const structured = rule.evaluators[0].structured;

  it("asks for an alignment queue, which needs exactly one boolean key", () => {
    expect(rule.create_alignment_queue).toBe(true);
    const booleans = Object.entries(structured.schema.properties).filter(
      ([, property]: [string, any]) => property.type === "boolean",
    );
    expect(booleans.map(([key]) => key)).toEqual([TONE_LLM_RULE_NAME]);
  });

  it("traces the judge, which new rules no longer do by default", () => {
    expect(rule.is_tracing_disabled).toBe(false);
  });

  it("runs luna through the Gateway with the key as a secret reference", () => {
    expect(structured.model.kwargs.model).toBe("gpt-6-luna");
    expect(structured.model.kwargs.openai_api_key).toEqual({
      lc: 1,
      type: "secret",
      id: ["LC_GATEWAY_KEY"],
    });
    expect(structured.variable_mapping).toEqual({ answer: ANSWER_PATH });
  });
});

describe("trajectoryRule", () => {
  it("groups by trajectory and maps the trajectory variable the way the backend requires", () => {
    const rule = trajectoryRule("s-1", judge) as any;
    expect(rule.group_by).toBe("trajectory_id");
    expect(rule.evaluators[0].structured.variable_mapping).toEqual({ trajectory: "trajectory" });
    expect(rule.evaluators[0].structured.prompt[0][1]).toContain("{{trajectory}}");
  });
});

describe("perceivedErrorRule", () => {
  const rule = perceivedErrorRule("s-prod", judge) as any;
  const structured = rule.evaluators[0].structured;

  it("scores whole threads on production traffic", () => {
    expect(rule).toMatchObject({
      display_name: PERCEIVED_ERROR_RULE_NAME,
      session_id: "s-prod",
      filter: ONLINE_FILTER,
      group_by: "thread_id",
    });
  });

  it("feeds the assembled conversation into the prompt", () => {
    expect(structured.variable_mapping).toEqual({ outputs: "all_messages" });
    expect(structured.prompt[0][1]).toContain("{{outputs}}");
    expect(structured.template_format).toBe("mustache");
  });

  it("uses the rule name as its only score key", () => {
    const keys = Object.keys(structured.schema.properties).filter((key) => key !== "comment");
    expect(keys).toEqual([PERCEIVED_ERROR_RULE_NAME]);
  });
});

describe("listRules", () => {
  it("filters a project by project_id and follows next_cursor", async () => {
    const apiV2 = fakeApi(({ query }) =>
      (query as { cursor?: string }).cursor
        ? { items: [{ id: "r-2" }], next_cursor: null }
        : { items: [{ id: "r-1" }], next_cursor: "c-1" },
    );
    await expect(listRules(apiV2, { kind: "session", sessionId: "s-1" })).resolves.toEqual([
      { id: "r-1" },
      { id: "r-2" },
    ]);
    expect(apiV2.calls.map(({ path, query }) => [path, query])).toEqual([
      ["/runs/rules", { project_id: "s-1", page_size: 100, cursor: undefined }],
      ["/runs/rules", { project_id: "s-1", page_size: 100, cursor: "c-1" }],
    ]);
  });

  it("filters a dataset by dataset_id", async () => {
    const apiV2 = fakeApi(() => ({ items: [], next_cursor: null }));
    await listRules(apiV2, { kind: "dataset", datasetId: "ds-1" });
    expect(apiV2.calls[0]?.query).toMatchObject({ dataset_id: "ds-1" });
  });
});

describe("ensureRule", () => {
  const target = { kind: "dataset", datasetId: "ds-1" } as const;
  const rulesV2 = (items: object[]) => fakeApi(() => ({ items, next_cursor: null }));

  it("creates a rule when none with that name exists", async () => {
    const api = fakeApi(() => ({ id: "r-new", evaluator_id: "ev-new" }));
    await expect(ensureRule(api, rulesV2([]), target, { display_name: "x" })).resolves.toEqual({
      name: "x",
      id: "r-new",
      evaluatorId: "ev-new",
      correctionsDatasetId: null,
      status: "created",
    });
    expect(api.calls.map(({ method, path }) => [method, path])).toEqual([["POST", "/runs/rules"]]);
  });

  it("leaves an existing rule alone so UI alignment and few-shot settings survive", async () => {
    const api = fakeApi(() => {
      throw new Error("unexpected v1 call");
    });
    const apiV2 = rulesV2([{ id: "r-1", display_name: "x", evaluator_id: "ev-1" }]);
    await expect(ensureRule(api, apiV2, target, { display_name: "x" })).resolves.toEqual({
      name: "x",
      id: "r-1",
      evaluatorId: "ev-1",
      correctionsDatasetId: null,
      status: "exists",
    });
  });

  it("returns the corrections dataset the backend created for the rule", async () => {
    const api = fakeApi(() => ({
      id: "r-new",
      evaluator_id: "ev-new",
      corrections_dataset_id: "cd-1",
    }));
    const result = await ensureRule(api, rulesV2([]), target, { display_name: "x" });
    expect(result.correctionsDatasetId).toBe("cd-1");
  });
});

describe("ambiguityRule", () => {
  const rule = ambiguityRule("s-prod", judge) as any;
  const structured = rule.evaluators[0].structured;

  it("scores production traces with few-shot examples from its corrections dataset", () => {
    expect(rule).toMatchObject({
      display_name: AMBIGUITY_RULE_NAME,
      session_id: "s-prod",
      filter: ONLINE_FILTER,
      use_corrections_dataset: true,
      num_few_shot_examples: 5,
      is_tracing_disabled: false,
    });
    expect(rule.group_by).toBeUndefined();
  });

  it("has exactly one score key besides comment, so the backend creates the corrections dataset", () => {
    const keys = Object.keys(structured.schema.properties).filter((key) => key !== "comment");
    expect(keys).toEqual([AMBIGUITY_RULE_NAME]);
    expect(structured.schema.properties[AMBIGUITY_RULE_NAME].type).toBe("boolean");
  });

  it("renders each example's variables, explanation and score inside the few-shot section", () => {
    const prompt: string = structured.prompt[0][1];
    const section = prompt.match(/{{#examples_few_shot}}([\s\S]*){{\/examples_few_shot}}/)?.[1];
    expect(section).toBeDefined();
    for (const variable of [
      ...Object.keys(structured.variable_mapping),
      "few_shot_explanation",
      AMBIGUITY_RULE_NAME,
    ])
      expect(section).toContain(`{{${variable}}}`);
    expect(structured.template_format).toBe("mustache");
  });

  it("judges the latest question against the final answer", () => {
    expect(structured.variable_mapping).toEqual({ question: QUESTION_PATH, answer: ANSWER_PATH });
  });
});

describe("sharedRule", () => {
  const source = {
    name: "professional_tone",
    id: "r-1",
    evaluatorId: "ev-1",
    correctionsDatasetId: null,
    status: "exists",
  } as const;

  it("attaches the existing evaluator by id instead of defining a new one", () => {
    const rule = sharedRule({ kind: "session", sessionId: "s-1" }, source) as any;
    expect(rule).toMatchObject({
      display_name: "professional_tone",
      session_id: "s-1",
      filter: ONLINE_FILTER,
      evaluator_id: "ev-1",
    });
    expect(rule.evaluators).toBeUndefined();
    expect(rule.code_evaluators).toBeUndefined();
  });

  it("filters experiment copies out of trace rules only", () => {
    expect(
      (sharedRule({ kind: "dataset", datasetId: "ds-1" }, source) as any).filter,
    ).toBeUndefined();
  });

  it("can attach the evaluator turned off", () => {
    const target = { kind: "session", sessionId: "s-1" } as const;
    expect((sharedRule(target, source) as any).is_enabled).toBe(true);
    expect((sharedRule(target, source, { enabled: false }) as any).is_enabled).toBe(false);
  });

  it("leaves the evaluator untraced unless asked", () => {
    const target = { kind: "session", sessionId: "s-1" } as const;
    expect((sharedRule(target, source) as any).is_tracing_disabled).toBe(true);
    expect((sharedRule(target, source, { traced: true }) as any).is_tracing_disabled).toBe(false);
  });

  it("keeps the trajectory grouping when sharing a trajectory evaluator", () => {
    expect(sharedTrajectoryRule("s-2", source)).toMatchObject({
      session_id: "s-2",
      filter: ONLINE_FILTER,
      group_by: "trajectory_id",
      evaluator_id: "ev-1",
    });
  });

  it("keeps the thread grouping when sharing a thread evaluator", () => {
    expect(sharedThreadRule("s-2", source)).toMatchObject({
      session_id: "s-2",
      filter: ONLINE_FILTER,
      group_by: "thread_id",
      evaluator_id: "ev-1",
    });
  });

  it("refuses a source rule without an evaluator", () => {
    expect(() =>
      sharedRule({ kind: "session", sessionId: "s-1" }, { ...source, evaluatorId: null }),
    ).toThrow(/no evaluator/);
  });
});
