import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createPortal, flushSync } from "react-dom";
import { Glass, Switch, Slider, Button } from "glisse";

// A single React root owns the material and controls. The app retains its routing,
// keyboard map, chart canvases and all hardware actions. No polling or desktop copy.
const root = createRoot(document.createDocumentFragment());
const slots = new WeakMap();
let serial = 0;
let pageParts = [];
let blurHost;
function surface(parent) {
  let slot = slots.get(parent);
  if (!slot) {
    slot = document.createElement("div");
    slot.className = "glass-layer";
    slot.setAttribute("aria-hidden", "true");
    parent.prepend(slot);
    slots.set(parent, slot);
  }
  return createPortal(
    <Glass className="glass-pane" style={{ borderRadius: "inherit" }} />,
    slot,
  );
}
function SettingSwitch({ field, onChange, label }) {
  const [checked, setChecked] = useState(field.checked);
  return (
    <Switch
      aria-label={label}
      data-val={field.dataset.val}
      checked={checked}
      onCheckedChange={(next) => {
        field.checked = next;
        onChange(field);
        setChecked(field.checked);
      }}
    />
  );
}
let onLevel;
function draw(level, disabled) {
  const slider =
    blurHost &&
    createPortal(
      <Slider
        id="glassBlur"
        aria-label="背景模糊程度"
        aria-describedby="blurHint"
        aria-valuetext={level + "%"}
        value={level}
        disabled={disabled}
        min={0}
        max={100}
        step={1}
        onValueChange={onLevel}
      />,
      blurHost,
    );
  flushSync(() =>
    root.render(
      <>
        {pageParts}
        {slider}
      </>,
    ),
  );
}
function mount({ change, level, disabled, setLevel }) {
  onLevel = setLevel;
  const panes = [
    ...document.querySelectorAll(
      "#widget, #selection, #top .toolbar, #top .frame-controls, #page :is(.card:not(details),.hero,.profile)",
    ),
  ];
  pageParts = panes.map(surface);
  for (const field of document.querySelectorAll("#page input.switch")) {
    const label =
      field.closest("label")?.querySelector("strong")?.textContent ||
      field.closest("label")?.textContent.trim() ||
      field.dataset.val;
    const target = document.createElement("span");
    target.className = "toggle-host";
    field.replaceWith(target);
    pageParts.push(
      createPortal(
        <SettingSwitch field={field} label={label} onChange={change} />,
        target,
        "switch-" + ++serial,
      ),
    );
  }
  for (const el of document.querySelectorAll("#page button.primary")) {
    const target = document.createElement("span");
    target.className = "action-host";
    const svg = el.querySelector("svg");
    const icon = svg ? (
      <span
        className="action-glyph"
        dangerouslySetInnerHTML={{ __html: svg.outerHTML }}
      />
    ) : null;
    el.replaceWith(target);
    pageParts.push(
      createPortal(
        <Button
          icon={icon}
          variant="filled"
          size="lg"
          data-act={el.dataset.act}
          disabled={el.disabled}
          title={el.title}
        >
          {el.textContent}
        </Button>,
        target,
        "action-" + ++serial,
      ),
    );
  }
  blurHost = document.querySelector("#blurHost");
  draw(level, disabled);
}
window.liquid = { mount, draw };
