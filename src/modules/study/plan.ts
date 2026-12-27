import { addDays, daysBetween, schedule, isCardable, type ActivityEvent, type Question } from "../../core";

export interface Topic {
  id: string; group: string; title: string; links: string[]; rank: string;
  path?: string; follow?: string[]; merged?: string[]; initial?: number; variant?: string;
  card?: Question; prior?: Question[];
}
export interface Plan { name: string; topics: Topic[] }
export const isProject = (t: Topic) => !t.path && !t.card;
export const keyOf = (q: Question) => (q.sourceId || q.id).replace(/^(项目|真题)-/, "");
export function evidence(t: Topic, events: ActivityEvent[], today: string) {
  const history = events.filter(e => e.type === "study" && e.id === t.id && e.study && !e.study.skipped && e.date <= today)
    .sort((a,b) => a.date.localeCompare(b.date));
  let base = "", verified = false;
  for (const e of history) {
    const x = e.study!;
    if (x.error || x.score < 2) { base = ""; verified = false; continue; }
    if (!base) base = e.date;
    else if (x.variant && daysBetween(base,e.date) >= 7) verified = x.score === 3;
  }
  const last = history.at(-1);
  const weak = last ? !!last.study?.error || last.study!.score < 2 : t.initial === 1;
  const due = !last ? "" : addDays(last.date, verified ? 21 : weak ? 1 : 7);
  return { history, verified, weak, due, last, base, variant: !!base && daysBetween(base,today)>=7 };
}

export function pool(plan: Plan, qs: Question[]) {
  const covered = new Set(plan.topics.flatMap(t => t.links));
  const cards = qs.filter(q => isCardable(q) && !covered.has(keyOf(q)) &&
    (!plan.topics.length || !/^(项目-|真题-(Agent|RAG|AI系统|大模型|手撕)-)/i.test(q.sourceId || q.id)));
  const mapped = plan.topics.map(t=>t.path?{...t,prior:qs.filter(q=>t.links.includes(keyOf(q)))}:t);
  return [...mapped,...cards.map(card => ({
    id: "card:"+card.id, group: card.h3 || card.h2 || "面经", title: card.title,
    rank: "扩展", links: [keyOf(card)], card
  }))];
}
export interface Slot { slot: string; label: string; minutes: number; topic?: Topic; done?: ActivityEvent }
export function daily(topics: Topic[], events: ActivityEvent[], today: string, busy: boolean) {
  const history = events.filter(e => e.date < today);
  const list = topics.map(t => {
    const info = evidence(t,history,today);
    const old = schedule((t.card?[t.card]:t.prior||[]).flatMap(q=>q.reviews)
      .filter(r => r.date < today).sort((a,b)=>a.date.localeCompare(b.date)));
    const last = info.last?.date || old?.last || "";
    const due = info.due || old?.due || "";
    return { t, ...info, seen: last, ready: !due || due <= today, when: due };
  });
  const touches = new Map<string,string>();
  for (const x of list) if (x.seen > (touches.get(x.t.group)||"")) touches.set(x.t.group,x.seen);
  const cold = (t:Topic) => touches.get(t.group) || "";
  const used = new Set<string>(), groups = new Set<string>();
  const slots: Slot[] = [];
  function pick(slot:string,label:string,minutes:number, candidates: typeof list) {
    const done = events.find(e => e.type==="study" && e.date===today && e.study?.slot===slot);
    const item = candidates.find(x => (x.ready || (slot==="new" && !!x.t.path)) && !groups.has(x.t.group) &&
      ![x.t.id,...x.t.links].some(k=>used.has(k)));
    const topic = done ? topics.find(t=>t.id===done.id) : item?.t;
    if (!topic && !done) return;
    if (topic) {
      groups.add(topic.group);
      for (const k of [topic.id,...topic.links]) used.add(k);
    }
    slots.push({slot,label,minutes,topic,done});
  }
  const basics = list.filter(x=>!isProject(x.t));
  pick("new","新学",busy ? 8:15,basics.filter(x=>x.t.path ? !x.last : !x.seen));
  const reviews = basics.filter(x=>x.seen).sort((a,b)=>Number(!!b.t.path)-Number(!!a.t.path) || cold(a.t).localeCompare(cold(b.t)) ||
    Number(b.weak)-Number(a.weak) || a.when.localeCompare(b.when));
  pick("old1","回忆",5,reviews);
  if (!busy) pick("old2","回忆",5,reviews);
  const projects = list.filter(x=>isProject(x.t));
  const order = (x:typeof list[number]) => x.variant && !x.verified ? 0 : !x.seen ? 1 : x.weak ? 2 : 3;
  projects.sort((a,b)=>a.t.rank.localeCompare(b.t.rank) || order(a)-order(b) ||
    cold(a.t).localeCompare(cold(b.t)) || Number(b.weak)-Number(a.weak) || a.when.localeCompare(b.when));
  pick("project1","项目",busy ? 7:8,projects);
  if (!busy) {
    pick("project2","项目",7,[...projects].sort((a,b)=>Number(!!a.seen)-Number(!!b.seen) || cold(a.t).localeCompare(cold(b.t))));
    slots.push({slot:"reflect",label:"纠错",minutes:5,done:events.find(e=>e.date===today && e.study?.slot==="reflect")});
  }
  return slots;
}
