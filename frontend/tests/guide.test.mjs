import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { launch, origin, button, link } from "./browser.mjs";
import { accessible, layout, ready, screenshot } from "./checks.mjs";
import { examples, receipts } from "../../backend/shared/demo.ts";
import { explorer, short } from "../../backend/shared/program.ts";

let browser;
before(async()=>{ browser=await launch(); });
after(async()=>{ await browser?.close(); });
const endpoint = origin+"/api/demo/receipts";
const live = process.env.CB_VERIFY_LIVE === "1";

async function open(t, width=1280, mobile=false) {
  const ctx=await browser.newContext({viewport:{width,height:885},reducedMotion:"reduce",hasTouch:mobile,isMobile:mobile});
  const p=await ctx.newPage();
  const errors=[], calls=[];
  p.setDefaultTimeout(10000);
  p.on("pageerror",err=>errors.push(err.name));
  p.on("console",entry=>{ if(entry.type()==="error") errors.push(entry.text().slice(0,120)); });
  p.on("request",r=>{
    if(r.method()!=="GET" || r.url().startsWith(origin+"/api/")) calls.push([r.method(),r.url()]);
  });
  t.after(async()=>{
    await ctx.close();
    assert.deepEqual(errors,[]);
    assert.deepEqual(calls.filter(([verb,path])=>verb!=="GET" || path!==endpoint && path!==origin+"/api/programs"),[]);
  });
  return p;
}

async function follow(page,target,expected) {
  const popup = page.context().waitForEvent("page");
  await target.click();
  const tab=await popup;
  await tab.waitForURL(expected,{waitUntil:"commit"});
  assert.equal(tab.url(),expected);
  await tab.close();
}
const stages=["1 Funding","2 Review","3 Budget check","4 Revision","5 Payout"];
const checks=["60 cUSDCMock","Eligible","Needs revision","Reserved","Paid"];
const next=["Review the next report","Check 70 cUSDCMock","Reserve 1 cUSDCMock","Claim 1 cUSDCMock"];
const fields = {
  Public:["Paid","Private","Private","Private","Private","Private"],
  Customer:["Paid","Private","Readable","4 cUSDCMock","1 cUSDCMock","Private"],
  Triager:["Paid","Readable","Readable","Private","Private","Private"],
  Researcher:["Paid","Readable","Private","Private","1 cUSDCMock","1 cUSDCMock"],
};

test("home and demo fit both themes with no wallet or application data",async t=>{
  const page=await open(t);
  for (const [path,name] of [["/","overview"],["/demo","guide"],["/demo/playground","playground"]]) {
    await page.goto(origin+path);
    await ready(page);
    assert.equal(await page.locator("h1").count(),1);
    for (const theme of ["light","dark"]) {
      if(theme==="dark") await button(page,"Dark mode").click();
      for(const width of [1440,1280,1024,960,820,801,768,760,640,510,456,390,375,360,320]) {
        await page.setViewportSize({width,height:875});
        await layout(page);
        if([1280,390,320].includes(width)) {
          await accessible(page);
          await screenshot(page,name+"-"+theme+"-"+width);
        }
      }
    }
    await button(page,"Light mode").click();
  }
});

test("desktop navigation supports hover, keyboard and direct resource links",async t=>{
  const page=await open(t);
  await page.goto(origin);
  await ready(page);
  const header=page.getByRole("banner");
  const nav=header.getByRole("navigation",{name:"Main"});
  const projects=button(nav,"Projects");
  const researchers=button(nav,"Researchers");
  const resources=button(nav,"Resources");
  assert.ok(await link(header,"Explore bounties").isVisible());
  assert.ok(await button(header,"Log in").isVisible());
  assert.equal(await button(header,"Connect wallet").count(),0);
  assert.equal(await link(page.locator("main"),"Browse programs").count(),0);

  await researchers.hover();
  await link(nav,"My reports").hover();
  assert.equal(await researchers.getAttribute("aria-expanded"),"true");
  assert.doesNotMatch(await header.innerText(),/audit comp/i);
  await link(header,"CipherBounty").hover();
  await link(nav,"My reports").waitFor({state:"hidden"});

  await resources.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(await nav.locator("a:focus-visible").count(),1);
  await layout(page);
  await accessible(page);
  await page.keyboard.press("Escape");
  assert.equal(await resources.getAttribute("aria-expanded"),"false");
  assert.ok(await resources.evaluate(el=>el.matches(":focus-visible")));
  await resources.hover();
  await link(nav,"Privacy playground").hover();
  await screenshot(page,"desktop-resources",{fullPage:false});
  assert.ok(await link(nav,"Privacy playground").isVisible());
  await link(header,"CipherBounty").hover();
  await link(nav,"Privacy playground").waitFor({state:"hidden"});
  await projects.click();
  await link(nav,"Workspace").waitFor();
  assert.doesNotMatch(await header.innerText(),/audit comp/i);
  await header.getByText("BSC Testnet",{exact:true}).click();
  await link(nav,"Workspace").waitFor({state:"hidden"});
  await projects.click();
  await link(nav,"Create program").click();
  await page.waitForURL(origin+"/programs/new");
  await page.getByRole("heading",{name:"Create program",exact:true}).waitFor();
  await projects.click();
  assert.equal(await link(nav,"Create program").getAttribute("aria-current"),"page");
  await resources.click();
  assert.equal(await projects.getAttribute("aria-expanded"),"false");
  assert.doesNotMatch(await header.innerText(),/audit comp/i);
  await link(nav,"Guided demo").click();
  await page.waitForURL(origin+"/demo");
  await resources.click();
  await link(nav,"Privacy playground").click();
  await page.waitForURL(origin+"/demo/playground");
  await resources.click();
  await link(nav,"Testnet receipts").click();
  await page.waitForURL(origin+"/demo#receipts");
  await page.locator("#receipts").waitFor();
  await page.waitForFunction(()=>document.querySelector("#receipts").getBoundingClientRect().top<innerHeight);
  const bar=await header.boundingBox();
  assert.equal(bar.y,0);
  assert.ok((await page.locator("#receipts").boundingBox()).y>=bar.height);
});

test("mobile visitors reach the catalog or start a program without opening a wallet",async t=>{
  const page=await open(t,320,true);
  const main=page.getByRole("main");
  await page.route(origin+"/api/programs",r=>r.fulfill({json:[]}));
  for(const [width,label,path] of [[320,"Explore bounties","/programs"],[390,"Create program","/programs/new"]]) {
    await page.setViewportSize({width,height:760});
    await page.goto(origin);
    await ready(page);
    const target=link(main,label);
    const rect=await target.boundingBox();
    assert.ok(rect && rect.y>=0 && rect.y+rect.height<=760);
    await target.tap();
    await page.waitForURL(origin+path);
    assert.equal(await page.getByRole("dialog").count(),0);
  }
});

test("mobile accordion works at 320px and releases the dialog on desktop resize",async t=>{
  const page=await open(t,320,true);
  await page.goto(origin);
  await ready(page);
  await button(page,"Dark mode").tap();
  const menu=button(page,"Open navigation menu");
  const dialog=page.getByRole("dialog",{name:"Navigation"});
  assert.ok(await link(page.getByRole("main"),"Explore bounties").isVisible());
  await menu.focus();
  await page.keyboard.press("Enter");
  await button(dialog,"Log in").focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor({state:"hidden"});
  const choices=page.getByRole("dialog",{name:"Log in as"});
  await choices.waitFor();
  assert.equal(await choices.getByRole("link").count(),3);
  assert.equal(await button(choices,"Browser wallet").count(),0);
  assert.equal(await choices.getByText(/No browser wallet/).count(),0);
  await choices.getByRole("link",{name:/^Researcher/}).focus();
  await page.keyboard.press("Tab");
  assert.ok(await choices.getByRole("link",{name:/^Customer/}).evaluate(el=>el.matches(":focus-visible")));
  await page.keyboard.press("Escape");
  await page.locator(".wallet-btn:focus-visible").waitFor();
  await menu.tap();
  const resources=button(dialog,"Resources");
  assert.equal(await resources.getAttribute("aria-expanded"),"false");
  await resources.tap();
  assert.equal(await resources.getAttribute("aria-expanded"),"true");
  assert.equal(await link(dialog,"Explore bounties").getAttribute("href"),"/programs");
  assert.doesNotMatch(await dialog.innerText(),/audit comp/i);
  await layout(page);
  await accessible(page);
  await screenshot(page,"mobile-resources",{fullPage:false});
  await link(dialog,"Privacy playground").tap();
  await page.waitForURL(origin+"/demo/playground");
  await dialog.waitFor({state:"hidden"});
  await page.setViewportSize({width:960,height:820});
  await menu.tap();
  await button(dialog,"Researchers").tap();
  await link(dialog,"Rewards").waitFor();
  await page.setViewportSize({width:961,height:820});
  await dialog.waitFor({state:"hidden"});
  await link(page,"Explore bounties").waitFor();
  await layout(page);
  await button(page.getByRole("navigation",{name:"Main"}),"Projects").tap();
  await link(page,"Workspace").waitFor();
});

test("privacy trials keep the four views in sync and preserve the independent access record", async t=>{
  const page = await open(t);
  await page.goto(origin+"/demo");
  await ready(page);
  await link(page,"Try the privacy playground").click();
  await page.waitForURL(origin+"/demo/playground");
  await ready(page);
  const input = page.getByLabel("Requested reward in cUSDCMock");
  const view = page.locator("main dl dd");
  const record = await page.locator("#access table").textContent();
  assert.deepEqual(await page.locator("#access thead th").allTextContents(),["Private data",...Object.keys(fields)]);
  assert.equal(await page.locator("#access tbody td").count(),24);
  for (const [value,accepted,left] of [["10",true,"50"],["60",true,"0"],["70",false,"60"],["120",false,"60"]]) {
    await button(page,value).click();
    assert.equal(await input.inputValue(),value);
    const status = accepted ? "Reserved" : "Needs revision";
    assert.match(await page.locator("#trial-note").innerText(), /Recorded V2 contract test/);
    for (const [name,budget,reward,report,rec] of [
      ["Public",false,false,false,false],["Customer",true,true,false,true],
      ["Triager",false,false,true,true],["Researcher",false,true,true,false],
    ]) {
      await button(page,name).click();
      assert.equal(await page.locator("main dl").getAttribute("aria-label"),name+" view");
      assert.deepEqual(await view.allTextContents(),[status,budget ? left+" cUSDCMock" : "Private",
        reward ? accepted ? value+" cUSDCMock" : "None reserved" : "Private",
        report ? "Readable" : "Private",rec ? "10 cUSDCMock" : "Private"]);
    }
  }
  await input.fill("59.999999");
  assert.match(await page.locator("#trial-note").innerText(), /0.000001 cUSDCMock remains available/);
  await input.fill("60.000001");
  assert.match(await page.locator("#trial-note").innerText(), /exceeds the private balance/);
  for (const invalid of ["","-1","0","1e4","1.0000001","18446744073709.551616"]) {
    await input.fill(invalid);
    assert.equal(await input.getAttribute("aria-invalid"),"true");
    assert.equal(await view.first().textContent(),"Awaiting input");
  }
  await accessible(page);
  await button(page,"Dark mode").click();
  await page.setViewportSize({width:320,height:840});
  await input.fill("18446744073709.551615");
  assert.match(await page.locator("#trial-note").innerText(), /Browser calculation/);
  await button(page,"Customer").click();
  await layout(page);
  await accessible(page);
  assert.equal(await page.locator("#access table").textContent(),record);
  await link(page,"Guided demo").click();
  await page.waitForURL(origin+"/demo");
  await link(page,"Overview").click();
  await link(page,"Inspect decryption tests").click();
  await page.waitForURL(origin+"/demo/playground#access");
  await link(page,"Check testnet receipts").click();
  await page.waitForURL(origin+"/demo#receipts");
  await link(page,"Try the privacy playground").click();
  await page.waitForURL(origin+"/demo/playground");
  await page.route(origin+"/api/programs",route=>route.fulfill({json:[]}));
  await link(page,"Browse programs").click();
  await page.getByText("No matching programs",{exact:true}).waitFor();
});

for (const mobile of [false,true]) test((mobile?"mobile dark":"desktop light")+" role views and five replay steps",async t=>{
  const page=await open(t,mobile?390:1280,mobile);
  await page.goto(origin);
  await ready(page);
  if(mobile) await button(page,"Dark mode").click();
  const home=await page.locator("main").textContent();
  assert.doesNotMatch(home,/Start guided demo/i);
  assert.doesNotMatch(home,/No wallet needed for the demo/i);
  const act=async target=>mobile ? target.tap() : target.click();
  for(const role of ["Customer","Triager","Researcher","Public"]) {
    await act(button(page,role));
    assert.equal(await button(page,role).getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#privacy dl").getAttribute("aria-label"),role+" access");
    assert.deepEqual(await page.locator("#privacy dd").allTextContents(),fields[role]);
    await layout(page);
    if(role==="Customer") await screenshot(page,"customer-"+(mobile?"mobile":"desktop"));
  }
  if(mobile) await button(page,"Open navigation menu").tap();
  const nav=page.getByRole("navigation",{name:mobile?"Mobile":"Main"});
  await act(button(nav,"Resources"));
  await act(link(nav,"Guided demo"));
  await page.waitForURL(origin+"/demo");
  await ready(page);
  for(let i=0;i<5;i++) {
    assert.equal(await button(page,stages[i]).getAttribute("aria-current"),"step");
    const values=await page.locator("main dd").allTextContents();
    assert.ok(values.includes(checks[i]));
    if(i===2) {
      assert.deepEqual(values,["70 cUSDCMock","60 cUSDCMock","Needs revision"]);
      await screenshot(page,"declined-"+(mobile?"mobile":"desktop"));
      await accessible(page);
    }
    if(i===4) {
      assert.deepEqual(values,["1 cUSDCMock","59 cUSDCMock","Paid"]);
      await page.getByText("Available to customer",{exact:true}).waitFor();
    }
    await layout(page);
    if(i<4) await act(button(page,next[i]));
  }
  await act(button(page,"Back"));
  assert.equal(await button(page,stages[3]).getAttribute("aria-current"),"step");
  for (const stage of stages) {
    await act(button(page,stage));
    assert.equal(await button(page,stage).getAttribute("aria-current"),"step");
  }
  await act(button(page,"Restart"));
  assert.equal(await button(page,stages[0]).getAttribute("aria-current"),"step");
  await act(button(page,stages[4]));
  await act(link(page,"View testnet receipts"));
  await page.waitForURL(origin+"/demo#receipts");
  await act(link(page,"Compare role access"));
  await page.waitForURL(origin+"/#privacy");
  await button(page,"Customer").waitFor();
  await act(link(page,"Check testnet receipts"));
  await page.waitForURL(origin+"/demo#receipts");
  await link(page,"Overview").click();
  await page.waitForURL(origin+"/");
  await ready(page);
  if(mobile) {
    await button(page,"Open navigation menu").tap();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
  }
  await act(button(page,"Log in"));
  const choices=page.getByRole("dialog",{name:"Log in as"});
  await choices.waitFor();
  assert.equal(await choices.getByText(/No browser wallet/).count(),0);
  assert.equal(await button(choices,"Browser wallet").count(),0);
  await act(choices.getByRole("link",{name:/^Researcher/}));
  await page.waitForURL(origin+"/login/researcher");
  await page.getByRole("main").getByText(/No browser wallet/).waitFor();
  assert.equal(await page.getByRole("dialog").count(),0);
});

test("keyboard focus, anchor navigation, program catalog and BscScan destinations",async t=>{
  const page=await open(t);
  await page.context().route(explorer+"/**",route=>route.fulfill({contentType:"text/plain",body:"BscScan destination"}));
  await page.goto(origin);
  await ready(page);
  await page.keyboard.press("Tab");
  assert.ok(await link(page,"Skip to content").evaluate(el=>el.matches(":focus-visible")));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  const firstAction=page.locator("main a[href]:visible, main button:enabled:visible").first();
  assert.ok(await firstAction.evaluate(el=>el.matches(":focus-visible")));
  const payout=examples[0].receipts[2].hash;
  await follow(page,link(page,short(payout)+" · Open Relay payout on BscScan"),explorer+"/tx/"+payout);
  const nav=page.getByRole("navigation",{name:"Main"});
  await button(nav,"Resources").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert.ok(await link(nav,"Guided demo").evaluate(el=>el.matches(":focus-visible")));
  await page.keyboard.press("Enter");
  await page.waitForURL(origin+"/demo");
  await button(page,stages[0]).focus();
  await page.keyboard.press("Enter");
  await page.locator("main h2:focus").waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.getByText("Eligible",{exact:true}).waitFor();
  await link(page,"Skip to receipts").click();
  await page.waitForURL(origin+"/demo#receipts");
  for(const group of examples) {
    await follow(page,link(page,short(group.address)+" · Open "+group.title+" escrow on BscScan"),explorer+"/address/"+group.address);
    for(const proof of group.receipts) {
      const list=page.getByRole("list",{name:group.title+" BscScan transactions"});
      await follow(page,list.getByRole("link",{name:new RegExp("^"+proof.label)}),explorer+"/tx/"+proof.hash);
    }
  }
  await page.route(origin+"/api/programs",r=>r.fulfill({json:[]}));
  for(const path of ["/demo","/"]) {
    await page.goto(origin+path);
    await ready(page);
    await link(page,path==="/" ? "Explore bounties" : "Browse programs").click();
    await page.waitForURL(origin+"/programs");
    await page.getByText("No matching programs",{exact:true}).waitFor();
  }
});

test("live check is optional and can recover from missing and conflicting receipts", async t=>{
  const page=await open(t,320,true);
  let replies=0;
  const values=receipts.map((r,i)=>({hash:r.hash,state:"verified",block:String(i+110)}));
  await page.route(endpoint,async route=>{
    replies++;
    const result=structuredClone(values);
    if(replies===1) result.pop();
    if(replies===2) {result[0].state="unavailable";result[3].state="mismatch";}
    if(replies===3) result[1].state="unavailable";
    return route.fulfill({json:result});
  });
  await page.goto(origin+"/demo#receipts");
  await ready(page);
  assert.equal(replies,0);
  await button(page,"Verify receipts").tap();
  await page.getByText(/Could not verify the receipts/).waitFor();
  for (const text of [/5 of 7 receipts verified/,/6 of 7 receipts verified/,/7 of 7 receipts verified/]) {
    await button(page,"Retry verification").tap();
    await page.getByText(text).waitFor();
    await layout(page);
  }
  await accessible(page);
  await button(page,"Verify again").tap();
  await page.getByText(/7 of 7 receipts verified/).waitFor();
  assert.equal(replies,5);
});

test("live public BSC receipt check from a fresh browser", {skip:!live}, async t=>{
  const page=await open(t);
  await page.goto(origin+"/demo");
  await ready(page);
  await button(page,"Verify receipts").click();
  await page.getByText("7 of 7 receipts verified.",{exact:true}).waitFor({timeout:70000});
  await accessible(page);
  await layout(page);
  await screenshot(page,"live-verified");
});
