import { describe, expect, it } from "vitest";
import { daily,evidence,type Topic } from "../src/modules/study/plan";
import type { ActivityEvent } from "../src/core";
const topic=(id:string,path?:string,links:string[]=[]):Topic=>({id,title:id,group:id,links,path,rank:"P0"});
const sample=(id:string,date:string,score=2,variant=false,error=false,slot="extra"):ActivityEvent=>({
  id,date,at:date,type:"study",study:{score,variant,error,slot,note:"",seconds:60}
});
const day="2026-01-08";
const bank=[topic("new","a"),topic("one","b",["same"]),topic("two","c"),topic("duplicate",undefined,["same"]),topic("p"),topic("q")];
const previous=[sample("one","2026-01-01"),sample("two","2026-01-01")];
describe("daily budgets",()=>{
 it("reserves new material, suppresses overlapping skills and caps time",()=>{
   for (const busy of [true,false]){
     const slots=daily(bank,previous,day,busy);
     expect(slots.reduce((n,x)=>n+x.minutes,0)).toBe(busy?20:45);
     expect(slots[0].topic?.id).toBe("new");
     expect(slots.map(s=>s.topic?.id)).not.toContain("duplicate");
   }
 });
 it("never refills a graded slot or promotes follow-ups",()=>{
   const result=daily(bank,[...previous,sample("new",day,2,false,false,"new")],day,false);
   expect(result[0].done?.id).toBe("new");
   expect(result.filter(s=>s.topic?.id==="new")).toHaveLength(1);
 });
 it("requires two independent attempts, a delayed variant and no unresolved error",()=>{
   const t={...bank[1],initial:3};
   expect(evidence(t,[],day).verified).toBe(false);
   for(const [date,v,err,ok] of [["2026-01-07",true,false,false],[day,false,false,false],[day,true,true,false],[day,true,false,true]] as const){
     expect(evidence(t,[...previous,sample("one",date,3,v,err)],day).verified).toBe(ok);
   }
   expect(evidence(t,[...previous,sample("one",day,3,true),sample("one","2026-01-09",1)],"2026-01-09").verified).toBe(false);
 });
});
