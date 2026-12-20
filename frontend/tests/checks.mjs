import assert from "node:assert/strict";
import { AxeBuilder } from "@axe-core/playwright";
import { join } from "node:path";

export async function ready(page) {
  if (/^\/login(?:\/|$)/.test(new URL(page.url()).pathname)) {
    await page.locator("main h1").waitFor();
  } else await page.locator(".wallet-btn:enabled").waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, image => image.decode()));
  });
}

export async function layout(page) {
  await ready(page);
  const units = page.locator(".currency .unit");
  if (await units.count()) {
    assert.ok(await units.evaluateAll(list => list.every(el => el.getBoundingClientRect().height < 50)), "currency wraps");
  }
  const state = await page.evaluate(() => {
    const visible = Array.from(document.querySelectorAll("body *")).filter(element => {
      if (element instanceof SVGElement || element.classList.contains("skip")) return false;
      return element.getClientRects().length && getComputedStyle(element).visibility !== "hidden";
    });
    const overflow = visible.filter(el => {
      const rect = el.getBoundingClientRect();
      return (rect.left < -1 || rect.right > window.innerWidth + 1) && !el.matches(".landscape,.landscape img");
    });
    const small = visible.filter(el => {
      if (innerWidth > 800 || !el.matches("button,a,input,textarea,select")) return false;
      const target = el.closest(".check") || el;
      const { width, height } = target.getBoundingClientRect();
      return width < 43.9 || height < 43.9;
    });
    const id = el => [el.tagName, el.className, el.getAttribute("aria-label")].filter(Boolean).join(".");
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, overflow: overflow.slice(0,8).map(id),
      small: small.map(id), h1: document.querySelectorAll("main h1").length,
      overlay: Boolean(document.querySelector("nextjs-portal")?.shadowRoot?.querySelector("[data-nextjs-dialog-overlay]")),
      lang: document.documentElement.lang, title: document.title, nonempty: document.querySelector("main")?.innerText.length > 20,
      broken: Array.from(document.images).some(i => !i.naturalWidth || !i.hasAttribute("alt")) };
  });
  assert.equal(state.h1, 1);
  assert.ok(state.nonempty, "The main content is missing");
  assert.ok(!state.overlay, "Next.js error overlay is open");
  assert.equal(state.lang, "en");
  assert.match(state.title, /CipherBounty/);
  assert.equal(state.broken, false);
  assert.equal(state.width, state.scrollWidth, "document overflow at " + state.width);
  assert.deepEqual(state.overflow, [], "out-of-bounds elements at " + state.width + " " + state.overflow);
  assert.deepEqual(state.small, [], "small targets at " + state.width + " " + state.small);
}

export async function accessible(page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const failures = results.violations.map(v => [v.id, ...v.nodes.map(node => node.target.join(" "))]);
  assert.deepEqual(failures, []);
}

export async function screenshot(page, name, { fullPage = true } = {}) {
  if (!process.env.CB_SCREENSHOTS) return;
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.screenshot({ path: join(process.env.CB_SCREENSHOTS, name + ".png"), fullPage, animations: "disabled" });
}
