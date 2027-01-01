import { addDays, daysBetween, render, todayStr, idbGet, idbSet, type ActivityEvent, type GradeResult } from "../../core";
import { confirmDialog, debounce, errText, esc, ICONS, llmOrToast, type ModuleMount } from "../../shell/shell";
import { startBrowserSpeech, startCompanionAsr, type Recorder } from "../questions/cards";
import {
  attempts, CAUSES, daily, evidence, GAP, INITIAL, isProject, keyOf, nextVariant, nextExtra, pool, projectGroups, noteSection, readiness, snapshot, STATE_LABEL, summarize, trend,
  noteAnswers, splitPrompt, studyPrompt, type Plan, type Slot, type State, type Topic,
} from "./plan";
import { explain, gradeAnswer, gradingPoints, makeVariant, suggest } from "./ai";
import { trendChart, weekBars } from "./chart";
import "./study.css";

type Page = "today" | "project" | "mastery" | "basic" | "report" | "topic" | "mock";
const TABS: Array<[Page, string]> = [["today", "今日"], ["project", "项目地图"], ["mastery", "掌握度"], ["basic", "八股"], ["report", "周报"]];
const GRADES = ["不会", "需提示", "独立说清", "独立迁移"];
const STATES: State[] = ["verified", "pending", "weak", "diagnosed", "untested"];
const blank: Plan = { name: "项目", topics: [] };

interface Practice {
  topic?: Topic; slot: string; minutes: number; start: number; variant: boolean; prompt: string;
  phase: "ask" | "review"; hinted: boolean; content: string; lesson: string;
  answer: string; note: string; cause: string; error: boolean; grade?: GradeResult; working: string;
}

const btn = (action: string, text: string, cls = "", attrs = "") =>
  `<button type="button" class="${cls}" data-action="${esc(action)}" ${attrs}>${text}</button>`;
const clockText = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const minutesOf = (events: readonly ActivityEvent[]) => Math.round(events.reduce((n, e) => n + (e.study?.seconds || 0), 0) / 60);
const dot = (state: State) => `<i class="sf-dot ${state}"></i>`;
const stat = (value: unknown, label: string, hint = "") => `<div><strong>${esc(value)}</strong><span>${esc(label)}</span>${hint ? `<em>${esc(hint)}</em>` : ""}</div>`;
const brief = (text: string) => text.split(/[；。]/)[0];

export const mountStudy: ModuleMount = (root, ctx) => {
  const state = ctx.state;
  let plan = blank, loaded = "", stopped = false, revision = 0, status = "";
  let page: Page = "today", back: Page = "today", filter = "", busy = false, days = 14, week = 0;
  let detail = "", practice: Practice | undefined, saving = false, recorder: Recorder | undefined;
  const drafts = new Map<string, { scores: Map<string, number>; minutes: string }>();
  let mockScores = new Map<string, number>(), mockMinutes = "";
  let today = todayStr(), refreshed = Date.now();

  const scoped = () => "offerforge.plan." + ctx.storageScope();
  const all = () => state.activity?.events ?? [];
  const log = () => all().filter(e => e.type === "study" && e.study && !e.study.undone && e.study.slot !== "initial");
  const topics = () => pool(plan, state.reviewLib.questions);
  const info = (t: Topic) => evidence(t, all(), today);
  const tasks = () => daily(topics(), all(), today, busy);
  const projects = () => topics().filter(isProject);
  const notes = () => plan.topics.filter(t => t.path);
  let selected = "", track = "", subject = "";
  const groupsOfProjects = () => projectGroups(projects(), plan.name);
  const currentProject = () => {
    const groups = groupsOfProjects();
    return groups.find(g => g.name === selected) || groups[0] || { name: plan.name, rows: [] };
  };
  const projectNav = () => `<div class="sf-switch" role="group" aria-label="切换项目">${groupsOfProjects().map(({name, rows}, index) => {
    const active = name === currentProject().name;
    return btn("project:" + index, `<b>${esc(name)}</b><span>${rows.length} 个分支</span>`, active ? "sel" : "", `aria-pressed="${active}"`);
  }).join("")}</div>`;
  const trackOf = (t: Topic) => t.track || "后端";
  const trackRows = () => notes().filter(t => !track || trackOf(t) === track);
  function basicNav() {
    const rows = notes(), tracks = [...new Set(rows.map(trackOf))];
    const options = [...new Set(trackRows().map(t => t.group))];
    return `<div class="sf-catalog"><div class="sf-filter" role="group" aria-label="八股方向">${["", ...tracks].map(k =>
      btn("track:" + k, esc(k || "全部") + " " + rows.filter(t => !k || trackOf(t) === k).length, track === k ? "sel" : "", `aria-pressed="${track === k}"`)).join("")}</div>
      <select id="sf-subject" aria-label="按主题筛选"><option value="">全部主题</option>${options.map(g =>
        `<option value="${esc(g)}" ${g === subject ? "selected" : ""}>${esc(g)} · ${trackRows().filter(t => t.group === g).length}</option>`).join("")}</select></div>`;
  }
  const bank = () => new Map(state.reviewLib.questions.map(q => [keyOf(q), q]));
  const question = (t: Topic) => t.card || (isProject(t) ? bank().get(t.id) : undefined);
  const doneToday = (t: Topic) => log().find(e => e.id === t.id && e.date === today && !e.study!.skipped);
  const top = () => { document.getElementById("appMain")?.scrollTo(0, 0); window.scrollTo(0, 0); };
  const go = (next: Page) => { page = next; draw(); top(); };

  // 看过答案又退出重进，仍按“看过提示”处理
  const revealedKey = () => `${scoped()}.revealed`;
  const revealed = (): string[] => {
    try { const v = JSON.parse(localStorage.getItem(revealedKey()) || "{}"); return v.date === today ? v.ids : []; } catch { return []; }
  };
  const markRevealed = (id: string) => {
    try { localStorage.setItem(revealedKey(), JSON.stringify({ date: today, ids: [...new Set([...revealed(), id])] })); } catch { /* 隐私模式 */ }
  };

  async function load() {
    const key = scoped(), adapter = state.adapter, rev = ++revision;
    let next: Plan | undefined, message = "";
    try {
      const raw = await adapter.readText("meta/study-plan.json");
      next = raw?.text ? JSON.parse(raw.text.replace(/^\uFEFF/, "")) as Plan : blank;
      if (!Array.isArray(next.topics) || !next.topics.every(t => typeof t.id === "string" && typeof t.title === "string" && Array.isArray(t.links))) throw new Error("格式不对");
      await idbSet(key, next).catch(() => undefined);
    } catch {
      next = await idbGet<Plan>(key).catch(() => undefined);
      message = next ? "离线中，正在使用上次缓存的学习地图" : "学习地图读取失败，暂时只从题库选题";
    }
    if (stopped || rev !== revision || key !== scoped()) return;
    plan = next || blank;
    if (track && !notes().some(t => trackOf(t) === track)) track = "";
    if (subject && !trackRows().some(t => t.group === subject)) subject = "";
    loaded = key;
    status = message;
    try { busy = localStorage.getItem(`${key}.busy`) === today; } catch { busy = false; }
    if (!practice) draw();
  }

  /* ───────── 公共片段 ───────── */

  const head = (title: string, extra = "") => `<header class="sf-head"><div><small>OFFERFORGE　/　${today.replaceAll("-", ".")}</small><h1>${esc(title)}</h1></div>${extra}</header>
    <nav class="sf-tabs">${TABS.map(([k, v]) => btn("page:" + k, v, page === k ? "sel" : "", page === k ? 'aria-current="page"' : "")).join("")}</nav>
    ${status ? `<p class="sf-note">${esc(status)}</p>` : ""}`;
  const legend = () => `<div class="sf-key">${STATES.map(s => `<span>${dot(s)}${STATE_LABEL[s]}</span>`).join("")}</div>`;
  const bar = (ts: Topic[]) => {
    const n = (s: State) => ts.filter(t => info(t).state === s).length;
    return `<div class="sf-bar" role="img" aria-label="${STATES.map(s => STATE_LABEL[s] + n(s)).join("，")}">${STATES.map(s => n(s) ? `<i class="${s}" style="flex:${n(s)}"></i>` : "").join("")}</div>`;
  };
  const connect = () => state.adapter.mode !== "demo" || !loaded ? "" : `<section class="sf-box sf-connect"><h2>连接你的私有知识库</h2>
    <p>现在显示的是演示数据。新旧两个网址各自保存设置，所以第一次打开新版要重新填一次。</p>
    <ol><li>在 GitHub 新建 Fine-grained token，只勾选你的笔记仓库，权限选 Contents：Read and write。</li>
    <li>打开设置，存储模式选「GitHub 私有仓库」，填仓库名和 token，勾选「在本机记住令牌」，再点测试连接。</li>
    <li>保存后回到这里，看到项目名称和今日任务就连上了。</li></ol><a class="btn primary" href="#/settings">去设置</a></section>`;

  /* ───────── 今日 ───────── */

  const taskName = (s: Slot) => !s.topic ? "记下今天漏掉的一条因果" : s.topic.card ? s.topic.title : isProject(s.topic) ? s.topic.title : brief(s.topic.title);
  function reason(s: Slot): string {
    const t = s.topic;
    if (!t) return "只写一句，下次据此判断";
    const a = info(t), where = t.project && !t.group.startsWith(t.project) ? t.project + " · " + t.group : t.group;
    if (s.done) return where;
    if (a.fails > 1) return `${where} · 连续 ${a.fails} 次没过，先看讲解`;
    if (a.variant) return `${where} · 该做变体复测了`;
    if (a.weak) return `${where} · ${a.last ? "上次没说清" : "口试初诊薄弱"}`;
    if (s.slot === "new") return `${where} · 还没学过`;
    return `${where} · ${a.last ? "到期回忆" : t.card ? "旧题抽查" : a.state === "untested" ? "从未测过" : "初诊待核实"}`;
  }
  const tiles = (ts: Topic[]) => `<div class="sf-tiles">${ts.map(t => {
    const a = info(t), label = esc(t.title + " · " + STATE_LABEL[a.state]);
    return btn("topic:" + t.id, "", "sf-dot " + a.state, `aria-label="${label}" title="${label}"`);
  }).join("")}</div>`;
  const extraTopic = () => nextExtra(topics(), all(), today);
  function todayPage(): string {
    const slots = tasks(), done = slots.filter(s => s.done).length, next = slots.find(s => !s.done);
    const budget = busy ? 20 : 45, spentEvents = log().filter(e => e.date === today);
    const seconds = spentEvents.reduce((n, e) => n + e.study!.seconds, 0);
    const extra = spentEvents.filter(e => e.study!.slot === "extra" && !e.study!.skipped).length;
    const p = summarize(projects(), all(), today), b = summarize(notes(), all(), today);
    const bonus = !next && extraTopic();
    const title = next ? seconds >= budget * 60 ? "已达目标，按需继续" : done ? "继续今天的练习" : next.slot === "new" ? "先学新知，再练薄弱点" : "从今天的复习开始"
      : bonus ? "计划完成，还想再练吗？" : "今天的计划完成了";
    const parts = [...new Set(slots.map(s => s.label))].map(label => ({
      label, minutes: slots.filter(s => s.label === label).reduce((n, s) => n + s.minutes, 0),
    }));
    const total = parts.reduce((n, s) => n + s.minutes, 0);
    let angle = 0;
    const arcs = parts.map(s => {
      const start = angle;
      angle += s.minutes * 360 / total;
      return `var(--${s.label}) ${start + 1}deg ${angle - 1}deg`;
    });
    return `${head("今日学习", `<div class="sf-seg" role="group" aria-label="今日时长">${btn("mode:std", "45 分钟", busy ? "" : "sel")}${btn("mode:busy", "20 分钟", busy ? "sel" : "")}</div>`)}
    ${connect()}
    <div class="sf-grid"><div>
      <section class="sf-hero"><div><small>DAILY PLAN　/　${busy ? "轻量" : "标准"}模式</small><h2>${title}</h2>
        <p>进度 ${done}/${slots.length} 项 · 已用 ${clockText(seconds)}${extra ? " · 加练 " + extra + " 题" : ""}</p>
        ${next ? btn("slot:" + next.slot, (done ? "继续学习" : "开始学习") + "　→", "btn primary")
          : bonus ? btn("bonus", "再练一题　→", "btn primary") : btn("page:report", "看本周记录", "btn primary")}
      </div>
      <div class="sf-ring" style="background:conic-gradient(${arcs.join(",") || "#37506b 0deg 360deg"})"><div><b>${budget}</b>分钟目标</div></div>
      <div class="sf-legend">${parts.map(s => `<span style="--tone:var(--${s.label})">${s.label} ${s.minutes}′</span>`).join("")}</div></section>
      ${bonus ? `<p class="sf-next">加练推荐 · ${esc(bonus.group)} · ${esc(brief(bonus.title))}</p>` : !next ? '<p class="sf-next">今天没有更多符合间隔要求的题目了。</p>' : ""}
      <section class="sf-box"><div class="sf-flex"><h2>今日清单</h2><span>${done} / ${slots.length}</span></div>
        <div class="sf-list">${slots.map(s => btn(s.done ? (s.topic ? "topic:" + s.topic.id : "page:report") : "slot:" + s.slot,
          `<span style="--tone:var(--${s.label})" class="sf-tag ${s.done ? "done" : ""}">${s.done ? s.done.study!.skipped ? "跳过" : "完成" : s.label}</span>
           <span class="sf-copy"><b>${esc(taskName(s))}</b><em>${esc(reason(s))}</em></span><span class="sf-min">${s.minutes} 分</span>`, "sf-row" + (s.done ? " finished" : ""))).join("")}</div></section>
    </div><aside>
      ${p.total || b.total ? `${groupsOfProjects().map(({name, rows}, index) => {
        const summary = summarize(rows, all(), today);
        return `<section class="sf-box"><div class="sf-flex"><h2>${esc(name)}</h2>${btn("overview:" + index, "掌握度", "link")}</div>
          <div class="sf-stats two">${stat(`${summary.verified}/${summary.p0}`, "P0 已验证")}${stat(`${summary.tested}/${summary.total}`, "已测（含历史）")}</div>${tiles(rows)}</section>`;
      }).join("")}${p.total ? legend() : ""}
      <section class="sf-box"><div class="sf-flex"><h2>八股</h2>${btn("page:basic", "全部", "link")}</div>
        <div class="sf-stats two">${stat(`${b.tested}/${b.total}`, "学过")}${stat(b.weak, "待补强")}</div>${bar(notes())}
        ${[...new Set(notes().map(trackOf))].map(g => {
          const rows = notes().filter(t => trackOf(t) === g), n = rows.filter(t => info(t).last).length;
          return `<div class="sf-progress"><span>${esc(g)}</span><progress max="${rows.length}" value="${n}"></progress>${n}/${rows.length}</div>`;
        }).join("")}</section>`
        : `<section class="sf-box"><h2>还没有学习地图</h2><p>在知识库里放一份 meta/study-plan.json，就能按知识分支跟踪掌握度。没有它也能从题库限量选题。</p></section>`}
      <p class="sf-foot"><a href="#/cards">打开原卡片复习</a></p>
    </aside></div>`;
  }

  /* ───────── 地图 / 八股 ───────── */

  function mapPage(): string {
    const ts = page === "project" ? currentProject().rows : trackRows().filter(t => !subject || t.group === subject);
    const groups = [...new Set(ts.map(t => t.group))];
    const s = summarize(ts, all(), today);
    if (!ts.length) return head(page === "project" ? "项目地图" : "八股") + connect() + `<section class="sf-box"><p>知识库里还没有对应的分支。</p></section>`;
    const show = (t: Topic) => !filter || info(t).state === filter;
    return `${head(page === "project" ? "项目地图" : "八股")}${page === "project" ? projectNav() : basicNav()}
      <section class="sf-box sf-overview"><div class="sf-stats">${stat(`${s.tested}/${s.total}`, page === "project" ? "已测（含历史）" : "学过")}${stat(`${s.verified}/${s.p0}`, "P0 已验证")}${stat(s.weak, "待补强")}${stat(groups.length, "主题")}</div>${page === "project" ? tiles(ts) : bar(ts)}
        <div class="sf-filter">${btn("filter:", "全部 " + ts.length, filter ? "" : "sel")}${STATES.map(k => {
          const n = ts.filter(t => info(t).state === k).length;
          return btn("filter:" + k, `${dot(k)}${STATE_LABEL[k]} ${n}`, filter === k ? "sel" : "");
        }).join("")}</div>
        ${page === "project" ? '<p class="sf-note">已测含旧题库有分数的复习。独立答对后，隔至少 7 天做变体复测，无提示、无关键错误并得 3 分即为已验证。</p>' : ""}
        ${filter && !ts.some(show) ? `<p class="sf-note">暂无「${STATE_LABEL[filter as State]}」分支。</p>` : ""}</section>
      <div class="sf-atlas">${groups.map(g => {
        const mine = ts.filter(t => t.group === g), rows = mine.filter(show);
        const done = mine.filter(t => info(t).last).length;
        return rows.length ? `<section class="sf-box"><div class="sf-flex"><h2>${esc(page === "project" && g.startsWith(currentProject().name + " · ") ? g.slice(currentProject().name.length + 3) : g)}</h2><span>${done}/${mine.length}</span></div>
          ${rows.map(t => { const a = info(t); return btn("topic:" + t.id, `${dot(a.state)}<span class="sf-copy"><b>${esc(t.title)}</b><em>${esc(t.rank)} · ${esc(t.id)} · ${STATE_LABEL[a.state]}</em></span>`, "sf-branch"); }).join("")}</section>` : "";
      }).join("") || `<section class="sf-box"><p>没有处于这个状态的分支。</p></section>`}</div>`;
  }

  function nextStep(t: Topic): string {
    const a = info(t);
    if (a.state === "verified") return `已验证。${a.due} 之后抽查一次，防止遗忘。`;
    if (a.state === "pending") return a.variant ? "可以做变体复测了。无提示答到 3 分就算验证。" : `${addDays(a.last!.date, GAP)} 起可以做变体复测，中间不用再刷。`;
    if (a.state === "weak") return a.last ? "先补上漏掉的因果，再闭卷说一遍。答对后重新计 7 天。" : "口试初诊薄弱，还没有正式测过。先闭卷答一次。";
    return "先闭卷答一次主干，达到 2 分后进入待验证。";
  }
  function topicPage(): string {
    const t = topics().find(x => x.id === detail);
    if (!t) return head("分支详情") + `<section class="sf-box"><p>这个分支已不在当前地图里。</p>${btn("back", "返回", "btn")}</section>`;
    const a = info(t), done = doneToday(t);
    return `<section class="sf-box sf-practice"><div class="sf-flex">${btn("back", "← 返回", "link")}<span class="sf-state">${dot(a.state)}${STATE_LABEL[a.state]}</span></div>
      <small>${esc(t.group)} · ${esc(t.rank)}${t.card ? "" : " · " + esc(t.id)}</small><h1>${esc(t.title)}</h1><p>${esc(nextStep(t))}</p>
      <div class="sf-actions">${done ? `<p class="sf-note">今天已经练过，记为 ${done.study!.score} 分。想重来就先撤销下面的记录。</p>` : btn("practice:" + t.id, a.variant ? "做变体复测" : "开始闭卷练习", "btn primary")}</div>
      ${t.card ? "" : `<div class="sf-adjust"><span>口试初诊</span><div class="sf-seg">${["0", "1", "2", "3"].map(v => btn("initial:" + v, v, String(a.initial) === v ? "sel" : "", `aria-label="初诊 ${v} 分"`)).join("")}${btn("initial:reset", "恢复", "")}</div><em>只影响抽题先后，不算掌握</em></div>`}
      <h2 class="sf-sub">练习记录</h2>${a.history.slice().reverse().map(logRow).join("")}
      ${a.legacy.slice().reverse().map(r => `<div class="sf-log"><div><b>旧题库复习</b><em>${esc(r.date)} · 按得分点计分</em></div><span>${r.score}/${r.total}</span></div>`).join("")}
      ${!a.last ? a.state !== "untested" ? "<p>仅有初诊或旧题库状态，没有可计分的练习记录。</p>" : "<p>尚无练习记录。</p>" : ""}</section>`;
  }

  /* ───────── 掌握度 ───────── */

  function masteryPage(): string {
    const ts = currentProject().rows;
    if (!ts.length) return head("掌握度") + connect() + `<section class="sf-box"><p>配置学习地图后才能统计掌握度。</p></section>`;
    const s = summarize(ts, all(), today), ready = readiness(ts, all(), today);
    const rate = (n: number, total: number) => total ? Math.round(100 * n / total) + "%" : "待测";
    const { recalls, lost, transfers, passed } = s;
    return `${head("掌握度", btn("page:mock", "录入模拟面试", "btn"))}${projectNav()}
      <section class="sf-box"><div class="sf-stats">
        ${stat(`${s.verified}/${s.p0}`, "P0 已验证", "核心指标")}${stat(rate(s.tested, s.total), "项目覆盖率", `已测（含历史） ${s.tested}/${s.total}`)}
        ${stat(rate(lost, recalls), "7 天遗忘率", recalls ? `${lost}/${recalls} 次复测` : "满 7 天才有样本")}${stat(rate(passed, transfers), "迁移成功率", transfers ? `${passed}/${transfers} 次变体` : "满 7 天才有样本")}
      </div>${bar(ts)}${legend()}${s.diagnosed || s.weak ? `<p class="sf-note">口试初诊只用来排先后，不计入「已测（含历史）」和「已验证」。</p>` : ""}</section>
      <div class="sf-grid even"><section class="sf-box"><div class="sf-flex"><h2>项目分支趋势</h2><div class="sf-seg">${[7, 14, 30].map(n => btn("days:" + n, `${n} 天`, days === n ? "sel" : "")).join("")}</div></div>
        ${trendChart(trend(ts, all(), today, days), ts.length)}</section>
      <section class="sf-box"><h2>${ready.ready ? "可以降频了" : "什么时候可以少练这个项目"}</h2><p>${ready.ready ? "本项目已降为每周抽查，另一项目独立安排。" : "三项都达到后，项目自动降到每周抽查一次。"}</p>
        <ul class="sf-checks">${ready.checks.map(c => `<li class="${c.ok ? "ok" : ""}"><span>${c.label}</span><b>${c.value}${c.ok ? " 达到" : ""}</b></li>`).join("")}</ul></section></div>`;
  }
  function mockPage(): string {
    return `<section class="sf-box sf-practice"><div class="sf-flex">${btn("page:mastery", "← 返回", "link")}<span>抵扣今天的项目练习</span></div>
      <h1>${esc(currentProject().name)} · 录入模拟面试</h1><p>只给问到的分支打分。被提示才答出的记 1 分。</p>
      <label class="sf-field">总时长（分钟）<input id="sf-mock-min" type="number" inputmode="numeric" min="0" max="180" value="${esc(mockMinutes)}"></label>
      ${currentProject().rows.map(t => `<div class="sf-mock"><span class="sf-copy"><b>${esc(t.title)}</b><em>${esc(t.group)} · ${esc(t.id)}</em></span>
        ${doneToday(t) ? `<em>今天已记录</em>` : `<div class="sf-seg">${[0, 1, 2, 3].map(v => btn(`mock:${t.id}:${v}`, String(v), mockScores.get(t.id) === v ? "sel" : "", `aria-label="${v} 分，${GRADES[v]}"`)).join("")}</div>`}</div>`).join("")}
      <div class="sf-sticky">${btn("mock-save", `保存 ${mockScores.size} 个分支`, "btn primary", mockScores.size ? "" : "disabled")}</div></section>`;
  }

  /* ───────── 周报 ───────── */

  function logRow(e: ActivityEvent): string {
    const x = e.study!, t = topics().find(t => t.id === e.id);
    const result = x.skipped ? "跳过" : x.slot === "reflect" ? "复盘" : `${x.score} 分`;
    const tags = [x.slot === "mock" ? "模拟面试" : "", x.variant ? "变体" : "", x.hinted ? "看过提示" : "", x.error ? "有关键错误" : "", x.cause || ""].filter(Boolean);
    return `<div class="sf-log"><div><b>${esc(t ? brief(t.title) : e.title || "")}</b><em>${e.date.slice(5)} · ${esc([t?.group, ...tags].filter(Boolean).join(" · "))}</em>${x.note ? `<p>${esc(x.note)}</p>` : ""}</div>
      <span>${result}</span>${btn(`undo:${e.date}:${e.id}`, "撤销", "link")}</div>`;
  }
  function reportPage(): string {
    const end = addDays(today, -7 * week), start = addDays(end, -6);
    const list = log().filter(e => e.date >= start && e.date <= end), real = attempts(list);
    const names = new Map(topics().map(t => [t.id, t]));

    const retests = real.filter(e => e.study!.variant), passed = retests.filter(e => e.study!.score === 3 && !e.study!.error && !e.study!.hinted);
    const reviews = state.reviewLib.questions.flatMap(q => q.reviews.map(r => r.date));
    const causes = CAUSES.map(c => [c, real.filter(e => e.study!.cause === c).length] as const).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
    const bars = Array.from({ length: 7 }, (_, i) => { const date = addDays(start, i); return { date, minutes: minutesOf(list.filter(e => e.date === date)), cards: reviews.filter(d => d === date).length }; });
    const old = bars.reduce((n, d) => n + d.cards, 0), active = bars.filter(d => d.minutes).length;
    return `${head("周报", `<div class="sf-seg">${btn("week:1", "‹", "", 'aria-label="前一周"')}<span>${start.slice(5).replace("-", ".")} – ${end.slice(5).replace("-", ".")}</span>${btn("week:-1", "›", "", `aria-label="后一周" ${week ? "" : "disabled"}`)}</div>`)}
      <section class="sf-box"><div class="sf-stats">
        ${stat(minutesOf(list), "学习分钟", `${active} 天有练习`)}${stat(new Set(real.filter(e => e.study!.slot === "new").map(e => e.id)).size, "新学分支")}
        ${stat(new Set(real.flatMap(e => names.get(e.id!)?.group ?? [])).size, "触达主题")}${stat(retests.length ? `${passed.length}/${retests.length}` : "待测", "变体通过")}</div>
        ${active ? weekBars(bars, 45) : `<p>${week ? "这一周" : "最近 7 天"}还没有练习。做完第一项后，这里会显示每天的分钟数。</p>`}${old ? `<p class="sf-note">同期原卡片复习 ${old} 条，不计入上面的分钟数。</p>` : ""}</section>
      <div class="sf-grid even"><section class="sf-box"><h2>掌握度变化</h2>${groupsOfProjects().map(({ name, rows }) => {
        const now = summarize(rows, all(), end), before = summarize(rows, all(), addDays(start, -1));
        const gain = now.verified - before.verified;
        return `<h3>${esc(name)}</h3><div class="sf-stats two">${stat(`${now.verified}/${now.p0}`, "P0 已验证", `比上周 ${gain > 0 ? "+" : ""}${gain}`)}${stat(`${now.tested}/${now.total}`, "已测（含历史）", `比上周 +${now.tested - before.tested}`)}</div>`;
      }).join("")}</section>
      <section class="sf-box"><h2>错在哪里</h2>${causes.map(([c, n]) => `<div class="sf-cause"><span>${c}</span><i style="width:${60 * n / causes[0][1]}%"></i><b>${n}</b></div>`).join("") || "<p>这周还没有标记错因。</p>"}</section></div>
      <section class="sf-box"><h2>练习记录</h2>${list.slice().reverse().map(logRow).join("") || "<p>这周还没有练习记录。</p>"}</section>`;
  }

  /* ───────── 练习 ───────── */

  function open(t: Topic | undefined, slot: string) {
    if (t && doneToday(t)) { detail = t.id; back = page === "topic" ? back : page; go("topic"); return; }
    const variant = !!t && info(t).variant, q = t && question(t);
    const scenario = t && variant ? nextVariant(t, all()) ||
      "改变主问题中的一个关键前提，构造一个使原结论失效的例子。哪一步会先出问题，如何调整并验证？" : "";
    const prompt = t ? studyPrompt(t, q, scenario) : "今天哪个结论你说对了，原因却没说清？";
    practice = { topic: t, slot, minutes: tasks().find(s => s.slot === slot)?.minutes ?? 0, start: Date.now(), variant, prompt,
      phase: "ask", hinted: !!t && revealed().includes(t.id), content: "", lesson: "", answer: "", note: "", cause: "", error: false, working: "" };
    draw(); top();
  }
  async function source(t: Topic): Promise<{ text: string; html: string }> {
    if (t.path) {
      const doc = await ctx.openLibraryFile(t.path);
      const text = noteAnswers(noteSection(doc?.text || "", t.id));
      const related = (t.prior || []).map(q =>
        `<details><summary>关联面经 · ${esc(q.title)}</summary>${render(q.answer || q.points.join("\n\n"))}</details>`).join("");
      const body = text ? render(text) : "<p>这节笔记还没有整理好的答案。</p>";
      return { text, html: body + related };
    }
    const map = bank(), q = question(t);
    const text = gradingPoints(t, q, false).map(p => "- " + p).join("\n") + "\n\n" + (q?.answer || "");
    const more = [...t.follow || [], ...t.merged || []].flatMap(id => {
      const item = map.get(id);
      return item ? [`<details><summary>${t.merged?.includes(id) ? "同一推理" : "可能追问"}：${esc(item.title)}</summary>${render(item.answer || item.points.join("\n\n"))}</details>`] : [];
    });
    return { text, html: `${t.mainChecks?.length || !t.mainQuestion ? `<p><b>验收点</b>：${esc(t.title)}</p>` : ""}${render(text)}${more.join("")}` };
  }
  async function reveal(hinted: boolean) {
    const p = practice, t = p?.topic;
    if (!p || !t) return;
    await stopVoice();
    p.phase = "review";
    p.hinted ||= hinted;
    p.content = "<p>正在读取…</p>";
    markRevealed(t.id);
    draw();
    try { p.content = (await source(t)).html; } catch { p.content = "<p>暂时读不到原文，请检查连接后重新展开。</p>"; }
    if (practice === p) draw();
  }
  /** 需要模型的操作共用：显示进行中、报错、避免重复点击 */
  async function withModel(label: string, run: (p: Practice, t: Topic) => Promise<void>) {
    const p = practice, t = p?.topic;
    if (!p || !t || p.working) return;
    p.working = label;
    draw();
    try { await run(p, t); } catch (error) { if (practice === p) ctx.toast(`${label}失败：${errText(error)}`, "error"); }
    p.working = "";
    if (practice === p) draw();
  }
  function practicePage(p: Practice): string {
    const t = p.topic, fails = t ? info(t).fails : 0, local = !!p.working;
    const ask = `<textarea id="sf-answer" rows="5" placeholder="可以只口述。写下来或用语音输入，之后能让 AI 判分">${esc(p.answer)}</textarea>
      <div class="sf-actions">${btn("reveal", "答完了，核对", "btn primary", local ? "disabled" : "")}${btn("voice", `${ICONS.mic}<span>${recorder ? "停止录音" : "语音作答"}</span>`, "btn")}
        ${p.variant ? btn("variant", p.working || "换一道陌生变体", "btn", local ? "disabled" : "") : ""}</div>
      <div class="sf-actions quiet">${btn("hint", t?.path && !info(t).last ? "没学过，先看笔记" : "想不出来，看提示", "link")}${btn("skip", "今天跳过", "link")}</div>`;
    const { main, scenario } = splitPrompt(p.prompt);
    const g = p.grade, advice = g && suggest(g, p.variant), points = t ? gradingPoints(t, question(t), p.variant, p.prompt) : [];
    const review = `${p.answer.trim() ? `<details class="sf-more" open><summary>你的回答</summary><p class="sf-answer">${esc(p.answer)}</p></details>` : ""}
      ${scenario ? `<div class="sf-scenario"><b>追问核对</b><p>${esc(points.at(-1)?.replace(/^情境追问：/, ""))}</p><small>主问题和追问都能独立讲清，才记 3 分。</small></div>` : ""}
      <details class="sf-more" open><summary>${t?.path ? "参考答案与追问" : "主问题得分点与参考答案"}</summary><div class="md sf-content">${p.content}</div></details>
      ${g ? `<div class="sf-grade"><b>AI 建议 ${advice!.score} 分</b><p>${esc(g.summary)}</p><ul>${g.points.map((x, i) => `<li>${{ hit: "说到", miss: "漏了", wrong: "说错" }[x.verdict]}：${esc(points[i])}${x.verdict !== "hit" && x.reason ? `（${esc(x.reason)}）` : ""}</li>`).join("")}</ul></div>`
        : p.answer.trim() ? btn("grade", p.working || "让 AI 判分", "btn", local ? "disabled" : "") : ""}
      <div class="sf-causes"><span>错因（可不选）</span>${CAUSES.map(c => btn("cause:" + c, c, p.cause === c ? "sel" : "")).join("")}</div>
      <textarea id="sf-note" rows="2" placeholder="漏掉的一条因果或反例">${esc(p.note)}</textarea>
      <label class="sf-check"><input type="checkbox" id="sf-error" ${p.error ? "checked" : ""}> 仍有关键事实说错</label>
      ${p.hinted ? `<p class="sf-note">看过笔记或提示，今天最高记 1 分。明天再闭卷答一次。</p>` : ""}
      <div class="sf-grades">${GRADES.map((v, i) => btn("score:" + i, `<b>${i}</b>${v}`, advice?.score === i ? "sel" : "", p.hinted && i > 1 ? "disabled" : "")).join("")}</div>`;
    return `<section class="sf-box sf-practice"><div class="sf-flex">${btn("leave", "← 退出", "link")}<span id="sf-clock"></span></div>
      <small>${t ? `${esc(t.group)} · ${p.variant ? "变体复测 · 两部分都要回答" : "闭卷"}` : "今日复盘"}</small><h1>${esc(main)}</h1>
      ${scenario ? `<div class="sf-scenario"><b>情境追问</b><p>${esc(scenario)}</p></div>` : ""}
      ${t && fails > 1 && p.phase === "ask" ? `<div class="sf-lesson"><b>连续 ${fails} 次没过，先别硬背</b><p>看一段短讲解，合上后自己举一个反例。今天记 1 分，明天换个情境再测。</p>${p.lesson ? "" : btn("lesson", p.working || "看短讲解和反例", "btn", local ? "disabled" : "")}</div>` : ""}
      ${p.lesson ? `<div class="md sf-content">${render(p.lesson)}</div>` : ""}
      ${!t ? `${log().filter(e => e.date === today && e.study!.note).map(e => `<p class="sf-note">${esc(e.study!.note)}</p>`).join("")}
        <textarea id="sf-note" rows="4" placeholder="例如：超时不等于失败，所以不能直接退款，要先核账">${esc(p.note)}</textarea><div class="sf-actions">${btn("score:0", "保存复盘", "btn primary")}</div>`
        : p.phase === "ask" ? ask : review}</section>`;
  }

  async function stopVoice() {
    const r = recorder;
    recorder = undefined;
    if (r) await r.stop().catch(() => "");
  }
  async function voice() {
    if (recorder) { await stopVoice(); draw(); return; }
    const p = practice, t = p?.topic;
    if (!p || !t) return;
    const prefix = p.answer.trim() ? p.answer.trim() + "\n" : "";
    const onText = (text: string) => {
      if (practice !== p || !text) return;
      p.answer = prefix + text;
      const el = root.querySelector<HTMLTextAreaElement>("#sf-answer");
      if (el) el.value = p.answer;
    };
    try {
      const base = ctx.companionBase();
      const ready = state.adapter.mode === "local" && await fetch(base + "/api/asr/status", { cache: "no-store" })
        .then(async r => r.ok && !!(await r.json() as { configured?: boolean }).configured).catch(() => false);
      const r = ready ? await startCompanionAsr(base, { title: p.prompt, points: question(t)?.points ?? [t.title] }, onText)
        : startBrowserSpeech(onText, () => { recorder = undefined; if (practice === p) draw(); });
      if (practice !== p) { r.cancel(); return; }
      recorder = r;
      draw();
    } catch (error) { ctx.toast(errText(error), "error"); }
  }
  function leave() {
    recorder?.cancel();
    recorder = undefined;
    practice = undefined;
    draw(); top();
  }

  async function record(events: ActivityEvent[]) {
    const pin = snapshot(topics(), all(), today, new Date().toISOString());
    await ctx.recordActivity(pin ? [pin, ...events] : events);
  }
  async function save(score: number) {
    const p = practice;
    if (!p || saving) return;
    const t = p.topic, note = p.note.trim();
    if (!t && !note) { ctx.toast("先写下一条复盘", "warn"); return; }
    saving = true;
    try {
      // 中途离开不会把挂机时间算进去
      const cap = Math.max(p.minutes, 10) * 2 * 60;
      const seconds = Math.min(cap, Math.floor((Date.now() - p.start) / 1000));
      await record([{ type: "study", id: t?.id || "reflection", date: today, at: new Date().toISOString(), title: t?.title || "今日复盘",
        study: { score: p.hinted ? Math.min(1, score) : score, variant: p.variant, error: p.error, note, slot: p.slot, seconds, prompt: p.prompt,
          ...(p.hinted ? { hinted: true } : {}), ...(p.cause ? { cause: p.cause } : {}), ...(score < 0 ? { skipped: true } : {}) } }]);
      leave();
      ctx.toast(score < 0 ? "已跳过，两天后再安排" : "已记录");
    } finally { saving = false; }
  }
  async function undo(date: string, id: string) {
    const e = log().find(e => e.date === date && e.id === id);
    if (!e || !(await confirmDialog(`撤销 ${date} 的这条记录？掌握度会按剩余记录重新计算。`, "撤销"))) return;
    await ctx.recordActivity([{ ...e, at: new Date().toISOString(), study: { ...e.study!, undone: true } }]);
    ctx.toast("已撤销");
  }
  async function adjust(value: string) {
    const t = topics().find(x => x.id === detail);
    if (!t) return;
    await ctx.recordActivity([{ type: "study", id: INITIAL + t.id, date: today, at: new Date().toISOString(), title: t.title,
      study: { score: value === "reset" ? t.initial ?? 0 : Number(value), variant: false, error: false, note: "", seconds: 0, slot: "initial", ...(value === "reset" ? { undone: true } : {}) } }]);
    // 早先日期的调整也要一并撤销，才算恢复到配置里的初诊
    if (value === "reset") {
      const earlier = all().filter(e => e.id === INITIAL + t.id && e.study && !e.study.undone);
      if (earlier.length) await ctx.recordActivity(earlier.map(e => ({ ...e, at: new Date().toISOString(), study: { ...e.study!, undone: true } })));
    }
    ctx.toast("已调整，明天的选题开始生效");
  }
  async function saveMock() {
    if (saving || !mockScores.size) return;
    saving = true;
    try {
      const at = new Date().toISOString(), seconds = Math.round(Math.max(0, Math.min(180, Number(mockMinutes) || 0)) * 60 / mockScores.size);
      const byId = new Map(currentProject().rows.map(t => [t.id, t]));
      await record([...mockScores].map(([id, score]) => ({ type: "study" as const, id, date: today, at, title: byId.get(id)!.title,
        study: { score, variant: info(byId.get(id)!).variant, error: false, note: "", seconds, slot: "mock" } })));
      mockScores = new Map(); mockMinutes = "";
      ctx.toast("已录入，抵扣今天的项目练习");
      go("today");
    } finally { saving = false; }
  }

  /* ───────── 绘制与事件 ───────── */

  function draw() {
    if (stopped) return;
    const pages: Record<Page, () => string> = { today: todayPage, project: mapPage, basic: mapPage, mastery: masteryPage, report: reportPage, topic: topicPage, mock: mockPage };
    root.innerHTML = `<div class="sf">${practice ? practicePage(practice) : !loaded ? "<p>正在整理学习计划…</p>" : pages[page]()}</div>`;
    tick();
  }
  function tick() {
    const el = root.querySelector<HTMLElement>("#sf-clock");
    if (!el || !practice) return;
    const s = Math.floor((Date.now() - practice.start) / 1000), max = practice.minutes * 60;
    el.textContent = clockText(s) + (max ? s >= max ? "，已达建议时长" : ` / ${clockText(max)}` : "");
  }
  root.onclick = e => {
    const el = (e.target as Element).closest<HTMLElement>("[data-action]");
    if (!el || saving) return;
    const [act, ...rest] = el.dataset.action!.split(":"), val = rest.join(":");
    const p = practice;
    if (act === "page") {
      if (val === "basic") track = subject = "";
      filter = ""; week = 0; go(val as Page);
    }
    else if (act === "project" || act === "overview") {
      drafts.set(currentProject().name, { scores: mockScores, minutes: mockMinutes });
      selected = groupsOfProjects()[Number(val)]?.name || "";
      const draft = drafts.get(currentProject().name);
      mockScores = draft?.scores ?? new Map();
      mockMinutes = draft?.minutes ?? "";
      filter = "";
      go(act === "overview" ? "mastery" : page);
    }
    else if (act === "track") { track = val; subject = filter = ""; draw(); }
    else if (act === "mode") { busy = val === "busy"; try { localStorage.setItem(`${scoped()}.busy`, busy ? today : ""); } catch { /* 隐私模式 */ } draw(); }
    else if (act === "filter") { filter = val; draw(); }
    else if (act === "days") { days = Number(val); draw(); }
    else if (act === "week") { week = Math.max(0, week + Number(val)); draw(); }
    else if (act === "topic") { detail = val; back = page; go("topic"); }
    else if (act === "back") go(back);
    else if (act === "bonus") { const t = extraTopic(); if (t) open(t, "extra"); else draw(); }
    else if (act === "slot") { const s = tasks().find(s => s.slot === val); if (s) open(s.topic, val); }
    else if (act === "practice") open(topics().find(t => t.id === val), tasks().find(s => s.topic?.id === val)?.slot || "extra");
    else if (act === "initial") void adjust(val);
    else if (act === "undo") void undo(val.slice(0, 10), val.slice(11));
    else if (act === "mock") { const i = val.lastIndexOf(":"), id = val.slice(0, i), v = Number(val.slice(i + 1)); if (mockScores.get(id) === v) mockScores.delete(id); else mockScores.set(id, v); draw(); }
    else if (act === "mock-save") void saveMock();
    else if (!p) return;
    else if (act === "leave") leave();
    else if (act === "reveal") void reveal(false);
    else if (act === "hint") void reveal(true);
    else if (act === "skip") void save(-1);
    else if (act === "score") void save(Number(val));
    else if (act === "cause") { p.cause = p.cause === val ? "" : val; draw(); }
    else if (act === "voice") void voice();
    else if (act === "variant") void withModel("出题", async (p, t) => {
      const llm = llmOrToast(ctx);
      if (!llm) return;
      const used = [p.prompt, ...info(t).history.flatMap(e => e.study!.prompt ?? [])]
        .map(text => splitPrompt(text).scenario || text);
      const scenario = await makeVariant(llm, t, question(t), used);
      p.prompt = studyPrompt(t, question(t), scenario);
    });
    else if (act === "lesson") void withModel("讲解", async (p, t) => {
      p.hinted = true;
      markRevealed(t.id);
      const src = await source(t), llm = llmOrToast(ctx);
      p.lesson = llm ? await explain(llm, t, question(t), src.text) : src.text;
    });
    else if (act === "grade") void withModel("判分", async (p, t) => {
      const llm = llmOrToast(ctx);
      if (!llm) return;
      p.grade = await gradeAnswer(llm, t, question(t), p.prompt, p.variant, p.answer);
      p.error = suggest(p.grade, p.variant).error;
    });
  };
  root.oninput = e => {
    const el = e.target as HTMLInputElement;
    if (el.id === "sf-subject") { subject = el.value; filter = ""; draw(); return; }
    if (el.id === "sf-mock-min") mockMinutes = el.value;
    else if (!practice) return;
    else if (el.id === "sf-answer") practice.answer = el.value;
    else if (el.id === "sf-note") practice.note = el.value;
    else if (el.id === "sf-error") practice.error = el.checked;
  };
  root.onpointermove = root.onpointerdown = e => {
    const hit = (e.target as Element).closest(".sf-chart .hit"), tip = root.querySelector<HTMLElement>(".sf-tip");
    if (!tip) return;
    tip.hidden = !hit;
    root.querySelector(".sf-chart .hit.on")?.classList.remove("on");
    if (!hit) return;
    hit.classList.add("on");
    tip.textContent = hit.querySelector("title")!.textContent;
    const box = tip.parentElement!.getBoundingClientRect(), r = hit.getBoundingClientRect();
    tip.style.left = Math.min(Math.max(0, r.left + r.width / 2 - box.left - tip.offsetWidth / 2), box.width - tip.offsetWidth) + "px";
  };

  const timer = setInterval(() => {
    if (today !== todayStr() && !practice) { today = todayStr(); busy = false; draw(); }
    tick();
  }, 1000);
  // 手机从后台切回来时重新拉取，避免看着另一台设备练习前的旧状态
  const visible = () => {
    if (document.visibilityState !== "visible" || practice || !navigator.onLine || state.loading || Date.now() - refreshed < 60_000) return;
    refreshed = Date.now();
    void ctx.reload(true);
  };
  document.addEventListener("visibilitychange", visible);
  const redraw = debounce(() => { if (!practice && page !== "mock") draw(); }, 50);
  const unsubscribe = ctx.subscribe(reason => {
    if (loaded && loaded !== scoped()) { loaded = ""; plan = blank; selected = track = subject = filter = ""; drafts.clear(); mockScores.clear(); mockMinutes = ""; page = "today"; if (practice) leave(); else draw(); }
    if (reason === "all" && !state.loading) void load();
    else if (["activity", "library"].includes(reason)) redraw();
  });
  draw();
  if (!state.loading) void load();
  return { destroy() {
    stopped = true;
    recorder?.cancel();
    unsubscribe();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", visible);
    root.onclick = root.oninput = root.onpointermove = root.onpointerdown = null;
  } };
};
