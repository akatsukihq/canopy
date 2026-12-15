// @vitest-environment jsdom
import assert from "node:assert/strict";
import React, { useState } from "react";
import { test } from "vitest";
import { SettingsPanel } from "../components/SettingsPanel.tsx";
import { button, click, field, fill, mountTool, setupReactTools } from "./helpers/react-tools.mjs";

setupReactTools();

test("SettingsPanel rows retain defaults, edits, additions, removals, and keyboard focus", async () => {
  let settings;
  const spec = {
    fields: {
      headers: {
        kind: "rows",
        label: "Headers",
        keyLabel: "Header name",
        valueLabel: "Header value",
        default: [{ key: "Accept", value: "application/json" }],
      },
    },
  };
  function Harness() {
    const [values, setValues] = useState({});
    settings = values;
    return React.createElement(SettingsPanel, {
      spec,
      values,
      onChange: (key, value) => setValues((current) => ({ ...current, [key]: value })),
    });
  }
  await mountTool(React.createElement(Harness));
  assert.equal(field("Header name 1").value, "Accept");
  await fill(field("Header value 1"), "text/html");
  assert.deepEqual(settings.headers, [{ key: "Accept", value: "text/html" }]);

  await click(button("Add row"));
  assert.equal(document.activeElement, field("Header name 2"));
  await fill(field("Header name 2"), "X-Environment");
  await fill(field("Header value 2"), "preview");
  assert.deepEqual(settings.headers, [
    { key: "Accept", value: "text/html" },
    { key: "X-Environment", value: "preview" },
  ]);

  await click(button("Remove row 1"));
  assert.equal(document.activeElement, field("Header name 1"));
  assert.deepEqual(settings.headers, [{ key: "X-Environment", value: "preview" }]);
  await click(button("Remove row 1"));
  assert.deepEqual(settings.headers, []);
  assert.equal(document.activeElement, button("Add row"));
});

test("SettingsPanel rows keep controls unavailable when disabled", async () => {
  const changes = [];
  const view = await mountTool(
    React.createElement(SettingsPanel, {
      disabled: true,
      spec: {
        fields: {
          parameters: {
            kind: "rows",
            label: "Parameters",
            keyLabel: "Key",
            valueLabel: "Value",
            default: [{ key: "tag", value: "web" }],
          },
        },
      },
      values: {},
      onChange: (...change) => changes.push(change),
    }),
  );
  assert.ok([...view.container.querySelectorAll("input, button")].every((control) => control.disabled));
  await click(button("Add row"));
  await click(button("Remove row 1"));
  assert.deepEqual(changes, []);
});

test("SettingsPanel color fields sync text and picker, normalize picker hex, and support transparent", async () => {
  let settings;
  const spec = {
    fields: {
      background: {
        kind: "color",
        label: "Background",
        help: "Hex color or transparent.",
        default: "#fff",
        allowTransparent: true,
      },
    },
  };
  function Harness() {
    const [values, setValues] = useState({});
    settings = values;
    return React.createElement(SettingsPanel, {
      spec,
      values,
      onChange: (key, value) => setValues((current) => ({ ...current, [key]: value })),
    });
  }

  const view = await mountTool(React.createElement(Harness));
  const textInput = field("Background");
  const picker = view.container.querySelector('input[type="color"]');
  assert.ok(textInput instanceof HTMLInputElement);
  assert.ok(picker instanceof HTMLInputElement);

  // Label associates with text input; 3-digit default normalizes to 6-digit hex for the native picker.
  assert.equal(textInput.value, "#fff");
  assert.equal(picker.value, "#ffffff");
  assert.equal(picker.getAttribute("data-slot"), null);
  assert.equal(textInput.getAttribute("data-leading-icon"), "true");
  assert.equal(textInput.getAttribute("aria-describedby"), `${textInput.id}-help`);

  // Typing hex updates value and picker.
  await fill(textInput, "#2563EB");
  assert.equal(settings.background, "#2563EB");
  assert.equal(picker.value, "#2563eb");

  // Partial/invalid user input keeps a valid #rrggbb value on the native color picker.
  await fill(textInput, "#12");
  assert.equal(settings.background, "#12");
  assert.match(picker.value, /^#[0-9a-f]{6}$/);

  // Changing the color picker updates the setting and text input.
  await fill(picker, "#16a34a");
  assert.equal(settings.background, "#16a34a");
  assert.equal(textInput.value, "#16a34a");

  // Clicking Transparent sets "transparent" while keeping a valid #rrggbb value on the picker.
  const transparentButton = button("Transparent");
  assert.equal(transparentButton.getAttribute("aria-pressed"), "false");
  await click(transparentButton);
  assert.equal(settings.background, "transparent");
  assert.equal(textInput.value, "transparent");
  assert.equal(picker.value, "#000000");
  assert.equal(transparentButton.getAttribute("aria-pressed"), "true");
});
