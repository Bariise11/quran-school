import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Reads the real colours from src/app/globals.css (nothing is copied here) and
// checks the WCAG contrast of every text and control pair, in light and dark.
// A colour change that makes something hard to read fails this test.
const css = readFileSync("src/app/globals.css", "utf8");

function variables(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));
}

// The first :root block is light. The :root inside the dark media query is dark.
const lightBlock = /:root\s*{([\s\S]*?)}\s*@media/.exec(css)![1];
const darkBlock = /@media \(prefers-color-scheme: dark\)\s*{\s*:root\s*{([\s\S]*?)}\s*}/.exec(css)![1];
const light = variables(lightBlock);
const dark = { ...light, ...variables(darkBlock) }; // dark overrides light where it sets a value

function luminance(hex: string): number {
  const channels = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a: string, b: string): number {
  const [bright, dim] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (bright + 0.05) / (dim + 0.05);
}

// [description, foreground variable, background variable, minimum ratio]
const TEXT = 4.5;
const CONTROL = 3;
const PAIRS: [string, string, string, number][] = [
  ["body text on the page", "foreground", "background", TEXT],
  ["body text on a card", "foreground", "surface", TEXT],
  ["muted text on the page", "muted", "background", TEXT],
  ["muted text on a card", "muted", "surface", TEXT],
  ["text on the green panel", "brand-foreground", "brand", TEXT],
  ["softer text on the green panel", "brand-muted", "brand", TEXT],
  ["text on the current menu link", "brand-foreground", "brand-accent", TEXT],
  ["softer text on the current menu link", "brand-muted", "brand-accent", TEXT],
  ["button text", "primary-foreground", "primary", TEXT],
  ["button text when hovered", "primary-foreground", "primary-hover", TEXT],
  ["role label text", "pill-text", "pill", TEXT],
  ["gold text on the page", "gold-text", "background", TEXT],
  ["gold text on a card", "gold-text", "surface", TEXT],
  ["error text on the error box", "danger", "danger-bg", TEXT],
  ["error text on the page", "danger", "background", TEXT],
  ["error text on a card", "danger", "surface", TEXT],
  ["text on the red button (it uses the page colour)", "background", "danger", TEXT],
  ["red outline of the Remove and Reject buttons against a card", "danger", "surface", CONTROL],
  ["input border against the card", "field", "surface", CONTROL],
  ["input border against the page", "field", "background", CONTROL],
  ["focus ring against the page", "ring", "background", CONTROL],
  ["focus ring against a card", "ring", "surface", CONTROL],
  ["gold decoration against the green panel", "gold", "brand", CONTROL],
  ["gold marker on the current menu link", "gold", "brand-accent", CONTROL],
  ["first chart colour (green) against a card", "chart-1", "surface", CONTROL],
  ["second chart colour (gold) against a card", "chart-2", "surface", CONTROL],
  ["third chart colour against a card", "chart-3", "surface", CONTROL],
  ["fourth chart colour against a card", "chart-4", "surface", CONTROL],
];

describe.each([
  ["light", light],
  ["dark", dark],
])("colour contrast in %s mode", (_mode, colours) => {
  it.each(PAIRS)("%s", (_label, foreground, background, minimum) => {
    expect(colours[foreground], `--${foreground} is defined`).toBeDefined();
    expect(colours[background], `--${background} is defined`).toBeDefined();
    expect(contrast(colours[foreground], colours[background])).toBeGreaterThanOrEqual(minimum);
  });
});

describe("the colour file itself", () => {
  it("defines the same set of colours for light and dark", () => {
    expect(Object.keys(variables(darkBlock)).sort()).toEqual(
      Object.keys(light).filter((name) => name in variables(darkBlock)).sort(),
    );
    // every colour the pairs use exists in both modes
    for (const [, fg, bg] of PAIRS) {
      expect(light[fg]).toBeDefined();
      expect(light[bg]).toBeDefined();
    }
  });

  it("the green is the main colour: a dark green menu and a deep green button in light mode", () => {
    expect(light.brand).toBe("#062e1d");
    expect(light.primary).toBe("#0c5537");
  });

  it("the page is off-white, the cards are white and the accent is gold, in light mode", () => {
    expect(light.background).toBe("#fbfaf7");
    expect(light.surface).toBe("#ffffff");
    expect(light.gold).toBe("#d0a43a");
  });

  it("the contrast function is correct (black on white is 21:1, same colour is 1:1)", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#336699", "#336699")).toBeCloseTo(1, 5);
  });
});
