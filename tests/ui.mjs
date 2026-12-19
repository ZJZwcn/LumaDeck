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
  await snap("overview");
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
  await click("go:2");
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
  await select("theme", "light");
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
    info.devices = [
      { id: 224540480, api: 5, name: "" },
      { id: 410781009, api: 4, name: "AW-ELC" },
    ];
    cfg = defaults();
    mappingOpen = false;
    go(1);
  });
  assert.equal(await p.evaluate(() => light()), null);
  await p.locator("#mapEditor summary").click();
  await click("makeMap");
  await click("insertKey");
  assert.equal(await p.evaluate(() => light().custom.device), 224540480);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: pages, viewport, lighting, fan curves, alarms, profiles, no write on save/cancel/conflict, no device fallback",
  );
} finally {
  await browser.close();
}
