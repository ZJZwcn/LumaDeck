"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)],
  esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const icon = (n) => icons[n] || "",
  btn = (act, label, ic = "", cls = "", disabled = false) =>
    `<button type="button" data-act="${act}" class="${cls}" ${disabled ? "disabled" : ""} title="${esc(label)}">${icon(ic)}${label ? `<span>${esc(label)}</span>` : ""}</button>`,
  opt = (data, v) =>
    Object.entries(data)
      .map(
        ([id, name]) =>
          `<option value="${esc(id)}" ${String(v) === id ? "selected" : ""}>${esc(name)}</option>`,
      )
      .join(""),
  sel = (id, data, v) =>
    `<select data-val="${id}" aria-label="${esc(id)}">${opt(data, v)}</select>`,
  field = (title, el) => `<label class="field">${esc(title)}${el}</label>`,
  input = (id, v, type = "text", more = "") =>
    `<input data-val="${id}" type="${type}" value="${esc(v)}" ${more}>`,
  sw = (id, v) =>
    `<input class="switch" data-val="${id}" type="checkbox" ${v ? "checked" : ""}>`,
  line = (label, el, help = "") =>
    `<label class="line"><span><strong>${esc(label)}</strong>${help ? `<span class="sub">${esc(help)}</span>` : ""}</span>${el}</label>`,
  notice = (txt, warn = false) =>
    `<div class="notice ${warn ? "" : "info"}">${icon(warn ? "warning-circle" : "info")}<span>${esc(txt)}</span></div>`,
  title = (t, side = "") =>
    `<div class="title"><h2>${esc(t)}</h2>${side}</div>`,
  slide = (id, v, max = 100) =>
    `<div class="row"><div class="grow">${input(id, v, "range", `min="0" max="${max}"`)}</div><output>${v}${max === 100 ? "%" : ""}</output></div>`;
const pages = [
  ["概览", "squares-four"],
  ["键盘与灯光", "keyboard"],
  ["散热与性能", "wind"],
  ["实时监测", "pulse"],
  ["场景方案", "stack"],
  ["偏好设置", "gear-six"],
  ["使用指南", "question"],
];
const fx = {
  static: "常亮",
  morph: "双色渐变",
  breath: "呼吸",
  pulse: "脉冲",
  spectrum: "光谱循环",
  wave: "彩虹波浪",
  grid: "斜向流光",
  radial: "涟漪",
  stars: "星光",
  key: "按键响应",
  screen: "屏幕取色",
  audio: "音乐律动",
  sensor: "随负载变色",
  alert: "超限闪烁",
  off: "熄灭",
};
const hints = {
  screen: "应用后，从主屏幕分区取色，仅在本机计算。",
  audio: "跟随默认播放设备的音量，不使用麦克风。",
  key: "应用后，仅判断映射按键是否按下，不记录输入。",
  sensor: "数值从下限升到上限时，颜色从左向右过渡。",
  alert: "达到上限后，在两种颜色之间闪烁。",
  wave: "彩虹沿键盘从左向右移动。",
  static: "使用第一种颜色。可选中部分按键单独上色。",
};
const presetColors = [
  "#49e4cf",
  "#62b6ff",
  "#9984ff",
  "#ff85ad",
  "#ffae62",
  "#eceffd",
];
const basic = {
  cpu: ["处理器负载", "cpu", "%", "#69e8db"],
  gpu: ["显卡负载", "graphics-card", "%", "#73baff"],
  ram: ["内存占用", "memory", "%", "#c2a2ff"],
  disk: ["磁盘活动", "hard-drive", "%", "#ffbf85"],
  battery: ["电池电量", "battery-full", "%", "#6cdb9e"],
};
let info,
  layouts = [],
  cfg,
  live = { values: {} },
  range = {},
  historyData = {},
  state = {},
  page = 0,
  dirty = false,
  zone = 0,
  fan = 0,
  temperature = "",
  sensor = "cpu",
  hidden = false,
  point = 1,
  toastId,
  confirmAction,
  afterSave,
  showKeys = true,
  editing = false,
  layoutPreview,
  curvesDraft = {},
  lastSample = 0,
  diagnostic = false;
const send = (op, extra = {}) =>
  window.ipc?.postMessage(JSON.stringify({ op, ...extra }));
const profile = () => cfg.profiles[cfg.active],
  light = () => profile().light,
  group = () => light().zones[zone],
  layout = () => light()?.custom || layouts[light()?.layout] || layoutPreview;
const defaultZone = () => ({
  ids: [],
  effect: "wave",
  a: "#5ff3cf",
  b: "#709bff",
  speed: 37,
  sensor: "cpu",
  low: 15,
  high: 85,
});
const newLight = (i) => newLightBase(layouts[i].device, i);
const newLightBase = (device, layout) => ({
  device,
  layout,
  brightness: 75,
  zones: [defaultZone()],
  gamma: false,
  dim: 18,
  indicators: false,
  white: [255, 255, 255],
  hardware: -1,
});
const newProfile = (name, i) => ({
  name,
  light: i >= 0 ? newLight(i) : null,
  curves: [],
  power: null,
  apps: "",
  source: "any",
  priority: false,
  foreground: true,
  shortcut: 0,
});
function defaults() {
  let i = layouts.findIndex(
    (l) =>
      info.devices.some((d) => d.id === l.device) &&
      info.model
        .toLowerCase()
        .includes(l.model.replace(/^dell[- ]/i, "").toLowerCase()),
  );
  if (i < 0) {
    const matches = layouts
      .map((l, i) => (info.devices.some((d) => d.id === l.device) ? i : -1))
      .filter((i) => i >= 0);
    if (matches.length === 1) i = matches[0];
  }
  if (single() || uncertain()) i = -1;
  const p = ["日常", "专注", info.dellG ? "Dell G 模式" : "游戏"].map(
    (name, n) => {
      const x = newProfile(name, i);
      if (x.light && n) {
        x.light.zones[0].effect = n === 1 ? "static" : "grid";
        x.light.zones[0].a = n === 1 ? "#9bdbff" : "#fa72ae";
        x.light.brightness = n === 1 ? 36 : 88;
      }
      if (info.dellG && n === 2) x.power = 171;
      x.shortcut = n;
      return x;
    },
  );
  return {
    profiles: p,
    active: 0,
    prefs: {},
    theme: "dark",
    interval: 1500,
    solid: false,
    glass_blur: DEFAULT_BLUR,
    minimize: false,
    start_hidden: false,
    disks: false,
    pause_dc: true,
    dim_dc: true,
    off_dc: false,
    pause_fx_dc: true,
    dim_idle: 0,
    hotkeys: false,
    mini_widget: true,
    widget_refraction: false,
    widget_style: "glass",
    g_key: !!info.dellG,
    mode_names: {},
    max_boost: [],
    numblink: false,
    auto_update: false,
  };
}
function pref(id) {
  return (cfg.prefs[id] ??= {
    alias: "",
    hidden: false,
    alarm: false,
    below: false,
    threshold: id.startsWith("rpm:") ? 4500 : 90,
    tray: false,
    color: "#73e7df",
    invert: false,
  });
}
function metric(id) {
  const [type, index] = id.split(":");
  const more = {
    thermal: "系统温区",
    charge: "电池充电功率",
    discharge: "电池放电功率",
    esif: "平台温度",
    watts: "平台功耗",
  };
  if (more[type]) {
    const temp = ["thermal", "esif"].includes(type);
    return [
      more[type] + " " + (+index + 1),
      temp ? "thermometer" : "lightning",
      temp ? "°C" : "W",
      "#ffbc86",
    ];
  }
  if (basic[id]) return basic[id];
  let [k, i] = id.split(":");
  if (k === "temp") {
    let s = info.sensors.find((x) => x.id === id);
    return [
      (s?.name || "温度")
        .replace(
          /CPU Internal(?: Thermistor)?|CPU Sensor|CPU thermistor/i,
          "处理器",
        )
        .replace(
          /GPU Internal(?: Thermistor)?|GPU Sensor|GPU thermistor/i,
          "显卡",
        )
        .replace(/sensor/gi, "传感器")
        .replace(/Motherboard/i, "主板"),
      "thermometer",
      "°C",
      "#ffb576",
    ];
  }
  return [
    `风扇 ${+i + 1} ${{ rpm: "转速", percent: "转速占比", boost: "增压" }[k] || ""}`,
    "fan",
    k === "rpm" ? "RPM" : ["percent", "boost"].includes(k) ? "%" : "",
    "#73e7df",
  ];
}
const sensorName = (id) => cfg.prefs[id]?.alias || metric(id)[0];
const ids = () => [
  ...Object.keys(live.values).filter((id) =>
    /^(thermal|charge|discharge|esif|watts):/.test(id),
  ),
  ...Object.keys(basic),
  ...info.sensors.map((s) => s.id),
  ...Array.from({ length: info.fans }, (_, i) => [
    `rpm:${i}`,
    `percent:${i}`,
    `boost:${i}`,
  ]).flat(),
];
const names = (arr) =>
  Object.fromEntries(arr.map((id) => [id, sensorName(id)]));
const mode = (n) =>
  n === null
    ? "保持原模式"
    : n === 0
      ? "手动曲线"
      : n === 171
        ? info.dellG
          ? "Dell G 模式"
          : "G 模式"
        : cfg.mode_names[n] ||
          `固件模式 ${info.modes.indexOf(n) + 1} · 0x${n.toString(16).toUpperCase()}`;
function modeOptions() {
  return Object.fromEntries(
    [
      ...info.modes.filter((n) => n !== 171),
      ...(info.gmode || info.dellG || profile().power === 171 ? [171] : []),
    ].map((n) => [n, mode(n)]),
  );
}
function gReason() {
  if (!info.admin) return "请点左下角或设备管理中的“以管理员身份运行”。";
  if (!info.firmware || !info.gmode) return "当前固件没有提供 G 模式。";
  if (live.ac !== true) return "请接通电源后再开启。";
  if (live.power === 171 && !state.power)
    return "已由其他方式开启，请先用原来的方式退出。";
  if (live.power !== 171 && !info.modes.includes(live.power))
    return "暂时读不到原档位，请稍后再试。";
  if (live.conflicts?.length)
    return "请先退出其他控制程序：" + live.conflicts.join("、");
  return "";
}
function initConfig(saved) {
  const fresh = defaults();
  if (!saved) return fresh;
  saved.g_key ??= !!info.dellG;
  saved.mini_widget ??= true;
  saved.widget_refraction ??= false;
  if (saved.widget_style !== "island") saved.widget_style = "glass";
  if (info.dellG && saved.profiles[2]?.name === "游戏") {
    const old = { ...fresh.profiles[2], name: "游戏", power: null };
    // Only migrate the unmodified factory preset in the editor; saving stays explicit.
    const pristine = (actual, expected) => {
      if (actual === expected) return true;
      if (
        !actual ||
        !expected ||
        typeof actual !== "object" ||
        typeof expected !== "object"
      )
        return false;
      const keys = Object.keys(expected);
      return (
        keys.length === Object.keys(actual).length &&
        keys.every((key) => pristine(actual[key], expected[key]))
      );
    };
    if (old.light) old.light.custom = null;
    const candidate = structuredClone(saved.profiles[2]);
    if (candidate.light) candidate.light.custom ??= null;
    if (pristine(candidate, old)) saved.profiles[2] = fresh.profiles[2];
  }
  return saved;
}
let keyStatus = { registered: false, enabled: false },
  lightReport = {},
  previewEpoch = 0,
  mini = false,
  morphing = false,
  savedScroll = 0;
function gKeyText() {
  if (!info.admin) return "管理员模式下可用";
  if (!info.firmware || !info.gmode) return "固件未提供 G 模式";
  if (!keyStatus.enabled) return "快捷键未启用";
  if (!keyStatus.registered) return "快捷键被占用，请退出其他控制程序后重试";
  return state.gActive
    ? "再按一次恢复原档位"
    : live.ac === false
      ? "请接通电源"
      : "按一次切换，按法取决于 Fn 锁状态";
}
function gKeyRow() {
  if (!info.dellG) return "";
  return `<div class="g-key"><kbd>Fn</kbd> + <kbd>F9</kbd><span id="gameHint" class="grow">${gKeyText()}</span>${keyStatus.enabled && !keyStatus.registered ? btn("retryGameKey", "重试", "arrows-clockwise", "mini") : ""}</div>`;
}
function lightFeedback() {
  const el = $("#lightFeedback");
  if (!el) return;
  const running = state.runningLight,
    current = running?.zones?.[0],
    draft = light()?.zones[0];
  let label =
    running && state.light ? `正在发送 · ${fx[current.effect]}` : "只在预览";
  let text = "选择效果后点“应用灯光”并确认。保存方案不会切换键盘灯效。";
  const different =
    running &&
    light() &&
    (running.brightness !== light().brightness ||
      running.gamma !== light().gamma ||
      JSON.stringify(current) !== JSON.stringify(draft));
  const dynamic = current && !["off", "static"].includes(current.effect);
  if (state.light && current) {
    if (state.off || lightReport.dark || !running.brightness) {
      label = "背光已关闭";
      text = "请检查亮度、熄灯快捷键和电池节能设置。";
    } else if (dynamic && (state.frozen || lightReport.fxPaused)) {
      label = `动画暂停 · ${fx[current.effect]}`;
      text = state.frozen
        ? "请用动画暂停快捷键继续播放。"
        : "电池供电时已暂停动画，可到偏好设置中调整。";
    } else {
      text = dynamic
        ? `澄控在后台播放，退出会停止动画。${lightReport.frames ? `已处理 ${lightReport.frames} 帧。` : ""}`
        : "灯光指令已发送。";
      if (lightReport.dimmed) text += " 当前已调暗。";
    }
    if (different) text = `${fx[draft.effect]} 的更改尚未应用。` + text;
  }
  if (draft?.effect === "morph" && draft.a === draft.b)
    text = "起始色和结束色相同，渐变看起来会像常亮。";
  el.querySelector("strong").textContent = label;
  el.querySelector("span").textContent = text;
}
let islandActive = false,
  islandOpen = false,
  islandTimer,
  islandKeyboard = false;
function peekIsland(open) {
  clearTimeout(islandTimer);
  if (!islandActive || morphing || islandOpen === open) return;
  islandOpen = open;
  const widget = $("#widget");
  if (!open && widget.contains(document.activeElement))
    widget.focus({ preventScroll: true });
  widget.classList.toggle("opening", open);
  widget.classList.remove("detailed");
  widget.setAttribute("aria-expanded", String(open));
  send("window", { action: "peek", open, animate: !reducedMotion.matches });
}
function schedulePeek(open) {
  clearTimeout(islandTimer);
  if (!islandActive || morphing || islandKeyboard || (open && windowDrag))
    return;
  islandTimer = setTimeout(() => peekIsland(open), open ? 155 : 310);
}
function widgetMount() {
  const el = $("#widget");
  if (el.childElementCount) return;
  el.addEventListener("pointerenter", () => schedulePeek(true));
  el.addEventListener("pointerleave", () => schedulePeek(false));
  el.addEventListener("pointerdown", () => {
    islandKeyboard = false;
    clearTimeout(islandTimer);
  });
  el.addEventListener("pointerup", (e) => {
    if (!islandActive || e.target.closest("button")) return;
    if (e.pointerType === "touch" && !islandOpen) peekIsland(true);
    else if (!islandOpen) schedulePeek(true);
  });
  el.addEventListener("keydown", (e) => {
    if (!islandActive) return;
    if (e.key === "Escape") {
      islandKeyboard = false;
      peekIsland(false);
      e.preventDefault();
    } else if (e.target === el && ["Enter", " ", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      islandKeyboard = true;
      peekIsland(true);
    } else if (e.key === "Tab") {
      islandKeyboard = true;
      if (!islandOpen) {
        e.preventDefault();
        peekIsland(true);
      }
    }
  });
  el.addEventListener("focusout", (e) => {
    if (islandActive && !el.contains(e.relatedTarget)) {
      islandKeyboard = false;
      if (!el.matches(":hover")) schedulePeek(false);
    }
  });
  el.addEventListener("pointermove", (event) => {
    if (
      !mini ||
      morphing ||
      reducedMotion.matches ||
      islandActive ||
      document.documentElement.dataset.material === "lens" ||
      cfg.solid ||
      reducedGlass.matches
    )
      return;
    const bounds = el.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    el.style.setProperty("--glow-x", `${Math.round(x * 100)}%`);
    el.style.setProperty("--glow-y", `${Math.round(y * 118 - 10)}%`);
    el.style.setProperty(
      "--rim-angle",
      `${Math.round(120 + x * 68 - y * 30)}deg`,
    );
  });
  el.addEventListener("pointerleave", () => {
    for (const v of ["--glow-x", "--glow-y", "--rim-angle"])
      el.style.removeProperty(v);
  });
  const pin =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3l7 7-3 1-4 5-1 4-9-9 4-1 5-4zM9 15l-6 6"/></svg>';
  el.innerHTML = `<div class="island-summary">
  ${["cpu", "gpu"].map((k, i) => `<div class="island-gauge" style="--tone:var(--w${i})"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle id="arc-${k}" cx="12" cy="12" r="9" pathLength="100"/></svg><span>${k.toUpperCase()}</span><strong id="pill-${k}">—</strong></div>`).join("")}
  <span class="island-divider" aria-hidden="true"></span></div><div class="w-top"><img alt="" draggable="false" src="../assets/mark.png"><strong>澄控</strong><span id="wStatus"></span><button class="plain frame-button" data-act="pinWidget" title="置顶挂件" aria-label="置顶挂件" aria-pressed="false">${pin}</button>${frameButton("hideWidget", "最小化到任务栏", "minus")}${frameButton("expandWidget", "展开澄控", "copy-simple")}</div><div class="w-stats">${["cpu", "gpu", "ram"].map((k, i) => `<div class="w-stat" style="--tone:var(--w${i})"><div>${icon(basic[k][1])}${["CPU", "GPU", "内存"][i]}</div><strong data-w="${k}">—</strong><svg class="trend" viewBox="0 0 90 24" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="grad-${k}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path id="fill-${k}" fill="url(#grad-${k})"/><path id="line-${k}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8"/></svg></div>`).join("")}</div><div class="w-bottom"><span id="wTemp"></span><span id="wFans"></span></div>`;
}
function widgetUpdate() {
  if (!mini || !cfg) return;
  $("#wStatus").textContent = state.paused
    ? "已暂停"
    : state.gActive || live.power === 171
      ? "G 模式"
      : "实时";
  for (const k of ["cpu", "gpu", "ram"]) {
    const v = pretty(k),
      el = $(`[data-w="${k}"]`);
    el.textContent = v === "—" ? v : `${v}%`;
    if (islandActive && k !== "ram") {
      $("#pill-" + k).textContent = el.textContent;
      $("#arc-" + k).style.strokeDashoffset =
        100 - Math.min(100, Math.max(0, Number(v) || 0));
    }
    const vs = (historyData[k] || []).slice(-30);
    const line =
      v === "—"
        ? ""
        : vs
            .map(
              (n, i) =>
                `${i ? "L" : "M"}${(1 + (88 * i) / Math.max(1, vs.length - 1)).toFixed(2)} ${(22 - Math.min(100, Math.max(0, n)) * 0.2).toFixed(1)}`,
            )
            .join(" ");
    $("#line-" + k).setAttribute("d", line);
    $("#fill-" + k).setAttribute("d", line ? line + " L89 24 L1 24Z" : "");
  }
  const temps = thermalSensors()
    .filter((s) => validTemperature(s.id))
    .slice(0, 2)
    .map((s) => pretty(s.id) + "°");
  const rpm = Array.from({ length: Math.min(2, info.fans) }, (_, i) =>
    pretty(`rpm:${i}`),
  );
  $("#wTemp").textContent = temps.length
    ? `温度 ${temps.join(" / ")}`
    : `磁盘 ${pretty("disk")}${live.values.disk != null ? "%" : ""}`;
  $("#wFans").textContent = rpm.length
    ? `风扇 ${rpm.join(" / ")} RPM`
    : live.ac === true
      ? "已接通电源"
      : live.values.battery != null
        ? `电池 ${pretty("battery")}%`
        : "只读监测";
}
function widgetState(m) {
  const el = $("#widget");
  const root = document.documentElement;
  if (m.type === "widgetMotion") {
    clearTimeout(islandTimer);
    clearTimeout(toastId);
    $("#toast").className = "";
    if (!mini) savedScroll = $("main").scrollTop;
    morphing = true;
    root.classList.add("morphing");
    root.classList.toggle("shrinking", m.mini);
    return;
  }
  if (m.type === "widgetState") {
    morphing = false;
    mini = m.mini;
    clearTimeout(islandTimer);
    islandActive = mini && (m.island ?? cfg.widget_style === "island");
    islandOpen = islandKeyboard = false;
    root.classList.toggle("island-window", islandActive);
    el.classList.remove("detailed", "opening");
    if (islandActive) {
      el.setAttribute(
        "aria-label",
        "灵动岛，悬停或按回车查看详情，双击返回澄控",
      );
      el.setAttribute("aria-expanded", "false");
    } else {
      el.setAttribute("aria-label", "实时性能挂件");
      el.removeAttribute("aria-expanded");
    }
    root.classList.remove("morphing", "shrinking");
    root.classList.toggle("mini-window", mini);
    el.hidden = !mini;
    updateGlass();
    if (mini) {
      widgetUpdate();
      el.tabIndex = islandActive ? 0 : -1;
      el.focus({ preventScroll: true });
      if (islandActive && el.matches(":hover")) schedulePeek(true);
    } else {
      root.classList.add("expanding");
      setTimeout(() => root.classList.remove("expanding"), 320);
      $("main").scrollTop = savedScroll;
      positionSelection();
      update();
      $('[data-act="minimize"]')?.focus({ preventScroll: true });
    }
    if (diagnostic)
      setTimeout(
        () =>
          send("widgetProbe", {
            mini,
            width: innerWidth,
            text: el.innerText,
            fits:
              el.scrollWidth <= innerWidth + 1 &&
              el.scrollHeight <= innerHeight + 1,
          }),
        350,
      );
  }
  const pin = $('[data-act="pinWidget"]');
  pin.setAttribute("aria-pressed", String(!!m.pinned));
  pin.title = m.pinned ? "取消置顶" : "置顶挂件";
  pin.setAttribute("aria-label", pin.title);
}
function pretty(id) {
  const n = live.values[id];
  return n == null ? "—" : Math.round(n);
}
function toast(t, bad = false) {
  const el = $("#toast");
  el.textContent = t;
  el.className = "on" + (bad ? " warm" : "");
  clearTimeout(toastId);
  toastId = setTimeout(() => (el.className = ""), bad ? 7500 : 3300);
}
function modal(heading, text, action, yes = "确认应用") {
  confirmAction = action;
  const d = $("#dialog");
  d.innerHTML = `<div class="stack">${title(heading)}<p>${esc(text)}</p><div class="actions">${btn("cancel", "取消")}${btn("confirm", yes, "check", "primary")}</div></div>`;
  d.showModal();
}
function changed() {
  dirty = true;
  const b = $('[data-act="save"] span');
  if (b) {
    b.textContent = "保存更改";
    b.parentElement.title = "保存更改";
  }
}
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let navMotion,
  trips = [],
  route = 0,
  destination = null;
function positionSelection(animate = false) {
  const band = $("#selection");
  if (!band) return;
  const selected = destination ?? page;
  const items = $$(".nav");
  items.forEach((el, i) => {
    el.classList.toggle("active", i === selected);
    if (i === selected) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  const button = items[selected];
  const y = button.offsetTop;
  if (band.dataset.y === String(y) && !animate) return;
  const prior = band.getBoundingClientRect().top;
  navMotion?.cancel();
  band.dataset.y = y;
  band.style.transform = `translateY(${y}px)`;
  const dy = prior - band.getBoundingClientRect().top;
  if (!dy || !animate || reducedMotion.matches) return;
  const rebound = Math.sign(dy) * Math.min(7, Math.abs(dy) * 0.08);
  const frame = (delta, scaleX, scaleY, offset, easing) => ({
    transform: `translateY(${y + delta}px) scale(${scaleX},${scaleY})`,
    offset,
    easing,
  });
  navMotion = band.animate(
    [
      frame(dy, 1, 1, 0, "cubic-bezier(.4,0,.7,.5)"),
      frame(dy * 0.48, 0.95, 1.26, 0.24, "cubic-bezier(.15,.75,.28,1)"),
      frame(-rebound, 1.035, 0.91, 0.59, "ease-in-out"),
      frame(rebound * 0.32, 0.99, 1.04, 0.82, "ease-out"),
      frame(0, 1, 1, 1, "linear"),
    ],
    { duration: 430 },
  );
  button
    .querySelector("svg")
    ?.animate(
      [
        { transform: "scale(.8)" },
        { transform: "scale(1.2) rotate(-7deg)", offset: 0.54 },
        { transform: "none" },
      ],
      { duration: 350, easing: "ease-out" },
    );
}
function sidebar() {
  if (!$("#selection")) {
    const nav = (p, i) => btn("go:" + i, p[0], p[1], "nav");
    $("#sidebar").innerHTML =
      `<div id="selection" aria-hidden="true"></div><div class="brand"><img src="../assets/mark.png" alt=""><div><b>澄控</b><small>LumaDeck</small></div></div><nav>${pages.slice(0, 5).map(nav).join("")}</nav><div class="foot"><nav>${nav(pages[5], 5)}${nav(pages[6], 6)}</nav><div class="status" id="status"></div></div>`;
    const sizes = new ResizeObserver(() => positionSelection());
    $$("aside,.foot,.brand,aside nav").forEach((el) => sizes.observe(el));
  }
  positionSelection();
}
function fly(entering) {
  const bounds = $("main").getBoundingClientRect();
  const groups = [...$("#page > .stack").children].flatMap((el) =>
    el.matches(".split,.duo,.metric-grid") ? [...el.children] : [el],
  );
  const parts = groups
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(
      ({ r }) => r.height && r.bottom > bounds.top && r.top < bounds.bottom,
    );
  const first = Math.random() < 0.5 ? -1 : 1;
  trips = parts.map(({ el, r }, i) => {
    // Use both edges even on two-panel pages. Vary the direction on each trip.
    const side =
      i === 0 ? first : i === 1 ? -first : Math.random() < 0.5 ? -1 : 1;
    const x =
      side < 0 ? bounds.left - r.right - 28 : bounds.right - r.left + 28;
    const edge = `translate3d(${x}px,${Math.random() * 30 - 15}px,0) rotate(${side * 2}deg) scale(.87)`;
    const rest = "translate3d(0,0,0) scale(1)";
    const frames = entering
      ? [
          {
            transform: edge,
            opacity: 0,
            easing: "cubic-bezier(.16,.78,.26,1)",
          },
          {
            transform: `translateX(${-side * 9}px) scale(1.012)`,
            opacity: 1,
            offset: 0.68,
            easing: "ease-in-out",
          },
          {
            transform: `translateX(${side * 2}px) scale(.997)`,
            offset: 0.88,
            easing: "ease-out",
          },
          { transform: rest, opacity: 1 },
        ]
      : [
          { transform: rest, opacity: 1, easing: "ease-out" },
          {
            transform: `translateX(${-side * 4}px) scale(.975)`,
            offset: 0.22,
            opacity: 1,
            easing: "cubic-bezier(.54,.05,.73,.45)",
          },
          { transform: edge, opacity: 0 },
        ];
    return el.animate(frames, {
      duration: entering ? 415 : 190,
      delay: Math.min(i, 6) * (entering ? 28 : 9),
      fill: "both",
    });
  });
  return Promise.allSettled(trips.map((animation) => animation.finished));
}
function endFlight() {
  trips.forEach((a) => a.cancel());
  trips = [];
  $("#page").inert = false;
  $("main").classList.remove("switching");
}
async function go(n) {
  if (!pages[n] || destination === n) return;
  const id = ++route;
  const moving = page !== n && !reducedMotion.matches && !document.hidden;
  const interrupted = trips.length > 0;
  endFlight();
  destination = n;
  positionSelection(moving);
  if (moving) {
    $("main").classList.add("switching");
    if ($("#page").contains(document.activeElement))
      $(".nav.active").focus({ preventScroll: true });
    $("#page").inert = true;
    if (!interrupted) await fly(false);
    if (id !== route) return;
    trips.forEach((a) => a.cancel());
  }
  page = n;
  destination = null;
  render();
  $("main").scrollTop = 0;
  if (moving && !reducedMotion.matches) await fly(true);
  if (id === route) endFlight();
}
reducedMotion.addEventListener("change", () => {
  if (cfg) updateGlass();
  if (reducedMotion.matches) {
    navMotion?.cancel();
    trips.forEach((a) => a.finish());
  }
});
const DEFAULT_BLUR = 40;
const reducedGlass = matchMedia("(prefers-reduced-transparency: reduce)");
let maximized = false,
  materialKey = "";
function updateGlass() {
  const root = document.documentElement;
  const solid = cfg.solid || reducedGlass.matches;
  const value = cfg.glass_blur ?? DEFAULT_BLUR;
  root.classList.toggle("solid", solid);
  root.style.setProperty("--frost", `${value * 0.12}px`);
  root.dataset.glisseRefraction = solid ? "off" : "on";
  if ($("#blurHost")) {
    liquid.draw(value, solid);
    $("#blurValue").textContent = value + "%";
    $('[data-act="resetBlur"]').disabled = solid || value === DEFAULT_BLUR;
    $("#blurHint").textContent = reducedGlass.matches
      ? "系统已减少透明效果"
      : cfg.solid
        ? "关闭下方的“减少透明效果”即可调节"
        : root.dataset.material === "system"
          ? "当前由 Windows 调节模糊"
          : root.dataset.material === "solid"
            ? "当前系统不支持背景模糊"
            : "拖动预览窗后景物，保存后记住";
  }
  const dark = root.dataset.theme !== "light";
  const enabled = !solid && !islandActive;
  const refraction = !!(mini && cfg.widget_refraction && enabled);
  const motion = !reducedMotion.matches;
  const key = `${dark}:${enabled}:${value}:${devicePixelRatio}:${mini}:${refraction}:${motion}`;
  if (materialKey !== key) {
    materialKey = key;
    send("material", { dark, enabled, blur: value, refraction, motion });
  }
}
function glassSettings() {
  return `<div class="line glass-setting"><div class="between"><label for="glassBlur"><strong>背景模糊程度</strong></label><div class="row"><output id="blurValue" for="glassBlur"></output>${btn("resetBlur", "恢复默认", "", "plain text")}</div></div>
  <div id="blurHost"></div>
  <div class="between"><small>清晰</small><small id="blurHint"></small><small>柔和</small></div></div>`;
}
function frameButton(act, label, glyph) {
  return `<button type="button" class="plain frame-button" data-act="${act}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
}
function syncFrame() {
  document.documentElement.classList.toggle("maximized", maximized);
  const toggle = $('[data-act="maximize"]');
  if (!toggle) return;
  toggle.title = maximized ? "还原窗口" : "最大化";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.innerHTML = icon(maximized ? "copy-simple" : "square");
}
function applyTheme() {
  document.documentElement.dataset.theme =
    cfg.theme === "system"
      ? matchMedia("(prefers-color-scheme:light)").matches
        ? "light"
        : "dark"
      : cfg.theme;
  updateGlass();
}
function active() {
  return state.light || state.power || state.auto;
}
function permissionButton() {
  return btn(
    "switchPermission",
    info.admin ? "切换为普通权限" : "以管理员身份运行",
    info.admin ? "user" : "shield-check",
    "mini permission",
  );
}
const single = () => info.keyboard?.kind === "single";
const uncertain = () => info.keyboard?.kind === "unknown";
const internal = (id) => [0x0d623740, 0x187c0551, 0x0d62ccbc].includes(id);
const builtin = () => !light() || internal(light().device);
const whole = () => single() && builtin();
const noKeyboard = () => uncertain() && builtin();
const wholeEffects = Object.fromEntries(
  Object.entries(fx).filter(
    ([id]) => !["key", "stars", "grid", "wave", "radial"].includes(id),
  ),
);
function wholeLight() {
  const kb = info.keyboard;
  return {
    ...newLightBase(kb.device, 9999),
    custom: structuredClone(kb.layout),
    zones: [{ ...defaultZone(), effect: "static" }],
  };
}
function keyboardStatus() {
  if (noKeyboard()) return "暂未确认键盘类型";
  if (whole())
    return "单区 RGB · " + (light() ? fx[group().effect] : "保持现状");
  return light()
    ? fx[light().zones[0].effect] + " · 方案预览"
    : info.devices.length
      ? "已检测到灯光设备 · 请选择布局"
      : "布局示意 · 未检测到设备";
}
// One decorative silhouette, one color, no clickable keys or virtual lamp IDs.
function wholePreview(compact) {
  const rows = [
    [...Array(15).fill(1)],
    [...Array(13).fill(1), 2],
    [1.5, ...Array(12).fill(1), 1.5],
    [1.8, ...Array(11).fill(1), 2.2],
    [2.2, ...Array(10).fill(1), 1.8, 1],
    [1.25, 1, 1, 1, 4.5, 1, 1, 1.25, 1, 1, 1],
  ];
  const drawing = rows
    .map((widths, row) => {
      let x = 2;
      return widths
        .map((w) => {
          const key = `<rect x="${x}" y="${2 + row * 13}" width="${w * 16 - 2}" height="${row === 0 ? 8 : 11}" rx="2"/>`;
          x += w * 16;
          return key;
        })
        .join("");
    })
    .join("");
  return `<div class="whole-preview${compact ? " compact" : ""}" role="img" aria-label="整键同步背光预览"><svg viewBox="0 0 242 80" aria-hidden="true">${drawing}</svg></div>`;
}
function wholePanel() {
  const l = light(),
    z = l?.zones[0];
  const activeColor = z && !["spectrum", "screen", "off"].includes(z.effect);
  const dual = z && ["morph", "audio", "sensor", "alert"].includes(z.effect);
  const speed =
    z && ["morph", "breath", "pulse", "spectrum", "alert"].includes(z.effect);
  const sensor = z && ["sensor", "alert"].includes(z.effect);
  const help = {
    static: "整块键盘常亮。",
    breath: "整块键盘一起渐亮、渐暗。",
    pulse: "整块键盘以同一节奏闪烁。",
    morph: "整块键盘在两种颜色之间平滑过渡。",
    spectrum: "整块键盘同步循环变色。",
    screen: "整块键盘跟随主屏幕的平均颜色。",
    off: "应用后关闭键盘背光。",
    audio: hints.audio,
    sensor: "整块键盘随负载从起始色过渡到结束色。",
    alert: hints.alert,
  };
  return `<div class="stack single-zone"><div class="card whole-head"><div class="stack">
    <div class="row"><span class="pill">单区 RGB</span><span class="meta">Dell G16 7630</span></div>
    <h2>整键背光</h2><p>整块键盘同步变色，所有按键共用一种灯效。</p>
    ${line("随方案调整灯光", sw("wholeEnabled", !!l), l ? "点击应用灯光后生效" : "当前方案保留键盘现有灯光")}</div>${wholePreview(false)}</div>
    ${
      l
        ? `<div class="duo"><div class="card stack">${title("灯光效果")}
    ${field("效果", sel("z.effect", wholeEffects, z.effect))}
    ${!["static", "off"].includes(z.effect) ? line("电池供电时暂停动画", sw("pause_fx_dc", cfg.pause_fx_dc), "关闭后可在电池供电时播放，保存后生效") : ""}
    <div id="lightFeedback"><strong></strong><span></span></div>
    ${
      activeColor
        ? `<div class="row">${presetColors.map((c) => `<button class="swatch" data-act="color:${c}" title="${c}" style="background:${c}"></button>`).join("")}</div>
      <div class="${dual ? "fields" : ""}">${field(dual ? "起始色" : "背光颜色", input("z.a", z.a, "color"))}${dual ? field("结束色", input("z.b", z.b, "color")) : ""}</div>`
        : ""
    }
    ${sensor ? field("关联传感器", sel("z.sensor", names(ids()), z.sensor)) + `<div class="fields">${field("下限", input("z.low", z.low, "number"))}${field("上限", input("z.high", z.high, "number"))}</div>` : ""}
    <p>${help[z.effect]}</p></div><div class="card stack">${title(speed ? "亮度与节奏" : "背光亮度")}
    ${z.effect === "off" ? "<p>选择其他灯效后可调节亮度。</p>" : field("灯光亮度", slide("l.brightness", l.brightness)) + (speed ? field("变化速度", slide("z.speed", z.speed)) : "") + field("调暗时的亮度上限", slide("l.dim", l.dim)) + line("色彩校正", sw("l.gamma", l.gamma), "让颜色过渡更接近人眼感受")}
    </div></div><div id="blocker">${conflict(false)}</div>`
        : ""
    }
    <div class="actions">${btn("save", "保存方案", "floppy-disk")}${l ? btn("lights", "应用灯光", "lightbulb", "primary") : ""}</div></div>`;
}
function deviceSummary() {
  const caption = single() ? "单区 RGB" : uncertain() ? "待识别" : "逐键 RGB";
  const kb = info.keyboard
    ? line(
        "内置键盘",
        `<span class="pill">${caption}</span>`,
        single()
          ? "整块键盘同步变色"
          : uncertain()
            ? "无法确认灯区，请重启并检测"
            : "支持按键独立上色",
      )
    : "";
  return (
    kb +
      info.devices
        .filter((d) => !info.keyboard || !internal(d.id))
        .map((d) =>
          line(
            d.name || "灯光设备",
            `<span class="pill">${layouts.filter((m) => m.device === d.id).length} 组布局</span>`,
            deviceName(d),
          ),
        )
        .join("") || "<p>没有检测到兼容的灯光设备。</p>"
  );
}
function status() {
  const el = $("#status");
  if (!el) return;
  el.innerHTML = `<div class="row"><i class="dot ${state.paused ? "stopped" : ""}"></i>${state.paused ? "显示已暂停" : state.calibrating ? "校准中" : state.power ? (state.light ? "散热与灯光控制中" : "散热控制中") : state.light ? "仅控制灯光" : state.auto ? "自动匹配中" : "只读监测"}</div><small>${state.auto ? "自动匹配方案" : state.gActive ? mode(171) + "已开启" : state.manual ? "风扇曲线生效中" : state.power ? "固件档位已接管" : state.light ? "风扇未接管" : info.admin ? "管理员权限" : "普通用户权限"}</small>${active() ? btn("stop", "停止控制", "stop", "mini") : permissionButton()}`;
}
function render() {
  if (!cfg) return;
  applyTheme();
  widgetMount();
  sidebar();
  $("#top").innerHTML =
    `<h1>${pages[page][0]}</h1><div class="row toolbar"><span class="meta optional">${icon("stack")}编辑方案</span>${sel(
      "active",
      cfg.profiles.map((p) => p.name),
      cfg.active,
    )}${btn("save", dirty ? "保存更改" : page === 5 ? "保存设置" : "保存方案", "floppy-disk", "save-top")}</div>
    <div role="group" aria-label="窗口控制" class="frame-controls">${frameButton("minimize", cfg.mini_widget ? "收起为性能挂件" : "最小化", "minus")}${frameButton("maximize", "最大化", "square")}${frameButton("close", "关闭窗口", "x")}</div>`;
  syncFrame();
  status();
  $("#page").innerHTML = [
    overview,
    lighting,
    cooling,
    monitor,
    profiles,
    settings,
    guide,
  ][page]();
  liquid.mount({
    change,
    level: cfg.glass_blur ?? DEFAULT_BLUR,
    disabled: cfg.solid || reducedGlass.matches,
    setLevel(value) {
      cfg.glass_blur = value;
      changed();
      updateGlass();
    },
  });
  if (page === 5) updateGlass();
  update();
}
function chart(canvas, data, color, zero = 100) {
  if (!canvas) return;
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  const d = devicePixelRatio;
  canvas.width = w * d;
  canvas.height = h * d;
  let ctx = canvas.getContext("2d");
  ctx.scale(d, d);
  if (!data?.length) return;
  const max = Math.max(zero, ...data),
    x = (i) => (i * w) / Math.max(1, data.length - 1),
    y = (n) => h - 5 - (n / max) * (h - 12);
  ctx.beginPath();
  ctx.moveTo(0, y(data[0]));
  for (let i = 1; i < data.length; i++) {
    let mid = (x(i - 1) + x(i)) / 2;
    ctx.bezierCurveTo(mid, y(data[i - 1]), mid, y(data[i]), x(i), y(data[i]));
  }
  if (data.length === 1) ctx.lineTo(w, y(data[0]));
  ctx.lineWidth = 2;
  ctx.strokeStyle = color;
  ctx.stroke();
  let fill = ctx.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, color + "70");
  fill.addColorStop(1, color + "03");
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}
function overview() {
  const m = ["cpu", "gpu", "ram", "disk"];
  return `<div class="stack home"><section class="hero"><img class="orb" alt="" src="../assets/prism.webp"><div class="hero-info"><div class="eyebrow">${icon("laptop")}<span id="powerLine"></span></div><h2>${esc(info.model || "本机设备")}</h2><p>${esc(info.cpu)}<span id="capacity"></span></p><div class="actions">${btn("apply", "应用当前方案", "play", "primary")}${btn("go:4", "管理方案", "stack")}</div></div></section>
<div class="metric-grid">${m
    .map((id) => {
      const [name, ic, , color] = metric(id);
      return `<button class="card metric" data-act="metric:${id}" style="--key:${color}"><span class="label">${icon(ic)}${esc(sensorName(id))}</span><b><span data-read="${id}">—</span><i>%</i></b><canvas data-chart="${id}"></canvas></button>`;
    })
    .join("")}</div>
<div class="split"><div class="card">${title("键盘与灯光", btn("go:1", "调整灯效", "caret-right", "text plain"))}${keyboard(true)}<div class="bottom between"><div class="meta">${icon("palette")}${keyboardStatus()}</div>${light() ? `<div class="meta">${icon("sun")}${light().brightness}%</div>` : ""}</div></div>
<div class="card">${title("散热与性能", btn("go:2", "查看详情", "caret-right", "text plain"))}<div id="fanbrief"></div><div class="bottom meta" id="powerbrief"></div></div></div></div>`;
}
function keyboard(compact = false) {
  if (whole()) return wholePreview(compact);
  if (noKeyboard()) return "<p>已暂停键盘控制，请在设备管理中重新检测。</p>";
  const l = layout();
  if (!l) return "<p>未找到布局</p>";
  const extra = l.keys.filter((k) => k.pos >= 1024);
  const cols = Math.min(32, l.width);
  const keys = l.keys.filter((k) => k.pos < 1024);
  let items = keys.length ? keys : l.keys;
  const draw = (k, i) =>
    `<button type="button" title="${esc(k.name)} · ${k.id}" data-led="${k.id}" data-act="key:${k.id}" class="key" style="${keys.length && k.pos < 1024 ? `grid-column:${(k.pos % cols) + 1};grid-row:${Math.floor(k.pos / cols) + 1};` : ""}" ${compact || !light() || k.flags & 1 ? "disabled" : ""}>${compact ? "" : esc(k.name.slice(0, 6))}</button>`;
  return `<div class="keyboard ${compact ? "compact" : ""}" style="--cols:${cols}">${items.map(draw).join("")}</div>${!compact && keys.length && extra.length ? `<details><summary>其他灯位 · ${extra.length}</summary><div class="keyboard" style="--cols:12">${extra.map(draw).join("")}</div></details>` : ""}`;
}
function paintKeys() {
  const l = light();
  const surface = $(".whole-preview");
  if (surface) {
    const z = l?.zones[0];
    const playing = state.light && state.runningLight;
    const z0 = playing?.zones?.[0];
    if (
      z &&
      z0 &&
      lightReport.rgb &&
      !reducedMotion.matches &&
      l.brightness === playing.brightness &&
      l.gamma === playing.gamma &&
      JSON.stringify(z0) === JSON.stringify(z)
    ) {
      surface.style.setProperty(
        "--backlight",
        `rgb(${lightReport.rgb.join(",")})`,
      );
      surface.style.setProperty(
        "--level",
        lightReport.dark || z.effect === "off"
          ? 0
          : (lightReport.dimmed
              ? Math.min(l.dim, l.brightness)
              : l.brightness) / 100,
      );
      return;
    }
    let color = z?.a || "#8598aa";
    if (z) {
      const t = matchMedia("(prefers-reduced-motion:reduce)").matches
        ? 0
        : ((performance.now() - previewEpoch) / 1000) * (0.07 + z.speed / 80);
      const phase = 0.5 - 0.5 * Math.cos(t * 2 * Math.PI);
      if (z.effect === "off") color = "#09141c";
      if (z.effect === "spectrum")
        color = `rgb(${[0, 1, 2].map((i) => Math.trunc(255 * (0.5 - 0.5 * Math.cos((t - i / 3) * 2 * Math.PI)))).join(",")})`;
      if (
        ["breath", "pulse", "morph", "sensor", "alert", "audio"].includes(
          z.effect,
        )
      ) {
        const amount =
          z.effect === "pulse"
            ? +(t % 1 > 0.5)
            : z.effect === "sensor"
              ? Math.max(
                  0,
                  Math.min(
                    1,
                    ((live.values[z.sensor] ?? z.low) - z.low) /
                      Math.max(1, z.high - z.low),
                  ),
                )
              : z.effect === "alert" && (live.values[z.sensor] ?? 0) < z.high
                ? 0
                : phase;
        const target = ["breath", "pulse"].includes(z.effect) ? "black" : z.b;
        color = `color-mix(in srgb,${z.a} ${Math.round((1 - amount) * 100)}%,${target})`;
      }
    }
    surface.style.setProperty("--backlight", color);
    surface.style.setProperty(
      "--level",
      z && z.effect !== "off" ? l.brightness / 100 : 0,
    );
    return;
  }
  const current = l?.zones[zone];
  const cells = $$("[data-led]");
  const isHome = page === 0;
  for (const [i, cell] of cells.entries()) {
    const id = +cell.dataset.led;
    const z = l?.zones.findLast((z) => !z.ids.length || z.ids.includes(id));
    let color = "#52718f";
    if (z) {
      const f = z.effect;
      const h = i / Math.max(1, cells.length);
      const t = (performance.now() / 1000) * (0.07 + z.speed / 80);
      let mix = 0.5 - 0.5 * Math.cos(2 * Math.PI * t);
      if (f === "wave" || f === "spectrum")
        color = `hsl(${(f === "wave" ? (id % 16) * 15 + 155 : 175) + t * 90} 95% 65%)`;
      else if (f === "static") color = z.a;
      else if (f === "off") color = "#101c28";
      else {
        if (f === "sensor")
          mix = Math.max(
            0,
            Math.min(
              1,
              ((live.values[z.sensor] ?? z.low) - z.low) / (z.high - z.low),
            ),
          );
        if (f === "grid" || f === "radial" || f === "stars")
          mix = (1 + Math.cos((h * 8 - t) * Math.PI * 2)) / 2;
        if (f === "pulse") mix = +(mix > 0.5);
        color = `color-mix(in srgb,${z.a} ${Math.round(100 - mix * 100)}%,${["pulse", "breath"].includes(f) ? "#000" : z.b})`;
      }
    }
    cell.style.setProperty("--c", color);
    cell.classList.toggle("selected", !isHome && !!current?.ids.includes(id));
    cell.classList.toggle("unset", !z);
    if (isHome) cell.style.opacity = ".95";
    if (!isHome) cell.style.fontSize = showKeys ? "" : "0";
  }
}
function conflict(fans) {
  let a = live[fans ? "conflicts" : "rgbConflicts"] || [];
  if (a.length)
    return notice(
      "应用前请先退出 " + a.join("、") + "，避免同时控制。可以继续编辑和保存。",
      true,
    );
  return "";
}
function lighting() {
  if (whole()) return wholePanel();
  if (noKeyboard())
    return `<div class="card stack">${title("内置键盘")}${notice("暂时无法确认键盘灯区，已暂停灯光控制。请退出其他灯光工具，再到设备管理重新检测。", true)}<div class="actions">${btn("go:5", "设备管理", "gear-six")}</div></div>`;
  const l = light(),
    z = l ? group() : null;
  const available = Object.fromEntries(
    layouts
      .map((m, i) => [i, `${m.model} · ${m.name}`])
      .filter(([i]) => info.devices.some((d) => d.id === layouts[i].device)),
  );
  const dev = info.devices.find((d) => d.id === l?.device);
  if (l?.custom) available[9999] = l.custom.name + " · 手动映射";
  return `<div class="stack"><div class="card stack">${title("灯位预览", `<div class="row">${btn("labels", showKeys ? "隐藏键名" : "显示键名", "eye", "mini")}${btn("go:5", "设备管理", "gear-six", "mini")}</div>`)}
<div class="between"><span class="meta">${icon("keyboard")}${esc(dev ? deviceName(dev) : "等待匹配键盘")}</span>${sel("layout", { "-1": "选择已连接设备的布局", ...available }, l?.layout ?? -1)}</div>${keyboard()}${!dev ? notice(info.devices.length ? "请选择对应机型的布局。若找不到正确型号，可展开下方手动匹配灯位。" : "未发现支持的灯光设备。当前只显示布局示意。", true) : `<div class="between"><p>点击按键来选择灯位。多个灯区重叠时，后面的灯区优先。</p>${btn("clearKeys", "全部灯位", "keyboard", "mini")}</div>`}</div>${mapEditor()}
${
  l
    ? `<div class="duo"><div class="card stack">${title("灯区与效果", `<div class="row">${btn("addZone", "新增灯区", "plus", "mini", l.zones.length >= 64)}${btn("removeZone", "移除", "minus", "mini", l.zones.length < 2)}</div>`)}
<div class="fields">${field(
        "编辑灯区",
        sel(
          "zone",
          l.zones.map(
            (z, i) =>
              `灯区 ${i + 1} · ${z.ids.length ? z.ids.length + " 键" : "全部"}`,
          ),
          zone,
        ),
      )}${field("灯光效果", sel("z.effect", fx, z.effect))}</div>
<div class="row">${presetColors.map((c) => `<button class="swatch" data-act="color:${c}" title="${c}" style="background:${c}"></button>`).join("")}</div><div class="fields">${field("起始色", input("z.a", z.a, "color"))}${field("结束色", input("z.b", z.b, "color"))}</div>
${["sensor", "alert"].includes(z.effect) ? field("关联传感器", sel("z.sensor", names(ids()), z.sensor)) + `<div class="fields">${field("下限", input("z.low", z.low, "number"))}${field("上限", input("z.high", z.high, "number"))}</div>` : ""}<p>${hints[z.effect] || "动态效果需要澄控在后台运行。"}</p></div>
<div class="card stack">${title("亮度与节奏")}${field("灯光亮度", slide("l.brightness", l.brightness))}${field("变化速度", slide("z.speed", z.speed))}${field("调暗时的亮度上限", slide("l.dim", l.dim))}
${line("色彩校正", sw("l.gamma", l.gamma), "让颜色过渡更接近人眼感受")}${line("包含指示灯", sw("l.indicators", l.indicators), "始终保留电源键")}
<details><summary>白平衡与设备特效</summary><div class="stack">${["红", "绿", "蓝"].map((t, i) => field(t, slide("white." + i, l.white[i], 255))).join("")}${[5, 8].includes(dev?.api) ? field("设备内置特效 · 覆盖软件灯效", sel("l.hardware", { "-1": "使用软件灯效", 0: "关闭设备特效", 1: "设备效果 1", 2: "设备效果 2", 3: "设备效果 3", 4: "设备效果 4", 5: "设备效果 5", 6: "设备效果 6" }, l.hardware)) : "<p>这个设备没有报告内置特效接口。</p>"}</div></details></div></div>`
    : ""
}<div id="blocker">${conflict(false)}</div><div class="actions">${btn("save", "保存方案", "floppy-disk")}${btn("lights", "应用灯光", "lightbulb", "primary", !dev)}</div></div>`;
}
const newPoints = () => [
  [0, 0],
  [40, 15],
  [60, 40],
  [75, 68],
  [90, 100],
  [100, 100],
];
function selectedCurve() {
  return profile().curves.find(
    (c) => c.sensor === temperature && c.fan === fan,
  );
}
function curve() {
  return (
    selectedCurve()?.points ||
    (curvesDraft[`${cfg.active}:${fan}:${temperature}`] ??= newPoints())
  );
}
function editCurve() {
  if (!temperature) return;
  const p = profile();
  if (!selectedCurve())
    p.curves.push({
      sensor: temperature,
      fan,
      points: structuredClone(curve()),
    });
  p.power = 0;
  changed();
}
function liveMode() {
  if (!info.firmware || !Number.isFinite(live.power) || live.power < 0)
    return info.admin ? "档位未读到" : "需管理员权限";
  if (state.calibrating) return "正在校准";
  if (state.power && state.requested != null && live.power !== state.requested)
    return "正在核对档位";
  if (live.power === 0)
    return state.manual && state.power
      ? "澄控 · 曲线调速中"
      : "固件手动档 · 澄控未调速";
  return `${mode(live.power)} · ${state.power ? "澄控已接管" : "澄控未接管"}`;
}
function thermalSensors() {
  // The high byte encodes the sensor family even on older snapshots without type.
  const primary = info.sensors.filter(
    (s) => (s.type ?? Number(s.id.split(":")[1]) >> 8) === 1,
  );
  const chips = primary.filter((s) => /CPU|GPU|处理器|显卡/i.test(s.name));
  const sources = chips.length ? chips : primary;
  return sources.slice(0, Math.floor(128 / Math.max(1, info.fans)));
}
function validTemperature(c) {
  const t = live.values[c];
  return Number.isFinite(t) && t > 0 && t <= 125;
}
function fanBlock(p = profile()) {
  if (!info.admin) return "请先切换到管理员权限。";
  if (!info.firmware) return "固件未连接，请在设备管理中重新检测。";
  if (live.conflicts?.length)
    return "请先从托盘退出 " + live.conflicts.join("、") + "。";
  if (p.power === 171)
    return gReason() || (state.gActive ? "G 模式已开启。" : "");
  if (p.power == null) return "选择下方预设或一个固件档位。";
  if (live.power === 171 && !state.power)
    return "请先用原来的方式退出 G 模式。";
  if (live.power !== 171 && !info.modes.includes(live.power))
    return "暂时读不到原档位，请稍后再试。";
  if (!info.modes.includes(p.power)) return "固件未提供这个档位，请重新选择。";
  if (live.ac === false && cfg.pause_dc)
    return "当前设置为电池供电时交还风扇，请接通电源。";
  if (p.power !== 0) return "";
  if (!info.fans || !info.sensors.length)
    return "未读到风扇或温度，暂不能调速。";
  const missing = Array.from({ length: info.fans }, (_, i) => i).filter(
    (i) => !p.curves.some((c) => c.fan === i),
  );
  if (missing.length === info.fans)
    return "还没有风扇曲线，请先选择下方散热预设。";
  if (missing.length)
    return `风扇 ${missing.map((i) => i + 1).join("、")} 缺少曲线，请补齐后应用。`;
  if (p.curves.some((c) => c.fan >= info.fans || !validTemperature(c.sensor)))
    return "曲线关联的温度或风扇不可用，请重新选择预设。";
  return "";
}
function presetPoints(kind) {
  return kind === "strong"
    ? [
        [0, 45],
        [40, 60],
        [55, 70],
        [70, 85],
        [85, 100],
        [100, 100],
      ]
    : newPoints();
}
function selectedPreset(kind) {
  const p = profile();
  const sources = thermalSensors();
  if (
    p.power !== 0 ||
    !sources.length ||
    !info.fans ||
    p.curves.length !== info.fans * sources.length
  )
    return "mini";
  const expected = JSON.stringify(presetPoints(kind));
  return Array.from({ length: info.fans }, (_, i) => i).every((i) =>
    sources.every((s) =>
      p.curves.some(
        (c) =>
          c.fan === i &&
          c.sensor === s.id &&
          JSON.stringify(c.points) === expected,
      ),
    ),
  )
    ? "mini chosen"
    : "mini";
}
function coolingPreset(kind) {
  const p = profile();
  if (kind === "g") {
    p.power = 171;
    changed();
    render();
    return;
  }
  const sensors = thermalSensors();
  if (
    !sensors.length ||
    sensors.some((s) => !validTemperature(s.id)) ||
    !info.fans ||
    !info.modes.includes(0)
  )
    return toast("未读到可用的风扇或温度。", true);
  const fill = kind === "fill";
  const use = () => {
    const curves = fill ? structuredClone(p.curves) : [];
    for (let f = 0; f < info.fans; f++) {
      if (fill && curves.some((c) => c.fan === f)) continue;
      for (const sensor of sensors)
        curves.push({
          fan: f,
          sensor: sensor.id,
          points: presetPoints(kind),
        });
    }
    if (curves.length > 128)
      return toast("曲线过多，请先清理不用的曲线。", true);
    p.curves = curves;
    p.power = 0;
    fan = 0;
    temperature = curves[0].sensor;
    point = 0;
    changed();
    render();
    toast("曲线已备好，请点「应用散热设置」后确认。");
  };
  if (!fill && p.curves.length)
    return modal(
      "替换当前方案的风扇曲线？",
      "将为所有风扇重新设置温控曲线，原曲线会被替换。点击应用前不会改变转速。",
      use,
      "替换曲线",
    );
  use();
}
function fanRow(i) {
  const rpm = live.values[`rpm:${i}`],
    pct = live.values[`percent:${i}`],
    boost = live.values[`boost:${i}`];
  const baseline = state.power ? state.baseline?.[i] : null;
  const change =
    Number.isFinite(rpm) && Number.isFinite(baseline) ? rpm - baseline : null;
  const target = state.manual
    ? (live.targets?.[i] ?? state.targets?.[i])
    : null;
  const detail = [
    target != null ? `目标 ${target}%` : "",
    boost != null ? `实际增压 ${boost}%` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<div class="line fan-row"><div class="fanbadge">${icon("fan")}</div><div class="grow"><span>风扇 ${i + 1}</span>${Number.isFinite(pct) ? `<div class="bar" title="转速占比 ${pct}%"><div style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>` : ""}${page === 2 ? `<small class="fan-detail">${detail || "未读到增压值"}</small>` : ""}</div><div class="reading">${pretty("rpm:" + i)}<small>RPM</small>${page === 2 && change !== null ? `<small class="fan-diff">较应用前 ${change > 0 ? "+" : ""}${change}</small>` : ""}</div></div>`;
}
function fansHTML() {
  return info.fans
    ? Array.from({ length: info.fans }, (_, i) => fanRow(i)).join("")
    : `<div class="row"><div class="fanbadge">${icon("fan")}</div><div class="grow"><h3>${info.admin ? "风扇连接未就绪" : "读取风扇需要授权"}</h3><p>${info.admin ? "请在设备管理中重启并检测。" : "在左下角或设备管理中切换权限。"}</p></div></div>`;
}
function boostSummary() {
  if (!Number.isFinite(live.cpuBoost) || live.cpuBoost < 0 || live.ac == null)
    return "";
  const setting = live.ac ? Math.floor(live.cpuBoost / 10) : live.cpuBoost % 10;
  return `${live.ac ? "插电" : "电池"}睿频${setting === 0 ? "已关闭，切换散热档位不会自动打开。" : "策略已启用。"}`;
}
function cooling() {
  const p = profile(),
    has = info.fans && info.sensors.length && info.modes.includes(0);
  if (!info.sensors.some((t) => t.id === temperature))
    temperature = info.sensors[0]?.id || "";
  const c = curve();
  point = Math.max(0, Math.min(c.length - 1, point));
  const boost = [
    "关闭睿频",
    "允许睿频",
    "积极提升",
    "优先能效",
    "兼顾能效与性能",
    "积极提升（保底）",
    "能效提升（保底）",
  ];
  return `<div class="stack">${!info.firmware ? notice(info.admin ? "固件未返回兼容接口，仍可调整 Windows 睿频策略。" : "读取温度、转速和固件档位需要管理员权限。可在左下角或偏好设置的设备管理中切换权限。", true) : ""}
<div class="split cooling-head"><div class="card stack tight">${title("散热设置")}
${field("随方案使用的模式", sel("power", { none: "保持原模式", ...modeOptions() }, p.power ?? "none"))}
${p.power > 0 && p.power !== 171 ? field("为这个模式起个名字", input("modeName", cfg.mode_names[p.power] || "", "text", 'maxlength="24" placeholder="例如：均衡"')) : ""}
<p class="warm" id="gHint" aria-live="polite"></p>${gKeyRow()}
${has ? `<div class="row fan-presets">${btn("preset:normal", "均衡散热", "fan", selectedPreset("normal"))}${btn("preset:strong", "强劲散热", "gauge", selectedPreset("strong"))}${info.gmode ? btn("preset:g", mode(171), "lightning", "mini" + (p.power === 171 ? " chosen" : "")) : ""}${p.curves.length && Array.from({ length: info.fans }, (_, i) => i).some((i) => !p.curves.some((c) => c.fan === i)) ? btn("preset:fill", "补齐缺少的曲线", "plus", "mini") : ""}</div>` : ""}
<p>${!info.firmware ? "授权后可选择散热预设并查看实际转速。" : p.power === 0 ? `已设置 ${new Set(p.curves.map((c) => c.fan)).size} / ${info.fans} 只风扇。按温度调整增压，应用后生效。` : p.power === 171 ? "插电时由固件提升散热与性能，拔电时恢复原档位。" : "选择散热预设会生成所有风扇的曲线；选择固件档位由电脑自动调速。"}</p>
<div class="actions">${btn("restoreFans", "恢复原模式", "arrow-counter-clockwise", "", !state.power || state.calibrating)}${btn("fan", p.power === 171 ? "开启" + mode(171) : "应用散热设置", "check", "primary", !!fanBlock(p))}</div></div>
<div class="card stack tight fan-live">${title("实时转速")}<strong class="accent" id="modeNow"></strong><div id="fanbrief"></div><div id="fanTemps" class="row"></div><p id="fanNote"></p></div></div>
<div class="card between boost-summary"><div class="grow"><strong>处理器性能</strong><p id="boostSummary"></p></div>${btn("showBoost", "调整睿频", "lightning", "mini", live.cpuBoost < 0)}</div>
${
  has
    ? `<div class="card stack">${title("风扇曲线", btn("clearFan", "清除此风扇的曲线", "trash", "mini"))}<div class="fields">${field(
        "选择风扇",
        sel(
          "fan",
          Array.from(
            { length: info.fans },
            (_, i) =>
              `风扇 ${i + 1} · ${p.curves.filter((c) => c.fan === i).length} 条曲线`,
          ),
          fan,
        ),
      )}${field("温度来源", sel("temp", names(info.sensors.map((x) => x.id)), temperature))}</div>${line("关联这条曲线", sw("useCurve", !!selectedCurve()), "同一风扇关联多个温度时，以增压需求最高的一条为准。")}
<div class="between"><span class="meta" id="tempNow"></span><span class="meta">横轴 温度 °C　纵轴 增压 %</span></div><canvas class="curve" id="curve" aria-label="风扇温度曲线"></canvas><div id="points" class="row"></div><div class="row">${btn("newpoint", "插入节点", "plus", "mini")}${btn("delpoint", "移除节点", "minus", "mini")}${btn("defaultCurve", "还原默认曲线", "arrow-clockwise", "mini")}</div><p>点击空白处增加节点，拖动调整。右键可删除中间节点。编辑会选中手动模式，达到 95°C 时按满额增压处理。</p><details><summary>校准增压上限</summary>${field("当前风扇的增压上限（100–150）", input("limit", cfg.max_boost[fan] ?? 100, "number", 'min="100" max="150"'))}<p>默认 100。只有已获得本机的可靠校准值时才应提高。固件报告的最高转速：${info.maxrpm[fan] > 0 ? info.maxrpm[fan] + " RPM" : "未知"}。</p><div class="row">${btn("resetLimit", "恢复默认上限", "arrow-counter-clockwise", "mini")}${state.calibrating ? btn("stop", "停止校准", "stop", "mini") : btn("calibrate", "测量增压上限", "gauge", "mini", !live.ac)}</div></details></div>`
    : ""
}
<div class="card stack" id="boostCard">${title("处理器睿频", btn("boost", "应用睿频策略", "lightning", "mini", live.cpuBoost < 0))}<p>允许处理器在需要时超过基础频率。关掉它通常能减少发热，也可能让大型应用变慢。会改动当前 Windows 电源计划。</p>${live.cpuBoost >= 0 ? `<div class="fields">${field("接通电源", sel("acBoost", boost, Math.floor(live.cpuBoost / 10)))}${field("电池供电", sel("dcBoost", boost, live.cpuBoost % 10))}</div>` : notice("当前电源计划未提供睿频选项。")}</div>
${live.tcc > 0 || live.xmp >= 0 ? `<details class="card"><summary>高级固件设置</summary>${notice("这些设置可能影响稳定性，并在退出程序后保留。仅在了解本机限制时使用。", true)}${live.tcc > 0 ? line("处理器温度上限 °C", `<div class="row">${input("tcc", live.tcc, "number", `min="${info.tccMax - info.offset}" max="${info.tccMax}"`)}${btn("tcc", "应用", "", "mini")}</div>`, `${info.tccMax - info.offset} – ${info.tccMax}°C`) : ""}${live.xmp >= 0 ? line("内存 XMP", `<div class="row">${sel("xmp", ["关闭", "配置 1", "配置 2"], live.xmp)}${btn("xmp", "应用", "", "mini")}</div>`) : ""}</details>` : ""}</div>`;
}
function drawCurve() {
  const el = $("#curve");
  if (!el) return;
  let w = el.clientWidth,
    h = el.clientHeight,
    d = devicePixelRatio;
  el.width = w * d;
  el.height = h * d;
  const ctx = el.getContext("2d");
  ctx.scale(d, d);
  let styles = getComputedStyle(document.documentElement),
    accent = styles.getPropertyValue("--accent"),
    muted = styles.getPropertyValue("--muted"),
    x = (v) => 36 + ((w - 53) * v) / 100,
    y = (v) => h - 26 - ((h - 40) * v) / 100;
  ctx.textAlign = "center";
  ctx.font = "12px Segoe UI";
  ctx.fillStyle = muted;
  for (let i = 0; i <= 100; i += 20) {
    ctx.beginPath();
    ctx.moveTo(x(0), y(i));
    ctx.lineTo(x(100), y(i));
    ctx.moveTo(x(i), y(0));
    ctx.lineTo(x(i), y(100));
    ctx.strokeStyle = styles.getPropertyValue("--line");
    ctx.stroke();
    ctx.fillText(i, x(i), h - 5);
    ctx.fillText(i, 15, y(i) + 4);
  }
  for (const pts of [
    ...profile()
      .curves.filter((c) => c.fan === fan && c.sensor !== temperature)
      .map((c) => c.points),
    curve(),
  ]) {
    const current = pts === curve();
    ctx.beginPath();
    for (const [a, b] of pts) ctx.lineTo(x(a), y(b));
    ctx.strokeStyle = current ? accent : "#e2ac65";
    ctx.setLineDash(current ? [] : [5, 6]);
    ctx.lineWidth = current ? 2.7 : 1.5;
    ctx.stroke();
    if (current) {
      ctx.lineTo(x(100), y(0));
      ctx.lineTo(x(0), y(0));
      ctx.fillStyle = "#45ecdb16";
      ctx.fill();
      pts.forEach(([a, b], i) => {
        ctx.beginPath();
        ctx.arc(x(a), y(b), i === point ? 7 : 5, 0, Math.PI * 2);
        ctx.fillStyle = i === point ? "#ffb56b" : accent;
        ctx.fill();
      });
    }
  }
  const temp = live.values[temperature];
  if (temp != null) {
    ctx.beginPath();
    ctx.moveTo(x(temp), y(0));
    ctx.lineTo(x(temp), y(100));
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "#ffb56b";
    ctx.stroke();
  }
  $("#points").innerHTML = curve()
    .map(([a, b], i) =>
      btn(
        "point:" + i,
        `${a}° · ${b}%`,
        "",
        "point " + (point === i ? "chosen" : ""),
      ),
    )
    .join("");
  const coord = (e) => {
    const r = el.getBoundingClientRect();
    return [
      Math.round((100 * (e.clientX - r.left - 36)) / (w - 53)),
      Math.round((100 * (h - 26 - e.clientY + r.top)) / (h - 40)),
    ];
  };
  let dragging = false;
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    let [a, b] = coord(e);
    let i = curve().findIndex(
      ([t, u]) => Math.abs(a - t) < 3 && Math.abs(b - u) < 7,
    );
    if (i < 0) {
      if (!insertPoint(a, b)) return;
    } else {
      point = i;
      editCurve();
    }
    dragging = true;
    el.setPointerCapture(e.pointerId);
    drawCurve();
    dragging = true;
    el.onpointermove = (ev) => {
      if (!el.hasPointerCapture(ev.pointerId)) return;
      let [a, b] = coord(ev);
      const pts = curve(),
        prev = pts[point - 1],
        next = pts[point + 1];
      pts[point] = [
        prev && next
          ? Math.min(next[0] - 1, Math.max(prev[0] + 1, a))
          : pts[point][0],
        next ? Math.min(next[1], Math.max(prev?.[1] ?? 0, b)) : 100,
      ];
      changed();
      let move = el.onpointermove;
      drawCurve();
      el.onpointermove = move;
    };
  };
  el.onpointerup = (e) => {
    dragging = false;
    el.onpointermove = null;
    if (el.hasPointerCapture(e.pointerId))
      el.releasePointerCapture(e.pointerId);
    render();
  };
  el.oncontextmenu = (e) => {
    e.preventDefault();
    const [a, b] = coord(e);
    let i = curve().findIndex(
      ([t, u]) => Math.abs(a - t) < 3 && Math.abs(b - u) < 7,
    );
    if (i > 0 && i < curve().length - 1) {
      editCurve();
      curve().splice(i, 1);
      render();
    }
  };
}
function insertPoint(a, b) {
  let c = curve(),
    i = c.findIndex((p) => p[0] > a);
  if (i < 1 || c.length >= 24 || a <= c[i - 1][0]) return false;
  editCurve();
  curve().splice(i, 0, [a, Math.min(c[i][1], Math.max(c[i - 1][1], b))]);
  point = i;
  return true;
}
function monitor() {
  const p = pref(sensor);
  return `<div class="stack"><div class="between"><div class="row">${btn("pause", state.paused ? "继续采样" : "暂停显示", state.paused ? "play" : "pause")}${btn("reset", "重置全部极值", "arrow-counter-clockwise")}${btn("csv", "导出读数", "download-simple")}</div>${btn("hidden", hidden ? "返回监测列表" : "已隐藏的传感器", hidden ? "eye" : "eye-slash", "plain text")}</div><div class="split sensor-grid"><div class="card"><div id="sensors"></div></div><div class="card stack">${title(sensorName(sensor), btn("resetOne", "重置", "", "mini"))}<div class="between"><span class="reading" id="sensorValue"></span><span class="meta">最近 60 次采样</span></div><canvas data-chart="${sensor}" class="bigchart"></canvas>${field("显示名称", input("pref.alias", p.alias, "text", `maxlength="32" placeholder="${esc(metric(sensor)[0])}"`))}<div>${line("显示在托盘", sw("pref.tray", p.tray))}${line("托盘颜色", input("pref.color", p.color, "color"))}${line("反转图标颜色", sw("pref.invert", p.invert))}${line("达到阈值时高亮", sw("pref.alarm", p.alarm))}${line("触发条件", `<div class="row">${sel("below", { no: "大于等于", yes: "小于" }, p.below ? "yes" : "no")}${input("pref.threshold", p.threshold, "number")}</div>`)}</div><div class="between">${btn("toggleHide", p.hidden ? "恢复显示" : "隐藏传感器", p.hidden ? "eye" : "eye-slash")}${btn("save", "保存设置", "floppy-disk", "primary")}</div></div></div><p>“—”表示当前没有读数。隐藏会停用该传感器的托盘图标和告警。暂停显示不影响已应用的风扇保护。</p></div>`;
}
function table() {
  const activeIds = ids().filter((id) => !!cfg.prefs[id]?.hidden === hidden);
  $("#sensors").innerHTML =
    `<div class="sensor"><span>传感器</span><span>当前</span><span>最低</span><span>最高</span></div>` +
    activeIds
      .map((id) => {
        let p = cfg.prefs[id],
          v = live.values[id],
          r = range[id] || [];
        return `<div tabindex="0" role="button" data-act="metric:${id}" class="sensor ${id === sensor ? "focus" : ""} ${p?.alarm && v != null && (p.below ? v < p.threshold : v >= p.threshold) ? "alert" : ""}"><span title="${esc(sensorName(id))}">${esc(sensorName(id))}</span><span>${pretty(id)} <small>${metric(id)[2]}</small></span><span class="muted">${r[0] ?? "—"}</span><span class="muted">${r[1] ?? "—"}</span></div>`;
      })
      .join("") +
    (activeIds.length ? "" : '<p class="empty">没有隐藏的传感器。</p>');
  $("#sensorValue").textContent = pretty(sensor) + " " + metric(sensor)[2];
}
function profiles() {
  const p = profile();
  return `<div class="stack"><div class="between"><div class="row">${btn("copy", "复制当前", "copy")}${btn("new", "新建方案", "plus")}${btn("remove", "删除", "trash", "", !cfg.active)}</div>${btn("auto", state.auto ? "停止自动切换" : "开启自动切换", "arrows-clockwise", state.auto ? "chosen" : "")}</div><div class="split profiles"><div class="stack tight">${cfg.profiles.map((x, i) => `<button data-act="pick:${i}" class="profile ${cfg.active === i ? "chosen" : ""}">${icon(["sun", "moon", "game-controller"][i] || "stack")}<div class="grow">${esc(x.name)}<small>${!i ? "默认方案" : x.apps ? "应用触发" : x.source === "any" ? "手动切换" : x.source === "ac" ? "接通电源" : "电池供电"}${state.applied === i ? " · 已应用" : ""}</small></div>${icon("caret-right")}</button>`).join("")}</div>
<div class="card stack">${field("方案名称", input("p.name", p.name, "text", 'maxlength="32"'))}${line("键盘与灯光", btn("go:1", whole() || noKeyboard() ? keyboardStatus() : light() ? fx[light().zones[0].effect] : "选择设备", "caret-right", "mini"))}${line("电源与风扇", btn("go:2", mode(p.power), "caret-right", "mini"))}${
    cfg.active
      ? `<h3>自动触发条件</h3>${field("电源条件", sel("p.source", { any: "不限", ac: "接通电源", dc: "电池供电" }, p.source))}${field("应用文件名或目录（用分号分隔）", input("p.apps", p.apps, "text", 'placeholder="game.exe;C:\\Games\\;LockApp.exe" maxlength="2048"'))}<div>${line("只在应用位于前台时", sw("p.foreground", p.foreground))}${line("优先于其他方案", sw("p.priority", p.priority))}${line(
          "快捷键",
          sel(
            "p.shortcut",
            Array.from({ length: 10 }, (_, i) =>
              i ? "Ctrl + Shift + " + i : "按列表顺序",
            ),
            p.shortcut,
          ),
        )}</div>`
      : notice("没有匹配规则时，自动切回此方案。默认方案不能删除。")
  }<div class="actions">${btn("save", "保存方案", "floppy-disk")}${btn("apply", "应用当前方案", "play", "primary")}</div></div></div>${notice("自动切换只在本次运行期间生效。启用后将按应用和电源条件切换已保存的方案，保存更改会暂停自动切换。")}</div>`;
}
function widgetSettings() {
  const enable = line(
    "最小化为桌面挂件",
    sw("mini_widget", cfg.mini_widget),
    "点右上角的减号收起，双击挂件返回主窗口",
  );
  if (!cfg.mini_widget) return enable;
  const island = cfg.widget_style === "island";
  const option = (key, label, preview) => `<label class="style-choice">
    <input type="radio" name="widget-style" data-val="widget_style" value="${key}" ${cfg.widget_style === key ? "checked" : ""}>
    <span class="style-preview" aria-hidden="true">${preview}</span><span>${label}</span></label>`;
  const glassPreview = `<i class="style-glass"><svg viewBox="0 0 60 14"><path d="M1 10L8 5L14 8L23 2L33 9L41 6L49 11L59 5"/></svg></i>`;
  const islandPreview = `<i class="style-pill"><i></i><b></b><i></i><b></b></i>`;
  return (
    enable +
    `<fieldset class="widget-choices"><legend>挂件形式</legend>
    <div>${option("glass", "液态玻璃", glassPreview)}${option("island", "灵动岛", islandPreview)}</div>
    <span class="sub">${island ? "屏幕上方显示 CPU、GPU 占用，悬停展开详情，移开自动收起。" : "常驻显示性能曲线、温度和风扇状态。"}</span></fieldset>` +
    (island
      ? ""
      : line(
          "挂件真实桌面折射",
          sw("widget_refraction", cfg.widget_refraction),
          "保存后生效。仅在挂件显示时读取背后区域，在本机处理。截图或录屏可能看不到挂件。",
        ))
  );
}
function settings() {
  return `<div class="stack"><div class="duo"><div class="card">${title("外观与启动")}${line("主题", sel("theme", { dark: "深海", light: "晴空", system: "跟随系统" }, cfg.theme))}${glassSettings()}${line("减少透明效果", sw("solid", cfg.solid))}${line("开机启动", sw("startup", info.startup), "单独设置，立即生效")}${line("开机时隐藏到托盘", sw("start_hidden", cfg.start_hidden))}${line("关闭窗口时保留托盘", sw("minimize", cfg.minimize), "退出请使用托盘菜单")}${widgetSettings()}${info.dellG ? line("Dell G 键 · Fn + F9", sw("g_key", cfg.g_key), "保存后生效，独立于其他快捷键。") + gKeyRow() : ""}${line("全局快捷键", sw("hotkeys", cfg.hotkeys), "保存后启用，会直接应用已保存的方案和模式。")}</div><div class="card">${title("节能与采样")}${line("刷新间隔", sel("interval", { 500: "0.5 秒", 1000: "1 秒", 1500: "1.5 秒", 2000: "2 秒", 5000: "5 秒", 10000: "10 秒" }, cfg.interval))}${line("读取硬盘温度", sw("disks", cfg.disks), "需管理员权限，重启软件后生效")}${line("空闲时调暗", sel("dim_idle", { 0: "从不", 60: "1 分钟", 180: "3 分钟", 300: "5 分钟", 600: "10 分钟" }, cfg.dim_idle))}${line("电池供电时关闭灯光", sw("off_dc", cfg.off_dc))}${line("电池供电时调暗", sw("dim_dc", cfg.dim_dc))}${line("电池供电时暂停动画", sw("pause_fx_dc", cfg.pause_fx_dc))}${line("电池供电时交还风扇", sw("pause_dc", cfg.pause_dc))}</div></div><div class="card stack">${title("设备管理", btn("rescan", "重启并检测", "arrows-clockwise", "mini"))}<div class="between"><strong>${info.admin ? "管理员权限" : "普通用户权限"}</strong>${permissionButton()}</div>${deviceSummary()}${line("固件控制", `<span class="pill">${info.firmware ? "已连接" : info.admin ? "不可用" : "需要管理员权限"}</span>`, `${info.fans} 个风扇 · ${info.sensors.length} 个温度传感器`)}${notice("退出时自动尝试恢复本次接管前的电源模式。键盘颜色、睿频策略和高级固件设置不会自动撤销。")}</div><div class="card stack">${title("配置备份")}<p>保存时会保留上一份有效配置。导入仅更新编辑区，保存前不会替换本机配置。</p><div class="row">${btn("export", "导出配置", "download-simple")}${btn("import", "导入配置", "upload-simple")}${btn("recover", "恢复上次备份", "clock-clockwise")}<input hidden id="file" type="file" accept="application/json,.json"></div></div><div class="between"><div class="row">${btn("hide", "隐藏到托盘", "tray-arrow-down")}${btn("quit", "完全退出", "power")}</div>${btn("save", "保存设置", "floppy-disk", "primary")}</div></div>`;
}
function guide() {
  return `<div class="stack"><div class="hero"><img class="orb" alt="" src="../assets/prism.webp"><div class="hero-info"><div class="eyebrow">LumaDeck · 0.1.5</div><h2>从一个场景开始</h2><p>先选方案，再调整灯光与散热。保存后，点击“应用当前方案”让它生效。</p><div class="actions">${btn("go:4", "编辑方案", "stack", "primary")}${btn("updates", "检查更新", "arrow-square-out")}</div></div></div><div class="card stack">${[
    [
      "我可以只看数据吗？",
      "可以。启动时只读取数据，无需先退出旧版程序。开始控制前，请从托盘退出旧版灯光和风扇工具。",
    ],
    single()
      ? [
          "怎样调整键盘背光？",
          "在键盘与灯光中打开“随方案调整灯光”，选好颜色、亮度和灯效，再点击应用灯光。当前键盘只支持整键同步。",
        ]
      : uncertain()
        ? [
            "怎样检测键盘？",
            "退出其他灯光工具，再到偏好设置的设备管理中重新检测。",
          ]
        : [
            "怎样单独给 WASD 上色？",
            "在键盘与灯光中选好布局，新增灯区，依次点击 W、A、S、D，选择常亮和喜欢的颜色，点击应用灯光。",
          ],
    [
      "为什么风扇和温度显示为空？",
      "点击左下角“以管理员身份运行”并确认系统授权。某些固件不支持控制；没有读到的数据会保留为空。",
    ],
    [
      "怎样设置风扇？",
      "在散热与性能中点“均衡散热”或“强劲散热”，再点“应用散热设置”并确认。观察各风扇增压和转速约 10 秒。“恢复原模式”只停止散热调节。手动编辑时每只风扇都需要曲线。",
    ],
    [
      "怎样停止？",
      "使用侧栏的停止控制，或在系统托盘右键停止。软件会停止灯效发送，并尝试恢复接管前的模式。若要熄灯，请先将灯光亮度调至 0 并应用。",
    ],
    [
      "快捷键怎么用？",
      `在偏好设置里启用并保存。Ctrl + Shift + 数字切换方案，0 回到默认；Ctrl + Alt + 数字选择电源模式。Ctrl + Shift + F9 / F10 / F11 / F12 分别控制自动切换、动态效果、调暗和开关灯。Ctrl + Shift + 加减号调亮度。${info.dellG ? "Dell G 键（Fn + F9）单独开关，需管理员权限和外接电源。" : "F17 切换 G 模式。"}F18 循环切换亮度。`,
    ],
  ]
    .map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`)
    .join(
      "",
    )}</div><div class="card">${title("关于澄控")}<p>独立开源项目，核心应用使用 Rust 编写。硬件支持来自 T-Troll（Rik Lain）及 Alien Tools 贡献者，遵循 MIT 许可证。图标来自 Phosphor Icons。</p><div class="row">${btn("project", "项目主页", "arrow-up-right", "text plain")}${btn("upstream", "原始项目", "arrow-up-right", "text plain")}</div></div></div>`;
}
function update() {
  if (!cfg || morphing) return;
  if (mini) return widgetUpdate();
  if ($("#gameHint")) $("#gameHint").textContent = gKeyText();
  lightFeedback();
  $$("[data-read]").forEach((e) => (e.textContent = pretty(e.dataset.read)));
  $$("[data-chart]").forEach((e) =>
    chart(e, historyData[e.dataset.chart], metric(e.dataset.chart)[3]),
  );
  if ($("#powerLine"))
    $("#powerLine").textContent =
      (live.ac == null ? "电源状态未知" : live.ac ? "已接通电源" : "电池供电") +
      (live.values.battery == null
        ? ""
        : "　·　电量 " + pretty("battery") + "%");
  if ($("#capacity"))
    $("#capacity").textContent =
      live.ramTotal > 0 ? "　·　" + Math.round(live.ramTotal) + " GB 内存" : "";
  if ($("#fanbrief")) $("#fanbrief").innerHTML = fansHTML();
  for (const el of $$("#powerbrief,#modeNow")) el.textContent = liveMode();
  if ($("#powerbrief") && live.conflicts?.length)
    $("#powerbrief").textContent =
      "未接管 · 请退出 " + live.conflicts.join("、");
  if ($("#gHint")) {
    const reason = fanBlock();
    $("#gHint").textContent = reason;
    $("#gHint").hidden = !reason;
    $('[data-act="fan"]').disabled = !!reason || !!state.calibrating;
    $("#fanTemps").innerHTML = thermalSensors()
      .map(
        (s) =>
          `<span class="pill">${esc(sensorName(s.id))} ${pretty(s.id)} °C</span>`,
      )
      .join("");
    $("#fanNote").textContent = state.paused
      ? "显示已暂停，请到实时监测继续采样。"
      : state.power
        ? "转速会逐渐变化，请观察约 10 秒。"
        : state.light
          ? "当前只控制灯光，风扇还未接管。"
          : "当前只读取转速。选择预设并应用后开始调节。";
    $("#boostSummary").textContent = boostSummary() || "暂未读到当前睿频策略。";
  }
  if ($("#sensors")) table();
  if ($("#tempNow"))
    $("#tempNow").textContent =
      sensorName(temperature) + "　" + pretty(temperature) + " °C";
  if ($("#curve") && !$("#curve").matches(":active")) drawCurve();
  if ($("#blocker") && page !== 2) $("#blocker").innerHTML = conflict(false);
  paintKeys();
}
function pick(i) {
  cfg.active = i;
  zone = 0;
  point = 1;
  changed();
  render();
}
function change(el) {
  const k = el.dataset.val;
  if (!k) return;
  let v = el.type === "checkbox" ? el.checked : el.value;
  if (
    el.type === "number" ||
    el.type === "range" ||
    ["interval", "dim_idle", "l.hardware", "p.shortcut"].includes(k)
  )
    v = Number(v);
  if (k === "z.effect" || k === "z.speed") previewEpoch = performance.now();
  const p = profile();
  if (k === "mapDevice" || k === "ledId" || k === "ledName") return;
  if (k.startsWith("map.")) {
    light().custom[k.slice(4)] = v;
    changed();
    if (k === "map.width" && v > 0 && v <= 32) {
      mappingOpen = true;
      render();
    }
    return;
  }
  if (k.startsWith("pos.")) {
    let key = light().custom.keys.find((k2) => k2.id === +k.slice(4));
    if (key && v >= 0 && v <= 1023) {
      key.pos = v;
      changed();
    }
    return;
  }
  if (k === "wholeEnabled" && whole()) {
    p.light = v ? wholeLight() : null;
    zone = 0;
    changed();
    return render();
  }
  if (k === "active") return pick(+v);
  if (k === "zone") {
    zone = +v;
    return render();
  }
  if (k === "fan") {
    fan = +v;
    return render();
  }
  if (k === "temp") {
    temperature = v;
    return render();
  }
  if (k === "startup") {
    el.checked = info.startup;
    return send("startup", { enable: v });
  }
  if (["tcc", "xmp", "acBoost", "dcBoost"].includes(k)) return;
  if (k === "layout") {
    if (+v === 9999) return;
    mappingOpen = false;
    p.light = +v < 0 ? null : newLight(+v);
    zone = 0;
  } else if (k === "useCurve") {
    if (v) editCurve();
    else p.curves = p.curves.filter((c) => c !== selectedCurve());
  } else if (k === "power") p.power = v === "none" ? null : +v;
  else if (k === "limit") {
    while (cfg.max_boost.length <= fan) cfg.max_boost.push(100);
    cfg.max_boost[fan] = v;
  } else if (k === "modeName") cfg.mode_names[p.power] = v;
  else if (k === "below") pref(sensor).below = v === "yes";
  else if (k.startsWith("pref.")) pref(sensor)[k.slice(5)] = v;
  else if (k.startsWith("white.")) light().white[+k.slice(6)] = v;
  else if (k.startsWith("l.")) light()[k.slice(2)] = v;
  else if (k.startsWith("z.")) group()[k.slice(2)] = v;
  else if (k.startsWith("p.")) p[k.slice(2)] = v;
  else if (Object.hasOwn(cfg, k)) cfg[k] = v;
  changed();
  lightFeedback();
  if (el.type === "range") {
    const out = el.closest(".row")?.querySelector("output");
    if (out) out.textContent = v + (el.max === "100" ? "%" : "");
    paintKeys();
    return;
  }
  if (el.type === "color") {
    paintKeys();
    return;
  }
  if (["text", "number"].includes(el.type)) {
    if (k === "p.name")
      $("[data-val=active]").selectedOptions[0].textContent = v;
    return;
  }
  if (k === "theme" || k === "solid") applyTheme();
  if (k === "widget_style") {
    const top = $("main").scrollTop;
    render();
    $("main").scrollTop = top;
    $('[data-val="widget_style"]:checked')?.focus({ preventScroll: true });
    return;
  }
  if (k === "mini_widget" || k === "g_key") return render();
  if (el.type !== "checkbox" || k === "useCurve") render();
}
function save(next) {
  if (!window.ipc) return toast("仅桌面版支持本机配置", true);
  afterSave = next;
  send("save", { config: cfg });
}
function saveFile(data, type, name) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(new Blob([data], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
function action(key) {
  let [act, ...rest] = key.split(":");
  const arg = rest.join(":"),
    i = +arg,
    p = profile(),
    l = light(),
    val = (id) => +document.querySelector(`[data-val="${id}"]`).value;
  switch (act) {
    case "preset":
      return coolingPreset(arg);
    case "showBoost":
      $("#boostCard").scrollIntoView({
        block: "center",
        behavior: reducedMotion.matches ? "instant" : "smooth",
      });
      return;
    case "switchPermission": {
      if (active() || state.calibrating)
        return toast("请先停止硬件控制，再切换权限。", true);
      const switchNow = () => send("switchPermission");
      const next = info.admin ? "切换为普通权限" : "以管理员身份运行";
      return modal(
        next + "？",
        (dirty ? "先保存当前编辑，再" : "将") +
          "重新打开澄控。" +
          (info.admin
            ? "普通权限下不读取固件风扇转速。"
            : "请在 Windows 授权窗口中选择“是”。取消授权会保留当前窗口。"),
        () => (dirty ? save(switchNow) : switchNow()),
        dirty ? "保存并切换" : "重新打开",
      );
    }
    case "retryGameKey":
      return send("retryGameKey");
    case "pinWidget":
      return send("window", { action: "pin" });
    case "hideWidget":
      return send("window", { action: "minimize" });
    case "expandWidget":
    case "minimize": {
      if (morphing) return;
      if (act === "minimize" && !cfg.mini_widget)
        return send("window", { action: "minimize" });
      return send("window", {
        action: act === "minimize" ? "widget" : "expand",
        style: cfg.widget_style,
        animate: !reducedMotion.matches,
      });
    }
    case "maximize":
      return send("window", { action: act });
    case "close":
      return send("close");
    case "resetBlur":
      cfg.glass_blur = DEFAULT_BLUR;
      changed();
      return updateGlass();
    case "go":
      return go(i);
    case "save":
      return save();
    case "pick":
      return pick(i);
    case "metric":
      sensor = arg;
      hidden = !!cfg.prefs[arg]?.hidden;
      return go(3);
    case "confirm":
      $("#dialog").close();
      return confirmAction?.();
    case "cancel":
      return $("#dialog").close();
    case "labels":
      showKeys = !showKeys;
      return render();
    case "color":
      group().a = arg;
      break;
    case "makeMap":
    case "editMap": {
      const d = info.devices.find((d) => d.id === val("mapDevice"));
      if (!d) return;
      let base =
        act === "editMap" && l
          ? structuredClone(layout())
          : {
              device: d.id,
              name: "我的灯位",
              model: "自定义",
              width: 16,
              keys: [],
            };
      if (base.device !== d.id) return toast("请先选择同一台设备。", true);
      if (act === "editMap") {
        base.keys.forEach((k, i) => {
          k.pos = i;
        });
        base.width = Math.min(32, base.width);
      }
      p.light = { ...newLight(0), device: d.id, layout: 9999, custom: base };
      zone = 0;
      mappingOpen = true;
      break;
    }
    case "insertKey": {
      const id = val("ledId"),
        map = l.custom;
      let name = $("[data-val=ledName]").value.trim() || "灯位 " + id;
      let d = info.devices.find((d) => d.id === l.device);
      if (!d) return toast("未检测到设备");
      let max = { 4: 63, 5: 191, 8: 191, 2: 23, 3: 23, 6: 23 }[d.api] ?? 7;
      if (
        !Number.isInteger(id) ||
        id < 0 ||
        id > max ||
        map.keys.some((k) => k.id === id)
      )
        return toast("请输入 0 至 " + max + " 中未使用的灯号", true);
      let pos = 0;
      while (map.keys.some((k) => k.pos === pos)) pos++;
      map.keys.push({
        id,
        name,
        pos,
        flags: d.api === 4 && id === 4 ? 1 : 0,
        vk: /^[0-9A-Za-z]$/.test(name) ? name.toUpperCase().charCodeAt(0) : 0,
      });
      mappingOpen = true;
      break;
    }
    case "dropKey":
      l.custom.keys = l.custom.keys.filter((k) => k.id !== i);
      for (const z of l.zones) z.ids = z.ids.filter((n) => n !== i);
      mappingOpen = true;
      break;
    case "testLamp": {
      if (live.rgbConflicts?.length)
        return toast("请先退出 " + live.rgbConflicts.join("、"), true);
      const only = structuredClone(l);
      only.custom.keys = only.custom.keys.filter((k) => k.id === i);
      only.zones = [{ ...defaultZone(), effect: "static", a: "#38c6ff" }];
      only.hardware = -1;
      only.indicators = true;
      only.brightness = 20;
      return modal(
        "试亮灯号 " + i + "？",
        "将停止当前动态灯效，并向所选设备发送低亮度蓝色。亮度可能作用于整台设备，颜色可能保持。",
        () => send("testLamp", { light: only }),
        "发送试色",
      );
    }
    case "clearKeys":
      group().ids = [];
      break;
    case "addZone":
      l.zones.push({
        ...defaultZone(),
        effect: "static",
        a: presetColors[l.zones.length % 6],
      });
      zone = l.zones.length - 1;
      break;
    case "removeZone":
      l.zones.splice(zone, 1);
      zone = 0;
      break;
    case "key":
      if (!l || page !== 1) return;
      let a = group().ids;
      if (a.includes(i)) a.splice(a.indexOf(i), 1);
      else a.push(i);
      break;
    case "toggleHide":
      pref(sensor).hidden = !hidden;
      hidden = !hidden;
      break;
    case "hidden":
      hidden = !hidden;
      sensor = ids().find((id) => !!cfg.prefs[id]?.hidden === hidden) || sensor;
      return render();
    case "resetOne":
      historyData[sensor] = [];
      return send("reset", { id: sensor });
    case "reset":
      historyData = {};
      return send("reset");
    case "point":
      point = i;
      return drawCurve();
    case "newpoint": {
      const c = curve();
      let j = 1;
      for (let k = 2; k < c.length; k++)
        if (c[k][0] - c[k - 1][0] > c[j][0] - c[j - 1][0]) j = k;
      if (
        !insertPoint(
          Math.round((c[j - 1][0] + c[j][0]) / 2),
          Math.round((c[j - 1][1] + c[j][1]) / 2),
        )
      )
        return toast("已经达到节点上限", true);
      break;
    }
    case "delpoint":
      if (!point || point === curve().length - 1)
        return toast("起点和终点需要保留");
      editCurve();
      curve().splice(point, 1);
      point--;
      break;
    case "defaultCurve":
      editCurve();
      selectedCurve().points = newPoints();
      break;
    case "clearFan":
      p.curves = p.curves.filter((c) => c.fan !== fan);
      break;
    case "calibrate":
      return modal(
        "校准风扇 " + (fan + 1) + "？",
        "会暂时进入手动模式，逐步增加这只风扇的转速并提高噪声。请保持插电、空闲。约需 1 分钟，可随时停止。完成后尝试恢复原模式，测量结果需要另行保存。",
        () => send("calibrate", { n: fan }),
        "开始测量",
      );
    case "resetLimit":
      while (cfg.max_boost.length <= fan) cfg.max_boost.push(100);
      cfg.max_boost[fan] = 100;
      break;
    case "copy":
    case "new":
      if (cfg.profiles.length >= 40) return toast("最多可保存 40 个方案");
      let q =
        act === "copy"
          ? structuredClone(p)
          : newProfile("新方案", l?.custom ? -1 : (l?.layout ?? -1));
      q.name =
        act === "copy"
          ? q.name.slice(0, 24) + " 副本"
          : "新方案 " + (cfg.profiles.length + 1);
      q.apps = "";
      q.source = "any";
      q.shortcut = 0;
      cfg.profiles.push(q);
      return pick(cfg.profiles.length - 1);
    case "remove":
      return modal(
        "移除这个方案？",
        p.name + " 将从编辑区移除，保存后生效。",
        () => {
          cfg.profiles.splice(cfg.active, 1);
          pick(0);
        },
        "移除",
      );
    case "apply":
    case "lights":
    case "fan": {
      const needsFan = act === "fan" || (act === "apply" && p.power !== null),
        needsLight = act === "lights" || (act === "apply" && !!l);
      if (needsFan && p.power === 171 && gReason())
        return toast(mode(171) + "：" + gReason(), true);
      if (!needsFan && !needsLight && state.gActive)
        return modal(
          "退出 G 模式？",
          "将停止当前控制并恢复原先的档位。",
          () => send("stop"),
          "恢复原模式",
        );
      if (!needsFan && !needsLight)
        return toast("请先选择灯光设备或电源模式。", true);
      if (needsLight && noKeyboard())
        return toast("请先在设备管理中重新检测键盘。", true);
      if (needsLight && !info.devices.some((d) => d.id === l?.device))
        return toast("请先选择已连接的灯光设备。", true);
      if (needsFan && !info.firmware)
        return toast("固件控制不可用，请检查管理员权限。", true);
      const blocks = [
        ...new Set([
          ...(needsFan ? live.conflicts || [] : []),
          ...(needsLight ? live.rgbConflicts || [] : []),
        ]),
      ];
      if (blocks?.length)
        return modal(
          "请先退出其他控制程序",
          blocks.join("、") + " 正在运行。请从托盘退出这些程序，稍后重新应用。",
          () => {},
          "知道了",
        );
      if (needsFan && fanBlock(p))
        return modal(
          "暂时无法应用散热",
          fanBlock(p),
          () => go(2),
          "去设置散热",
        );
      let text = [
        needsLight
          ? `灯光：${fx[l.zones[0].effect]}，亮度 ${l.brightness}%。停止后可能保留最后的颜色。`
          : "",
        needsLight && whole() ? "整块键盘将同步变色。" : "",
        needsLight && whole() && !["static", "off"].includes(l.zones[0].effect)
          ? live.ac === false && cfg.pause_fx_dc
            ? "电池供电，动画会暂停。"
            : "动态灯效需要澄控保持运行，可缩小为挂件。"
          : "",
        needsFan ? "散热：" + mode(p.power) + "。退出时尝试恢复原模式。" : "",
        needsFan && p.power === 0
          ? `将接管 ${info.fans} 只风扇，按温度变化调速。`
          : "",
        needsFan && p.power !== 0 ? boostSummary() : "",
        "先保存全部编辑，再发送以上设置。",
      ]
        .filter(Boolean)
        .join("\n");
      return modal(
        "应用「" + p.name + "」",
        text,
        () => save(() => send(act, { profile: profile(), n: cfg.active })),
        "保存并应用",
      );
    }
    case "boost":
      return modal(
        "更改当前电源计划？",
        "将分别修改插电和电池供电的睿频策略。退出后仍会保留。",
        () => send("boost", { n: val("acBoost"), dc: val("dcBoost") }),
      );
    case "tcc":
    case "xmp":
      return modal(
        "修改固件设置？",
        `将${act === "tcc" ? "温度上限" : "内存 XMP"}设为 ${val(act)}。此操作可能影响系统稳定性，退出后不会自动恢复。`,
        () => send(act, { n: val(act) }),
      );
    case "auto":
      if (state.auto) return send("auto");
      return modal(
        "开启自动切换？",
        "将保存所有方案并允许本次运行按规则自动应用灯光和风扇设置。没有匹配项时应用默认方案。",
        () => save(() => send("auto")),
        "保存并开启",
      );
    case "recover":
      return modal(
        "恢复上一份有效配置？",
        "将停止接管并替换当前编辑区和已保存配置。",
        () => send("recover"),
        "恢复",
      );
    case "rescan":
      return modal(
        "保存并重启澄控？",
        "当前控制会停止。重启后将重新读取硬件。",
        () => save(() => send("rescan")),
        "重新检测",
      );
    case "export":
      return saveFile(
        JSON.stringify(cfg, null, 2),
        "application/json",
        "LumaDeck.json",
      );
    case "import":
      return $("#file").click();
    case "csv":
      return saveFile(
        "\ufeff名称,当前,最低,最高,单位\r\n" +
          ids()
            .map((id) =>
              [
                '"' +
                  sensorName(id)
                    .replace(/"/g, '""')
                    .replace(/^[=+@-]/, "'$&") +
                  '"',
                live.values[id] ?? "",
                ...(range[id] || ["", ""]),
                metric(id)[2],
              ].join(","),
            )
            .join("\r\n"),
        "text/csv",
        "LumaDeck.csv",
      );
    case "quit":
      if (dirty)
        return modal(
          "放弃未保存的更改？",
          "退出后将停止控制。",
          () => send("quit"),
          "退出",
        );
      return send("quit");
    default:
      return send(act);
  }
  changed();
  render();
}
window.receive = (m) => {
  switch (m.type) {
    case "islandState":
      if (islandActive && !morphing && islandOpen === m.open) {
        $("#widget").classList.toggle("detailed", m.open);
        if (islandKeyboard && m.open)
          $('[data-act="pinWidget"]').focus({ preventScroll: true });
      }
      return;
    case "widgetState":
    case "widgetMotion":
    case "widgetPin":
      return widgetState(m);
    case "lightFrame":
      lightReport = {
        ...lightReport,
        frames: m.frame,
        rgb: m.rgb,
        dark: m.dark,
        dimmed: m.dimmed,
      };
      if (!mini && page <= 1 && !document.hidden) paintKeys();
      break;
    case "gameNotice":
      toast(m.text, !!m.failed);
      break;
    case "gameKeyStatus":
      keyStatus = m;
      render();
      toast(
        m.registered
          ? "G 键已就绪"
          : "未能注册 G 键，请检查权限和其他控制程序。",
        !m.registered,
      );
      break;
    case "material":
      document.documentElement.dataset.material = m.kind;
      if (diagnostic) window.lensStatus = m.code;
      if (m.failed) toast("桌面折射暂不可用，已切换到系统背景", true);
      if (cfg) updateGlass();
      break;
    case "windowState":
      maximized = m.maximized;
      syncFrame();
      break;
    case "closeRequested":
      if ($("#dialog").open) $("#dialog").close();
      if (cfg) action("quit");
      else send("quit");
      break;
    case "init":
      keyStatus = { enabled: m.gKeyEnabled, registered: m.gKeyRegistered };
      diagnostic = m.diagnostic === true;
      info = m.info;
      if (info.keyboard) {
        info = {
          ...info,
          devices: info.devices.filter(
            (d) => !internal(d.id) || d.id === info.keyboard.device,
          ),
        };
      }
      layouts = m.layouts;
      layoutPreview =
        layouts.find((l) => l.model.includes("G16 7630")) || layouts[0];
      zone = 0;
      cfg = initConfig(m.config);
      render();
      break;
    case "sample":
      if (!m.data?.values) return;
      lightReport = { ...m, rgb: lightReport.rgb };
      live = m.data;
      range = m.range || {};
      for (const [id, v] of Object.entries(live.values)) {
        let h = (historyData[id] ??= []);
        h.push(v);
        if (h.length > 60) h.shift();
      }
      if (!lastSample) {
        render();
        if (diagnostic)
          requestAnimationFrame(() =>
            send("smoke", {
              width: innerWidth,
              customSelect: CSS.supports("appearance: base-select"),
              admin: info.admin,
              firmware: info.firmware,
              fans: info.fans,
              rpm: Array.from(
                { length: info.fans },
                (_, i) => live.values["rpm:" + i],
              ),
              currentPower: live.power,
              fanPercent: Array.from(
                { length: info.fans },
                (_, i) => live.values["percent:" + i],
              ),
              fanBoost: Array.from(
                { length: info.fans },
                (_, i) => live.values["boost:" + i],
              ),
              fanMode: $("#powerbrief")?.textContent,
              cpuBoost: live.cpuBoost,
              keyboard: light()?.device ?? info.keyboard?.device ?? null,
              keyboardKind: info.keyboard?.kind,
              zones: light()?.zones.length ?? 0,
              wholePreview: !!$(".whole-preview"),
              effect: light()?.zones[0].effect,
              brightness: light()?.brightness,
              permission: $("[data-act=switchPermission]")?.title,
              title: $("#top h1")?.textContent,
              material: document.documentElement.dataset.material,
              panes: $$(".glass-pane.lg-glass").length,
              dellG: info.dellG,
              gProfile: cfg.profiles.find((p) => p.power === 171)?.name,
              controls: $$(".frame-button").length,
              blur: cfg.glass_blur ?? DEFAULT_BLUR,
              metrics: $$("[data-read]").length,
              model: !!info.model,
              keys: $$("[data-led]").length,
            }),
          );
      } else update();
      lastSample = Date.now();
      break;
    case "calibrated":
      while (cfg.max_boost.length <= m.fan) cfg.max_boost.push(100);
      cfg.max_boost[m.fan] = m.best;
      changed();
      render();
      toast(`测得 ${m.rpm} RPM，建议上限 ${m.best}。请保存设置。`);
      break;
    case "validated":
      cfg = m.config;
      zone = 0;
      changed();
      go(4);
      toast("配置已导入编辑区，快捷键默认关闭");
      break;
    case "saved":
      if (m.gKeyEnabled !== undefined)
        keyStatus = { enabled: m.gKeyEnabled, registered: m.gKeyRegistered };
      if (m.recover) {
        cfg = initConfig(m.config);
        zone = 0;
      }
      dirty = false;
      render();
      toast(
        m.recover
          ? "已恢复上次备份"
          : page === 2 && !afterSave
            ? "已保存。点击应用散热设置后生效。"
            : page === 1 && !afterSave
              ? "已保存，点击应用灯光后切换。"
              : "已保存到本机",
      );
      {
        let f = afterSave;
        afterSave = null;
        f?.();
      }
      break;
    case "state": {
      const before = state;
      state = m;
      if (m.light && (m.frames === 1 || !before.light)) {
        previewEpoch = performance.now();
        lightReport = {
          rgb: lightReport.rgb,
          dimmed: lightReport.dimmed,
          dark: lightReport.dark,
          frames: m.frames,
          fxPaused: live.ac === false && cfg.pause_fx_dc,
        };
      }
      lightFeedback();
      widgetUpdate();
      live.targets = m.targets || [];
      status();
      if (cfg && [0, 2].includes(page)) update();
      if (
        !editing &&
        [2, 3, 4].includes(page) &&
        (before.paused !== m.paused ||
          before.power !== m.power ||
          before.manual !== m.manual ||
          before.gActive !== m.gActive ||
          before.calibrating !== m.calibrating ||
          before.auto !== m.auto ||
          before.applied !== m.applied)
      )
        render();
      break;
    }
    case "startup":
      info.startup = m.value;
      render();
      toast(m.value ? "已开启开机启动" : "已关闭开机启动");
      break;
    case "select":
      if (m.id) action("metric:" + m.id);
      break;
    case "error":
      afterSave = null;
      toast(m.text, true);
      break;
    case "note":
      toast(m.text);
      break;
  }
};
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (el && !el.disabled) action(el.dataset.act);
});
document.addEventListener("input", (e) => {
  if (["range", "text", "number", "color"].includes(e.target.type))
    change(e.target);
});
document.addEventListener("change", async (e) => {
  let el = e.target;
  if (el.id === "file") {
    try {
      let f = el.files[0];
      if (!f || f.size > 1024 * 1024) throw Error();
      let data = JSON.parse(await f.text());
      send("validate", { config: data });
    } catch {
      toast("无法导入配置，请检查文件。", true);
    }
    return;
  }
  if (!["text", "range", "number", "color"].includes(el.type)) change(el);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("[role=button]")) e.target.click();
  if (e.ctrlKey && e.key === "s") {
    e.preventDefault();
    save();
  }
});
window.addEventListener("resize", () => {
  update();
  if (mini && !morphing) updateGlass();
});
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
  if (cfg) applyTheme();
});
setInterval(() => {
  if (
    cfg &&
    !mini &&
    !morphing &&
    page <= 1 &&
    light() &&
    !document.hidden &&
    !matchMedia("(prefers-reduced-motion:reduce)").matches
  )
    paintKeys();
}, 150);
function mapEditor() {
  const l = light(),
    custom = l?.custom,
    dev = info.devices.find((d) => d.id === l?.device);
  const devices = Object.fromEntries(
    info.devices.map((d) => [d.id, deviceName(d)]),
  );
  if (!info.devices.length) return "";
  return `<details class="card" id="mapEditor" ${mappingOpen ? "open" : ""}><summary>手动匹配灯位与网格</summary><div class="stack">${notice("同一机型可能使用不同键盘。自定义布局只记录你选中的设备和灯号。单灯试色会改动灯光和亮度，先退出其他控制工具。")}
<div class="row">${sel("mapDevice", devices, dev?.id || info.devices[0].id)}${btn("makeMap", "新建空白布局", "plus", "mini")}${l && dev && !custom ? btn("editMap", "复制现有灯位", "copy", "mini") : ""}</div>
${
  custom
    ? `<div class="fields">${field("布局名称", input("map.name", custom.name, "text", 'maxlength="32"'))}${field("每行灯位数", input("map.width", custom.width, "number", 'min="1" max="32"'))}</div>
<div class="mapping">${field("灯号", input("ledId", nextLamp(custom), "number", 'min="0" max="191"'))}${field("显示名称", input("ledName", "", "text", 'placeholder="例如 W、左侧灯带" maxlength="24"'))}${btn("insertKey", "加入网格", "plus", "mini")}</div>
<div class="map-scroll">${custom.keys.map((k) => `<div class="line"><strong>${k.id} · ${esc(k.name)}</strong>${input("pos." + k.id, k.pos, "number", 'min="0" max="1023" title="网格序号，从 0 开始"')}${btn("testLamp:" + k.id, "试色", "lightbulb", "mini", !!(k.flags & 1))}${btn("dropKey:" + k.id, "移除", "minus", "mini")}</div>`).join("")}</div><p>网格位置从 0 开始。英文单字母和数字自动关联对应按键。试色使用 20% 亮度，电源键不参与。插入至少一盏灯才能保存。</p>`
    : ""
}</div></details>`;
}
function nextLamp(map) {
  for (let n = 0; n < 192; n++) if (!map.keys.some((k) => k.id === n)) return n;
  return 0;
}
function deviceName(d) {
  return (
    (d.name || (d.api === 5 ? "键盘灯光接口" : "设备")) +
    " · " +
    (d.id >>> 16).toString(16).padStart(4, "0").toUpperCase() +
    ":" +
    (d.id & 65535).toString(16).padStart(4, "0").toUpperCase()
  );
}
let mappingOpen = false;

window.addEventListener("resize", () => {
  if (cfg) updateGlass();
});
reducedGlass.addEventListener("change", () => {
  if (cfg) updateGlass();
});
$("#edges").innerHTML = ["n", "ne", "e", "se", "s", "sw", "w", "nw"]
  .map((edge) => `<i data-edge="${edge}" style="cursor:${edge}-resize"></i>`)
  .join("");
const canDrag = (target) =>
  target.closest("#top, .brand, #widget") &&
  !target.closest("button,select,input,label,a,.toolbar,.frame-controls");
let windowDrag;
document.addEventListener("pointerdown", (e) => {
  windowDrag = null;
  if (e.button !== 0 || !e.isPrimary || $("#dialog").open) return;
  if (e.target.dataset.edge && !maximized) {
    e.preventDefault();
    return send("window", { action: "resize", edge: e.target.dataset.edge });
  }
  if (canDrag(e.target)) {
    windowDrag = [e.screenX, e.screenY];
    e.target.setPointerCapture(e.pointerId);
  }
});
document.addEventListener("pointermove", (e) => {
  if (!windowDrag || !(e.buttons & 1)) return;
  if (Math.hypot(e.screenX - windowDrag[0], e.screenY - windowDrag[1]) < 3)
    return;
  windowDrag = null;
  if (e.target.hasPointerCapture(e.pointerId))
    e.target.releasePointerCapture(e.pointerId);
  send("window", { action: "drag" });
});
for (const event of ["pointerup", "pointercancel", "blur"])
  window.addEventListener(event, () => {
    windowDrag = null;
  });
document.addEventListener("dblclick", (e) => {
  if (e.button === 0 && canDrag(e.target))
    mini ? action("expandWidget") : send("window", { action: "maximize" });
});
send("ready");
