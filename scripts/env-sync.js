#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const srcDir = path.join(root, "src");
const exampleEnvPath = path.join(root, "example.env");
const checkOnly = process.argv.includes("--check");

function walk(dir, acc = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.name === "dist" || e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(p, acc);
    } else if (e.isFile() && /\.(ts|tsx|js|mjs|cjs)$/.test(e.name)) {
      acc.push(p);
    }
  }
  return acc;
}

function extractEnvKeys(code) {
  const out = new Set();

  // process.env.KEY
  for (const m of code.matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
    out.add(m[1]);
  }

  // process.env["KEY"] / process.env['KEY']
  for (const m of code.matchAll(/process\.env\[['\"]([A-Z0-9_]+)['\"]\]/g)) {
    out.add(m[1]);
  }

  return out;
}

function parseExampleKeys(content) {
  const keys = new Set();
  for (const line of content.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const idx = t.indexOf("=");
    if (idx <= 0) continue;
    const key = t.slice(0, idx).trim();
    if (/^[A-Z0-9_]+$/.test(key)) keys.add(key);
  }
  return keys;
}

function main() {
  if (!fs.existsSync(exampleEnvPath)) {
    console.error("example.env not found at:", exampleEnvPath);
    process.exit(1);
  }

  const files = walk(srcDir);
  const used = new Set();
  for (const f of files) {
    const code = fs.readFileSync(f, "utf8");
    for (const k of extractEnvKeys(code)) used.add(k);
  }

  const content = fs.readFileSync(exampleEnvPath, "utf8");
  const have = parseExampleKeys(content);

  const missing = [...used].filter((k) => !have.has(k)).sort();

  if (missing.length === 0) {
    console.log("[env-sync] example.env is up to date.");
    return;
  }

  if (checkOnly) {
    console.error("[env-sync] Missing env keys in example.env:");
    for (const k of missing) console.error(" -", k);
    process.exit(1);
  }

  let next = content;
  if (!next.endsWith("\n")) next += "\n";
  next += "\n# ----------------------------------------------------------------------------\n";
  next += "# Auto-added missing env keys (describe these before production)\n";
  next += "# ----------------------------------------------------------------------------\n";
  for (const k of missing) {
    next += `# TODO: describe ${k}\n`;
    next += `${k}=\n`;
  }

  fs.writeFileSync(exampleEnvPath, next);

  console.log("[env-sync] Appended missing env keys to example.env:");
  for (const k of missing) console.log(" +", k);
}

main();
