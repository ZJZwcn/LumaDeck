// Synthetic samples only. Exercise the actual compact HWND without opening a board.
(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const stage = (name) =>
    send("stage", {
      name,
      width: innerWidth,
      height: innerHeight,
      mini,
      open: islandOpen,
      kind: document.documentElement.dataset.material,
      text: $("#widget").innerText,
      fit:
        (!islandActive ||
          ($("#widget").offsetWidth === innerWidth &&
            $("#widget").offsetHeight === innerHeight)) &&
        $("#widget").scrollHeight < innerHeight + 1 &&
        $("#widget").scrollWidth < innerWidth + 1,
    });
  async function until(fn) {
    for (let i = 0; i < 80; i++) {
      if (fn()) return;
      await wait(35);
    }
    throw Error("transition timeout");
  }
  try {
    cfg.widget_style = "island";
    cfg.widget_refraction = true;
    cfg.mini_widget = true;
    cfg.theme = "light";
    info.fans = 2;
    info.sensors = [
      { id: "temp:257", name: "CPU" },
      { id: "temp:258", name: "GPU" },
    ];
    render();
    for (let i = 0; i < 31; i++)
      receive({
        type: "sample",
        data: {
          power: 161,
          ac: true,
          values: {
            cpu: Math.round(34 + 15 * Math.sin(i * 0.42)),
            gpu: Math.round(64 + 17 * Math.cos(i * 0.53)),
            ram: Math.round(49 + 5 * Math.sin(i * 0.38)),
            "temp:257": 57,
            "temp:258": 49,
            "rpm:0": 2380,
            "rpm:1": 2650,
          },
        },
      });
    action("minimize");
    await until(() => mini && islandActive);
    stage("ready");
    await wait(850);
    stage("pill");
    await wait(1150);
    const el = $("#widget");
    el.dispatchEvent(new PointerEvent("pointerenter"));
    await until(() => el.classList.contains("detailed"));
    await wait(420);
    stage("details");
    await wait(950);
    el.dispatchEvent(new PointerEvent("pointerleave"));
    await until(() => !islandOpen && innerHeight <= 50);
    await wait(240);
    stage("closed");
    await wait(650);
    action("expandWidget");
    await until(() => !mini && innerWidth > 850);
    cfg.widget_style = "glass";
    cfg.widget_refraction = false;
    action("minimize");
    await until(() => mini && !islandActive);
    await wait(350);
    stage("glass");
    await wait(450);
    action("expandWidget");
    await until(() => !mini && innerWidth > 850);
    cfg.widget_style = "island";
    action("minimize");
    await until(() => mini && islandActive);
    await wait(370);
    stage("again");
    await wait(500);
    peekIsland(true);
    await wait(90);
    action("expandWidget");
    await until(() => !mini && innerWidth > 850);
    stage("finished");
  } catch (e) {
    send("stage", {
      name: "error",
      reason: String(e),
      mini,
      islandActive,
      width: innerWidth,
      height: innerHeight,
    });
  }
})();
