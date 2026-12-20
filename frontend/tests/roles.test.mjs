import {test} from "node:test";
import assert from "node:assert/strict";
import {sandbox} from "../../backend/shared/program.ts";
import {roleFor,workItems,workDestination,rolePath,rememberRole,continueHere,loginForAssignment,forLogin} from "../src/lib/roles.ts";

const account=sandbox.owner;
const second={...sandbox,address:"0x0000000000000000000000000000000000000012",owner:sandbox.triager,triager:account,title:"Second"};
const extra={...sandbox,address:"0x0000000000000000000000000000000000000034",title:"Another"};
const guest="0x0000000000000000000000000000000000000045";

test("role scopes cover creation, scoped routes, legacy aliases and invitations",()=>{
  const roles=["researcher","customer","triager"];
  const allowed=path=>roles.filter(login=>continueHere(path,login));
  assert.deepEqual(allowed("/programs/new"),["customer"]);
  assert.deepEqual(allowed("/programs/new/"),["customer"]);
  assert.deepEqual(allowed("/programs/"+second.address+"/%74riage"),["triager"]);
  assert.deepEqual(allowed("/programs/"+second.address+"/%72eports"),["researcher"]);
  assert.deepEqual(allowed("/dashboard"),["researcher"]);
  for(const base of ["","/programs/"+second.address]){
    for(const page of ["reports","rewards","submit"]) assert.deepEqual(allowed(base+"/"+page),["researcher"]);
    for(const page of ["sponsor","customer"]) assert.deepEqual(allowed(base+"/"+page),["customer"]);
    assert.deepEqual(allowed(base+"/triage"),["triager"]);
    assert.deepEqual(allowed(base+"/workspace"),["customer","triager"]);
  }
  assert.equal(loginForAssignment("nominee"),"triager");
  const items=workItems([sandbox,second],account);
  assert.deepEqual(forLogin(items,"researcher"),[]);
  assert.deepEqual(forLogin(items,"customer").map(i=>i.role),["customer"]);
  assert.deepEqual(forLogin(items,"triager").map(i=>i.role),["triage"]);
});

test("only the listed wallet gets an assigned destination, including neutral invitations",()=>{
  assert.equal(roleFor(sandbox,undefined),undefined);
  assert.equal(roleFor(sandbox,account),"customer");
  assert.equal(roleFor(sandbox,sandbox.triager),"triage");
  assert.equal(workDestination(workItems([sandbox],guest),"researcher"),"/dashboard");
  assert.equal(workDestination(workItems([sandbox],account),"customer"),"/customer");
  assert.equal(workDestination(workItems([sandbox],sandbox.triager),"triager"),"/triage");
  assert.equal(workDestination(workItems([{...second,nominee:guest}],guest),"triager"),"/programs/"+second.address+"/workspace");
  assert.equal(rolePath(second,"triage"),"/programs/"+second.address+"/triage");
});

test("a wallet with several assignments gets choices, never an arbitrary role",()=>{
  const choices=workItems([second,sandbox],account);
  assert.deepEqual(choices.map(item=>item.role),["customer","triage"]);
  assert.equal(workDestination(choices,"customer"),"/customer");
  assert.equal(workDestination(choices,"triager"),"/programs/"+second.address+"/triage");
  assert.equal(workDestination(choices,"researcher"),"/dashboard");
  assert.equal(workDestination(choices.slice(0,1),"triager"),undefined);
  assert.equal(workDestination([],"customer"),undefined);
  assert.equal(workDestination(workItems([extra,sandbox],account),"customer"),undefined);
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
