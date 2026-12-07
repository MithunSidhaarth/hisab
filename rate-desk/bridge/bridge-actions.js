// What the Rate Desk shares with other agent sites. Everything here is a public
// read - the cards are public files - so every site may call them. The bridge frame
// has no page, so the data comes from ../data.js and the card files directly.
import { SITE, CARDS, matchCard, cardById, cardOutline } from "../data.js";

class BridgeActions {
  static EVERY_SITE = ["*"];

  // The folder this file is served from is bridge/, so the site root is one up.
  static base() {
    return new URL("../", import.meta.url).href;
  }

  static registerActions(actions) {
    actions.register(BridgeActions.getDeskStateAction());
    actions.register(BridgeActions.getRateCardAction());
    actions.register(BridgeActions.matchRateAction());
  }

  static getDeskStateAction() {
    return {
      name: "get_desk_state",
      description:
        "Read the rate cards this desk publishes (titles, kinds, summaries and full URLs), the Hisab checker's page, the card schema link and how to publish a desk. Public facts only. Call it before answering about the desk's cards or links.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.getDeskState,
    };
  }

  static getDeskState() {
    return {
      site: { name: SITE.name, tagline: SITE.tagline },
      cards: CARDS.map((c) => cardOutline(c, BridgeActions.base())),
      hisab: SITE.hisabUrl,
      schema: SITE.schemaUrl,
      howToPublish: "Publish rates/<id>.json files that follow the rate card schema, validate each one with validate_rate_card.mjs, list them in your own data.js, and host the folder on any static host with CORS enabled on the public files.",
    };
  }

  static getRateCardAction() {
    return {
      name: "get_rate_card",
      description:
        "Read one full rate card by id, with its slabs, plans or rules, effective date and source. The ids come from website_get_desk_state.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["cardId"],
        properties: {
          cardId: {
            type: "string",
            enum: CARDS.map((c) => c.id),
            description: "Card id from website_get_desk_state.",
          },
        },
      },
      execute: BridgeActions.getRateCard,
    };
  }

  static async getRateCard(args) {
    const card = cardById(args.cardId);
    if (!card) {
      return { ok: false, reason: `Unknown card "${args.cardId}". This desk publishes: ${CARDS.map((c) => c.id).join(", ")}.` };
    }
    const url = new URL(card.url, BridgeActions.base()).href;
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) throw new Error(`The card file answered ${res.status}.`);
    return { ok: true, card: await res.json(), url };
  }

  static matchRateAction() {
    return {
      name: "match_rate",
      description:
        "Match a described bill to the best published rate card, scored by the desk's code. Pass the bill in plain words. Returns the card's outline and URL, or every card when none fits.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["billText"],
        properties: {
          billText: {
            type: "string",
            minLength: 3,
            maxLength: 300,
            description: "The bill in plain words, such as 'Tamil Nadu domestic electricity bill'.",
          },
        },
      },
      execute: BridgeActions.matchRate,
    };
  }

  static matchRate(args) {
    const { card, score } = matchCard(args.billText);
    if (!card || score === 0) {
      return {
        ok: true,
        match: null,
        note: "No published card fits that description well. The cards this desk has are listed with their summaries.",
        cards: CARDS.map((c) => cardOutline(c, BridgeActions.base())),
      };
    }
    return { ok: true, match: cardOutline(card, BridgeActions.base()), score };
  }
}

export const registerActions = BridgeActions.registerActions;
