// Registers the Rate Desk's operations with the agent runtime. All reads.
import { App } from "./script.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getDeskStateAction());
    actions.register(SiteActions.getRateCardAction());
    actions.register(SiteActions.matchRateAction());
  }

  static getDeskStateAction() {
    return {
      name: "get_desk_state",
      description:
        "Read the rate cards this desk publishes (titles, kinds, summaries and full URLs), the Hisab checker's page, the card schema link and how to publish a desk. Call it before answering about the desk's cards or links, and again in each turn that needs them.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    };
  }

  static getRateCardAction() {
    return {
      name: "get_rate_card",
      description:
        "Read one full rate card by id, with its slabs, plans or rules, effective date and source. Call it when the visitor or a calling site asks what a card says or for its contents; the ids come from website_get_desk_state.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["cardId"],
        properties: {
          cardId: {
            type: "string",
            enum: App.page.cardIds(),
            description: "Card id from website_get_desk_state.",
          },
        },
      },
      execute: (args) => App.page.getCard(args.cardId),
    };
  }

  static matchRateAction() {
    return {
      name: "match_rate",
      description:
        "Match a described bill to the best published rate card, scored by the desk's code. Call it when asked which card covers a bill; pass the bill in plain words. Returns the card's outline and URL, or every card when none fits.",
      effect: "read",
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
      execute: (args) => App.page.matchBill(args.billText),
    };
  }
}

export const registerActions = SiteActions.registerActions;
