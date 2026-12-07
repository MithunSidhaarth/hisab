// Hisab's facts and its deterministic checker. This module is the only source of
// truth for bill types, sample bills, tariff math and flags. Page code, site
// actions and bridge actions all call these functions; agent instructions never
// compute money. A check that cannot be grounded in a rate card line comes back
// as "cant_check", never as a guess.

export const SITE = {
  name: "Hisab",
  tagline: "the bill checker",
  deskPageUrl: "https://hisab-rate-desk.vercel.app/",
  deskNetworkUrl: "https://hisab-rate-desk.vercel.app/rate_desk",
  repoUrl: "https://github.com/MithunSidhaarth/hisab",
};

export const LIMITS = { billMaxChars: 20000, toleranceInr: 1 };

export const BILL_TYPES = [
  {
    id: "electricity-tn",
    name: "Tamil Nadu electricity (domestic)",
    short: "TNEB domestic",
    blurb:
      "Bi-monthly domestic bill from TNPDCL/TANGEDCO. Checked against the consumer-payable slabs in TNERC Order No. 6 of 2025 (first 100 units free).",
    cardUrl: "https://hisab-rate-desk.vercel.app/rates/tn-electricity-domestic.json",
    needs: "the units consumed and the energy charges line",
  },
  {
    id: "mobile-prepaid",
    name: "Mobile prepaid recharge (Jio / Airtel)",
    short: "Mobile recharge",
    blurb:
      "Prepaid recharge receipt or plan charge on a bill. Checked against the plan's published MRP and validity.",
    cardUrl: "https://hisab-rate-desk.vercel.app/rates/mobile-prepaid.json",
    needs: "the operator, and the amount you paid",
  },
  {
    id: "restaurant",
    name: "Restaurant bill",
    short: "Restaurant",
    blurb:
      "Dine-in or delivery bill. Checked for a forced service charge (voluntary per CCPA, 4 July 2022) and GST above 5% on food.",
    cardUrl: "https://hisab-rate-desk.vercel.app/rates/restaurant-bill.json",
    needs: "the item lines, any service charge line, and the tax lines",
  },
];

export function billTypeById(id) {
  return BILL_TYPES.find((t) => t.id === id) || null;
}

// ---------------------------------------------------------------------------
// Parsing. Deliberately simple and inspectable: find amounts and key numbers
// with explicit patterns, never with a model.

const AMOUNT_RE = /(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:rs\.?|inr|₹)/gi;

function toNumber(s) {
  return Number(String(s).replace(/,/g, ""));
}

export function parseBillText(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const items = [];
  for (const line of lines) {
    AMOUNT_RE.lastIndex = 0;
    let m;
    let amount = null;
    while ((m = AMOUNT_RE.exec(line))) {
      amount = toNumber(m[1] || m[2]);
    }
    if (amount === null) {
      // bare trailing number, e.g. "Energy charges 812.35"
      const tail = line.match(/([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*$/);
      if (tail && /[a-zA-Z]/.test(line)) amount = toNumber(tail[1]);
    }
    if (amount !== null) {
      const label = line.replace(AMOUNT_RE, "").replace(/[0-9][0-9,]*(\.[0-9]{1,2})?\s*$/, "").replace(/[:\-–—]+$/, "").trim();
      items.push({ label: label || line, amount, line });
    }
  }
  return { lines, items };
}

function findItem(items, patterns) {
  for (const p of patterns) {
    const hit = items.find((it) => p.test(it.label) || p.test(it.line));
    if (hit) return hit;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Slab math for the TN domestic tariff. Rates come from the rate card passed
// in; this function only does arithmetic.

export function slabCharge(units, slabs) {
  let remaining = units;
  let lower = 0;
  let total = 0;
  const breakdown = [];
  for (const slab of slabs) {
    if (remaining <= 0) break;
    const width = slab.upto === null ? remaining : Math.min(remaining, slab.upto - lower);
    const charge = Math.round(width * slab.rate * 100) / 100;
    if (width > 0) breakdown.push({ from: lower + 1, upto: slab.upto, units: width, rate: slab.rate, charge });
    total += charge;
    remaining -= width;
    lower = slab.upto === null ? lower : slab.upto;
  }
  return { total: Math.round(total * 100) / 100, breakdown };
}

// ---------------------------------------------------------------------------
// The three checkers. Each returns { flags, cantCheck, found } where a flag is
// { id, title, detail, expected, actual, delta, cite } and cite names the rate
// card, the rule and the source URL the number came from.

function cite(card, ruleId, source) {
  return { card: card.id, rule: ruleId, source: source || card.source };
}

export function checkElectricityTN(text, card) {
  const { items } = parseBillText(text);
  const unitsMatch =
    String(text).match(/consumption[: \t]*(\d[\d,]*)/i) ||
    String(text).match(/(\d[\d,]*)[ \t]*(?:units|kwh)\b/i);
  const energyItem = findItem(items, [/energy\s*charges?/i]);
  const flags = [];
  const cantCheck = [];
  const found = {};
  if (!unitsMatch) cantCheck.push("units consumed (no 'NNN units' or 'Consumption: NNN' found)");
  if (!energyItem) cantCheck.push("energy charges line");
  if (unitsMatch && energyItem) {
    const units = toNumber(unitsMatch[1]);
    const table = units <= 500 ? card.tables.le500 : card.tables.gt500;
    const expected = slabCharge(units, table.slabs);
    const actual = energyItem.amount;
    const delta = Math.round((actual - expected.total) * 100) / 100;
    found.units = units;
    found.table = table.label;
    found.expected = expected;
    found.actual = actual;
    if (delta > LIMITS.toleranceInr) {
      flags.push({
        id: "energy-charge-above-slab",
        title: "Energy charges above the official slab rate",
        detail:
          `${units} units in the "${table.label}" table come to Rs ${expected.total.toFixed(2)} ` +
          `(${expected.breakdown.map((b) => `${b.units} units x Rs ${b.rate}`).join(" + ")}). ` +
          `The bill charges Rs ${actual.toFixed(2)} for energy, Rs ${delta.toFixed(2)} more.`,
        expected: expected.total,
        actual,
        delta,
        cite: cite(card, units <= 500 ? "le500" : "gt500"),
      });
    }
  }
  cantCheck.push("fixed charges, electricity tax and subsidy lines (not in the rate card scope)");
  return { flags, cantCheck, found };
}

export function checkMobilePrepaid(text, card) {
  const lower = String(text).toLowerCase();
  const { items } = parseBillText(text);
  const matched = card.plans.filter((p) => lower.includes(p.provider.toLowerCase()));
  const flags = [];
  const cantCheck = [];
  const found = {};
  if (matched.length === 0) {
    cantCheck.push("operator (no Jio or Airtel plan name recognised in the text)");
    return { flags, cantCheck, found };
  }
  const paid = findItem(items, [/paid/i, /amount/i, /recharge/i, /total/i, /mrp/i, /debited/i]);
  if (!paid) {
    cantCheck.push("the amount you paid");
    return { flags, cantCheck, found };
  }
  found.provider = matched[0].provider;
  found.paid = paid.amount;
  // The plan to compare against: the card plan whose MRP the text mentions, else
  // the closest plan at or below the amount paid.
  let plan = matched.find((p) => String(text).includes(String(p.mrp)));
  if (!plan) {
    plan = matched
      .filter((p) => p.mrp <= paid.amount)
      .sort((a, b) => b.mrp - a.mrp)[0] || matched.sort((a, b) => a.mrp - b.mrp)[0];
  }
  found.plan = plan;
  const delta = Math.round((paid.amount - plan.mrp) * 100) / 100;
  if (delta > LIMITS.toleranceInr) {
    flags.push({
      id: "charged-above-mrp",
      title: `Charged above the published MRP for the ${plan.provider} Rs ${plan.mrp} plan`,
      detail:
        `The published MRP of this plan (${plan.name}, ${plan.validity_days} days) is Rs ${plan.mrp}. ` +
        `The receipt shows Rs ${paid.amount.toFixed(2)}, Rs ${delta.toFixed(2)} more. Telecom plans cannot be sold above their published MRP.`,
      expected: plan.mrp,
      actual: paid.amount,
      delta,
      cite: cite(card, plan.id, plan.source),
    });
  }
  return { flags, cantCheck, found };
}

export function checkRestaurant(text, card) {
  const { items } = parseBillText(text);
  const flags = [];
  const cantCheck = [];
  const found = {};
  const scRule = card.rules.find((r) => r.id === "service-charge-voluntary");
  const gstRule = card.rules.find((r) => r.id === "gst-restaurant-food-5pct");
  const scItem = findItem(items, [/service\s*charge/i]);
  if (scItem && scItem.amount > 0) {
    flags.push({
      id: "service-charge-added",
      title: "Service charge added to the bill",
      detail:
        `The bill adds Rs ${scItem.amount.toFixed(2)} as service charge. Under the CCPA guidelines of 4 July 2022 a restaurant ` +
        `cannot add service charge by default: it is voluntary, and you can ask for it to be removed before paying.`,
      expected: 0,
      actual: scItem.amount,
      delta: scItem.amount,
      cite: cite(card, scRule.id),
    });
    found.serviceCharge = scItem.amount;
  }
  const subtotalItem = findItem(items, [/sub\s*total/i, /item\s*total/i, /food\s*total/i]);
  const gstItem = findItem(items, [/\bcgst\b/i, /\bsgst\b/i, /\bgst\b/i]);
  if (subtotalItem && gstItem && gstRule) {
    const base = subtotalItem.amount;
    const expected = Math.round(base * gstRule.rate * 100) / 100;
    const actual = gstItem.amount;
    const delta = Math.round((actual - expected) * 100) / 100;
    found.gstBase = base;
    found.gstExpected = expected;
    found.gstActual = actual;
    if (delta > LIMITS.toleranceInr) {
      flags.push({
        id: "gst-above-5pct",
        title: "GST charged above 5% on food service",
        detail:
          `GST on restaurant food service is 5% (without input tax credit). 5% of the Rs ${base.toFixed(2)} food total is ` +
          `Rs ${expected.toFixed(2)}, but the bill's tax line shows Rs ${actual.toFixed(2)}, Rs ${delta.toFixed(2)} more.`,
        expected,
        actual,
        delta,
        cite: cite(card, gstRule.id),
      });
    }
  } else if (gstItem) {
    cantCheck.push("the food subtotal, so GST cannot be recomputed");
  }
  return { flags, cantCheck, found };
}

export const CHECKERS = {
  "electricity-tn": checkElectricityTN,
  "mobile-prepaid": checkMobilePrepaid,
  restaurant: checkRestaurant,
};

export function runCheck(billTypeId, billText, card) {
  const checker = CHECKERS[billTypeId];
  if (!checker) return { ok: false, reason: `unknown bill type '${billTypeId}'` };
  const result = checker(billText, card);
  const flaggedTotal = Math.round(result.flags.reduce((s, f) => s + (f.delta || 0), 0) * 100) / 100;
  return {
    ok: true,
    billType: billTypeId,
    card: { id: card.id, title: card.title, effective_from: card.effective_from, source: card.source },
    ...result,
    summary: {
      flags: result.flags.length,
      flaggedTotal,
      checkedAt: new Date().toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Complaint draft. Plain template, one per bill type, filled from flags only.

export function draftComplaint(billTypeId, checkResult) {
  if (!checkResult || !checkResult.ok || checkResult.flags.length === 0) return null;
  const lines = checkResult.flags.map(
    (f, i) => `${i + 1}. ${f.title}: ${f.detail} (Rule: ${f.cite.rule} in ${f.cite.card}; source: ${f.cite.source.url})`
  );
  const who = {
    "electricity-tn": "the TNPDCL consumer grievance cell (and tangedco.gov.in consumer portal)",
    "mobile-prepaid": "the operator's nodal appellate desk, then the Telecom Consumer Complaints portal (consumerhelpline.gov.in)",
    restaurant: "the restaurant manager first, then the National Consumer Helpline (1915 or consumerhelpline.gov.in)",
  }[billTypeId];
  return [
    "Subject: Incorrect charge on my bill - request for correction and refund",
    "",
    "Hello,",
    "",
    "My bill contains the following charges that do not match the published rates:",
    "",
    ...lines,
    "",
    `Total excess charged: Rs ${checkResult.summary.flaggedTotal.toFixed(2)}.`,
    "",
    "Please correct the bill and refund the excess. I am happy to share the bill copy.",
    "",
    `If this is not resolved, this goes to ${who}.`,
    "",
    "Thank you.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Sample bills. Each has a known overcharge so the demo (and tests) can run a
// full check in one click, offline if the samples carry their own card copy.

export const SAMPLE_BILLS = [
  {
    id: "sample-tneb",
    billType: "electricity-tn",
    label: "TNEB domestic bill, 342 units",
    text: [
      "TAMIL NADU GENERATION AND DISTRIBUTION CORPORATION",
      "Domestic service - bi-monthly assessment",
      "Consumer No: 09-442-771",
      "Units consumed: 342 units",
      "Energy charges Rs 1280.40",
      "Fixed charges Rs 0.00",
      "Electricity tax Rs 17.10",
      "Current consumption charges Rs 1297.50",
      "Net amount payable Rs 1297.50",
    ].join("\n"),
    expect: { flags: 1, overBy: 378 }, // slab total for 342 units is Rs 902.40
  },
  {
    id: "sample-jio",
    billType: "mobile-prepaid",
    label: "Jio recharge receipt, Rs 379 for the 349 plan",
    text: [
      "Jio Prepaid Recharge - Receipt",
      "Plan: Jio 349 plan (2 GB/day, 28 days)",
      "Amount paid: Rs 379.00",
      "Payment mode: UPI",
      "Transaction ID: 448291007712",
    ].join("\n"),
    expect: { flags: 1, overBy: 30 },
  },
  {
    id: "sample-restaurant",
    billType: "restaurant",
    label: "Restaurant bill with 10% service charge",
    text: [
      "Annapoorna Mess - Bill #2214",
      "Meals x 2 Rs 360.00",
      "Coffee x 2 Rs 60.00",
      "Subtotal Rs 420.00",
      "Service charge (10%) Rs 42.00",
      "GST Rs 23.10",
      "Round off Rs 0.00",
      "Total Rs 485.10",
    ].join("\n"),
    expect: { flags: 2, overBy: 44.1 },
  },
];
