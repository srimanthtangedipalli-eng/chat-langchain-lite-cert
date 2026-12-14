import { describe, expect, it } from "vitest";

import { ApiError } from "../src/api.ts";
import {
  ensureGoals,
  GOALS,
  goalActions,
  goalProblems,
  listGoals,
  type Goal,
  type GoalSpec,
} from "../src/engine-goals.ts";
import { fakeApi } from "./fake-api.ts";

const goals = "/platform/sessions/session-1/engine-goals";
const [spec] = GOALS as [GoalSpec, ...GoalSpec[]];
const goal = (status: Goal["status"], name = spec.name): Goal => ({
  id: `goal-${status}`,
  name,
  status,
  updated_at: "2026-12-03T00:00:00Z",
});

describe("GOALS", () => {
  it("gives each goal its own measure, as the API requires of active goals", () => {
    const measures = GOALS.map((wanted) => JSON.stringify(wanted.metric.measure));
    expect(new Set(measures).size).toBe(GOALS.length);
  });
});

describe("goalActions", () => {
  it("creates a missing goal and leaves an active one alone", () => {
    expect(goalActions([], [spec])).toEqual([{ kind: "create", spec }]);
    expect(goalActions([goal("active")], [spec])).toEqual([]);
  });

  it("activates a draft or completed goal with the same name", () => {
    expect(goalActions([goal("draft")], [spec])).toEqual([
      { kind: "activate", spec, goal: goal("draft") },
    ]);
    expect(goalActions([goal("completed"), goal("active")], [spec])).toEqual([]);
  });

  it("ignores goals with other names", () => {
    expect(goalActions([goal("active", "Something else")], [spec])).toEqual([
      { kind: "create", spec },
    ]);
  });
});

describe("goalProblems", () => {
  it("names each goal that isn't active", () => {
    expect(goalProblems([goal("completed")], [spec])).toEqual([`"${spec.name}" is completed`]);
    expect(goalProblems([], [spec])).toEqual([`"${spec.name}" is missing`]);
    expect(goalProblems([goal("active")], [spec])).toEqual([]);
  });
});

describe("listGoals", () => {
  it("follows the cursor through every page", async () => {
    const api = fakeApi((call) =>
      (call.query as { cursor?: string }).cursor
        ? { items: [goal("draft")], next_cursor: null }
        : { items: [goal("active")], next_cursor: "next" },
    );
    expect(await listGoals(api, "session-1")).toEqual([goal("active"), goal("draft")]);
  });
});

describe("ensureGoals", () => {
  it("creates missing goals as active and reopens closed ones", async () => {
    const [first, second] = GOALS as [GoalSpec, GoalSpec];
    const closed = goal("completed", second.name);
    const api = fakeApi((call) =>
      call.method === "GET" ? { items: [closed], next_cursor: null } : {},
    );
    const lines: string[] = [];
    await ensureGoals(api, "session-1", (line) => lines.push(line));
    expect(api.calls.slice(1)).toEqual([
      {
        method: "POST",
        path: goals,
        body: {
          name: first.name,
          description: first.description,
          metric: first.metric,
          status: "active",
        },
      },
      {
        method: "PATCH",
        path: `${goals}/${closed.id}`,
        body: { expected_updated_at: closed.updated_at, metric: second.metric, status: "active" },
      },
    ]);
    expect(lines.at(-1)).toContain("(set 2 up)");
  });

  it("warns instead of throwing", async () => {
    const api = fakeApi(() => {
      throw new ApiError(403, goals, "forbidden");
    });
    const lines: string[] = [];
    await ensureGoals(api, "session-1", (line) => lines.push(line));
    expect(lines).toEqual([expect.stringMatching(/^WARNING: Engine goals: 403/)]);
  });
});
