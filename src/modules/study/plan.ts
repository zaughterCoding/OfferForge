import { addDays, daysBetween, schedule, isCardable, type ActivityEvent, type Question } from "../../core";

export interface Topic {
  mainQuestion?: string; mainChecks?: string[]; variantAnswer?: string;
  legacy?: Pick<Question, "reviews" | "status">;
  id: string; group: string; title: string; links: string[]; rank: string;
  project?: string; track?: string; path?: string; follow?: string[]; merged?: string[]; initial?: number | null; variant?: string; variants?: string[];
  card?: Question; prior?: Question[];
}
export interface Plan { name: string; topics: Topic[] }
export const isProject = (t: Topic) => !t.path && !t.card;
export function projectGroups(topics: readonly Topic[], fallback = "项目") {
  const groups = new Map<string, Topic[]>();
  for (const t of topics.filter(isProject)) {
    const key = t.project?.trim() || fallback;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(t);
  }
  return [...groups].map(([name, rows]) => ({ name, rows }));
}

export function noteSection(text: string, id: string) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => /^#{2,4}\s/.test(line) && line.split(/\s+/)[1] === id);
  if (start < 0) return "";
  const depth = lines[start].indexOf(" ");
  let end = start + 1;
  for (; end < lines.length; end++) {
    const h = /^(#{1,4})\s/.exec(lines[end]);
    if (h && h[1].length <= depth) break;
  }
  return lines.slice(start, end).join("\n").replace(/^#+\s+/, "").trim();
}

// 复习页只取答案。原始 Markdown 和题库编辑页仍保留首答、历次复述与点评。
export function noteAnswers(section: string) {
  const answers: string[] = [], follow: string[] = [];
  const history = /^(?:\*\*)?(?:我的原话|原话[（：:]|追问原话|纠错|纠正要点|追问点评|追问后更新|本题掌握度|闭卷复述|复习记录|简历建议|回看 .*为什么判断错|（待回答）|---$)/m;
  const clean = (s: string) => s.split(history, 1)[0].trim();
  const oral = /^(?:\*\*)?(?:口述版|参考答案|标准答案)[：:](?:\*\*)?[ \t]*/m;
  for (const part of section.replace(/\r/g, "").split(/(?=^#{2,6} +)/m)) {
    const heading = part.match(/^#{2,6} +([^\n]+)/)?.[1].trim();
    const body = part.slice(part.indexOf("\n") + 1).trim();
    if (!heading) {
      const start = body.search(/^\*\*(?:口述要点|口述版|展开版|标准答案|要点)[：:]?\*\*/m);
      if (start >= 0) {
        const [answer, exercise] = body.slice(start).split(/^\*\*迁移练习\*\*/m);
        answers.push(clean(answer));
        if (exercise) follow.push("**迁移练习** " + clean(exercise));
      }
    } else if (/^追问/.test(heading)) {
      if (!body || /^(本题追问略过|（.*不再追问)/.test(body)) continue;
      const [before, answer] = body.split(oral, 2);
      const question = clean(before);
      if (question) follow.push("**" + heading + "**\n\n" + question +
        (answer ? "\n\n**口述版**\n\n" + clean(answer) : ""));
    } else if (/^(口述版|展开版|标准答案|参考答案|口述要点|要点|第.+问(?:讲解|路径)|讲解)/.test(heading)) {
      const content = clean(body);
      if (content && content !== "见口述版。") answers.push("**" + heading + "**\n\n" + content);
    }
  }
  return [...answers, ...follow].join("\n\n");
}

export const keyOf = (q: Question) => (q.sourceId || q.id).replace(/^(项目|真题)-/, "");

export const CAUSES = ["概念记混", "因果断链", "边界遗漏", "细节遗忘", "表达不清"];
/** 变体复测、遗忘统计要求的最短间隔（天） */
export const GAP = 7;
export const INITIAL = "initial:";

/** 有效的练习记录：去掉撤销、跳过、复盘和初诊调整 */
export const attempts = (events: readonly ActivityEvent[]) => events.filter(e => e.type === "study" && e.study &&
  !e.study.undone && !e.study.skipped && e.study.slot !== "initial" && e.study.slot !== "reflect");

/* ───────────── 掌握度证据 ───────────── */

export type State = "untested" | "diagnosed" | "weak" | "pending" | "verified";
export const STATE_LABEL: Record<State, string> = {
  untested: "未测", diagnosed: "仅初诊", weak: "待补强", pending: "待验证", verified: "已验证",
};

export function evidence(t: Topic, events: readonly ActivityEvent[], today: string) {
  const history = attempts(events).filter(e => e.id === t.id && e.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  const adjusted = events.filter(e => e.type === "study" && e.id === INITIAL + t.id && e.study && !e.study.undone && e.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at)).at(-1);
  // 仅使用同编号主问题的历史成绩。新版首次作答之后，旧题库不再覆盖该分支。
  const legacy = (t.legacy?.reviews ?? []).filter(r => r.date && r.date <= today &&
    (!history.length || r.date < history[0].date) && r.total != null && r.total > 0 &&
    r.score != null && r.score >= 0 && r.score <= r.total).sort((a, b) => a.date.localeCompare(b.date));
  const prior = legacy.at(-1);
  const status = t.legacy?.status;
  const initial = adjusted ? adjusted.study!.score : t.initial ?? null;
  const statusOnly = !t.legacy?.reviews.length && (status === "✅" || status === "🟡" || status === "❌");
  const diagnosed = initial !== null || statusOnly;
  let base = "", verified = false, passes = 0, fails = 0, previous = "";
  if (prior) {
    previous = prior.date;
    if (prior.score === prior.total) base = prior.date;
    else fails = 1;
  }
  // recalls：独立说清之后隔 7 天以上的复测；transfers：其中换了新情境的
  const recalls = { total: 0, lost: 0 }, transfers = { total: 0, passed: 0 };
  for (const e of history) {
    const x = e.study!;
    const score = x.hinted ? Math.min(1, x.score) : x.score;
    const weak = x.error || score < 2;
    const spaced = !!previous && daysBetween(previous, e.date) >= GAP;
    if (base && spaced) {
      recalls.total++;
      if (weak) recalls.lost++;
      if (x.variant) { transfers.total++; if (!weak && score === 3) transfers.passed++; }
    }
    previous = e.date;
    if (weak) { base = ""; verified = false; passes = 0; fails++; continue; }
    fails = 0;
    if (!base) base = e.date;
    else if (x.variant && spaced) { verified = score === 3; passes = verified ? passes + 1 : 0; }
  }
  const last = history.at(-1) ?? prior;
  const weak = last ? fails > 0 : initial !== null ? initial <= 1 : statusOnly && status !== "✅";
  const state: State = verified ? "verified" : weak ? "weak" : last ? "pending" : diagnosed ? "diagnosed" : "untested";
  // 连错三次以上先放一放，避免一个难点占满每天的名额
  const interval = verified ? [21, 45, 60][Math.min(passes, 3) - 1] : weak ? (fails > 2 ? 3 : 1) : GAP;
  const due = last ? addDays(last.date, interval) : "";
  const variant = !!base && !!last && daysBetween(last.date, today) >= GAP;
  return { history, legacy, initial, base, verified, weak, state, fails, last, due, variant, recalls, transfers };
}

/* ───────────── 候选池 ───────────── */

export function pool(plan: Plan, qs: Question[]): Topic[] {
  const covered = new Set(plan.topics.flatMap(t => t.links));
  const cards = qs.filter(q => isCardable(q) && !covered.has(keyOf(q)) &&
    (!plan.topics.length || !/^(项目-|真题-(Agent|RAG|AI系统|大模型|手撕)-)/i.test(q.sourceId || q.id)));
  const bank = new Map(qs.filter(q => (q.sourceId || q.id).startsWith("项目-")).map(q => [keyOf(q), q]));
  const mapped = plan.topics.map(t => t.path ? { ...t, prior: qs.filter(q => t.links.includes(keyOf(q))) }
    : { ...t, legacy: bank.get(t.id) });
  return [...mapped, ...cards.map(card => ({
    id: "card:" + card.id, group: card.h3 || card.h2 || "面经", title: card.title,
    rank: "扩展", links: [keyOf(card)], card,
  }))];
}

/* ───────────── 降频条件 ───────────── */

const ratio = (n: number, total: number) => total ? n / total : 0;

export function readiness(topics: readonly Topic[], events: readonly ActivityEvent[], today: string) {
  const projects = topics.filter(isProject).map(t => ({ t, ...evidence(t, events, today) }));
  const p0 = projects.filter(x => x.t.rank === "P0"), p1 = projects.filter(x => x.t.rank === "P1");
  const clear = p1.filter(x => x.state === "pending" || x.state === "verified").length;
  const ids = new Set(projects.map(x => x.t.id));
  const mocks = new Map<string, ActivityEvent[]>();
  for (const e of attempts(events)) if (e.study!.slot === "mock" && ids.has(e.id!) && e.date <= today) mocks.set(e.date, [...mocks.get(e.date) || [], e]);
  const passed = [...mocks.values()].filter(list => list.length >= 5 && !list.some(e => e.study!.error) &&
    list.filter(e => e.study!.score === 3 && !e.study!.hinted).length / list.length >= .8).length;
  const verified = p0.filter(x => x.verified).length;
  const checks = [
    { label: "P0 分支全部验证", value: `${verified}/${p0.length}`, ok: !!p0.length && verified === p0.length },
    { label: "P1 至少九成能独立讲清", value: `${clear}/${p1.length}`, ok: !p1.length || ratio(clear, p1.length) >= .9 },
    { label: "两场盲测各抽 5 支以上，八成得 3 分", value: `${Math.min(passed, 2)}/2`, ok: passed >= 2 },
  ];
  return { checks, ready: checks.every(c => c.ok) };
}

/* ───────────── 每日计划 ───────────── */

export type SlotId = "new" | "old1" | "old2" | "project1" | "project2" | "reflect";
export interface Slot { slot: SlotId; label: string; minutes: number; topic?: Topic; done?: ActivityEvent }
const SLOTS: Array<[SlotId, string, number, number]> = [
  ["new", "新学", 15, 8], ["old1", "回忆", 5, 5], ["old2", "回忆", 5, 0],
  ["project1", "项目", 8, 7], ["project2", "项目", 7, 0], ["reflect", "纠错", 5, 0],
];
const RANK: Record<string, number> = { P0: 3, P1: 1.5, P2: 0 };

export const snapshotOf = (events: readonly ActivityEvent[], today: string) =>
  events.find(e => e.type === "plan" && e.date === today && e.plan)?.plan;

/** 只读今天之前的记录来选题，所以当天评分、刷新、换设备都不会改变结果 */
function candidates(topics: readonly Topic[], events: readonly ActivityEvent[], today: string) {
  const past = events.filter(e => e.date < today);
  const study = attempts(past);
  const origin = study.reduce((m, e) => e.date < m ? e.date : m, today);
  const skipped = new Set(past.filter(e => e.type === "study" && e.study?.skipped && !e.study.undone && daysBetween(e.date, today) <= 2).map(e => e.id));
  const byId = new Map(topics.map(t => [t.id, t]));
  const recent = study.filter(e => daysBetween(e.date, today) <= 2).flatMap(e => byId.get(e.id!) ?? []);
  const recentGroups = new Set(recent.map(t => t.group)), recentLinks = new Set(recent.flatMap(t => t.links));

  const list = topics.filter(t => !skipped.has(t.id)).map((t, order) => {
    const info = evidence(t, past, today);
    const old = schedule((t.card ? [t.card] : t.prior || []).flatMap(q => q.reviews)
      .filter(r => r.date < today).sort((a, b) => a.date.localeCompare(b.date)));
    const due = info.due || (t.card ? old.due : "");
    // 紧迫度 = 重要性 + 状态 + 等待时间。等待项一直增长，任何到期分支最终都会轮到
    let urgency = RANK[t.rank] ?? 0;
    if (info.last) urgency += { verified: .5, pending: 1.5, weak: 2 }[info.state as string] ?? 0;
    else urgency += info.state === "untested" ? 1.5 : info.weak ? 2.5 : 1;
    urgency += due ? daysBetween(due, today) / 5 : daysBetween(origin, today) / 7;
    if (recentGroups.has(t.group)) urgency -= 1;
    if (t.links.some(k => recentLinks.has(k))) urgency -= 1;
    return { t, order, ...info, seen: !!info.last || !!t.card && !old.isNew, prior: !old.isNew, ready: !due || due <= today, urgency };
  });
  return { list, past, byId };
}

type Item = ReturnType<typeof candidates>["list"][number];
const byUrgency = (a: Item, b: Item) => b.urgency - a.urgency || a.order - b.order;

export function nextExtra(topics: readonly Topic[], events: readonly ActivityEvent[], today: string) {
  const { list, byId } = candidates(topics, events, today);
  // 轻量模式也保留标准清单，切换时不把加练算成必做任务。
  const reserved = new Set(daily(topics, events, today, false).map(s => s.topic?.id));
  for (const e of events) {
    if (e.date === today && e.type === "study" && e.study && !e.study.undone && e.study.slot !== "initial") reserved.add(e.id);
  }
  const blocked = new Set([...reserved].flatMap(id => id ? [id, ...(byId.get(id)?.links ?? [])] : []));
  const candidate = list.filter(x => x.ready && ![x.t.id, ...x.t.links].some(k => blocked.has(k)))
    .sort((a, b) => Number(b.weak) - Number(a.weak) || Number(b.seen) - Number(a.seen) || byUrgency(a, b))[0];
  return candidate?.t;
}

function choose(topics: readonly Topic[], events: readonly ActivityEvent[], today: string) {
  const { list, past } = candidates(topics, events, today);
  const used = new Set<string>(), groups = new Set<string>();
  const picked: Record<string, string> = {};
  const pick = (slot: SlotId, ...tiers: Item[][]) => {
    for (const tier of tiers) {
      const item = tier.find(x => x.ready && !groups.has(x.t.group) && ![x.t.id, ...x.t.links].some(k => used.has(k)));
      if (!item) continue;
      picked[slot] = item.t.id;
      groups.add(item.t.group);
      for (const k of [item.t.id, ...item.t.links]) used.add(k);
      return;
    }
  };

  // 新学：地图里排在最前的主题先学完，再学面经没覆盖过的，最后补有旧记录的
  const notes = list.filter(x => x.t.path), cards = list.filter(x => x.t.card);
  const lead = notes[0]?.t.group;
  const tier = (x: Item) => x.t.group === lead ? 0 : x.prior ? 2 : 1;
  const fresh = notes.filter(x => !x.last).sort((a, b) => tier(a) - tier(b) || a.order - b.order);
  const weakNotes = notes.filter(x => x.last && x.weak).sort(byUrgency);
  pick("new", fresh, cards.filter(x => !x.seen), weakNotes);

  // 回忆：笔记分支与未归入地图的面经卡片轮流优先，轻量模式只有 old1 也能轮到两边
  const recall = notes.filter(x => x.last).sort(byUrgency), bank = cards.filter(x => x.seen).sort(byUrgency);
  const flip = daysBetween("2026-01-01", today) % 2 !== 0;
  // 降频只影响达标的项目，另一项目继续正常抽题。
  const resting = new Set<string>();
  for (const { rows } of projectGroups(topics)) {
    if (readiness(rows, past, today).ready && rows.some(t => {
      const last = evidence(t, past, today).last;
      return last && daysBetween(last.date, today) < GAP;
    })) rows.forEach(t => resting.add(t.id));
  }
  const projects = list.filter(x => isProject(x.t) && !resting.has(x.t.id)).sort(byUrgency);
  pick("old1", ...(flip ? [bank, recall] : [recall, bank]));
  pick("old2", ...(flip ? [recall, bank] : [bank, recall]));
  pick("project1", projects, ...(resting.size ? [recall, bank] : []));
  const first = projects.find(x => x.t.id === picked.project1);
  const other = projects.filter(x => x.t.project !== first?.t.project);
  pick("project2", other, projects, ...(resting.size ? [bank, recall] : []));
  return picked;
}

export function daily(topics: readonly Topic[], events: readonly ActivityEvent[], today: string, busy: boolean): Slot[] {
  const saved = snapshotOf(events, today);
  const byId = new Map(topics.map(t => [t.id, t]));
  // 快照里的分支若已从地图移除，才用重新计算的结果补上
  const fallback = !saved || Object.values(saved).some(id => !byId.has(id)) ? choose(topics, events, today) : {};
  const plan: Record<string, string> = {};
  for (const [slot] of SLOTS) {
    const id = saved ? saved[slot] : fallback[slot];
    const next = id && byId.has(id) ? id : id ? fallback[slot] : undefined;
    if (next && !Object.values(plan).includes(next)) plan[slot] = next;
  }
  const todays = events.filter(e => e.type === "study" && e.date === today && e.study && !e.study.undone && e.study.slot !== "initial");
  const planned = new Set(Object.values(plan));
  const spare = todays.filter(e => e.study!.slot === "mock" && !planned.has(e.id!) && byId.has(e.id!) && isProject(byId.get(e.id!)!));
  const all: Slot[] = [];
  for (const [slot, label, minutes] of SLOTS) {
    let topic = byId.get(plan[slot] ?? "");
    let done = todays.find(e => slot === "reflect" ? e.study!.slot === slot : e.id === topic?.id) ??
      todays.find(e => e.study!.slot === slot && !planned.has(e.id!));
    // 当天的模拟面试直接抵扣项目练习
    if (!done && slot.startsWith("project") && spare.length) done = spare.shift();
    if (done && slot !== "reflect") topic = byId.get(done.id!) ?? topic;
    if (!topic && !done && slot !== "reflect") continue;
    all.push({ slot, label: topic && label === "项目" && !isProject(topic) ? "回忆" : label, minutes, topic, done });
  }
  if (!busy) return all;
  // 轻量模式是标准模式的子集；同类任务已完成一个就算数
  return SLOTS.filter(x => x[3]).flatMap(([slot, , , minutes]) => {
    const kind = slot.replace(/\d/, "");
    const same = all.filter(x => x.slot.replace(/\d/, "") === kind);
    const item = same.find(x => x.done && !x.done.study!.skipped) ?? same.find(x => x.slot === slot) ?? same[0];
    return item ? [{ ...item, minutes }] : [];
  });
}

/** 当天第一次作答时一并写入，此后各设备以它为准 */
export function snapshot(topics: readonly Topic[], events: readonly ActivityEvent[], today: string, at: string): ActivityEvent | undefined {
  if (snapshotOf(events, today)) return undefined;
  return { type: "plan", id: "daily", date: today, at, plan: choose(topics, events, today) };
}

/* ───────────── 变体与统计 ───────────── */

/** 下一道没用过的变体；用完返回空，由界面提示换一种问法或让模型出题 */
const CASE_MARK = "\n情境追问：";
export function splitPrompt(prompt: string) {
  const pos = prompt.indexOf(CASE_MARK);
  return pos < 0 ? { main: prompt, scenario: "" }
    : { main: prompt.slice(0, pos), scenario: prompt.slice(pos + CASE_MARK.length) };
}

export function studyPrompt(t: Topic, q: Question | undefined, scenario = "") {
  const main = t.mainQuestion || q?.title || t.title;
  return scenario ? main + CASE_MARK + scenario : main;
}

export function nextVariant(t: Topic, events: readonly ActivityEvent[]): string {
  const used = new Set(attempts(events).filter(e => e.id === t.id).map(e => {
    const prompt = e.study!.prompt || "";
    return splitPrompt(prompt).scenario || prompt; // 兼容旧版只保存追问的记录
  }));
  return [t.variant, ...t.variants ?? [], ...t.card?.variants ?? []].find(v => v && !used.has(v)) ?? "";
}

export function summarize(topics: readonly Topic[], events: readonly ActivityEvent[], today: string) {
  const rows = topics.map(t => ({ t, ...evidence(t, events, today) }));
  const p0 = rows.filter(x => x.t.rank === "P0");
  const sum = (f: (x: typeof rows[number]) => number) => rows.reduce((n, x) => n + f(x), 0);
  return {
    total: rows.length, p0: p0.length, verified: p0.filter(x => x.verified).length,
    tested: rows.filter(x => x.last).length, untested: rows.filter(x => !x.last).length,
    weak: rows.filter(x => x.weak).length, diagnosed: rows.filter(x => x.state === "diagnosed").length,
    recalls: sum(x => x.recalls.total), lost: sum(x => x.recalls.lost),
    transfers: sum(x => x.transfers.total), passed: sum(x => x.transfers.passed),
  };
}

export function trend(topics: readonly Topic[], events: readonly ActivityEvent[], today: string, days: number) {
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i - days + 1);
    const { verified, tested } = summarize(topics, events, date);
    return { date, verified, tested };
  });
}
