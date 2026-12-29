// Run from the repository root after installing the Playwright browsers.
import assert from "node:assert/strict";
import { chromium, webkit } from "@playwright/test";

const url = new URL("./index.html", import.meta.url).href;
const widths = [1200, 1440, 900, 390, 320, 759, 760, 761, 1099, 1100, 1101];
const engines = [chromium, webkit];

async function startSampling(page, selectors) {
  await page.evaluate((targets) => {
    const measure = () =>
      targets.flatMap((selector) => {
        const node = document.querySelector(selector);
        if (!node) throw new Error("Missing layout anchor " + selector);
        const { x, width } = node.getBoundingClientRect();
        return selector === "#b6"
          ? [x, width, node.getBoundingClientRect().top]
          : [x, width];
      });
    const origin = measure();
    let frames = 0,
      peak = 0,
      run = true;
    const sample = () => {
      const delta = Math.max(
        ...measure().map((x, i) => Math.abs(x - origin[i])),
      );
      peak = Math.max(peak, delta);
      return delta;
    };
    function tick() {
      if (!run) return;
      sample();
      frames++;
      requestAnimationFrame(tick);
    }
    window.endSample = () => {
      run = false;
      document.removeEventListener("pointerdown", sample, true);
      const final = sample();
      return { frames, peak, final };
    };
    document.addEventListener("pointerdown", sample, true);
    tick();
  }, selectors);
}
async function finish(page, name) {
  await page.waitForTimeout(220);
  const result = await page.evaluate(() => window.endSample());
  assert(
    result.frames > 2 && result.peak <= 1,
    name + " " + JSON.stringify(result),
  );
  return result.peak;
}
async function check(page, width, classic) {
  await page.setViewportSize({
    width,
    height:
      width === 900 ? 1024 : width === 1440 ? 900 : width === 1200 ? 790 : 844,
  });
  await page.goto(url);
  assert(
    await page.evaluate(async () => {
      const image = new Image();
      image.src = document.querySelector('link[rel="icon"]').href;
      await image.decode();
      return image.naturalWidth > 0;
    }),
  );
  const click = (selector) => page.locator(selector).first().click();
  const command = (name) => click('[data-do="' + name + '"]');
  const shell = [
    "header",
    "[data-do=theme]",
    "main",
    "main > *",
    ...(width > 760 ? ["aside section"] : []),
  ];
  const peaks = [];
  await startSampling(page, shell);
  await click('main [href="#a12"]');
  await page.waitForSelector("article");
  assert(
    await page.evaluate(() => viewport.scrollHeight > viewport.clientHeight),
  );
  await page.evaluate(() => viewport.scrollTo(0, 460));
  const track = () =>
    page.evaluate(() => viewport.offsetWidth - viewport.clientWidth);
  const headerGap = () =>
    page.evaluate(
      () =>
        innerWidth -
        document.querySelector("header").getBoundingClientRect().right,
    );
  assert.equal(await headerGap(), 0);
  if (classic) assert.equal(await track(), 16, "Classic scrollbar control");
  const openSide = async () => {
    if (width <= 760) await command("toggle");
  };
  await openSide();
  await command("expand5");
  await click('aside [href="#a10"]');
  await openSide();
  await click('aside [href="#a12"]');
  await openSide();
  await click('aside [href="#Favorites"]');
  assert(
    await page.evaluate(() => viewport.scrollHeight <= viewport.clientHeight),
    "Expected short list",
  );
  await openSide();
  assert.equal(await headerGap(), 0);
  assert.equal(await track(), 0, "Short page should not reserve a track");
  await click(".brand");
  await click('main [href="#a12"]');
  peaks.push(await finish(page, "routes"));
  await page.evaluate(() => viewport.scrollTo(0, 460));
  await startSampling(page, [...shell, "article", "#b6"]);
  const y = await page
    .locator("#b6")
    .evaluate((el) => el.getBoundingClientRect().top);
  await page.evaluate(() => {
    const text = document.querySelector("#b6").firstChild;
    const range = document.createRange();
    range.setStart(text, 1);
    range.setEnd(text, 9);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  });
  await click("#selectionAction");
  assert.equal(await page.locator("select").count(), 0);
  await click("#compose [role=combobox]");
  assert.deepEqual(
    await page.locator("#compose [role=option] span span").allTextContents(),
    [
      "Personal Note",
      "Question",
      "Correction",
      "Improvement",
      "Discussion",
      "Bookmark",
    ],
  );
  assert(await page.isDisabled("#compose [type=submit]"));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(
    await page.locator("#compose [role=combobox]").evaluate((el) => el.value),
    "Question",
  );
  await page.fill("#compose textarea", "A fictional observation");
  await click("#compose [type=submit]");
  await page.waitForSelector("#annotation");
  assert.equal(
    await page.textContent("#annotation p"),
    "A fictional observation",
  );
  await page.keyboard.press("Escape");
  await command("theme");
  await command("star");
  const articleUrl = page.url();
  await click("#b6 .pin");
  await page.waitForSelector("#annotation");
  await page.keyboard.press("Escape");
  await page.waitForSelector("#annotation", { state: "hidden" });
  assert.equal(page.url(), articleUrl);
  assert(
    await page
      .locator("#b6 .pin")
      .evaluate((node) => node === document.activeElement),
  );

  await page.keyboard.press("Control+k");
  await page.waitForSelector("dialog section");
  assert.equal(await page.locator("select").count(), 0);
  assert.equal(await page.getByRole("combobox").count(), 4);
  const geometry = () =>
    page
      .locator(".filters,.resultScroll")
      .evaluateAll((nodes) =>
        nodes.map((el) => el.getBoundingClientRect().top),
      );
  const before = await geometry();
  await page.getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: "Literature" }).click();
  assert.deepEqual(await geometry(), before);
  assert.equal(await page.locator("dialog a").count(), 3);
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.keyboard.press("Escape");
  assert(await page.locator("dialog").isVisible());
  await command("clear");
  assert.equal(await page.locator("dialog a").count(), 13);
  await startResults(page);
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog", { state: "hidden" });
  peaks.push(await finish(page, "controls"));
  assert(
    Math.abs(
      (await page
        .locator("#b6")
        .evaluate((el) => el.getBoundingClientRect().top)) - y,
    ) <= 1,
  );
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        viewport.scrollWidth <= viewport.clientWidth,
    ),
  );
  return Math.max(...peaks);
}

async function startResults(page) {
  const resultWidth = () =>
    page.locator("dialog section").evaluate((el) => el.clientWidth);
  const width = await resultWidth();
  await page.fill("input[type=search]", "zz-no-match");
  assert.equal(await resultWidth(), width);
  await page.fill("input[type=search]", "");
  assert.equal(await resultWidth(), width);
}

for (const engine of engines) {
  const browser = await engine.launch(
    engine === chromium
      ? {
          channel: process.env.CHROME_CHANNEL,
          ignoreDefaultArgs: ["--hide-scrollbars"],
        }
      : {},
  );
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => {
      throw error;
    });
    console.log(engine.name(), "default peak", await check(page, 1200, false));
    // WebKit chooses the scrollbar style when the scrolling element first lays out.
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (!document.head) return;
        observer.disconnect();
        const style = document.createElement("style");
        style.textContent =
          "::-webkit-scrollbar{width:16px;height:16px}::-webkit-scrollbar-thumb{background:#888}";
        document.head.append(style);
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    for (const width of widths) {
      const peak = await check(page, width, true);
      console.log(engine.name(), width, "classic peak", peak);
    }
  } finally {
    await browser.close();
  }
}
