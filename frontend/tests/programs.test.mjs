import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getContractAddress, isAddressEqual } from "viem";
import { deploymentData } from "../../backend/shared/deployment.ts";
import { sandbox, short } from "../../backend/shared/program.ts";
import { launch, origin, button, link, injectWallet, chooseRole } from "./browser.mjs";
import { layout, accessible, screenshot, ready } from "./checks.mjs";

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const policy = { version:2, title:"Sample program", description:"A test project for wallet screens.", scope:["Wallet list","Receipt"],
  rules:"Use a simulated balance and a test wallet.", cap:"3.75", settlement:86400, triager:sandbox.triager };
const hash = "0x" + "56".repeat(32);
const account = privateKeyToAccount(generatePrivateKey()).address;
const address = getContractAddress({from:account,nonce:9n});
async function open(t) {
  const context = await browser.newContext({viewport:{width:1280,height:870},reducedMotion:"reduce"});
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror",err=>errors.push(err.name));
  t.after(async()=>{await context.close();assert.deepEqual(errors,[])});
  return page;
}

test("catalog search, program creation form, wallet gate and responsive states",async t=>{
  const page = await open(t);
  await page.goto(origin+"/programs");
  const search = page.locator("input[type=search]");
  await search.fill(sandbox.address.toLowerCase());
  await page.locator(".program-item").filter({hasText:sandbox.title}).waitFor();
  assert.equal(await page.locator(".program-item").count(),1);
  await search.fill("missing item " + address);
  await button(page,"Clear filters").click();
  assert.equal(await search.inputValue(),"");
  await link(page,"Create program").click();
  await page.getByRole("heading",{name:"Create program"}).waitFor();
  for(const theme of ["light","dark"]) {
    if(theme==="dark")await button(page,"Dark mode").click();
    for(const width of [1280,1024,801,768,390,320]) {
      await page.setViewportSize({width,height:900});
      await layout(page);
      if([1280,390,320].includes(width)) {
        await accessible(page); await screenshot(page,"create-"+theme+"-"+width);
      }
    }
  }
  const choose = button(page.locator("main"),"Choose role");
  await choose.click();
  const choices = page.getByRole("dialog",{name:"Log in as"});
  await choices.waitFor();
  assert.equal(await choices.getByText(/No browser wallet/).count(),0);
  await chooseRole(page,"Customer");
  await page.getByRole("dialog").getByText(/No browser wallet/).waitFor();
  await page.keyboard.press("Escape");
  await choose.and(page.locator(":focus-visible")).waitFor();
  await link(page,"Cancel").click();
  await page.getByRole("heading",{name:"Programs"}).waitFor();
  await link(page,"Create program").click();
  await link(page,"All programs").click();
  await page.getByRole("heading",{name:"Programs"}).waitFor();
});

test("catalog only reads eight statuses at a time and still searches all programs",async t=>{
  const page = await open(t);
  const projects = Array.from({length:17},(_,i)=>({
    ...sandbox, ...policy, title:i===0 ? "W".repeat(72) : "Project "+(i+1),
    version:i%2 ? undefined : 2, cap:i===0 ? "18446744073709.551614" : i===16 ? "18446744073709.551615" : String(i),
    scope:["Form "+i],address:getContractAddress({from:account,nonce:BigInt(i)}),
  }));
  const requested = new Set();
  await page.route(origin+"/api/programs",r=>r.fulfill({json:projects}));
  await page.route(origin+"/api/programs/*",r=>{
    requested.add(r.request().url().split("/").pop());
    return r.fulfill({json:{phase:"Open",pending:null,keyApproved:true,keyRegistered:true}});
  });
  await page.goto(origin+"/programs");
  await page.setViewportSize({width:320,height:820});
  await page.locator(".program-item .status.positive").nth(7).waitFor();
  assert.deepEqual(requested,new Set(projects.slice(0,8).map(p=>p.address)));
  assert.ok(await button(page,"Previous").isDisabled());
  await layout(page); await accessible(page);
  await button(page,"Next").click();
  await page.getByText("Project 9",{exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("page"),"2");
  await page.reload();
  await page.getByText("2 of 3",{exact:true}).waitFor();
  await page.getByText("Project 9",{exact:true}).waitFor();
  await button(page,"Next").click();
  await page.getByText("Project 17",{exact:true}).waitFor();
  assert.ok(await button(page,"Next").isDisabled());
  await button(page,"Previous").click();
  await page.getByText("Project 9",{exact:true}).waitFor();
  const search = page.locator("input[type=search]");
  await search.fill("Form 16");
  await page.getByText("Project 17",{exact:true}).waitFor();
  assert.equal(await page.locator(".program-item").count(),1);
  assert.equal(await button(page,"Next").count(),0);
  await search.fill("");
  await page.getByText("1 of 3",{exact:true}).waitFor();
  const version = page.getByRole("combobox",{name:"Version"});
  const sort = page.getByRole("combobox",{name:"Sort by"});
  const titles = page.locator(".program-item strong");
  await button(page,"Next").click();
  await sort.selectOption("reward");
  await page.getByText("1 of 3",{exact:true}).waitFor();
  // The two largest limits differ by one token base unit, below Number precision.
  assert.deepEqual((await titles.allTextContents()).slice(0,4),["Project 17",projects[0].title,"Project 16","Project 15"]);
  await page.getByText("17 programs",{exact:true}).waitFor();
  await layout(page);
  await button(page,"Dark mode").click();
  for (const width of [320,390,700,701,1280]) {
    await page.setViewportSize({width,height:860});
    await layout(page);
    if (width===320 || width===1280) await accessible(page);
  }
  await version.selectOption("1");
  await page.getByText("8 programs",{exact:true}).waitFor();
  assert.equal(await titles.first().textContent(),"Project 16");
  assert.equal(await button(page,"Next").count(),0);
  await search.fill("Form 16");
  await page.getByText("No matching programs",{exact:true}).waitFor();
  await version.selectOption("2");
  await page.getByText("1 program",{exact:true}).waitFor();
  assert.deepEqual(await titles.allTextContents(),["Project 17"]);
  await page.reload();
  await page.getByText("1 program",{exact:true}).waitFor();
  assert.equal(await sort.inputValue(),"reward");
  assert.equal(await version.inputValue(),"2");
  assert.equal(await search.inputValue(),"Form 16");
  await button(page,"Clear filters").click();
  assert.equal(new URL(page.url()).search,"");
  assert.equal(await search.inputValue(),"");
  assert.equal(await version.inputValue(),"");
  assert.equal(await sort.inputValue(),"registry");
  assert.equal(await titles.first().textContent(),projects[0].title);
  assert.ok(await button(page,"Previous").isDisabled());
});

test("Open only checks every page in batches, excludes blocked intake and retries unknown statuses",async t=>{
  const page = await open(t);
  const projects = Array.from({length:18},(_,index)=>({
    ...sandbox,...policy,title:"Demo "+index,address:getContractAddress({from:account,nonce:BigInt(index)}),
  }));
  let current = 0, maximum = 0, offline = true;
  await page.route(origin+"/api/programs",route=>route.fulfill({json:projects}));
  await page.route(origin+"/api/programs/*",async route=>{
    const index = projects.findIndex(p=>route.request().url().endsWith(p.address));
    maximum = Math.max(maximum,++current);
    try {
      await new Promise(resolve=>setTimeout(resolve,12));
      if(index===10 && offline)return route.fulfill({status:503,json:{error:"Unavailable"}});
      return route.fulfill({json:{
        phase:index<8 ? "Intake closed" : "Open",keyRegistered:index!==8,keyApproved:index!==9,
      }});
    } finally { current--; }
  });
  await page.goto(origin+"/programs");
  await page.locator(".program-item .status").filter({hasText:"Intake closed"}).nth(7).waitFor();
  const openOnly = page.getByRole("checkbox",{name:"Open only"});
  await openOnly.check();
  await page.getByText("7 programs",{exact:true}).waitFor();
  const names = page.locator(".program-item strong");
  assert.deepEqual(await names.allTextContents(),projects.slice(11).map(p=>p.title));
  await page.getByText(/Only confirmed open programs/).waitFor();
  offline = false;
  await button(page,"Retry").click();
  await page.getByText("8 programs",{exact:true}).waitFor();
  assert.equal(await names.first().textContent(),"Demo 10");
  await page.reload();
  await page.getByText("8 programs",{exact:true}).waitFor();
  assert.ok(await openOnly.isChecked());
  assert.ok(maximum<=8);
  await button(page,"Clear filters").click();
  await page.getByText("18 programs",{exact:true}).waitFor();
});

test("rapid page and Open only changes cancel obsolete queued reads without failing current rows",{timeout:25_000},async t=>{
  const page = await open(t);
  const projects = Array.from({length:24},(_,i)=>({
    ...sandbox,...policy,title:"Program "+i,address:getContractAddress({from:account,nonce:BigInt(i)}),
  }));
  const busy = Promise.withResolvers(), release = Promise.withResolvers();
  let current = 0, maximum = 0;
  const requests = [];
  await page.route(origin+"/api/programs",route=>route.fulfill({json:projects}));
  await page.route(origin+"/api/programs/*",async route=>{
    requests.push(route.request().url().split("/").pop());
    maximum = Math.max(maximum,++current);
    if (current === 8) busy.resolve();
    try {
      await release.promise;
      return route.fulfill({json:{phase:"Open",keyRegistered:true,keyApproved:true}});
    } finally { current--; }
  });
  await page.goto(origin+"/programs");
  try {
    await busy.promise;
    await button(page,"Next").click();
    await page.getByText("2 of 3",{exact:true}).waitFor();
    const openOnly = page.getByRole("checkbox",{name:"Open only"});
    await openOnly.check();
    await page.getByText("Checking intake…",{exact:true}).waitFor();
    await openOnly.uncheck();
    await page.getByText("1 of 3",{exact:true}).waitFor();
  } finally { release.resolve(); }
  await page.locator(".program-item .status.positive").nth(7).waitFor();
  assert.equal(await page.getByText("Unavailable",{exact:true}).count(),0);
  assert.equal(maximum,8);
  assert.deepEqual(new Set(requests),new Set(projects.slice(0,8).map(p=>p.address)));
});

test("guest drafts survive a refresh and unknown vault URLs do not open the sandbox",async t=>{
  const page=await open(t);
  await page.goto(origin+"/programs/new");
  await ready(page);
  const form = page.locator("#program-form");
  await form.locator("[name=title]").fill(policy.title);
  await form.locator("[name=scope]").fill(policy.scope.join("\n"));
  const windowDays = form.locator("[name=settlement]");
  const testMode = page.getByRole("checkbox",{name:/five-minute window/});
  for (const days of ["1","365","30"]) {
    await windowDays.fill(days);
    await testMode.check();
    await windowDays.waitFor({state:"detached"});
    await testMode.uncheck();
    assert.equal(await windowDays.inputValue(),days);
  }
  await testMode.check();
  await page.reload();
  await ready(page);
  await windowDays.waitFor({state:"detached"});
  assert.ok(await testMode.isChecked());
  await testMode.uncheck();
  assert.equal(await form.locator("[name=title]").inputValue(),policy.title);
  assert.equal(await form.locator("[name=scope]").inputValue(),policy.scope.join("\n"));
  assert.equal(await form.locator("[name=settlement]").inputValue(),"30");
  const res=await page.goto(origin+"/programs/"+address);
  assert.equal(res.status(),404);
  await page.getByRole("heading",{name:"Program not found"}).waitFor();
  await link(page,"All programs").click();
  await page.waitForURL(origin+"/programs");
});

test("connecting with a wallet draft keeps guest edits independent across reloads",async t=>{
  const page=await open(t);
  const calls = [];
  await injectWallet(page,account,async method=>{calls.push(method);throw Error("No signing")});
  await page.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet:account,role:"customer"}}));
  await page.goto(origin+"/programs/new");
  await ready(page);
  const title = page.locator("input[name=title]");
  await title.fill("Guest project");
  await page.evaluate(([key,value])=>sessionStorage.setItem(key,JSON.stringify(value)),
    ["cb-policy:97:"+account,{...policy,title:"Wallet project",scope:"Form",settlement:"1"}]);
  await button(page.locator("main"),"Choose role").click();
  await chooseRole(page,"Customer");
  await button(page,"Browser wallet").click();
  const chooser = page.getByRole("combobox",{name:/Choose a draft/});
  await chooser.waitFor();
  assert.equal(await title.inputValue(),"Guest project");
  assert.match(await chooser.locator("option").nth(1).textContent(),/Wallet project · Time unknown/);
  await title.fill("New guest details");
  await chooser.selectOption("wallet");
  assert.equal(await title.inputValue(),"Wallet project");
  await title.fill("New wallet details");
  await page.reload();
  await chooser.waitFor();
  await chooser.selectOption("guest");
  assert.equal(await title.inputValue(),"New guest details");
  await chooser.selectOption("wallet");
  assert.equal(await title.inputValue(),"New wallet details");
  for (const label of await chooser.locator("option").allTextContents()) {
    assert.match(label,/details · .*\d/);
  }
  await page.setViewportSize({width:320,height:740});
  await layout(page); await accessible(page);
  await screenshot(page,"create-choose-draft-320");
  await button(page,"Discard selected draft").click();
  await button(page,"Keep draft").click();
  assert.equal(await title.inputValue(),"New wallet details");
  await button(page,"Discard selected draft").click();
  await button(page,"Discard draft").click();
  await chooser.waitFor({state:"detached"});
  assert.equal(await title.inputValue(),"New guest details");
  await link(page,"Cancel").click();
  await link(page,"Create program").click();
  assert.equal(await title.inputValue(),"New guest details");
  assert.equal(await page.evaluate(address=>sessionStorage.getItem("cb-policy:97:"+address),account),null);
  assert.deepEqual(calls,[]);
});

test("invalid drafts stop before signing, deployment recovery works after a failed registration and reload",async t=>{
  const page=await open(t);
  const calls=[], posts=[];
  let registryUp = true;
  await injectWallet(page,account, async (method,[tx])=>{
    calls.push(method);
    assert.equal(method,"eth_sendTransaction");
    assert.ok(isAddressEqual(tx.from,account));
    assert.ok(!tx.to);
    assert.equal(tx.data,deploymentData(account,policy));
    assert.equal(BigInt(tx.value ?? 0),0n);
    if(calls.length===1)throw Error("User rejected the request");
    return hash;
  });
  await page.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet:account,role:"customer"}}));
  const created = {...policy,owner:account,address,deployHash:hash};
  await page.route(origin+"/api/programs",async route=>{
    if(route.request().method()!=="POST")return registryUp ? route.fulfill({json:posts.length>1 ? [sandbox,created] : [sandbox]}) :
      route.fulfill({status:503,json:{error:"Unavailable"}});
    posts.push(route.request().postDataJSON());
    if(posts.length===1) return route.fulfill({status:503,json:{error:"Verification pending."}});
    return route.fulfill({status:201,json:created});
  });
  await page.route(/^https:\/\/bsc-testnet-(?:dataseed\.bnbchain\.org|rpc\.publicnode\.com)\/?$/, async route=>{
    const req=route.request();
    if(req.method()!=="POST")return route.continue();
    const {id,method}=req.postDataJSON();
    const simulated = {
      eth_getTransactionReceipt:{ transactionHash:hash, contractAddress:address, from:account, to:null, blockNumber:"0x21",
        blockHash:hash,status:"0x1", logs:[],transactionIndex:"0x0",type:"0x0",gasUsed:"0x1234" },
      eth_getBlockByNumber:{hash,number:"0x21",transactions:[]},
      eth_chainId:"0x61",eth_estimateGas:"0x280000",eth_gasPrice:"0x5f5e100",eth_blockNumber:"0x28",eth_getBalance:"0x0",
    };
    if(!Object.hasOwn(simulated,method))return route.abort();
    return route.fulfill({ json:{jsonrpc:"2.0",id,result:simulated[method]},headers:{"access-control-allow-origin":"*"} });
  });
  await page.goto(origin+"/programs/new");
  await ready(page);
  const fill = (name,value)=>page.locator("form [name="+name+"]").fill(value);
  await fill("title",policy.title);
  await button(page.locator("main"),"Choose role").click();
  await chooseRole(page,"Customer");
  await button(page,"Browser wallet").click();
  const review = button(page,"Review program");
  await review.waitFor();
  assert.equal(await page.locator("[name=title]").inputValue(),policy.title);
  await review.click();
  assert.ok(await page.locator("#program-form :invalid").count());
  await page.locator("[name=description]:focus").waitFor();
  assert.equal(await page.locator('#program-form [aria-invalid="true"]').count(),5);
  await fill("description",policy.description);
  await fill("scope","Wallet list\nWallet list");
  await fill("rules",policy.rules);
  await fill("triager",account);
  await fill("settlement","1");
  const amount = page.getByLabel("Maximum reward per report",{exact:true});
  await amount.fill("0.0000001");
  await review.click();
  await page.getByText(/Remove duplicate scope/).waitFor();
  await page.locator("[name=scope]:focus").waitFor();
  assert.equal(await page.locator('#program-form [aria-invalid="true"]').count(),3);
  assert.equal(await amount.getAttribute("aria-describedby"),"cap-error");
  await fill("settlement","1.5");
  await page.getByText(/Enter a whole number/).waitFor();
  await fill("settlement","1");
  await fill("scope",policy.scope.join("\n"));
  await review.click();
  await page.getByText(/valid, nonzero triager/).waitFor();
  await fill("triager",policy.triager);
  await review.click();
  await page.getByText(/positive reward limit/).waitFor();
  await amount.fill(policy.cap);
  const testMode = page.getByRole("checkbox",{name:/five-minute window/});
  await testMode.check();
  await review.click();
  await page.getByText("5 minutes (demo)",{exact:true}).waitFor();
  await button(page,"Edit details").click();
  await testMode.uncheck();
  await review.click();
  await page.getByText("1 day",{exact:true}).waitFor();
  await button(page,"Edit details").click();
  await review.click();
  await button(page,"Deploy program").waitFor();
  assert.equal(calls.length,0);
  await layout(page); await accessible(page);
  await screenshot(page,"review-test");
  await page.setViewportSize({width:320,height:800});
  await layout(page); await accessible(page);
  await button(page,"Check gas balance").click();
  await page.getByText(/Add tBNB from a BSC Testnet faucet/).waitFor();
  registryUp = false;
  await button(page,"Deploy program").click();
  await button(page,"Retry registry").waitFor();
  assert.ok(await button(page,"Deploy program").isDisabled());
  assert.equal(calls.length,0);
  await button(page,"Edit details").click();
  assert.equal(await page.locator("[name=title]").inputValue(),policy.title);
  registryUp = true;
  await button(page,"Retry registry").click();
  await button(page,"Retry registry").waitFor({state:"detached"});
  await review.click();
  await button(page,"Deploy program").click();
  await page.getByText(/wallet declined/).waitFor();
  await button(page,"Deploy program").click();
  await page.getByText("Verification pending.").waitFor();
  await page.reload();
  await button(page,"Check deployment").waitFor();
  await button(page,"Discard saved deployment").click();
  await button(page,"Keep record").click();
  await layout(page); await accessible(page);
  assert.equal(await page.getByLabel("Transaction hash").inputValue(),hash);
  await page.getByLabel("Transaction hash").fill("0x0123");
  await button(page,"Check deployment").click();
  await page.getByText(/full deployment transaction hash/).waitFor();
  await page.getByLabel("Transaction hash").fill(hash);
  await button(page,"Check deployment").click();
  await page.getByText("Program created",{exact:true}).waitFor();
  assert.equal(await link(page,"Open customer dashboard").getAttribute("href"),"/programs/"+address+"/customer");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {value:{
      writeText: async value => { window.testInvitation = value; },
    }});
  });
  await button(page,"Copy workspace link").click();
  await button(page,"Workspace link copied").waitFor();
  assert.equal(await page.evaluate(()=>window.testInvitation),origin+"/programs/"+address+"/workspace");
  assert.equal(await link(page,"View program").getAttribute("href"),"/programs/"+address);
  await button(page,"Open navigation menu").click();
  const navigation = page.getByRole("navigation",{name:"Mobile"});
  await button(navigation,"Projects").click();
  assert.equal(await link(navigation,"Workspace").count(),0);
  assert.equal(await link(navigation,"Create program").getAttribute("href"),"/programs/new");
  await button(navigation,"My work").click();
  const assignment = navigation.getByRole("link",{name:/^Customer/}).filter({hasText:policy.title});
  assert.equal(await assignment.getAttribute("href"),"/programs/"+address+"/customer");
  await assignment.getByText(short(address),{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(posts,[{policy,hash},{policy,hash}]);
  assert.deepEqual(calls,["eth_sendTransaction","eth_sendTransaction"]);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),"cb-deploy:97:"+account),null);
  await layout(page); await accessible(page);
  // A locally saved prompt without a hash can also be discarded explicitly.
  await page.evaluate(([key,policy])=>localStorage.setItem(key,JSON.stringify({policy})),
    ["cb-deploy:97:"+account,policy]);
  await page.reload();
  await button(page,"Discard saved deployment").click();
  await button(page,"Discard record").click();
  await button(page,"Review program").waitFor();
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),"cb-deploy:97:"+account),null);
  assert.equal(calls.length,2);
});
