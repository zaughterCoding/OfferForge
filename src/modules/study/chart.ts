import { esc } from "../../shell/shell";

export interface Point { date: string; verified: number; tested: number }
const short = (d: string) => d.slice(5).replace("-", "/");

/** 掌握度趋势：两条线同一把尺（分支数），悬停或触摸看当天数值 */
export function trendChart(points: Point[], max: number): string {
  const W = 640, H = 230, L = 36, R = 12, T = 14, B = 34;
  const top = Math.max(4, max);
  const x = (i: number) => L + i * (W - L - R) / Math.max(1, points.length - 1);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const line = (k: "verified" | "tested") => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join("");
  const step = (W - L - R) / Math.max(1, points.length - 1);
  const ticks = [0, Math.round(top / 2), top];
  const labels = [0, Math.floor((points.length - 1) / 2), points.length - 1];
  const end = points.at(-1)!;
  return `<div class="sf-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="分支数趋势：目前已测 ${end.tested}，P0 已验证 ${end.verified}">
    ${ticks.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
    ${labels.map((i, n) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${["start", "middle", "end"][n]}">${short(points[i].date)}</text>`).join("")}
    <path class="tested" d="${line("tested")}"/><path class="verified" d="${line("verified")}"/>
    <circle class="tested" cx="${x(points.length - 1)}" cy="${y(end.tested)}" r="4"/><circle class="verified" cx="${x(points.length - 1)}" cy="${y(end.verified)}" r="4"/>
    ${points.map((p, i) => `<g class="hit"><rect x="${x(i) - step / 2}" y="0" width="${step}" height="${H}"/><line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}"/>
      <title>${esc(p.date)}：已测 ${p.tested}，P0 已验证 ${p.verified}</title></g>`).join("")}
  </svg><div class="sf-tip" hidden></div></div>
  <div class="sf-key"><span><i class="line tested"></i>已测分支</span><span><i class="line verified"></i>P0 已验证</span></div>
  <details class="sf-more"><summary>看数据表</summary><table><thead><tr><th>日期</th><th>已测</th><th>P0 已验证</th></tr></thead><tbody>
  ${points.slice().reverse().map(p => `<tr><td>${esc(p.date)}</td><td>${p.tested}</td><td>${p.verified}</td></tr>`).join("")}</tbody></table></details>`;
}

/** 近 7 天每天的练习分钟数 */
export function weekBars(days: Array<{ date: string; minutes: number; cards: number }>, budget: number): string {
  const max = Math.max(budget, ...days.map(d => d.minutes));
  const names = "日一二三四五六";
  return `<div class="sf-week">${days.map(d => `<div title="${esc(d.date)}：${d.minutes} 分钟，原卡片 ${d.cards} 条">
    <b>${d.minutes || ""}</b><span><i style="height:${100 * d.minutes / max}%"></i></span><em>${names[new Date(d.date + "T00:00").getDay()]}</em></div>`).join("")}</div>`;
}
