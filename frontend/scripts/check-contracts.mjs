// Confronta le chiavi di lib/contracts.ts con /shared/contracts.json.
// Uso: npm run check:contracts (non fa parte della build Vercel, che vede solo /frontend).
// Richiede Node >= 22.18 per importare direttamente il file .ts.
import { readFile } from "node:fs/promises";

const sharedUrl = new URL("../../shared/contracts.json", import.meta.url);
const { CONTRACT_KEYS } = await import("../lib/contracts.ts");

function flatten(value, prefix = "") {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    const isObject = child !== null && typeof child === "object" && !Array.isArray(child);
    return isObject ? flatten(child, path) : [path];
  });
}

const shared = JSON.parse(await readFile(sharedUrl, "utf8"));
const problems = [];

for (const name of new Set([...Object.keys(shared), ...Object.keys(CONTRACT_KEYS)])) {
  if (!(name in shared)) {
    problems.push(`${name}: presente nel frontend ma non in shared/contracts.json`);
    continue;
  }
  if (!(name in CONTRACT_KEYS)) {
    problems.push(`${name}: presente in shared/contracts.json ma non in lib/contracts.ts`);
    continue;
  }
  const expected = new Set(flatten(shared[name]));
  const actual = new Set(CONTRACT_KEYS[name]);
  for (const key of expected) if (!actual.has(key)) problems.push(`${name}.${key}: manca nel frontend`);
  for (const key of actual) if (!expected.has(key)) problems.push(`${name}.${key}: non esiste nel contratto condiviso`);
}

if (problems.length > 0) {
  console.error("Contratti non allineati:\n" + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}
console.log(`Contratti allineati (${Object.keys(shared).length} schemi).`);
