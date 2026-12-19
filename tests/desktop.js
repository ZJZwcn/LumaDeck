// Read-only desktop integration run. The Rust host rejects hardware and config commands here.
(async () => {
  const dwell = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const stage = async (name, ms = 850) => {
    await dwell(220);
    send("stage", {
      name,
      material: document.documentElement.dataset.material,
      title: $("#top h1").innerText,
      level: cfg.glass_blur,
      panes: $$(".glass-pane").length,
      switches: $$(".lg-switch").length,
      reason: $("#gHint")?.textContent,
    });
    await dwell(ms);
  };
  try {
    cfg = defaults();
    cfg.theme = "light";
    cfg.solid = false;
    render();
    // Let the first visible WebView frame settle after the host resizes.
    await dwell(800);
    await stage("light-overview", 700);
    await go(5);
    for (const level of [0, 15, 40, 100]) {
      const slider = $("#glassBlur");
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(slider, level);
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await stage("blur" + level);
    }
    cfg.glass_blur = 40;
    pick(2);
    await go(2);
    await stage("cooling");
    cfg.theme = "dark";
    pick(0);
    await go(0);
    await stage("overview");
    send("stage", { name: "finished" });
  } catch (e) {
    send("stage", { name: "error", error: String(e) });
  }
})();
