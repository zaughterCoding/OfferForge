import { expect, it, vi } from "vitest";
import { mountStudy } from "../src/modules/study";
import { parseKnowledge } from "../src/core";

vi.mock("../src/modules/questions/cards", () => ({}));
vi.mock("../src/shell/shell", () => ({ esc: String, debounce: (fn: unknown) => fn, ICONS: {} }));

it("shows the full question before the case, then reveals both rubrics", async () => {
  vi.stubGlobal("window", { scrollTo: vi.fn() });
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), getElementById: () => null });
  const root: any = { querySelector: () => null, innerHTML: "" };
  const t = { id: "A", title: "缓存", group: "降级", rank: "P0", links: [],
    mainQuestion: "缓存不可用时如何保护数据库？", variant: "扩容后怎样分配名额？", variantAnswer: "保持总额度" };
  const reviewLib = parseKnowledge("##### 项目-A 旧题\n- 复习：2020-01-01 4/4\n- 得分点（2）：限流｜超时拒绝\n- 答案：完整参考");
  const adapter = { readText: async () => ({ text: JSON.stringify({ name: "P", topics: [t] }) }) };
  const ctx: any = { storageScope: () => "case", subscribe: () => () => {}, state: { adapter, reviewLib } };
  const app: any = mountStudy(root, ctx, { id: "study", sub: "", params: new URLSearchParams() });
  const click = (action: string) => root.onclick({ target: { closest: () => ({ dataset: { action } }) } });
  try {
    await vi.waitFor(() => expect(root.innerHTML).toContain("今日学习"));
    click("page:project");
    click("topic:A");
    click("practice:A");
    expect(root.innerHTML).toContain(t.mainQuestion);
    expect(root.innerHTML).toContain(t.variant);
    expect(root.innerHTML).not.toContain(t.variantAnswer);
    expect(root.innerHTML).not.toContain("超时拒绝");
    click("reveal");
    await vi.waitFor(() => expect(root.innerHTML).toContain("完整参考"));
    expect(root.innerHTML).toContain("超时拒绝");
    expect(root.innerHTML).toContain(t.variantAnswer);
  } finally { app.destroy(); vi.unstubAllGlobals(); }
});
