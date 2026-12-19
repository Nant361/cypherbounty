import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launch, link, button } from "./browser.mjs";
import { accessible, layout, ready, screenshot } from "./checks.mjs";
import { explorer } from "../../apps/web/src/lib/program.ts";

test("a real unavailable registry leaves the three example programs readable", {timeout:60000}, async ()=>{
  const base = "http://127.0.0.1:3102";
  const server = spawn(process.execPath,["node_modules/next/dist/bin/next","start","apps/web","-H","127.0.0.1","-p","3102"],
    {env:{...process.env,CIPHERBOUNTY_ORIGIN:base,CIPHERBOUNTY_DATABASE_URL:"postgresql://127.0.0.1:1/no_database",
      NEXT_TELEMETRY_DISABLED:"1"},stdio:"ignore"});
  let browser;
  try {
    for (let i=0; i<70; ++i) {
      assert.equal(server.exitCode,null);
      if (await fetch(base+"/demo").then(r=>r.ok).catch(()=>false)) break;
      await delay(150);
    }
    assert.equal((await fetch(base+"/api/programs")).status,503);
    browser = await launch();
    const context = await browser.newContext({viewport:{width:1280,height:900},reducedMotion:"reduce"});
    await context.route(explorer+"/**",route=>route.fulfill({contentType:"text/plain",body:"Explorer destination"}));
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const unexpected = [];
    page.on("pageerror",err=>unexpected.push(err.name));
    page.on("request",r=>{
      if (r.method()!=="GET" || (r.url().includes("/api/") && r.url()!==base+"/api/programs")) unexpected.push(r.method());
    });
    await page.goto(base+"/demo");
    await ready(page);
    await link(page,"Browse programs").click();
    await page.getByText("Read-only examples").waitFor();
    const nav = page.getByRole("navigation",{name:"Main"});
    await button(nav,"Projects").click();
    await link(nav,"Workspace").waitFor();
    assert.equal(await link(page,"Create program").count(),0);
    await page.keyboard.press("Escape");
    await layout(page);
    await accessible(page);
    for (const name of ["Sandbox","Lab","Relay"]) {
      const row = page.getByRole("button",{name:new RegExp("CipherBounty "+name)});
      await row.click();
      assert.equal(await row.getAttribute("aria-expanded"),"true");
      for (const [kind,path] of [["Contract","address"],["Payout","tx"]]) {
        const destination = link(page,kind+" on BscScan");
        const href = await destination.getAttribute("href");
        assert.ok(href.startsWith(explorer+"/"+path+"/0x"));
        const popup = context.waitForEvent("page");
        await destination.click();
        const tab = await popup;
        await tab.waitForURL(href,{waitUntil:"commit",timeout:8000});
        await tab.close();
      }
      await row.click();
    }
    await button(page,"Dark mode").click();
    await page.setViewportSize({width:320,height:820});
    const filter = page.getByRole("searchbox");
    await filter.fill("no results");
    await button(page,"Clear filters").click();
    await filter.fill("Session recovery");
    assert.equal(await page.locator(".catalog li").count(),1);
    await page.getByRole("button",{name:/CipherBounty Relay/}).click();
    await layout(page);
    await accessible(page);
    await screenshot(page,"examples-320");
    await link(page,"Guided demo").click();
    await page.waitForURL(base+"/demo");
    await link(page,"Browse programs").click();
    await button(page,"Retry registry").waitFor();
    await page.route(base+"/api/programs",route=>route.fulfill({json:[]}));
    await button(page,"Retry registry").click();
    await link(page,"Create program").waitFor();
    assert.equal(await page.getByText("Read-only examples").count(),0);
    await button(page,"Open navigation menu").click();
    const mobile = page.getByRole("navigation",{name:"Mobile"});
    await button(mobile,"Projects").click();
    assert.equal(await link(mobile,"Create program").getAttribute("href"),"/programs/new");
    assert.deepEqual(unexpected,[]);
  } finally {
    await browser?.close();
    if (server.exitCode===null && server.kill()) await once(server,"exit");
  }
});
