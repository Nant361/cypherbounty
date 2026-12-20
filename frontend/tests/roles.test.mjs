import {test} from "node:test";
import assert from "node:assert/strict";
import {sandbox} from "../../backend/shared/program.ts";
import {roleFor,workItems,workDestination,rolePath,rememberRole} from "../src/lib/roles.ts";

const account=sandbox.owner;
const second={...sandbox,address:"0x0000000000000000000000000000000000000012",owner:sandbox.triager,triager:account,title:"Second"};
const extra={...sandbox,address:"0x0000000000000000000000000000000000000034",title:"Another"};
const guest="0x0000000000000000000000000000000000000045";

test("only the listed wallet gets an assigned destination, including neutral invitations",()=>{
  assert.equal(roleFor(sandbox,undefined),undefined);
  assert.equal(roleFor(sandbox,account),"customer");
  assert.equal(roleFor(sandbox,sandbox.triager),"triage");
  assert.equal(workDestination(workItems([sandbox],guest)),"/dashboard");
  assert.equal(workDestination(workItems([sandbox],account)),"/customer");
  assert.equal(workDestination(workItems([sandbox],sandbox.triager)),"/triage");
  assert.equal(workDestination(workItems([{...second,nominee:guest}],guest)),"/programs/"+second.address+"/workspace");
  assert.equal(rolePath(second,"triage"),"/programs/"+second.address+"/triage");
});

test("a wallet with several assignments gets choices, never an arbitrary role",()=>{
  const choices=workItems([second,sandbox],account);
  assert.equal(workDestination(choices),undefined);
  assert.deepEqual(choices.map(item=>item.role),["customer","triage"]);
  assert.equal(workDestination(choices,"customer"),"/customer");
  assert.equal(workDestination(choices,"triager"),"/programs/"+second.address+"/triage");
  assert.equal(workDestination(choices,"researcher"),"/dashboard");
  assert.equal(workDestination(choices.slice(0,1),"triager"),undefined);
  assert.equal(workDestination([],"customer"),undefined);
  assert.equal(workDestination(workItems([extra,sandbox],account)),undefined);
});

test("a recent program only reorders matching assignments for that wallet and role",t=>{
  const data=new Map();
  Object.defineProperty(globalThis,"sessionStorage",{configurable:true,value:{setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k)}});
  t.after(()=>Reflect.deleteProperty(globalThis,"sessionStorage"));
  rememberRole(account,extra,"customer");
  rememberRole(account,second,"triage");
  assert.equal(workItems([sandbox,extra,second],account)[0].project.address,extra.address);
  assert.equal(workItems([sandbox,extra],sandbox.triager)[0].project.address,sandbox.address);
  assert.equal(workItems([sandbox,{...extra,owner:guest}],account).length,1);
  assert.equal(workItems([second],guest).length,0);
});
