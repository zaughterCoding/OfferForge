import { chat, gradeCardAnswer, LLMError, type GradeResult, type LLMSettings, type Question } from "../../core";
import { splitPrompt, studyPrompt, type Topic } from "./plan";

const ask = async (llm: LLMSettings, system: string, user: string) => {
  const text = (await chat({ ...llm, jsonMode: false }, [{ role: "system", content: system }, { role: "user", content: user }], { maxTokens: 4000 })).trim();
  if (!text) throw new LLMError("模型没有返回内容，请重试");
  return text;
};
const describe = (t: Topic, q?: Question) => [`主题：${t.group}`, `验收点：${t.title}`,
  ...(q ? [`原题：${q.title}`, `得分点：${q.points.join("；")}`] : [])].join("\n");

/** 出一道换了条件的新问题，不透露考点 */
export async function makeVariant(llm: LLMSettings, t: Topic, q: Question | undefined, used: string[]): Promise<string> {
  const text = await ask(llm, "你是后端面试官。学习者会先完整回答主问题。只追加一道情境追问，不复述主问题。保留原业务场景和关键前提，明确改变的条件，给足推理所需的数据，要求说明结论和原因。" +
    "用面试官口头会说的话，一两句能念完；不要出现代码、SQL、表结构，不要提示答案或考点。不要编造候选人项目里没有的事实，新条件一律用“假设”引出。只输出问题本身。",
    describe(t, q) + "\n完整主问题：" + studyPrompt(t, q) + (used.length ? `\n\n已经问过，不要重复：\n${used.join("\n")}` : ""));
  return text.replace(/^["“]|["”]$/g, "").slice(0, 300);
}

/** 连续答错时的短讲解：先讲因果，再给一个反例 */
export const explain = (llm: LLMSettings, t: Topic, q: Question | undefined, source: string) =>
  ask(llm, "你是后端老师。学习者连续答错这个知识点。只依据给出的资料，用 Markdown 写三段：**一句话结论**、**为什么**（按因果顺序，三步以内）、**反例**（这个结论在什么条件下不成立或会怎样出错）。总共不超过 260 字。资料里没有的项目事实不要补。",
    describe(t, q) + `\n\n资料：\n${source.slice(0, 9000)}`);

export function gradingPoints(t: Topic, q: Question | undefined, variant: boolean, prompt = ""): string[] {
  const points = q?.points.length ? [...q.points] : t.title.split(/[；;]/).map(s => s.trim()).filter(Boolean);
  if (t.mainChecks?.length) points.push(...t.mainChecks);
  else if (t.mainQuestion && q?.points.length) points.push(t.title);
  if (variant) {
    const scenario = splitPrompt(prompt).scenario;
    const key = scenario && scenario === t.variant ? t.variantAnswer : undefined;
    points.push("情境追问：" + (key || "针对追问中的条件给出具体结论，说明推理依据和适用边界"));
  }
  return points;
}

export async function gradeAnswer(llm: LLMSettings, t: Topic, q: Question | undefined, prompt: string, variant: boolean, answer: string): Promise<GradeResult> {
  return gradeCardAnswer(llm, { title: prompt, points: gradingPoints(t, q, variant, prompt), answer });
}

/** 只给建议分，最终由学习者确认。非变体题答得再全也只能证明“独立说清” */
export function suggest(g: GradeResult, variant: boolean): { score: number; error: boolean } {
  const hit = g.points.filter(p => p.verdict === "hit").length, error = g.points.some(p => p.verdict === "wrong");
  const rate = g.points.length ? hit / g.points.length : 0;
  const score = error ? Math.min(1, Math.ceil(rate)) : rate === 1 ? (variant ? 3 : 2) : rate >= .6 ? 2 : rate > 0 ? 1 : 0;
  return { score, error };
}
