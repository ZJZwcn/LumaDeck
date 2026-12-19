// Hardware-free WebView2 material fixture. Capture only the test window over a known background.
(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const stage = (name) =>
    send("stage", {
      name,
      width: innerWidth,
      height: innerHeight,
      kind: document.documentElement.dataset.material,
      code: window.lensStatus,
      mini,
      fit: $("#widget").scrollHeight <= innerHeight + 1,
    });
  try {
    cfg.widget_refraction = true;
    cfg.theme = "dark";
    cfg.solid = false;
    cfg.glass_blur = 40;
    info.fans = 2;
    info.sensors = [
      { id: "temp:257", name: "CPU" },
      { id: "temp:258", name: "GPU" },
    ];
    render();
    for (let i = 0; i < 32; i++)
      receive({
        type: "sample",
        data: {
          power: 161,
          ac: true,
          values: {
            cpu: 36 + 13 * Math.sin(i * 0.3) + 5 * Math.sin(i * 1.2),
            gpu: 55 + 22 * Math.sin(i * 0.52) + 12 * Math.sin(i * 0.25),
            ram: 54 + 4 * Math.sin(i * 0.34),
            "temp:257": 54,
            "temp:258": 46,
            "rpm:0": 2320,
            "rpm:1": 2850,
          },
        },
      });
    action("minimize");
    for (let i = 0; i < 80 && !mini; i++) await wait(30);
    if (!mini) throw Error("No compact window");
    stage("ready");
    await wait(1100);
    for (const [name, theme, level, solid] of [
      ["dark", "dark", 40, false],
      ["light", "light", 40, false],
      ["lightMove", "light", 40, false],
      ["split", "light", 40, false],
      ["paper", "light", 40, false],
      ["edge", "light", 15, false],
      ["blur", "light", 90, false],
      ["off", "light", 40, false],
      ["solid", "light", 40, true],
    ]) {
      cfg.widget_refraction = name !== "off";
      cfg.theme = theme;
      cfg.glass_blur = level;
      cfg.solid = solid;
      applyTheme();
      await wait(380);
      stage(name);
      await wait(900);
    }
    cfg.solid = false;
    cfg.widget_refraction = true;
    applyTheme();
    await wait(240);
    action("pinWidget");
    await wait(150);
    if ($('[data-act="pinWidget"]').getAttribute("aria-pressed") !== "true")
      throw Error("pin");
    action("expandWidget");
    for (let i = 0; i < 65 && mini; i++) await wait(30);
    if (mini || innerWidth < 850) throw Error("expand");
    await wait(120);
    stage("finished");
  } catch (e) {
    send("stage", { name: "error", reason: String(e) });
  }
})();
