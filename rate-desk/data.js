// Rate Desk - shared site data, used by the page and by the bridge frame. No DOM.
export const SITE = {
  name: "Rate Desk",
  tagline: "Published, citable rate cards for the open agentic web",
  hisabUrl: "https://mithunsidhaarth.in/hisab/",
  schemaUrl: "https://github.com/MithunSidhaarth/hisab/blob/main/rate-card.schema.json",
};

// The cards this desk publishes. Each file lives at rates/<id>.json and is validated
// against rate-card.schema.json before it ships.
export const CARDS = [
  {
    id: "tn-electricity-domestic",
    title: "Tamil Nadu domestic electricity tariff, consumer-payable (LT I-A)",
    url: "rates/tn-electricity-domestic.json",
    kind: "slab_table",
    summary: "Bi-monthly domestic energy charges in Tamil Nadu after subsidy (first 100 units free), per TNERC Order No. 6 of 2025, effective 1 July 2025.",
    fits: ["electricity", "tneb", "tangedco", "tnpdcl", "tamil nadu", "domestic", "units", "power"],
  },
  {
    id: "mobile-prepaid",
    title: "Prepaid recharge MRPs, Jio and Airtel best-seller plans",
    url: "rates/mobile-prepaid.json",
    kind: "plan_mrp",
    summary: "Published MRPs of the operators' listed best-seller prepaid plans. A receipt above the plan's MRP is overcharged.",
    fits: ["jio", "airtel", "mobile", "prepaid", "recharge", "plan", "mrp", "data"],
  },
  {
    id: "restaurant-bill",
    title: "Restaurant bill rules: service charge and GST",
    url: "rates/restaurant-bill.json",
    kind: "rules",
    summary: "Service charge is voluntary (CCPA, 4 July 2022) and GST on restaurant food service is 5% without input tax credit.",
    fits: ["restaurant", "hotel", "food", "bill", "service charge", "gst", "dining", "cafe"],
  },
];

// Match a free-text bill description to a card. Deterministic substring scoring, so
// the assistant relays the desk's answer instead of inventing one.
export function matchCard(billText) {
  const text = String(billText || "").toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const card of CARDS) {
    const score = card.fits.reduce((s, k) => s + (text.includes(k) ? 1 : 0), 0);
    if (score > bestScore) {
      best = card;
      bestScore = score;
    }
  }
  return { card: best, score: bestScore };
}

export function cardById(id) {
  return CARDS.find((c) => c.id === id) || null;
}

export function cardOutline(card, baseUrl) {
  return {
    id: card.id,
    title: card.title,
    kind: card.kind,
    summary: card.summary,
    url: new URL(card.url, baseUrl).href,
  };
}
