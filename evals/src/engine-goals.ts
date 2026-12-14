import type { Api } from "./api.ts";

/** A goal's metric, as `POST .../engine-goals` takes it. */
export interface GoalMetric {
  readonly name: string;
  readonly description: string;
  readonly direction: "increase" | "decrease";
  readonly measure: {
    readonly unit: "run" | "trace" | "thread";
    readonly population: Record<string, never>;
    readonly value:
      | { readonly kind: "feedback"; readonly key: string; readonly scale: "binary" | "score" }
      | { readonly kind: "field"; readonly field: "cost" | "latency" | "tokens" | "turns" };
    readonly aggregate: "rate" | "mean";
    readonly missing?: "exclude" | "zero";
    readonly settle_days: number;
  };
}

export interface GoalSpec {
  readonly name: string;
  readonly description: string;
  readonly metric: GoalMetric;
}

export interface Goal {
  readonly id: string;
  readonly name: string;
  readonly status: "draft" | "active" | "completed";
  readonly updated_at: string;
}

/** Engine's goals on production. */
export const GOALS: readonly GoalSpec[] = [
  {
    name: "Answers cite the docs they're based on",
    description:
      "Every answer links the documentation pages the agent searched, so readers can check it and read further.",
    metric: {
      name: "Citation rate",
      description:
        "1 when the answer cites a docs page the agent retrieved for it (cites_retrieved_docs), 0 when it doesn't.",
      direction: "increase",
      measure: {
        unit: "trace",
        population: {},
        value: { kind: "feedback", key: "cites_retrieved_docs", scale: "binary" },
        aggregate: "rate",
        missing: "exclude",
        settle_days: 0,
      },
    },
  },
  {
    name: "Lower cost per conversation",
    description: "Each conversation costs less in model spend, without worse answers.",
    metric: {
      name: "Cost per conversation",
      description: "Mean total model cost of a conversation, in USD.",
      direction: "decrease",
      measure: {
        unit: "thread",
        population: {},
        value: { kind: "field", field: "cost" },
        aggregate: "mean",
        settle_days: 0,
      },
    },
  },
];

export const goalsPath = (sessionId: string) => `/platform/sessions/${sessionId}/engine-goals`;

export async function listGoals(api: Api, sessionId: string): Promise<Goal[]> {
  const goals: Goal[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.get<{ items: readonly Goal[]; next_cursor: string | null }>(
      goalsPath(sessionId),
      { page_size: 100, cursor },
    );
    goals.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return goals;
}

export type GoalAction =
  | { readonly kind: "create"; readonly spec: GoalSpec }
  | { readonly kind: "activate"; readonly spec: GoalSpec; readonly goal: Goal };

/** What makes every goal in `wanted` active. An active goal is left as it is, metric included. */
export function goalActions(
  existing: readonly Goal[],
  wanted: readonly GoalSpec[] = GOALS,
): GoalAction[] {
  return wanted.flatMap((spec): GoalAction[] => {
    const matches = existing.filter((goal) => goal.name === spec.name);
    if (matches.some((goal) => goal.status === "active")) return [];
    const [goal] = matches;
    return goal ? [{ kind: "activate", spec, goal }] : [{ kind: "create", spec }];
  });
}

export function createGoalBody(spec: GoalSpec) {
  return {
    name: spec.name,
    description: spec.description,
    metric: spec.metric,
    status: "active",
  };
}

export function activateGoalBody(spec: GoalSpec, goal: Goal) {
  return { expected_updated_at: goal.updated_at, metric: spec.metric, status: "active" };
}

/** Creates or reopens the goals the board is missing. Never throws: a problem is a warning. */
export async function ensureGoals(
  api: Api,
  sessionId: string,
  log: (line: string) => void,
  wanted: readonly GoalSpec[] = GOALS,
): Promise<void> {
  try {
    const actions = goalActions(await listGoals(api, sessionId), wanted);
    for (const action of actions) {
      if (action.kind === "create") {
        await api.post(goalsPath(sessionId), createGoalBody(action.spec));
      } else {
        await api.patch(
          `${goalsPath(sessionId)}/${action.goal.id}`,
          activateGoalBody(action.spec, action.goal),
        );
      }
    }
    const names = wanted.map((spec) => `"${spec.name}"`).join(" and ");
    log(`Engine works toward ${names}${actions.length > 0 ? ` (set ${actions.length} up)` : ""}`);
  } catch (error) {
    log(`WARNING: Engine goals: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The wanted goals that aren't active on the board. */
export function goalProblems(
  existing: readonly Goal[],
  wanted: readonly GoalSpec[] = GOALS,
): string[] {
  return goalActions(existing, wanted).map(
    (action) =>
      `"${action.spec.name}" is ${action.kind === "create" ? "missing" : action.goal.status}`,
  );
}
