#!/usr/bin/env node
// Validates Hisab rate cards against the rules in rate-card.schema.json, with no
// dependencies. The Rate Desk runs this on every card before it ships; Hisab's own
// tests run it too, so a bad card cannot reach either site.
//
// Usage: node validate_rate_card.mjs rates/*.json
import { readFile } from "node:fs/promises";

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set(["slab_table", "plan_mrp", "rules"]);

// Returns a list of problems; empty means the card is valid.
export function validateRateCard(card) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  if (!card || typeof card !== "object" || Array.isArray(card)) return ["not a JSON object"];
  need(card.rate_card === "1.0", "rate_card must be \"1.0\"");
  need(typeof card.id === "string" && ID_RE.test(card.id), "id must be kebab-case");
  need(typeof card.title === "string" && card.title.length >= 4, "title missing or too short");
  need(typeof card.category === "string" && card.category.length > 0, "category missing");
  need(typeof card.currency === "string" && card.currency.length === 3, "currency must be a 3-letter code");
  need(typeof card.effective_from === "string" && DATE_RE.test(card.effective_from), "effective_from must be YYYY-MM-DD");
  need(KINDS.has(card.kind), `kind must be one of ${[...KINDS].join(", ")}`);
  if (!card.source || typeof card.source !== "object") {
    problems.push("source missing");
  } else {
    need(typeof card.source.name === "string" && card.source.name.length >= 4, "source.name missing or too short");
    need(typeof card.source.url === "string" && card.source.url.startsWith("https://"), "source.url must be an https URL");
  }
  if (card.kind === "slab_table") {
    if (!card.tables || typeof card.tables !== "object") {
      problems.push("slab_table card needs tables");
    } else {
      for (const [key, table] of Object.entries(card.tables)) {
        need(typeof table.label === "string" && table.label.length > 0, `tables.${key}.label missing`);
        if (!Array.isArray(table.slabs) || table.slabs.length === 0) {
          problems.push(`tables.${key}.slabs missing or empty`);
          continue;
        }
        let prev = 0;
        table.slabs.forEach((slab, i) => {
          const last = i === table.slabs.length - 1;
          if (slab.upto === null) {
            need(last, `tables.${key}.slabs[${i}]: an open (null) upto must be the last slab`);
          } else {
            need(typeof slab.upto === "number" && slab.upto > prev, `tables.${key}.slabs[${i}].upto must increase`);
            prev = slab.upto;
          }
          need(typeof slab.rate === "number" && slab.rate >= 0, `tables.${key}.slabs[${i}].rate must be a number >= 0`);
        });
      }
    }
  }
  if (card.kind === "plan_mrp") {
    if (!Array.isArray(card.plans) || card.plans.length === 0) {
      problems.push("plan_mrp card needs plans");
    } else {
      const ids = new Set();
      card.plans.forEach((p, i) => {
        need(typeof p.id === "string" && ID_RE.test(p.id) && !ids.has(p.id), `plans[${i}].id missing, not kebab-case or duplicate`);
        ids.add(p.id);
        need(typeof p.provider === "string" && p.provider.length > 0, `plans[${i}].provider missing`);
        need(typeof p.name === "string" && p.name.length > 0, `plans[${i}].name missing`);
        need(typeof p.mrp === "number" && p.mrp >= 0, `plans[${i}].mrp must be a number >= 0`);
        if (p.validity_days !== undefined) need(Number.isInteger(p.validity_days) && p.validity_days >= 1, `plans[${i}].validity_days must be a positive integer`);
      });
    }
  }
  if (card.kind === "rules") {
    if (!Array.isArray(card.rules) || card.rules.length === 0) {
      problems.push("rules card needs rules");
    } else {
      const ids = new Set();
      card.rules.forEach((r, i) => {
        need(typeof r.id === "string" && ID_RE.test(r.id) && !ids.has(r.id), `rules[${i}].id missing, not kebab-case or duplicate`);
        ids.add(r.id);
        need(typeof r.summary === "string" && r.summary.length > 0, `rules[${i}].summary missing`);
      });
    }
  }
  return problems;
}

async function main() {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("usage: node validate_rate_card.mjs <card.json>...");
    process.exit(2);
  }
  let failed = 0;
  for (const file of files) {
    let card;
    try {
      card = JSON.parse(await readFile(file, "utf8"));
    } catch (err) {
      console.error(`FAIL ${file}: not JSON (${err.message})`);
      failed += 1;
      continue;
    }
    const problems = validateRateCard(card);
    if (problems.length) {
      failed += 1;
      for (const p of problems) console.error(`FAIL ${file}: ${p}`);
    } else {
      console.log(`ok   ${file} (${card.id}, ${card.kind})`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
