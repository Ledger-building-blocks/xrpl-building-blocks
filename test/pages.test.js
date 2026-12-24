// SPDX-License-Identifier: Apache-2.0
/* The pages carry their own copy of the blocks so they work as single files. This check fails when a page's copy
   has drifted from blocks/, which is how the Testnet page once fell several rounds behind without anyone noticing. */
import fs from "node:fs";
const root = new URL("../", import.meta.url);
const read = p => fs.readFileSync(new URL(p, root), "utf8");
const forPage = src => src
  .replace('import * as xrpl from "xrpl";', 'const xrpl = globalThis.xrpl;   // (page: xrpl.js is loaded by a script tag)')
  .replace('import { hashes } from "xrpl";', 'const { hashes } = globalThis.xrpl;   // (page: xrpl.js is loaded by a script tag)');
let failed = 0, checked = 0;
const ok = (cond, what) => { checked++; if (!cond) { failed++; console.log("FAIL  " + what); } };
for (const page of ["demo.html", "test/testnet-runner.html"]) {
  const html = read(page), i = html.indexOf("const BLOCK_SOURCES=");
  ok(i > 0, `${page} carries block sources`);
  if (i < 0) continue;
  const line = html.slice(i + "const BLOCK_SOURCES=".length, html.indexOf("\n", i)).replace(/;\s*$/, "");
  const carried = JSON.parse(line), names = Object.keys(carried);
  ok(names[0] === "own-chain" && names[1] === "own-newest", `${page}: the shared helpers load first`);
  for (const name of names) ok(carried[name] === forPage(read(`blocks/${name}.js`)), `${page}: its copy of ${name} matches blocks/${name}.js (run the page build again)`);
  for (const name of names) for (const m of carried[name].matchAll(/["']\.\/([\w-]+)\.js["']/g)) ok(names.indexOf(m[1]) > -1 && names.indexOf(m[1]) < names.indexOf(name), `${page}: ${name} imports ${m[1]}, which the page carries and loads earlier`);
  ok(!/from\s+["']xrpl["']/.test(line), `${page}: no bare "xrpl" import left for the browser to trip on`);
  ok(/Testnet only|Test network only/.test(html), `${page} says it is Testnet only`);
}
console.log(`pages: ${checked - failed} of ${checked} checks passed`);
if (failed) process.exit(1);
