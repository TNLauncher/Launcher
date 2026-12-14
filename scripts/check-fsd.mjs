import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { posix as path } from "node:path";
import { parseSync } from "vite";

const layers = ["app", "pages", "widgets", "features", "entities", "shared"];
const files = new Set(readdirSync("src", { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative("src", path.join(entry.parentPath.replaceAll("\\", "/"), entry.name))));
const graph = new Map();

function boundary(from, to) {
  const [layer, slice] = from === "main.tsx" ? ["app"] : from.split("/");
  const [target, name, ...rest] = to.split("/");
  if (!layers.includes(target) || layers.indexOf(target) < layers.indexOf(layer)) return "upward import";
  if (layer === target) {
    if (layer !== "app" && layer !== "shared" && slice !== name) return "sibling import";
    return;
  }
  if (target === "shared") {
    if (name === "assets" || (["api", "lib"].includes(name) && rest.length === 1)) return;
    if (to === "shared/ui/Markdown.tsx") return;
  }
  if (!/^index\.tsx?$/.test(rest.join("/"))) return "private module";
}

assert.equal(boundary("pages/a/index.ts", "pages/b/index.ts"), "sibling import");
assert.equal(boundary("shared/lib/a.ts", "app/views.ts"), "upward import");
assert.equal(boundary("pages/a/view.tsx", "features/b/view.module.css"), "private module");
assert.equal(boundary("pages/a/view.tsx", "features/b/index.ts"), undefined);

function link(file, request) {
  if (!request.startsWith(".") && !request.startsWith("@/") && !request.startsWith("/src/")) return;
  const base = request.startsWith(".") ? path.join(path.dirname(file), request) : request.replace(/^(@|\/src)\//, "");
  const id = path.normalize(base.split(/[?#]/)[0]);
  const to = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((suffix) => id + suffix).find((p) => files.has(p));
  if (!to) throw Error(`${file}: unresolved import ${request}`);
  const issue = boundary(file, to);
  if (issue) throw Error(`${file}: ${issue} → ${to}`);
  graph.get(file).add(to);
}

for (const file of files) {
  if (!/\.(tsx?|css)$/.test(file)) continue;
  const [layer, slice] = file.split("/");
  if (file !== "main.tsx" && !layers.includes(layer)) throw Error(`Unknown layer in ${file}`);
  if (layers.slice(1, -1).includes(layer)) {
    const dir = layer + "/" + slice;
    if (!files.has(dir + "/index.ts") && !files.has(dir + "/index.tsx")) throw Error(`Missing public API in ${dir}`);
  }
  graph.set(file, new Set());
  const text = readFileSync("src/" + file, "utf8");
  if (file.endsWith(".css")) {
    // shortcut: literal CSS imports and URLs, switch to a CSS parser if we add preprocessors
    const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/(?:@import\s+(?!url\()|\bfrom\s+|url\(\s*)["']?([^"')\s]+)/g)) link(file, match[1]);
    continue;
  }
  const { module, errors } = parseSync(file, text);
  if (errors.length) throw Error(`${file}: ${errors[0].message}`);
  for (const { moduleRequest } of module.staticImports) link(file, moduleRequest.value);
  for (const { entries } of module.staticExports) {
    for (const { moduleRequest } of entries) if (moduleRequest) link(file, moduleRequest.value);
  }
  for (const { moduleRequest: { start, end } } of module.dynamicImports) {
    const literal = text.slice(start, end).match(/^(["'])([^"']+)\1$/);
    if (!literal) throw Error(`${file}: use a literal path for import()`);
    link(file, literal[2]);
  }
}

const visited = new Set();
function visit(file, stack) {
  if (stack.includes(file)) throw Error("Import cycle: " + [...stack.slice(stack.indexOf(file)), file].join(" → "));
  if (visited.has(file)) return;
  visited.add(file);
  for (const next of graph.get(file) ?? []) visit(next, [...stack, file]);
}
for (const file of graph.keys()) visit(file, []);
console.log(`FSD check passed for ${graph.size} source files`);
