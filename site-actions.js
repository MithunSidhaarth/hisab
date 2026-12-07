// The site actions Hisab's assistant and other agents can call. Each wraps the
// same App.page methods the page's own buttons use, so an agent can never do
// anything a visitor could not do with the mouse.
import { App } from "./script.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getBillTypesAction());
    actions.register(SiteActions.startCheckAction());
    actions.register(SiteActions.submitBillTextAction());
    actions.register(SiteActions.getFlagsAction());
    actions.register(SiteActions.getComplaintDraftAction());
    actions.register(SiteActions.fetchRateCardAction());
  }

  static getBillTypesAction() {
    return {
      name: "get_bill_types",
      description:
        "Read the bill types Hisab checks, what text each check needs, the sample bills, the Rate Desk's URLs and the bill size limit. Public facts; changes nothing. Call it before answering about what Hisab offers.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getBillTypes(),
    };
  }

  static startCheckAction() {
    return {
      name: "start_check",
      description:
        "Start a bill check for one bill type. Call it only when the visitor asks to check a bill. Input: billType (one of the ids from get_bill_types). Clears any previous result and returns what bill text the check needs.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: { billType: { type: "string", description: "Bill type id, e.g. electricity-tn" } },
        required: ["billType"],
        additionalProperties: false,
      },
      execute: (input) => App.page.startCheck(input.billType),
    };
  }

  static submitBillTextAction() {
    return {
      name: "submit_bill_text",
      description:
        "Submit the bill's text for the current check. Call it only when the visitor asks, and only with the bill text the visitor just gave in this chat. Input: text (the pasted bill lines, up to the size limit). Runs the deterministic checker against the published rate card and returns a summary with each flag's id and excess amount. Read the full result with get_flags.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string", description: "The bill text, pasted as plain lines" } },
        required: ["text"],
        additionalProperties: false,
      },
      execute: (input) => App.page.submitBillText(input.text),
    };
  }

  static getFlagsAction() {
    return {
      name: "get_flags",
      description:
        "Read the full result of the current check: every flag with its exact math and cited rule, the lines that could not be checked, and the rate card used (with its source URL). Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getFlags(),
    };
  }

  static getComplaintDraftAction() {
    return {
      name: "get_complaint_draft",
      description:
        "Read a ready-to-send complaint draft built from the current check's flags, naming the rule and source for each excess charge. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getComplaintDraft(),
    };
  }

  static fetchRateCardAction() {
    return {
      name: "fetch_rate_card",
      description:
        "Fetch a rate card JSON from the Rate Desk. Input: url (https://hisab-rate-desk.vercel.app/rates/...json; other origins and paths are refused). Returns the card so the assistant can quote rates exactly.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: { url: { type: "string", description: "Rate card URL on the Rate Desk" } },
        required: ["url"],
        additionalProperties: false,
      },
      execute: (input) => App.page.fetchRateCard(input.url),
    };
  }
}

export const registerActions = SiteActions.registerActions;
