import { describe, expect, it } from "vitest";
import { gradingPoints } from "../src/modules/study/ai";
import { noteAnswers, splitPrompt, studyPrompt } from "../src/modules/study/plan";
import {
  daily, nextExtra, evidence, nextVariant, readiness, snapshot, summarize, trend, INITIAL, isProject, projectGroups, noteSection, pool, type Slot, type Topic,
} from "../src/modules/study/plan";
import { addDays, mergeActivityData, parseKnowledge, type ActivityEvent, type StudyResult } from "../src/core";

const topic = (id: string, path?: string, links: string[] = [], extra: Partial<Topic> = {}): Topic =>
  ({ id, title: id, group: id, links, path, rank: "P0", ...extra });
const sample = (id: string, date: string, score = 2, more: Partial<StudyResult> = {}): ActivityEvent => ({
  id, date, at: date, type: "study", study: { score, variant: false, error: false, slot: "extra", note: "", seconds: 60, ...more },
});
const ids = (slots: Slot[]) => slots.map(s => `${s.slot}:${s.topic?.id ?? ""}`);
const day = "2026-01-08";
const bank = [topic("new", "a"), topic("one", "b", ["same"]), topic("two", "c"), topic("duplicate", undefined, ["same"]), topic("p"), topic("q")];
const previous = [sample("one", "2026-01-01"), sample("two", "2026-01-01")];

describe("八股练习页", () => {
  it("保留主答和逐条追问，只显示整理后的答案", () => {
    const raw = [
      "### A 事务", "**题目：**", "> 原题", "#### 我的原话", "旧回答", "#### 纠错要点", "旧评价",
      "#### 口述版（整理后）", "**30 秒版：** 简答", "**展开版：** 完整答案", "#### 延伸（我的补充）", "旧记录",
      "#### 追问", "##### 追问 1：异常", "> 怎样回滚？", "**我的原话：**", "旧答", "**纠错：** 旧点评",
      "**口述版：**", "> 抛出异常", "##### 追问 2：传播", "> 如何隔离？", "**口述版：**", "> 独立事务",
      "**我的原话：**", "旧内容", "#### 复习记录", "复习日期", "### B 下一题", "#### 口述版", "无关答案",
    ].join("\r\n");
    const result = noteAnswers(noteSection(raw, "A"));
    for (const phrase of ["简答", "完整答案", "怎样回滚", "抛出异常", "如何隔离", "独立事务"]) expect(result).toContain(phrase);
    expect(result).not.toMatch(/原题|旧|原话|纠错|无关答案|复习日期/);
    expect(noteSection(raw, "A")).toContain("旧回答");
  });
  it("清理段内复述，保留有效技术内容和简短笔记", () => {
    const result = noteAnswers("A 协议\n### 口述版\n宿主传入用户原话。\n闭卷复述（周一）：\n旧文\n纠错：旧评\n### 追问\nQ1：谁校验？\n原话（昨天）：旧答\n纠错：旧评\n口述版：服务端\n**本题掌握度**：旧分");
    expect(result).toContain("宿主传入用户原话");
    expect(result).toContain("谁校验");
    expect(result).toContain("服务端");
    expect(result).not.toMatch(/旧|复述|掌握度/);
    const brief = noteAnswers("A 索引\n**原笔记自测题**\n旧问题\n**口述要点** 代价\n**迁移练习** 全表扫描？\n**参考答案** 比较回表次数");
    expect(brief).not.toContain("旧问题");
    expect(brief).toContain("代价");
    expect(brief).toContain("比较回表次数");
  });
});

describe("full questions and transfer cases", () => {
  const q = parseKnowledge("##### 项目-A 原题\n- 得分点（2）：条件一｜条件二").questions[0];
  const t = topic("A", undefined, [], {mainQuestion:"完整场景与机制？", mainChecks:["检查边界"],
    variant:"扩容后呢？", variantAnswer:"总量不变", variants:["故障后呢？"]});
  it("keeps the whole prompt and scores the original reasoning before the case", () => {
    const prompt = studyPrompt(t, q, nextVariant(t, []));
    expect(splitPrompt(prompt)).toEqual({main:t.mainQuestion, scenario:t.variant});
    expect(gradingPoints(t, q, false)).toEqual(["条件一","条件二","检查边界"]);
    expect(gradingPoints(t, q, true, prompt)).toEqual(["条件一","条件二","检查边界","情境追问：总量不变"]);
    expect(nextVariant(t, [sample(t.id,day,3,{prompt,variant:true})])).toBe("故障后呢？");
    expect(nextVariant(t, [sample(t.id,day,3,{prompt:t.variant,variant:true})])).toBe("故障后呢？");
  });
  it("does not use the original case key for an AI replacement, notes or old cards", () => {
    const prompt = studyPrompt(t,q,"换个条件？");
    expect(splitPrompt(prompt).main).toBe(t.mainQuestion);
    expect(gradingPoints(t,q,true,prompt).join(" ")).not.toContain("总量不变");
    expect(splitPrompt(studyPrompt(topic("笔记","x"),undefined,"推演")).main).toBe("笔记");
    expect(studyPrompt(topic("A"),q)).toBe(q.title);
  });
});

describe("project review history", () => {
  const qs = parseKnowledge("##### 项目-A 主问题\n- 状态：✅\n- 复习：2026-01-01 4/4 全中\n##### 项目-B 追问\n- 状态：✅").questions;
  const [a, b] = pool({name:"project", topics:[topic("A"), topic("B")]}, qs);
  it("uses dated scores for spaced practice without inventing a verified result", () => {
    expect(evidence(a, [], "2025-12-31").state).toBe("untested");
    expect(evidence(a, [], "2026-01-07").variant).toBe(false);
    expect(evidence(a, [], day)).toMatchObject({ state: "pending", variant: true, history: [] });
    expect(evidence(a, [sample("A", day, 3, {variant:true})], day).verified).toBe(true);
    expect(evidence(a, [sample("A", day, 1)], day).state).toBe("weak");
    expect(evidence(b, [], day)).toMatchObject({state:"diagnosed", initial:null});
    expect(summarize([a,b], [], day).tested).toBe(1);
  });
  it("keeps the most recent incomplete review weak and respects later practice", () => {
    const t = topic("A", undefined, [], {legacy:{status:"✅", reviews:[...qs[0].reviews, {date:"2026-01-03",score:2,total:4,note:""}]}});
    expect(evidence(t, [], day).state).toBe("weak");
    expect(evidence(t, [sample("A", day)], day).state).toBe("pending");
  });
});

describe("daily budgets", () => {
  it("reserves new material, suppresses overlapping skills and caps time", () => {
    for (const busy of [true, false]) {
      const slots = daily(bank, previous, day, busy);
      expect(slots.reduce((n, x) => n + x.minutes, 0)).toBe(busy ? 20 : 45);
      expect(slots[0].topic?.id).toBe("new");
      expect(slots.map(s => s.topic?.id)).not.toContain("duplicate");
    }
  });
  it("never refills a graded slot", () => {
    const result = daily(bank, [...previous, sample("new", day, 2, { slot: "new" })], day, false);
    expect(result[0].done?.id).toBe("new");
    expect(result.filter(s => s.topic?.id === "new")).toHaveLength(1);
  });
  it("keeps the same tasks after any grading order", () => {
    const before = daily(bank, previous, day, false);
    let events = [...previous];
    for (const s of [...before].reverse()) {
      if (s.topic) events = [...events, sample(s.topic.id, day, 0, { slot: s.slot, error: true })];
      expect(ids(daily(bank, events, day, false))).toEqual(ids(before));
    }
    expect(daily(bank, events, day, false).filter(s => s.slot !== "reflect").every(s => s.done)).toBe(true);
  });
  it("counts a planned topic practised from the map, and an undo reopens it", () => {
    const graded = [...previous, sample("new", day)];
    expect(daily(bank, graded, day, false)[0].done).toBeTruthy();
    expect(daily(bank, [...previous, sample("new", day, 2, { undone: true })], day, false)[0].done).toBeUndefined();
  });
  it("pins the day once a snapshot exists, even if older records or topics arrive later", () => {
    const before = daily(bank, previous, day, false);
    const pin = snapshot(bank, previous, day, day)!;
    const late = [...previous, pin, sample("p", "2026-01-07", 3), sample("two", "2026-01-07", 3)];
    const more = [topic("fresh", "z"), ...bank, topic("r", undefined, [], { initial: 0 })];
    expect(ids(daily(more, late, day, false))).toEqual(ids(before));
    expect(snapshot(bank, late, day, day)).toBeUndefined();
    const missing = bank.filter(t => t.id !== "new");
    expect(daily(missing, late, day, false).some(s => s.topic?.id === "new")).toBe(false);
  });
  it("uses one plan for both modes, so switching never doubles work", () => {
    const full = daily(bank, previous, day, false), light = daily(bank, previous, day, true);
    for (const s of light) expect(s.topic?.id).toBe(full.find(x => x.slot === s.slot)?.topic?.id);
    const second = full.find(s => s.slot === "project2")!.topic!.id;
    const after = daily(bank, [...previous, sample(second, day, 2, { slot: "project2" })], day, true);
    expect(after.find(s => s.label === "项目")?.done?.id).toBe(second);
  });
  it("lets a mock interview replace the day's project practice", () => {
    const more = [...bank, topic("m1", undefined, [], { rank: "P2" }), topic("m2", undefined, [], { rank: "P2" })];
    const mocks = [sample("m1", day, 3, { slot: "mock" }), sample("m2", day, 1, { slot: "mock" })];
    const slots = daily(more, [...previous, ...mocks], day, false).filter(s => s.slot.startsWith("project"));
    expect(slots.map(s => s.done?.id)).toEqual(["m1", "m2"]);
  });
  it("rests skipped topics instead of offering them every day", () => {
    const skip = sample("new", addDays(day, -1), -1, { skipped: true });
    expect(daily(bank, [...previous, skip], day, false)[0].topic?.id).not.toBe("new");
    expect(daily(bank, [...previous, skip], addDays(day, 2), false)[0].topic?.id).toBe("new");
  });
});

describe("mastery evidence", () => {
  const t = topic("one", "b", [], { initial: 3 });
  const check = (...events: ActivityEvent[]) => evidence(t, events, events.at(-1)?.date ?? day).state;
  const first = sample("one", "2026-01-01");
  it("moves through every state", () => {
    expect(evidence(topic("x"), [], day).state).toBe("untested");
    expect(evidence(t, [], day).state).toBe("diagnosed");
    expect(evidence(topic("x", undefined, [], { initial: 1 }), [], day).state).toBe("weak");
    expect(check(first)).toBe("pending");
    expect(check(first, sample("one", day, 3, { variant: true }))).toBe("verified");
    expect(check(first, sample("one", day, 3))).toBe("pending");
    expect(check(first, sample("one", "2026-01-07", 3, { variant: true }))).toBe("pending");
    expect(check(first, sample("one", day, 3, { variant: true, error: true }))).toBe("weak");
    expect(check(first, sample("one", day, 3, { variant: true }), sample("one", "2026-01-29", 1))).toBe("weak");
    expect(check(first, sample("one", day, 3, { variant: true }), sample("one", "2026-01-29", 2, { variant: true }))).toBe("pending");
  });
  it("measures the gap from the last time the answer was seen", () => {
    expect(check(first, sample("one", "2026-01-06"), sample("one", day, 3, { variant: true }))).toBe("pending");
  });
  it("never credits an answer given after a hint", () => {
    expect(check(sample("one", "2026-01-01", 3, { hinted: true }))).toBe("weak");
    expect(check(first, sample("one", day, 3, { variant: true, hinted: true }))).toBe("weak");
  });
  it("restarts the clock after a wrong answer", () => {
    expect(check(first, sample("one", "2026-01-08", 1), sample("one", "2026-01-15", 3, { variant: true }))).toBe("pending");
  });
  it("applies manual diagnosis without counting it as practice", () => {
    const adjust = sample(INITIAL + "one", day, 0, { slot: "initial" });
    expect(evidence(t, [adjust], day)).toMatchObject({ state: "weak", initial: 0, history: [] });
    expect(evidence(t, [{ ...adjust, study: { ...adjust.study!, undone: true } }], day).initial).toBe(3);
  });
  it("syncs an undo made on another device", () => {
    const score = { ...sample("one", day), at: "1" }, undo = { ...sample("one", day, 2, { undone: true }), at: "2" };
    for (const [a, b] of [[score, undo], [undo, score]]) {
      expect(evidence(t, mergeActivityData({ since: "", events: [a] }, { since: "", events: [b] }).events, day).history).toHaveLength(0);
    }
  });
  it("does not repeat a used variant", () => {
    const v = topic("v", undefined, [], { variant: "A", variants: ["B"] });
    expect(nextVariant(v, [])).toBe("A");
    expect(nextVariant(v, [sample("v", day, 3, { prompt: "A" })])).toBe("B");
    expect(nextVariant(v, [sample("v", day, 3, { prompt: "A" }), sample("v", "2026-01-20", 3, { prompt: "B" })])).toBe("");
  });
  it("reports forgetting and transfer from spaced attempts only", () => {
    const events = [first, sample("one", "2026-01-03", 1), sample("one", "2026-01-04"), sample("one", "2026-01-12", 3, { variant: true }), sample("one", "2026-02-12", 1, { variant: true })];
    expect(summarize([t], events, "2026-02-12")).toMatchObject({ recalls: 2, lost: 1, transfers: 2, passed: 1, verified: 0 });
    const line = trend([t], events, "2026-02-12", 32);
    expect([line[0].verified, line.at(-1)!.verified]).toEqual([1, 0]);
  });
});

/* ───────── 长期模拟 ───────── */

const course = [
  ...Array.from({ length: 53 }, (_, i) => topic(`n${i}`, "note", [], { group: `g${i % 9}` })),
  ...Array.from({ length: 38 }, (_, i) => topic(`t${i}`, undefined, [], {
    group: `x${i % 13}`, rank: i < 25 ? "P0" : i < 36 ? "P1" : "P2", initial: i % 5 === 0 ? 1 : i % 3 ? null : 2,
  })),
];
function run(days: number, busy: boolean, grade: (id: string, day: number, variant: boolean) => number) {
  const events: ActivityEvent[] = [], minutes: number[] = [];
  for (let d = 0; d < days; d++) {
    const date = addDays("2026-03-01", d), slots = daily(course, events, date, busy);
    minutes.push(slots.reduce((n, s) => n + s.minutes, 0));
    const names = slots.flatMap(s => s.topic?.id ?? []);
    expect(new Set(names).size).toBe(names.length);
    for (const s of slots) if (s.topic) {
      const variant = evidence(s.topic, events, date).variant;
      events.push(sample(s.topic.id, date, grade(s.topic.id, d, variant), { slot: s.slot, variant }));
    }
  }
  return { events, minutes, seen: new Set(events.map(e => e.id)) };
}
const projects = course.filter(isProject), core = projects.filter(t => t.rank === "P0");

describe("long run", () => {
  it("covers every P0 branch and thirty new notes in thirty standard days", () => {
    for (const score of [0, 1, 2, 3]) {
      const { seen, minutes } = run(30, false, () => score);
      // 一直答错的人会反复补强；此时仍不能有任何 P0 被完全饿死
      expect(core.filter(t => !seen.has(t.id)).map(t => t.id)).toEqual([]);
      expect([...seen].filter(id => id!.startsWith("n")).length).toBeGreaterThanOrEqual(30);
      expect(Math.max(...minutes)).toBeLessThanOrEqual(45);
    }
  });
  it("does not starve branches in light mode or for a learner stuck at two points", () => {
    const { seen, minutes } = run(60, true, () => 2);
    expect(projects.filter(t => t.rank !== "P2" && !seen.has(t.id)).map(t => t.id)).toEqual([]);
    expect(Math.max(...minutes)).toBeLessThanOrEqual(20);
  });
  it("reaches the maintenance threshold and then gives project time back", () => {
    const { events } = run(120, false, () => 3);
    const end = addDays("2026-03-01", 120);
    expect(core.every(t => evidence(t, events, end).verified)).toBe(true);
    expect(readiness(course, events, end).ready).toBe(false);
    const mocks = [1, 2].flatMap(n => core.slice(n * 5, n * 5 + 5).map(t => sample(t.id, addDays(end, -n), 3, { slot: "mock" })));
    const all = [...events.filter(e => !mocks.some(m => m.id === e.id && m.date === e.date)), ...mocks];
    expect(readiness(course, all, end).ready).toBe(true);
    const slots = daily(course, all, end, false);
    expect(slots.filter(s => s.topic && isProject(s.topic))).toEqual([]);
    expect(slots.reduce((n, s) => n + s.minutes, 0)).toBeLessThanOrEqual(45);
  });
});

describe("extra practice", () => {
  const base = [topic("p"), topic("q"), topic("a", undefined, ["shared"]), topic("b", undefined, ["shared"]), topic("c")];
  it("reserves both daily modes and excludes related or skipped questions", () => {
    expect(nextExtra(base, [], day)?.id).toBe("a");
    const events = [sample("a", day)];
    expect(nextExtra(base, events, day)?.id).toBe("c");
    expect(nextExtra(base, [...events, sample("c", day, -1, { skipped: true })], day)).toBeUndefined();
    expect(nextExtra(base, [sample("a", day, 2, { undone: true })], day)?.id).toBe("a");
  });
  it("does not bring a future recall forward", () => {
    expect(nextExtra([topic("a")], [sample("a", addDays(day, -1))], day)).toBeUndefined();
  });
});

describe("separate study maps", () => {
  const rows = ["A","A","B","B"].map((project, i) => topic("t"+i, undefined, [], { project }));
  it("keeps initial evidence, note progress and denominators separate", () => {
    const groups = projectGroups([...rows, topic("basics", "notes")]);
    const events = [sample("t0", day), sample("basics", day)];
    expect(groups.map(g => [g.name, summarize(g.rows, events, day).tested, g.rows.length]))
      .toEqual([["A",1,2],["B",0,2]]);
    expect(projectGroups([topic("legacy")], "Existing")[0].name).toBe("Existing");
  });
  it("prefers different available projects without adding slots", () => {
    const plans = daily(rows, [], day, false);
    expect(plans.filter(s => s.topic).map(s => s.topic?.project)).toEqual(["A","B"]);
    expect(daily(rows, [], day, true).filter(s => s.topic)).toHaveLength(1);
  });
  it("keeps nested headings inside AI notes and ends at the next peer", () => {
    const doc = "## AI-01 first\r\n### 答案\r\nbody\r\n## AI-02 second";
    expect(noteSection(doc, "AI-01")).toBe("AI-01 first\n### 答案\nbody");
    expect(noteSection("### A-01 one\n#### more\ncontent\n## end","A-01")).toContain("content");
    expect(noteSection(doc,"AI-0")).toBe("");
  });
});

describe("independent project readiness", () => {
  it("does not combine mock scores across projects or rest the other project", () => {
    const core = ["A","B"].flatMap(project => Array.from({ length: 5 }, (_, i) =>
      topic(project+i, undefined, [], { project })));
    const end = "2026-02-15";
    const history = core.slice(0,5).flatMap(t => [
      sample(t.id,"2026-01-01"),sample(t.id,"2026-01-10",3,{variant:true}),
      sample(t.id,"2026-02-03",3,{slot:"mock"}),sample(t.id,"2026-02-14",3,{slot:"mock"}),
    ]);
    const [a,b] = projectGroups(core);
    expect(readiness(a.rows,history,end).ready).toBe(true);
    expect(readiness(b.rows,history,end).ready).toBe(false);
    expect(daily(core,history,end,false).filter(x => x.topic).map(x => x.topic!.project)).toEqual(["B","B"]);
  });
});
