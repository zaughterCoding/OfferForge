import { expect, it, vi } from "vitest";
import { mountStudy } from "../src/modules/study";
vi.mock("../src/modules/questions/cards",()=>({}));
vi.mock("../src/shell/shell",()=>({esc:String, debounce:(x:any)=>x,ICONS:{}}));
it("switches scope in map, mastery, mock and notes",async()=>{
  vi.stubGlobal("window",{scrollTo:vi.fn()});
  vi.stubGlobal("document",{addEventListener:vi.fn(),removeEventListener:vi.fn(),getElementById:()=>null});
  const root:any={querySelector:()=>null,innerHTML:""};
  const topic = (id:string,x:any)=>({id,title:id,group:id,rank:"P0",links:[],...x});
  const data={name:"Both",topics:[topic("one",{project:"A"}),topic("two",{project:"B"}),topic("three",{path:"x"}),topic("four",{track:"AI",path:"y"})]};
  const context:any={storageScope:()=>"s",subscribe:()=>()=>{},state:{adapter:{readText:async()=>({text:JSON.stringify(data)})},reviewLib:{questions:[]}}};
  const app:any=mountStudy(root,context,{id:"study",sub:"",params:new URLSearchParams()});
  const click=(action:string)=>root.onclick({target:{closest:()=>({dataset:{action}})}});
  try {
    await vi.waitFor(() => expect(root.innerHTML).toContain("今日学习"));
    click("page:project");expect(root.innerHTML).toContain("topic:one");expect(root.innerHTML).not.toContain("topic:two");
    click("project:1");expect(root.innerHTML).not.toContain("topic:one");expect(root.innerHTML).toContain("topic:two");
    click("page:mastery");expect(root.innerHTML).toContain("0/1");
    click("page:mock");expect(root.innerHTML).toContain("mock:two");expect(root.innerHTML).not.toContain("mock:one");
    click("page:basic");click("track:AI");expect(root.innerHTML).toContain("topic:four");expect(root.innerHTML).not.toContain("topic:three");
    click("page:report");expect(root.innerHTML).toContain("<h3>A</h3>");expect(root.innerHTML).toContain("<h3>B</h3>");
  } finally {app.destroy();vi.unstubAllGlobals();}
});