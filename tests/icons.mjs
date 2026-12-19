import { readFileSync, writeFileSync } from "node:fs";
const icons = {};
for (const id of "squares-four keyboard wind pulse stack gear-six question laptop plug battery-charging battery-full lightning cpu memory graphics-card hard-drive thermometer fan caret-right caret-down arrow-right arrow-up-right arrow-clockwise arrows-clockwise gauge sun moon eye eye-slash plus minus x copy trash pencil sliders-horizontal palette lightbulb monitor headphones music-notes waves fire snowflake power play pause stop floppy-disk check warning-circle info clock clock-clockwise download-simple upload-simple bell lock-simple lock-simple-open magic-wand game-controller leaf rocket-launch compass desktop-tower chart-line chart-line-up sidebar speedometer broadcast sparkle dots-three circle-half funnel activity cloud-sun shield-check toggle-left list paint-brush rainbow lightning-slash mouse simple-logo command arrow-counter-clockwise check-circle globe user gear wrench speaker-high timer package cube infinity circle arrow-square-out folder-open plus-circle minus-circle app-window plug-charging desktop usb video-camera".split(
  " ",
)) {
  try {
    icons[id] = readFileSync(
      "node_modules/@phosphor-icons/core/assets/regular/" + id + ".svg",
      "utf8",
    ).trim();
  } catch {
    console.warn("skip", id);
  }
}
writeFileSync("ui/icons.js", "const icons=" + JSON.stringify(icons) + ";");
