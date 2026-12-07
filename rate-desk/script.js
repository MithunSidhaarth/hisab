// Rate Desk page logic. The page's buttons and the site actions call the same
// methods. All operations are reads: the desk publishes, it changes nothing.
import { SITE, CARDS, matchCard, cardById, cardOutline } from "./data.js";

class DeskPage {
  constructor() {
    this.base = new URL("./", document.baseURI).href;
  }

  getState() {
    return {
      site: { name: SITE.name, tagline: SITE.tagline },
      cards: CARDS.map((c) => cardOutline(c, this.base)),
      hisab: SITE.hisabUrl,
      schema: SITE.schemaUrl,
      howToPublish: "Publish rates/<id>.json files that follow the rate card schema, validate each one with validate_rate_card.mjs, list them in your own data.js, and host the folder on any static host with CORS enabled on the public files.",
    };
  }

  cardIds() {
    return CARDS.map((c) => c.id);
  }

  async getCard(id) {
    const card = cardById(id);
    if (!card) {
      return { ok: false, reason: `Unknown card "${id}". This desk publishes: ${this.cardIds().join(", ")}.`, field: "cardId" };
    }
    const url = new URL(card.url, this.base).href;
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) throw new Error(`The card file answered ${res.status}.`);
    const full = await res.json();
    return { ok: true, card: full, url };
  }

  matchBill(billText) {
    if (typeof billText !== "string" || billText.trim().length < 3) {
      return { ok: false, reason: "Describe the bill in a few words, such as 'Tamil Nadu domestic electricity bill'.", field: "billText" };
    }
    const { card, score } = matchCard(billText);
    if (!card || score === 0) {
      return {
        ok: true,
        match: null,
        note: "No published card fits that description well. The cards this desk has are listed with their summaries.",
        cards: CARDS.map((c) => cardOutline(c, this.base)),
      };
    }
    return { ok: true, match: cardOutline(card, this.base), score };
  }
}

function el(id) {
  return document.getElementById(id);
}

function renderCards(page) {
  const list = el("card-list");
  if (!list || list.children.length > 0) return;
  for (const c of page.getState().cards) {
    const card = document.createElement("div");
    card.className = "pack-card";
    const title = document.createElement("h3");
    title.textContent = c.title;
    const summary = document.createElement("p");
    summary.textContent = c.summary;
    const link = document.createElement("a");
    link.href = c.url;
    link.textContent = c.url;
    link.className = "pack-url";
    card.append(title, summary, link);
    list.appendChild(card);
  }
}

export class App {
  static page = null;

  static init() {
    App.page = new DeskPage();
    renderCards(App.page);
  }
}

if (typeof document !== "undefined" && document.getElementById) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => App.init());
  } else {
    App.init();
  }
}
