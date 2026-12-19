import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
const root = path.resolve("target/ui-test");
fs.mkdirSync(root, { recursive: true });
execFileSync(path.resolve("target/release/lumadeck.exe"), ["--fixture"], {
  cwd: root,
});
const layouts = JSON.parse(fs.readFileSync(path.join(root, "layouts.json")));
const id = layouts.find((l) => l.model.includes("G16 7630")).device;
const info = {
  model: "Dell G16 7630",
  dellG: true,
  cpu: "Intel® Core™ i9-13900HX",
  devices: [{ id, name: "DELL Technologies Keyboard", api: 5 }],
  admin: true,
  firmware: true,
  fans: 2,
  sensors: [
    { id: "temp:257", name: "处理器温度" },
    { id: "temp:258", name: "显卡温度" },
  ],
  modes: [0, 160, 161, 162],
  gmode: true,
  tccMax: 100,
  offset: 15,
  maxrpm: [5200, 5000],
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({
    viewport: { width: 1190, height: 790 },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(3300);
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log("JS error", e.message);
  });
  p.on("console", (e) => {
    if (e.type() === "error") console.log(e.text().slice(0, 200));
  });
  await p.addInitScript(() => {
    window.cmds = [];
    window.ipc = {
      postMessage: (s) => {
        const m = JSON.parse(s);
        window.cmds.push(m);
        if (m.op === "save")
          window.receive({ type: "saved", config: m.config });
      },
    };
  });
  await p.goto(pathToFileURL(path.resolve("ui/index.html")).href);
  await p.evaluate(
    ({ info, layouts }) => {
      window.receive({ type: "init", info, layouts });
      window.receive({ type: "state", paused: false });
      for (let i = 0; i < 60; i++)
        window.receive({
          type: "sample",
          data: {
            values: {
              cpu: Math.round(
                27 + 10 * Math.sin(i * 0.3) + 7 * Math.sin(i * 1.5),
              ),
              gpu: Math.round(
                15 + 12 * Math.sin(i * 0.5) + 5 * Math.cos(i * 1.2),
              ),
              ram: Math.round(43 + 4 * Math.cos(i * 0.25)),
              disk: Math.round(8 + 7 * Math.sin(i * 0.9) + 28 * (i % 15 === 0)),
              battery: 87,
              "temp:257": 58,
              "temp:258": 49,
              "rpm:0": 2380,
              "rpm:1": 2160,
              "percent:0": 46,
              "percent:1": 41,
              "boost:0": 20,
              "boost:1": 10,
            },
            conflicts: [],
            rgbConflicts: [],
            ac: true,
            ramTotal: 32,
            cpuBoost: 23,
            tcc: 98,
            xmp: 0,
            power: 161,
          },
          range: {
            "temp:257": [45, 68],
            "temp:258": [40, 55],
            cpu: [10, 44],
            gpu: [3, 33],
            ram: [39, 47],
            disk: [1, 41],
          },
        });
    },
    { info, layouts },
  );
  const click = async (a) => p.locator(`[data-act="${a}"]`).first().click();
  const select = (k, v) =>
    p.locator(`[data-val="${k}"]`).first().selectOption(v);
  const snap = async (name) => {
    await p.evaluate(() => {
      document.querySelector("main").scrollTop = 0;
      document.querySelector("#toast").className = "";
    });
    if (process.env.LUMA_DOCS)
      await p.screenshot({ path: "docs/" + name + ".png" });
  };
  await p.evaluate(() => {
    cfg.mode_names[161] = "均衡";
    render();
  });
  assert.deepEqual(
    await p.evaluate(() =>
      window.cmds.map((m) => m.op).filter((op) => op !== "material"),
    ),
    ["ready"],
  );
  const permission = p.locator("#status [data-act=switchPermission]");
  assert.equal(await permission.innerText(), "切换为普通权限");
  await permission.click();
  await click("cancel");
  assert.equal(
    await p.evaluate(() =>
      window.cmds.some((m) => m.op === "switchPermission"),
    ),
    false,
  );
  await permission.click();
  await click("confirm");
  assert.equal(
    await p.evaluate(
      () => window.cmds.filter((m) => m.op === "switchPermission").length,
    ),
    1,
  );
  await p.evaluate(() => {
    window.receive({ type: "state", manual: true, power: true, paused: false });
  });
  assert.equal(await permission.count(), 0);
  await p.evaluate(() => {
    window.receive({
      type: "state",
      manual: false,
      power: false,
      paused: false,
    });
  });
  await snap("overview");
  if (process.env.LUMA_VISUAL)
    await p.screenshot({
      path: path.join(process.env.LUMA_VISUAL, "overview.png"),
    });
  for (const width of [1190, 850, 1440]) {
    await p.setViewportSize({ width, height: 790 });
    for (let i = 0; i < 7; i++) {
      await click("go:" + i);
      const overflow = await p.evaluate(() => {
        const root = document.querySelector("main");
        return root.scrollWidth - root.clientWidth;
      });
      assert.ok(overflow <= 2, `page ${i} overflow: ${overflow} at ${width}`);
    }
  }
  await p.setViewportSize({ width: 1190, height: 790 });
  await click("go:1");
  await click("addZone");
  for (const k of ["W", "A", "S", "D"])
    await p.locator(`button[title^="${k} · "]`).first().click();
  await click("color:#ff85ad");
  assert.equal(await p.evaluate(() => group().ids.length), 4);
  await snap("lighting");
  await click("save");
  assert.equal(
    await p.evaluate(() =>
      window.cmds.some((c) => ["lights", "fan", "apply"].includes(c.op)),
    ),
    false,
  );
  await p.locator("#mapEditor summary").click();
  await click("makeMap");
  await p.locator("[data-val=ledName]").fill("W");
  await click("insertKey");
  assert.equal(await p.evaluate(() => light().custom.keys[0].vk), 87);
  await click("testLamp:0");
  await click("cancel");
  assert.equal(
    await p.evaluate(() => window.cmds.some((c) => c.op === "testLamp")),
    false,
  );
  await click("save");
  await p.evaluate(() => {
    cfg = defaults();
    zone = 0;
    render();
  });
  const beforeCooling = await p.evaluate(() => ({
    state,
    live,
    cfg,
    log: window.cmds,
  }));
  await p.evaluate(() => {
    profile().power = 0;
    profile().curves = [];
    live.power = 0;
    live.cpuBoost = 0;
    window.cmds = [];
    window.receive({ type: "state", light: true, manual: false, power: false });
  });
  await click("go:0");
  assert.match(await p.locator("#powerbrief").innerText(), /澄控未调速/);
  assert.match(await p.locator("#status").innerText(), /仅控制灯光/);
  await click("apply");
  assert.match(await p.locator("dialog").innerText(), /没有风扇曲线/);
  await click("confirm");
  const applyFan = p.locator('[data-act="fan"]');
  assert.ok(await applyFan.isDisabled());
  assert.match(await p.locator("#boostSummary").innerText(), /睿频已关闭/);
  await click("preset:strong");
  const generated = await p.evaluate(() => structuredClone(profile().curves));
  assert.equal(generated.length, 4);
  assert.deepEqual(
    generated.map((c) => c.fan),
    [0, 0, 1, 1],
  );
  assert.ok(await applyFan.isEnabled());
  await p.evaluate(() => {
    live.conflicts = ["alienfan-gui.exe"];
    update();
  });
  assert.match(await p.locator("#gHint").innerText(), /alienfan-gui/);
  assert.ok(await applyFan.isDisabled());
  await p.evaluate(() => {
    live.conflicts = [];
    update();
  });
  await click("clearFan");
  assert.ok(await applyFan.isDisabled());
  await click("preset:fill");
  assert.deepEqual(
    await p.evaluate(() => profile().curves.filter((c) => c.fan === 1)),
    generated.filter((c) => c.fan === 1),
  );
  await click("preset:normal");
  await click("cancel");
  await click("fan");
  assert.match(await p.locator("dialog").innerText(), /接管 2 只风扇/);
  await click("cancel");
  assert.equal(
    await p.evaluate(
      () =>
        window.cmds.filter((m) =>
          ["save", "fan", "apply", "boost"].includes(m.op),
        ).length,
    ),
    0,
  );
  await click("fan");
  await click("confirm");
  assert.deepEqual(
    await p.evaluate(() =>
      window.cmds.filter((m) => m.op !== "material").map((m) => m.op),
    ),
    ["save", "fan"],
  );
  await p.evaluate(() => {
    window.receive({
      type: "state",
      power: true,
      manual: true,
      requested: 0,
      light: true,
      baseline: [2100, 2000],
      targets: [37, 72],
    });
    window.receive({
      type: "sample",
      data: {
        ...live,
        values: {
          ...live.values,
          "boost:0": 37,
          "boost:1": 72,
          "rpm:0": 2840,
          "rpm:1": 3950,
          "percent:0": 55,
          "percent:1": 79,
        },
        targets: [37, 72],
      },
    });
    document.querySelector("#toast").className = "";
  });
  assert.match(await p.locator("#modeNow").innerText(), /曲线调速中/);
  assert.match(
    await p.locator("#fanbrief").innerText(),
    /目标 72% · 实际增压 72%/,
  );
  assert.match(await p.locator("#fanbrief").innerText(), /较应用前 \+1950/);
  for (const w of [850, 1190, 1440]) {
    await p.setViewportSize({ width: w, height: w === 850 ? 600 : 790 });
    await p.locator("main").evaluate((el) => (el.scrollTop = 0));
    assert.ok(
      await p.evaluate(
        () =>
          document.querySelector("main").scrollWidth <=
          document.querySelector("main").clientWidth + 2,
      ),
      `fan page width ${w}`,
    );
    await p.screenshot({ path: path.join(root, `cooling-${w}.png`) });
  }
  await p.setViewportSize({ width: 1190, height: 790 });
  await click("restoreFans");
  assert.equal(await p.evaluate(() => window.cmds.at(-1).op), "restoreFans");
  await p.evaluate(({ state: st, live: sample, cfg: original, log }) => {
    cfg = original;
    live = sample;
    state = st;
    window.cmds = log;
    fan = 0;
    temperature = info.sensors[0].id;
    point = 1;
    render();
  }, beforeCooling);
  console.log(
    "PASS: empty manual, both fans, conflict, cancellation, boost feedback, rollback, 3 widths",
  );
  await p.locator("[data-val=useCurve]").click();
  await click("newpoint");
  assert.equal(await p.evaluate(() => curve().length), 7);
  await select("fan", "1");
  await select("temp", "temp:258");
  await p.locator("[data-val=useCurve]").click();
  assert.equal(await p.evaluate(() => profile().curves.length), 2);
  await snap("cooling");
  await click("go:3");
  await click("metric:temp:257");
  await click("toggleHide");
  assert.equal(await p.evaluate(() => pref(sensor).hidden), true);
  await click("toggleHide");
  await snap("monitor");
  await click("go:4");
  await click("copy");
  assert.equal(await p.evaluate(() => cfg.profiles.length), 4);
  await click("apply");
  await click("cancel");
  assert.equal(
    await p.evaluate(() => window.cmds.some((c) => c.op === "apply")),
    false,
  );
  await click("go:5");
  assert.ok((await p.locator(".lg-switch").count()) >= 8);
  assert.ok((await p.locator(".lg-glass.glass-pane").count()) >= 6);
  assert.ok((await p.locator(".lg-slider").count()) === 1);
  const glass = p.locator("#glassBlur");
  assert.equal(await glass.inputValue(), "40");
  const background = () =>
    p.evaluate(
      () => window.cmds.filter((c) => c.op === "material").at(-1).blur,
    );
  const glassLevel = await background();
  const desktopLens = p.locator("[data-val=widget_refraction]");
  assert.equal(await desktopLens.getAttribute("aria-checked"), "false");
  await desktopLens.click();
  const widgetStyle = (key) =>
    p.locator(`[data-val=widget_style][value=${key}]`);
  assert.ok(await widgetStyle("glass").isChecked());
  await widgetStyle("island").click();
  assert.equal(await desktopLens.count(), 0);
  await p
    .locator(".widget-choices")
    .screenshot({ path: path.join(root, "choices.png") });
  await click("save");
  const islandConfig = await p.evaluate(
    () => window.cmds.filter((c) => c.op === "save").at(-1).config,
  );
  assert.equal(islandConfig.widget_style, "island");
  assert.equal(islandConfig.widget_refraction, true);
  await p.evaluate(
    (config) => window.receive({ type: "init", info, layouts, config }),
    islandConfig,
  );
  assert.ok(await widgetStyle("island").isChecked());
  await click("minimize");
  assert.equal(await p.evaluate(() => window.cmds.at(-1).style), "island");
  await p.mouse.move(0, 0);
  await p.setViewportSize({ width: 228, height: 48 });
  await p.evaluate(() =>
    receive({ type: "widgetState", mini: true, island: true, pinned: false }),
  );
  assert.equal(
    await p.evaluate(
      () => window.cmds.filter((m) => m.op === "material").at(-1).refraction,
    ),
    false,
  );
  await p.mouse.move(110, 21);
  await p.waitForFunction(() =>
    window.cmds.some((m) => m.action === "peek" && m.open),
  );
  await p.setViewportSize({ width: 338, height: 178 });
  await p.evaluate(() => receive({ type: "islandState", open: true }));
  assert.match(await p.locator("#widget").innerText(), /RPM/);
  await p.mouse.move(0, 0);
  await p.waitForFunction(() =>
    window.cmds.some((m) => m.action === "peek" && !m.open),
  );
  await p.setViewportSize({ width: 228, height: 48 });
  await p.evaluate(() => receive({ type: "islandState", open: false }));
  await p.locator("#widget").press("Enter");
  assert.ok(await p.evaluate(() => window.cmds.at(-1).open));
  await p.locator("#widget").press("Escape");
  assert.equal(await p.evaluate(() => window.cmds.at(-1).open), false);
  await p.locator(".island-summary").dblclick();
  assert.equal(await p.evaluate(() => window.cmds.at(-1).action), "expand");
  await p.setViewportSize({ width: 1190, height: 790 });
  await p.evaluate(() => receive({ type: "widgetState", mini: false }));
  await widgetStyle("glass").click();
  assert.ok(await widgetStyle("glass").isChecked());
  await p.waitForFunction(
    () => !document.querySelector("#toast").classList.contains("on"),
  );
  await p
    .locator(".widget-choices")
    .screenshot({ path: path.join(root, "choices-glass.png") });
  console.log(
    "PASS: glass/island selection, reload, privacy, pointer and keyboard, return",
  );
  await p.locator("#glassBlur").scrollIntoViewIfNeeded();
  assert.equal(await desktopLens.getAttribute("aria-checked"), "true");
  const track = await p.locator(".lg-slider").boundingBox();
  await p.mouse.move(track.x + 0.4 * track.width, track.y + track.height / 2);
  await p.mouse.down();
  await p.mouse.move(track.x + 0.75 * track.width, track.y + track.height / 2, {
    steps: 12,
  });
  await p.mouse.up();
  const dragged = Number(await glass.inputValue());
  assert.ok(dragged >= 70 && dragged <= 80, `drag stopped at ${dragged}`);
  assert.equal(await background(), dragged);
  assert.equal(await p.locator("#blurValue").innerText(), `${dragged}%`);
  for (const level of [0, 40, 100]) {
    await glass.press("Home");
    if (level === 40) for (let i = 0; i < 4; i++) await glass.press("PageUp");
    if (level === 100) await glass.press("End");
    assert.equal(await p.locator("#blurValue").innerText(), level + "%");
    assert.equal(
      await p.evaluate(
        () => getComputedStyle(document.querySelector("main")).filter,
      ),
      "none",
    );
    assert.equal(await background(), level);
    assert.equal(
      await p.evaluate(
        () => window.cmds.filter((c) => c.op === "material").at(-1).enabled,
      ),
      true,
    );
    await p.evaluate(
      (blur) => window.receive({ type: "material", kind: "live", blur }),
      level,
    );
    assert.ok(
      await p.evaluate(() =>
        getComputedStyle(document.body).backgroundColor.startsWith("rgba"),
      ),
    );
    if (process.env.LUMA_VISUAL)
      await p.screenshot({
        path: path.join(process.env.LUMA_VISUAL, "glass-" + level + ".png"),
      });
  }
  await click("save");
  const stored = await p.evaluate(
    () => window.cmds.filter((c) => c.op === "save").at(-1).config,
  );
  assert.equal(stored.glass_blur, 100);
  assert.equal(stored.widget_refraction, true);
  await p.evaluate(
    (config) => window.receive({ type: "init", info, layouts, config }),
    stored,
  );
  assert.equal(await glass.inputValue(), "100");
  await click("resetBlur");
  assert.equal(await background(), glassLevel);
  await p.locator("[data-val=solid]").click();
  assert.ok(await glass.isDisabled());
  assert.equal(await p.locator(".glass-layer:visible").count(), 0);
  assert.equal(
    await p.locator("[data-val=solid]").getAttribute("aria-checked"),
    "true",
  );
  assert.equal(await p.locator("#ambient").isVisible(), false);
  await p.locator("[data-val=solid]").click();
  assert.ok(await glass.isEnabled());
  assert.equal(await glass.inputValue(), "40");
  assert.equal(
    await p.locator("[data-val=solid]").getAttribute("aria-checked"),
    "false",
  );
  await p.locator("[data-val=startup]").click();
  assert.equal(
    await p.evaluate(
      () => window.cmds.filter((m) => m.op === "startup").length,
    ),
    1,
  );
  await p.evaluate(() => window.receive({ type: "startup", value: true }));
  assert.equal(
    await p.locator("[data-val=startup]").getAttribute("aria-checked"),
    "true",
  );
  await p.locator("#top h1").dblclick();
  assert.equal(await p.evaluate(() => window.cmds.at(-1).action), "maximize");
  await p.evaluate(() =>
    window.receive({ type: "windowState", maximized: true }),
  );
  assert.equal(
    await p.locator("[data-act=maximize]").getAttribute("aria-label"),
    "还原窗口",
  );
  await click("maximize");
  await p.evaluate(() =>
    window.receive({ type: "windowState", maximized: false }),
  );
  await click("minimize");
  assert.equal(await p.evaluate(() => window.cmds.at(-1).action), "widget");
  const remembered = await p.evaluate(() => ({
    page,
    dirty,
    active: cfg.active,
  }));
  await p.evaluate(() => {
    receive({ type: "widgetMotion", mini: true });
    receive({ type: "widgetState", mini: true, pinned: false });
  });
  await p.setViewportSize({ width: 338, height: 178 });
  await p.evaluate(() =>
    receive({
      type: "sample",
      data: {
        ...live,
        values: {
          ...live.values,
          cpu: 78,
          gpu: 100,
          ram: 67,
          "rpm:0": 3680,
          "rpm:1": 4090,
        },
      },
    }),
  );
  const requestedLens = () =>
    p.evaluate(
      () => window.cmds.filter((c) => c.op === "material").at(-1).refraction,
    );
  assert.equal(await requestedLens(), true);
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await p.waitForFunction(
    () => window.cmds.filter((c) => c.op === "material").at(-1).motion === true,
  );
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.waitForFunction(
    () =>
      window.cmds.filter((c) => c.op === "material").at(-1).motion === false,
  );
  await p.evaluate(() => {
    cfg.solid = true;
    updateGlass();
  });
  assert.equal(await requestedLens(), false);
  await p.evaluate(() => {
    cfg.solid = false;
    updateGlass();
  });
  assert.equal(await requestedLens(), true);
  assert.match(await p.locator("#widget").innerText(), /78%/);
  assert.match(await p.locator("#wFans").innerText(), /3680.*4090/);
  assert.ok(
    await p
      .locator("#widget")
      .evaluate((el) => el.scrollWidth <= 339 && el.scrollHeight <= 179),
  );
  await p.waitForFunction(
    () => !document.querySelector("#toast").classList.contains("on"),
  );
  await p.screenshot({ path: path.join(root, "widget-dark.png") });
  await p.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await p.screenshot({ path: path.join(root, "widget-light.png") });
  await click("pinWidget");
  assert.equal(await p.evaluate(() => window.cmds.at(-1).action), "pin");
  await p.evaluate(() => receive({ type: "widgetPin", pinned: true }));
  await p.locator(".w-stats").dblclick();
  assert.equal(await p.evaluate(() => window.cmds.at(-1).action), "expand");
  await p.setViewportSize({ width: 1190, height: 790 });
  await p.evaluate(() => {
    receive({ type: "widgetMotion", mini: false });
    receive({ type: "widgetState", mini: false });
    applyTheme();
  });
  assert.deepEqual(
    await p.evaluate(() => ({ page, dirty, active: cfg.active })),
    remembered,
  );
  await p.evaluate(() => (cfg.mini_widget = false));
  await click("minimize");
  assert.equal(await p.evaluate(() => window.cmds.at(-1).action), "minimize");
  await p.evaluate(() => (cfg.mini_widget = true));
  console.log(
    "PASS: compact window, metrics, pin, expand, standard minimize and editor preservation",
  );
  await click("close");
  assert.equal(await p.evaluate(() => window.cmds.at(-1).op), "close");
  await p.evaluate(() => window.receive({ type: "closeRequested" }));
  await click("cancel");
  assert.equal(
    await p.evaluate(() => window.cmds.some((c) => c.op === "quit")),
    false,
  );
  console.log(
    "PASS: window controls, close guard, blur preview, reset, solid, settings reload",
  );
  await p.evaluate(() => {
    cfg = defaults();
    live.ac = true;
    live.power = 161;
    live.conflicts = [];
    render();
  });
  await click("go:4");
  assert.equal(await p.evaluate(() => trips.length), 0);
  await click("pick:2");
  assert.equal(await p.evaluate(() => profile().name), "Dell G 模式");
  await click("go:2");
  assert.equal(await p.locator("[data-val=power]").inputValue(), "171");
  await click("fan");
  assert.match(await p.locator("dialog").innerText(), /Dell G 模式/);
  await click("confirm");
  assert.equal(
    await p.evaluate(() => window.cmds.filter((m) => m.op === "fan").length),
    1,
  );
  assert.equal(
    await p.evaluate(
      () => window.cmds.filter((m) => m.op === "fan").at(-1).profile.power,
    ),
    171,
  );
  await p.evaluate(() => {
    live.ac = false;
    update();
  });
  assert.ok(await p.locator("[data-act=fan]").isDisabled());
  assert.match(await p.locator("#gHint").innerText(), /接通电源/);
  await p.evaluate(() => {
    live.ac = true;
    info.gmode = false;
    update();
  });
  assert.ok(await p.locator("[data-act=fan]").isDisabled());
  await p.evaluate(() => {
    info.admin = false;
    update();
  });
  assert.match(await p.locator("#gHint").innerText(), /管理员/);
  assert.deepEqual(
    await p.evaluate(() => {
      info.dellG = false;
      info.gmode = true;
      info.admin = true;
      const old = defaults();
      const other = old.profiles[2];
      info.dellG = true;
      if (other.light) other.light.custom = null;
      old.profiles[2] = Object.fromEntries(Object.entries(other).reverse());
      const custom = structuredClone(old);
      custom.profiles[2].power = 0;
      const edited = structuredClone(old);
      edited.profiles[2].light.brightness = 22;
      return [
        other.name,
        other.power,
        initConfig(old).profiles[2].power,
        initConfig(custom).profiles[2].power,
        initConfig(edited).profiles[2].name,
      ];
    }),
    ["游戏", null, 171, 0, "游戏"],
  );
  await click("go:0");
  await p.emulateMedia({ reducedMotion: "no-preference" });
  const flights = await p.evaluate(async () => {
    const nav = $(".nav");
    const first = go(5);
    const exit = trips.map((a) => a.effect.getKeyframes().at(-1).transform);
    const band = navMotion?.playState;
    await new Promise((resolve) => {
      const check = () =>
        page === 5 ? resolve() : requestAnimationFrame(check);
      check();
    });
    const arrival = trips.map((a) => a.effect.getKeyframes()[0].transform);
    const delays = trips.map((a) => a.effect.getTiming().delay);
    await first;
    const shifted = Math.abs(
      $("#selection").getBoundingClientRect().top -
        $(".nav.active").getBoundingClientRect().top,
    );
    await Promise.all([go(3), go(2), go(1), go(4)]);
    return {
      exit,
      arrival,
      delays,
      band,
      shifted,
      page,
      clean: !trips.length && !$("#page").inert && nav === $(".nav"),
    };
  });
  for (const positions of [flights.exit, flights.arrival]) {
    assert.ok(
      positions.some((s) => s.includes("translate3d(-")) &&
        positions.some((s) => !s.includes("translate3d(-")),
      JSON.stringify(positions),
    );
  }
  assert.ok(flights.delays[1] > flights.delays[0]);
  assert.ok(
    flights.clean &&
      flights.shifted < 1 &&
      flights.page === 4 &&
      flights.band === "running",
    JSON.stringify(flights),
  );
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.evaluate(() => {
    pick(0);
    window.cmds = [];
  });
  console.log(
    "PASS: Dell G preset and firmware guard, migration, two-way flights, reduced motion, fast navigation",
  );
  await click("go:5");
  await select("theme", "light");
  await p.evaluate(() => {
    window.receive({ type: "material", kind: "live", blur: 40 });
  });
  if (process.env.LUMA_VISUAL)
    await p.screenshot({
      path: path.join(process.env.LUMA_VISUAL, "settings-white.png"),
    });
  await click("go:0");
  await snap("light");
  await p.evaluate(() => {
    live.rgbConflicts = ["alienrgb-gui.exe"];
    live.conflicts = ["alienfan-gui.exe"];
    render();
  });
  await click("apply");
  assert.match(await p.locator("dialog").innerText(), /退出其他控制程序/);
  await click("cancel");
  await p.evaluate(() => {
    info.devices = [];
    info.firmware = false;
    info.admin = false;
    info.fans = 0;
    info.sensors = [];
    cfg = defaults();
    live = { values: { cpu: 13, ram: 39 }, ac: null, power: -1, cpuBoost: -1 };
    render();
  });
  for (let i = 0; i < 7; i++) await click("go:" + i);
  await p.evaluate(() => {
    const device = 0x187c0551;
    const keyboard = {
      kind: "single",
      device,
      zones: 1,
      layout: {
        device,
        model: "Dell G16 7630",
        name: "整键背光",
        width: 1,
        keys: [{ id: 0, name: "整键", pos: 0, vk: 0, flags: 0 }],
      },
    };
    const machine = {
      ...info,
      cpu: "i7-13650HX",
      keyboard,
      devices: [
        { id: 0x0d623740, api: 5, name: "" },
        { id: device, api: 4, name: "Alienware AW-ELC" },
      ],
    };
    window.receive({ type: "init", info: machine, layouts });
    window.cmds = [];
    go(1);
  });
  assert.equal(await permission.innerText(), "以管理员身份运行");
  assert.equal(await p.evaluate(() => light()), null);
  assert.match(await p.locator("main").innerText(), /单区 RGB/);
  assert.equal(await p.locator("[data-act=lights]").count(), 0);
  await p.locator("[data-val=wholeEnabled]").click();
  await p.locator("[data-val='z.effect']").first().click();
  assert.ok(
    await p.evaluate(
      () =>
        CSS.supports("appearance: base-select") &&
        !!document.querySelector("select:open"),
    ),
  );
  await p.screenshot({ path: path.join(root, "picker.png") });
  await p.keyboard.press("Escape");
  await select("z.effect", "breath");
  await click("color:#62b6ff");
  const g16 = await p.evaluate(() => structuredClone(light()));
  await p.evaluate(() => {
    receive({
      type: "state",
      light: true,
      runningLight: structuredClone(light()),
      frames: 1,
    });
    receive({
      type: "sample",
      data: { ...live, ac: false },
      frames: 11,
      fxPaused: true,
    });
  });
  assert.match(await p.locator("#lightFeedback").innerText(), /动画暂停.*呼吸/);
  await select("z.effect", "pulse");
  assert.match(await p.locator("#lightFeedback").innerText(), /脉冲.*尚未应用/);
  await p.evaluate(() => {
    receive({
      type: "state",
      light: true,
      runningLight: structuredClone(light()),
      frames: 1,
    });
    receive({
      type: "sample",
      data: { ...live, ac: true },
      frames: 20,
      fxPaused: false,
    });
  });
  assert.match(await p.locator("#lightFeedback").innerText(), /正在发送.*脉冲/);
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await p.evaluate(() =>
    receive({ type: "lightFrame", rgb: [12, 155, 218], frame: 21 }),
  );
  assert.equal(
    await p
      .locator(".whole-preview")
      .evaluate((el) => el.style.getPropertyValue("--backlight")),
    "rgb(12,155,218)",
  );
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.evaluate(() => {
    receive({ type: "gameNotice", text: "G 模式已开启", failed: false });
    receive({ type: "state", light: false, paused: false });
  });
  assert.match(await p.locator("#toast").innerText(), /G 模式已开启/);
  await select("z.effect", "breath");
  console.log(
    "PASS: preview versus playback, power pause, lighting mode change and notification",
  );
  assert.equal(g16.device, 0x187c0551);
  assert.equal(g16.custom.keys.length, 1);
  assert.deepEqual(g16.zones[0].ids, []);
  assert.equal(g16.zones[0].a, "#62b6ff");
  assert.equal(
    await p
      .locator(
        "#mapEditor,[data-led],[data-act=addZone],[data-val=layout],[data-act=labels],[data-val='l.hardware'],[data-val='l.indicators']",
      )
      .count(),
    0,
  );
  const choices = await p
    .locator("[data-val='z.effect'] option")
    .evaluateAll((opts) => opts.map((o) => o.value));
  for (const bad of ["key", "wave", "grid", "stars", "radial"])
    assert.ok(!choices.includes(bad));
  for (const w of [850, 1190, 1440]) {
    await p.setViewportSize({ width: w, height: w === 850 ? 600 : 790 });
    assert.ok(
      await p.evaluate(
        () =>
          document.querySelector("main").scrollWidth <=
          document.querySelector("main").clientWidth + 2,
      ),
    );
    assert.equal(await p.locator(".whole-preview").count(), 1);
    const bounds = await p.locator(".whole-preview svg").boundingBox();
    assert.ok(bounds.width > 235 && bounds.height > 72, JSON.stringify(bounds));
    const unclipped = await p.locator(".whole-preview svg").evaluate((svg) => {
      const keys = svg.getBBox();
      const box = svg.viewBox.baseVal;
      return (
        keys.x >= box.x &&
        keys.y >= box.y &&
        keys.x + keys.width <= box.x + box.width &&
        keys.y + keys.height <= box.y + box.height
      );
    });
    assert.ok(unclipped, `Keyboard preview cropped at ${w}px`);
    await p.locator("main").evaluate((el) => (el.scrollTop = 0));
    await p.screenshot({ path: path.join(root, `whole-${w}.png`) });
  }
  await p.setViewportSize({ width: 1190, height: 790 });
  await click("lights");
  assert.match(await p.locator("dialog").innerText(), /整块键盘将同步变色/);
  await click("cancel");
  assert.equal(
    await p.evaluate(() =>
      window.cmds.some((m) =>
        ["save", "apply", "lights", "testLamp"].includes(m.op),
      ),
    ),
    false,
  );
  await permission.click();
  assert.match(await p.locator("dialog").innerText(), /保存/);
  await click("confirm");
  assert.deepEqual(
    await p.evaluate(() =>
      window.cmds.map((m) => m.op).filter((op) => op !== "material"),
    ),
    ["save", "switchPermission"],
  );
  await click("go:0");
  assert.equal(await p.locator(".whole-preview").count(), 1);
  assert.equal(await p.locator("[data-led]").count(), 0);
  await click("go:5");
  assert.match(await p.locator("main").innerText(), /单区 RGB/);
  assert.doesNotMatch(await p.locator("main").innerText(), /组布局|AW-ELC/);
  await click("go:6");
  assert.doesNotMatch(await p.locator("main").innerText(), /WASD|新增灯区/);
  await click("go:1");
  await p.evaluate(() => {
    window.receive({
      type: "init",
      info: { ...info, keyboard: { kind: "unknown" } },
      layouts,
      config: cfg,
    });
  });
  assert.equal(
    await p.locator("[data-act=lights], #mapEditor, [data-led]").count(),
    0,
  );
  assert.match(await p.locator("main").innerText(), /暂停灯光/);
  await p.evaluate(() => {
    const machine = {
      ...info,
      model: "Dell G15 5530",
      keyboard: null,
      devices: [{ id: 224540480, api: 5, name: "" }],
    };
    window.receive({ type: "init", info: machine, layouts });
    mappingOpen = false;
    render();
  });
  await p.locator("#mapEditor summary").click();
  await click("makeMap");
  await click("insertKey");
  assert.equal(await p.evaluate(() => light().custom.device), 224540480);
  console.log(
    "PASS: single-zone G16, whole RGB, blocked unknown, unrelated keyboard, permission switch",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: pages, viewport, lighting, fan curves, alarms, profiles, no write on save/cancel/conflict, no device fallback",
  );
} finally {
  await browser.close();
}
