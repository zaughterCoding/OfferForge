import { addDays, render, todayStr, idbGet, idbSet, type ActivityEvent } from "../../core";
import { esc, type ModuleMount } from "../../shell/shell";
import { daily, evidence, pool, keyOf, isProject, type Topic, type Plan } from "./plan";
import "./study.css";

const button=(id:string,text:string,cls="")=>`<button type="button" class="${cls}" data-action="${esc(id)}">${text}</button>`;
const time=(s:number)=> Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
const colors=["#38cdb0","#80aafa","#b59aff","#ffbd76"];
const blank:Plan={name:"项目",topics:[]};
export const mountStudy: ModuleMount = (root,ctx) => {
 let plan=blank, loaded="", stopped=false, revision=0, page="today",filter="全部",status="";
 let busy=false, active:Topic|undefined, slot="", start=0, reveal=false, content="", variant=false, saving=false;
 const scoped=()=> "offerforge.plan."+ctx.storageScope();
 const state=ctx.state;
 const log=()=>state.activity?.events.filter(e=>e.type==="study")||[];
 const topics=()=>pool(plan,state.reviewLib.questions);
 const info=(t:Topic)=>evidence(t,log(),todayStr());
 const tasks=()=>daily(topics(),log(),todayStr(),busy);
 const qs=()=>new Map(state.reviewLib.questions.map(q=>[keyOf(q),q]));
 const question=(t:Topic)=>t.card || (isProject(t)?qs().get(t.id):undefined);
 const nav=(id:string)=>{page=id; active=undefined; slot=""; filter="全部";draw();top()};
 const top=()=>{document.getElementById("appMain")?.scrollTo(0,0);window.scrollTo(0,0)};
 async function load(){
   const key=scoped(), adapter=state.adapter, rev=++revision;
   let next:Plan|undefined;
   status="";
   try{
     const raw=await adapter.readText("meta/study-plan.json");
     if(raw?.text) {
       next=JSON.parse(raw.text);
       if(!next?.topics?.every(t=>typeof t.id==="string" && typeof t.title==="string" && Array.isArray(t.links))) throw Error();
       await idbSet(key,next).catch(()=>{});
     } else { next=blank; await idbSet(key,blank).catch(()=>{}); }
   }catch{
     next=await idbGet<Plan>(key).catch(()=>undefined);
     if(rev===revision) status=next?"离线使用已缓存的学习地图":"学习地图读取失败，暂用题库";
   }
   if(stopped || rev!==revision || key!==scoped())return;
   plan=next||blank;loaded=key;
   busy=localStorage.getItem(key+".busy."+todayStr())==="1";
   if(!slot)draw();
 }
 const head=()=>`<header><div><small>OFFERFORGE　 /　 ${todayStr().replaceAll("-",".")}</small><h1>${page==="today"?"今日学习":page==="project"?esc(plan.name)+" · 项目地图":page==="basic"?"八股地图":"学习记录"}</h1></div>
 <div class="sf-mode">${button("normal","45 分钟",busy?"":"sel")}${button("busy","20 分钟",busy?"sel":"")}</div></header>
 <nav>${[["today","今日计划"],["project","项目掌握度"],["basic","后端八股"],["history","记录"]].map(([k,v])=>button(k,v,page===k?"sel":"")).join("")}<a href="#/cards">原卡片 ↗</a></nav>${status?esc(status):""}`;
 function metrics(ts:Topic[]){
   const p=ts.filter(t=>t.rank==="P0");
   const verified=p.filter(t=>info(t).verified).length;
   const seen=ts.filter(t=>info(t).last || t.initial).length;
   const weak=ts.filter(t=>info(t).weak).length;
   const groups=[...new Set(ts.map(t=>t.group))];
   return {verified,total:p.length,seen,weak,groups};
 }
 function map(ts:Topic[],mini=false){
   const {verified,total,seen,weak,groups}=metrics(ts);
   if(!ts.length)return '<p>尚未配置分支地图，可先使用原卡片。</p>';
   return `<section class="sf-box"><div class="sf-flex"><h2>${mini?esc(plan.name)+" · 掌握度":"核心分支验证"}</h2>${mini?button("project","查看地图 →"):""}</div>
    <div class="sf-stats">${[[verified+"/"+total,"P0 已验证"],[seen+"/"+ts.length,"已测分支"],[weak,"待补强"]].map(([v,l])=>`<div><strong>${v}</strong>${l}</div>`).join("")}</div>
    <div class="sf-dots">${ts.map(t=>button("go:"+t.id,`<span class="sf-hidden">${esc(t.id)}</span>`,tone(t))).join("")}</div>
    <div class="sf-key"><i></i>未测<i class="mid"></i>已测<i class="bad"></i>待补强<i class="good"></i>已验证</div>
    <details><summary>${groups.length} 个主题 · 验证标准</summary><p>初诊只参与选题。首次闭卷 ≥ 2 分，间隔至少 7 天，独立回答变体得 3 分且无关键错误，才计入验证。答错后重新计时。未测不等于不会。</p></details></section>`;
 }
 function tone(t:Topic){
   const a=info(t);
   return a.verified?"good":a.weak?"bad":a.last||t.initial?"mid":"";
 }
 function dashboard(){
   const slots=tasks(),done=slots.filter(x=>x.done).length, next=slots.find(x=>!x.done);
   const p=plan.topics.filter(isProject),b=plan.topics.filter(t=>t.path);
   const mins=busy?20:45;
   const spent=log().filter(e=>e.date===todayStr()).reduce((n,e)=>n+(e.study?.seconds||0),0);
   const segments=busy?[8,5,7]:[15,10,15,5];
   let offset=0;
   const arcs=segments.map((n,i)=>{const a=offset;offset+=n;return colors[i]+" "+(a*360/mins+1)+"deg "+(offset*360/mins-1)+"deg"}).join(",");
   return `<div class="sf-grid"><div><section class="sf-hero">
   <div><small>DAILY PLAN　/　${busy?"轻量模式":"标准模式"}</small><h2>${spent>=mins*60?"今天到这里就好":next?"先学新知，再练薄弱点":"今日计划已结束"}</h2>
   <p>已完成 ${done} / ${slots.length} 项　·　已用 ${time(spent)}</p>
   ${next&&spent<mins*60?button("slot:"+next.slot,(done?"继续学习":"开始学习")+"　→","primary"):button("history","查看记录 →","primary")}</div>
   <div class="sf-ring" style="background:conic-gradient(${arcs})"><div><b>${mins}</b>分钟预算</div></div>
   <div class="sf-legend">${segments.map((n,i)=>`<span><i style="background:${colors[i]}"></i>${["新学","回忆","项目","纠错"][i]} ${n}′</span>`).join("")}</div></section>
   <section class="sf-box"><div class="sf-flex"><h2>学习清单</h2><span>到点即停 · 不累积欠题</span></div>
   ${slots.map(({topic:t,slot:k,minutes,label,done:d},i)=>{
    const title=t?(t.path?t.group+" · "+t.title.split(/[，；。]/)[0]:isProject(t)?t.group+" · "+t.id:t.title):"记下今天漏掉的一条因果关系";
    const desc=t?(isProject(t)?t.title: t.path?t.title: t.group+" · 闭卷回忆"):"回看错因，写下下次判断的依据";
    return button(d?"history":"slot:"+k,`<span class="sf-num" style="color:${colors[["新学","回忆","项目","纠错"].indexOf(label)]}">${d?d.study?.skipped?"跳过":"✓":label}</span><span class="sf-copy"><b>${esc(title)}</b><em>${esc(desc)}</em></span><span>${minutes}′　›</span>`,"sf-row"+(d?" finished":""))
   }).join("")}</section></div>
   <aside>${map(p,true)}
   <section class="sf-box"><div class="sf-flex"><h2>后端八股</h2>${button("basic","全部 "+b.length+" 项 →")}</div>
   ${metrics(b).groups.map(g=>{const ts=b.filter(t=>t.group===g),n=ts.filter(t=>info(t).last).length;return button("group:"+g,`<span>${esc(g)}</span><span class="sf-track"><i style="width:${100*n/ts.length}%"></i></span>${n}/${ts.length}`,"sf-group")}).join("")}
   <p>按学习记录统计，历史笔记保留。</p></section></aside></div>`;
 }

 function atlas(){
   const ts=plan.topics.filter(t=>page==="project"?isProject(t):!!t.path);
   return map(ts)+`<div class="sf-filter">${["全部","待补强","未测",...metrics(ts).groups].map(g=>button("filter:"+g,esc(g),filter===g?"sel":"")).join("")}</div><div class="sf-atlas">${ts.filter(t=>filter==="全部"||filter===t.group||filter==="待补强"&&tone(t)==="bad"||filter==="未测"&&!tone(t)).map(t=>{
     const a=info(t);
     return button("go:"+t.id,`<small><i class="${tone(t)}"></i>${esc(t.rank+"　"+t.id)}</small><h2>${esc(t.group)}</h2><p>${esc(t.title)}</p><em>${a.last?"最近 "+a.last.date+" · "+a.last.study!.score+" 分":t.initial?"口试初诊 · "+(a.weak?"待补强":"待验证"):"还未测过"}　→</em>`,"sf-box")
   }).join("")||"<p>当前筛选下没有分支。</p>"}</div>`;
 }
 function history(){
   const data=log().slice().reverse(),week=data.filter(e=>e.date<=todayStr()&&e.date>=addDays(todayStr(),-6));
   const names=new Map(topics().map(t=>[t.id,t]));
   const touched=new Set(week.filter(e=>!e.study?.skipped).map(e=>names.get(e.id!)?.group).filter(Boolean));
   const retests=week.filter(e=>e.study?.variant&&!e.study.skipped);
   return `<section class="sf-box"><h2>近 7 天</h2><div class="sf-stats"><div><strong>${time(week.reduce((n,e)=>n+(e.study?.seconds||0),0))}</strong>用时（分 : 秒）</div><div><strong>${touched.size}</strong>触达主题</div><div><strong>${retests.length?retests.filter(e=>e.study?.score===3&&!e.study.error).length+"/"+retests.length:"待测"}</strong>变体通过</div></div>
   <p>新学 ${week.filter(e=>e.study?.slot==="new"&&!e.study.skipped).length} 项 · 同日同分支保留最近一次评分</p></section>
   <section class="sf-box"><h2>练习与纠错</h2>${data.map(e=>`<div class="sf-log"><b>${esc(names.get(e.id!)?.group||"纠错")}　${esc(e.title||"")}</b><p>${e.date} · ${e.study?.skipped?"已跳过":e.study?.slot==="reflect"?"已复盘":e.study?.score+" 分"} · ${time(e.study?.seconds||0)}　${esc(e.study?.note||"")}</p></div>`).join("")||"<p>练习结束后，这里会留下你的评分和纠错笔记。</p>"}</section>`
 }
 async function open(t:Topic|undefined,k:string){
   if(!t && k!=="reflect")return;
   if(t && log().some(e=>e.id===t.id&&e.date===todayStr()&&!e.study?.skipped)){
     ctx.toast("今天已测过这个分支，记录里可以查看");return;
   }
   active=t;slot=k;start=Date.now();reveal=false;content="";
   variant=t?info(t).variant:false;
   draw();top();
 }
 async function answer(t:Topic){
   reveal=true;
   if(t.path){
     content="读取笔记中…";draw();
     try{
       const doc=await ctx.openLibraryFile(t.path);
       if(active!==t)return;
       const section=doc?.text.split(/^### /m).find(s=>s.startsWith(t.id+" "))?.split(/^## /m)[0];
       content=section?render(section):"没有找到该段笔记，请在题库检查对应编号。";
     }catch{content="笔记暂时不可用，请检查连接后重试。"}
   }else{
     const bank=qs(),q=question(t);
     content=`<p>${esc(t.title)}</p>`+(q?render(q.points.join("\n\n")+"\n\n"+q.answer):"");
     for(const id of [...t.follow||[],...t.merged||[]]){
       const item=bank.get(id);
       if(item)content+=`<details><summary>${t.merged?.includes(id)?"关联考点":"按需追问"} · ${esc(item.title)}</summary>${render(item.answer||item.points.join("\n\n"))}</details>`;
     }
   }
   if(active===t) draw();
 }
 function practice(){
   const t=active, q=t&&question(t), minutes=tasks().find(x=>x.slot===slot)?.minutes;
   const prompt=t?(variant?(t.variant||q?.variants[0]||"用一个与上次不同的故障或反例来解释："+t.title):q?.title||t.title):"今天有哪些地方答对了结论，却漏掉了原因？";
   const mistakes=log().filter(e=>e.date===todayStr() && e.study?.note);
   const repeated=t&&info(t).history.slice(-2).filter(e=>e.study!.score<2).length===2;
   return `<section class="sf-box sf-practice"><div class="sf-flex">${button("back","← 返回")}<span id="sf-clock" data-min="${minutes||0}"></span></div>
    <small>${t?esc(t.group)+"　/　"+esc(t.id)+"　·　"+(variant?"变体复测":"闭卷口述"):"今日复盘"}</small><h1>${esc(prompt)}</h1>
    ${t&&!reveal?`<p>${repeated?"连续两次卡住。读完短讲解，合上笔记后再举一个反例。":"先口述思路、关键约束和一个反例，再展开核对。"}</p>${button("answer",t.path?"查看原笔记":"核对得分点","primary")} ${button("skip","暂时跳过")}`:""}
    ${!t?mistakes.map(e=>`<p>${esc(e.study!.note)}</p>`).join(""):""}
    ${reveal?`<details open><summary>${t?.path?"原笔记":"答案与追问"} · 点击收起</summary><div class="md sf-content">${content}</div></details>`:""}
    ${reveal||!t?`<textarea id="sf-note" rows="3" placeholder="记一条遗漏的因果关系或反例"></textarea>
    ${t?`<label><input type="checkbox" id="sf-error"> 仍有关键错误</label><p>看过提示才答出，最高记 1 分。</p><div class="sf-grades">${["不会","需提示","独立说清","独立迁移"].map((v,i)=>button("score:"+i,i+" · "+v)).join("")}</div>`:button("score:0","保存复盘","primary")}`:""}
   </section>`
 }
 function draw(){
   if(stopped)return;
   root.innerHTML=`<div class="sf">${slot?practice():!loaded?"正在整理学习计划…":head()+(page==="today"?dashboard():page==="history"?history():atlas())}</div>`;
   clock();
 }
 function clock(){
   const el=root.querySelector<HTMLElement>("#sf-clock");if(!el)return;
   const s=Math.floor((Date.now()-start)/1000),max=Number(el.dataset.min)*60;
   el.textContent=time(s)+(max?s>=max?" · 已到预算，可结束":" / "+time(max):"");
 }
 async function save(score:number){
   if(saving)return;
   const t=active;
   const note=root.querySelector<HTMLTextAreaElement>("#sf-note")?.value.trim()||"";
   if(!t&&!note){ctx.toast("先写下一条复盘","warn");return}
   const error=!!root.querySelector<HTMLInputElement>("#sf-error")?.checked;
   const prior=log().find(e=>e.date===todayStr()&&e.id===t?.id);
   saving=true;
   try{
     await ctx.recordActivity([{type:"study",id:t?.id||"reflection",date:todayStr(),at:new Date().toISOString(),
       title:t?.title||"今日复盘",study:{score,variant,error,note,skipped:score<0,slot:prior?.study?.slot||slot,
       seconds:(prior?.study?.seconds||0)+Math.floor((Date.now()-start)/1000)}}]);
     nav(page);ctx.toast(score<0?"已跳过，不计入验证":"已记录");
   } finally{saving=false}
 }
 root.onclick=e=>{
   const act=(e.target as Element).closest<HTMLElement>("[data-action]")?.dataset.action;
   if(!act||saving)return;
   const val=act.slice(act.indexOf(":")+1);
   if(act==="busy"||act==="normal"){
     busy=act==="busy";localStorage.setItem(scoped()+".busy."+todayStr(),busy?"1":"");draw();
   }else if(act.startsWith("filter:")){filter=val;draw()}
   else if(act.startsWith("group:")){page="basic";filter=val;draw();top()}
   else if(act.startsWith("slot:"))void open(tasks().find(x=>x.slot===val)?.topic,val);
   else if(act.startsWith("go:"))void open(topics().find(t=>t.id===val),tasks().find(x=>x.topic?.id===val)?.slot||"extra");
   else if(act==="answer"&&active)void answer(active);
   else if(act==="skip")void save(-1);
   else if(act.startsWith("score:"))void save(Number(val));
   else nav(act==="back"?page:act);
 };
 let day=todayStr();
 const tick=setInterval(()=>{
   if(day!==todayStr()&&!slot){day=todayStr();busy=false;draw()}
   clock()
 },1000);
 const unsubscribe=ctx.subscribe(reason=>{
   if(loaded && loaded!==scoped()){loaded="";active=undefined;slot="";plan=blank;draw()}
   if(reason==="all"&&!state.loading)void load();
   else if(!slot&&["activity","library"].includes(reason))draw();
 });
 draw();if(!state.loading)void load();
 return {destroy(){stopped=true;unsubscribe();clearInterval(tick);root.onclick=null}};
};
