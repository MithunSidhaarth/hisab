// The actions Hisab shares with other agent sites through its action bridge.
// The bridge frame has no page, so everything here comes from ../data.js, the same
// module the page uses. Only names in the manifest's actions.agentTools reach a
// partner's agents.
import { SITE, BILL_TYPES, SAMPLE_BILLS } from "../data.js";

class BridgeActions {
  // get_bill_types returns only what the public page shows (the bill types, the
  // sample list, the desk links), so every site on the web may read it. It is the
  // product's public face.
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.getBillTypesAction());
  }

  static getBillTypesAction() {
    return {
      name: "get_bill_types",
      description:
        "Read the bill types Hisab checks, what text each check needs, the sample bills and the Rate Desk's page and network URL. Public facts only; changes nothing. Call it before answering about what Hisab offers.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.getBillTypes,
    };
  }

  static getBillTypes() {
    return {
      site: { name: SITE.name, tagline: SITE.tagline },
      billTypes: BILL_TYPES.map((t) => ({ ...t })),
      samples: SAMPLE_BILLS.map((s) => ({ id: s.id, billType: s.billType, label: s.label })),
      desk: { pageUrl: SITE.deskPageUrl, networkUrl: SITE.deskNetworkUrl },
      note: "Bill checks run per visitor in their own browser; bill text is never shared. Checking happens on the Hisab page itself.",
    };
  }
}

export const registerActions = BridgeActions.registerActions;
