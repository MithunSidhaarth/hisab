import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";
import { ScriptedModel } from "./scripted_model.mjs";
import {
  slabCharge, runCheck, draftComplaint, SAMPLE_BILLS, BILL_TYPES,
} from "../data.js";
import { validateRateCard } from "../validate_rate_card.mjs";

const NETWORK_NAME = "hisab";
const READ_ACTION = "get_bill_types";
const WRITE_ACTION = "start_check";
const BASE = "http://localhost:8080";
const CALL_BUDGET = 16000;
const DESK_ORIGIN = "https://hisab-rate-desk.vercel.app";

// Page scripts touch the DOM when they load, so give them a stand-in first.
globalThis.document = StubDocument.fromHtml(
  await readFile(new URL("../index.html", import.meta.url), "utf8"),
  `${BASE}/`,
);

// Rate card fetches read the desk's card files straight from the repo.
globalThis.fetch = async (url) => {
  const path = new URL(url).pathname; // /rates/<id>.json
  const file = new URL(`../rate-desk${path}`, import.meta.url);
  try {
    const text = await readFile(file, "utf8");
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  } catch {
    return { ok: false, status: 404, json: async () => ({}) };
  }
};

const { registerActions } = await import("../site-actions.js");
const { AssistantMount } = await import("../site.js");
const { App } = await import("../script.js");

const loadCard = async (id) =>
  JSON.parse(await readFile(new URL(`../rate-desk/rates/${id}.json`, import.meta.url), "utf8"));

// All tests share this one page and run in order, as in one browser tab.
class HisabSiteTest {
  static async load() {
    const config = JSON.parse(await readFile(new URL(`../${NETWORK_NAME}.network.json`, import.meta.url), "utf8"));
    const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
    return { config, manifest, network: new AgentNetwork(config, NETWORK_NAME) };
  }

  static scope() {
    return { base: BASE, network: NETWORK_NAME };
  }

  static async registry() {
    const registry = new ActionRegistry();
    await registerActions({ register: registry.register.bind(registry, HisabSiteTest.scope()) });
    return registry;
  }

  static context(loaded, registry, model, confirm) {
    return {
      network: loaded.network,
      manifest: loaded.manifest,
      actions: registry,
      baseOrigin: BASE,
      displayOrigin: new URL(BASE).host,
      trace: new TraceBus(),
      isTop: true,
      frontMan: loaded.network.findFrontMan(),
      history: [],
      llm: model,
      confirmWebsiteActions: confirm,
    };
  }

  static async tool(loaded, ctx, name) {
    const spec = loaded.network.getAgentSpec(loaded.network.findFrontMan());
    const table = await buildToolTable(ctx, spec, [], null);
    return table.toolByName.get(`website_${name}`);
  }

  static async call(registry, name, args) {
    const plan = registry.prepare({
      kind: "action",
      action: HisabSiteTest.ref(registry, name),
      arguments: args,
    });
    const receipts = await registry.execute(plan, HisabSiteTest.approve, `test-${name}`);
    return receipts[0];
  }

  static ref(registry, name) {
    for (const entry of registry.catalog(HisabSiteTest.scope())) {
      if (entry.name === name) return entry.ref;
    }
    throw new Error(`Action ${name} is not registered.`);
  }

  static async approve() {
    return true;
  }

  static async bridgeActions() {
    const { registerActions: registerBridge } = await import("../bridge/bridge-actions.js");
    const definitions = [];
    await registerBridge({ register: definitions.push.bind(definitions) });
    const byName = new Map();
    for (const definition of definitions) byName.set(definition.name, definition);
    return byName;
  }

  // The published network is valid, grounded, and its sample queries match the manifest.
  static async testNetworkIsValid() {
    const loaded = await HisabSiteTest.load();
    assert.deepEqual(validateNetwork(loaded.network).errors, []);
    const text = JSON.stringify(loaded.config);
    assert.ok(!text.includes("demo_mode"), "The network still has demo_mode.");
    assert.ok(text.includes("Facts come only from website_* tool results"), "The grounding rules are missing.");
    assert.ok(text.includes("Rate Desk"), "The partner label is missing.");
    const agents = loaded.config.tools.map((a) => a.name);
    assert.deepEqual(agents, ["hisab", "auditor"]);
    const front = loaded.config.tools[0];
    assert.ok(front.tools.includes("https://hisab-rate-desk.vercel.app/rate_desk"), "The front agent does not list the Rate Desk partner URL.");
    assert.deepEqual(
      loaded.manifest.networks[0].sample_queries,
      loaded.config.metadata.sample_queries,
      "The manifest's sample queries differ from the network's.",
    );
    for (const agent of loaded.config.tools) {
      assert.ok(agent.instructions.length < 5200, `${agent.name}'s instructions are ${agent.instructions.length} characters.`);
    }
  }

  // Every agentTools name is a registered action, none still a TODO, and each write
  // says to call it only when the visitor asks.
  static async testActionsMatchManifest() {
    const loaded = await HisabSiteTest.load();
    const registry = await HisabSiteTest.registry();
    const registered = new Map();
    for (const entry of registry.catalog(HisabSiteTest.scope())) {
      registered.set(entry.name, entry);
      const words = JSON.stringify([entry.description, entry.inputSchema]);
      assert.ok(!words.includes("TODO"), `The ${entry.name} action still has a TODO in its description or schema.`);
    }
    const shared = await HisabSiteTest.bridgeActions();
    for (const name of loaded.manifest.actions.agentTools) {
      if (!registered.has(name)) {
        assert.ok(shared.has(name) && shared.get(name).availability === "bridge", `agentTools lists ${name}, but neither the page nor the bridge registers it.`);
        continue;
      }
      assert.equal(registered.get(name).availability, "local-only");
      if (registered.get(name).effect === "write") {
        assert.ok(registered.get(name).description.includes("only when the visitor asks"), `The description of ${name} does not say to call it only when the visitor asks.`);
      }
    }
  }

  // The bridge shares reads only, and a shared read with "*" returns only public facts.
  static async testBridgeSharesPublicReadsOnly() {
    const shared = await HisabSiteTest.bridgeActions();
    for (const [name, definition] of shared) {
      const effect = definition.effect || "write";
      const availability = definition.availability || "local-only";
      if (effect === "read" || availability === "local-only") continue;
      const callers = definition.callerOrigins || [];
      assert.ok(!callers.includes("*"), `${name} is a shared write with "*" callers.`);
    }
    const getTypes = shared.get("get_bill_types");
    assert.ok(getTypes, "The bridge does not share get_bill_types.");
    assert.equal(getTypes.effect, "read");
    const data = await getTypes.execute();
    const json = JSON.stringify(data);
    assert.ok(json.includes("electricity-tn") && json.includes("restaurant"), "The shared read lost the bill types.");
    assert.ok(!json.includes("billText") && !json.includes("check.result"), "The shared read leaks a visitor's bill.");
  }

  // The front agent can call the read tool and gets a succeeded receipt back, within
  // the per-call character budget.
  static async testReadActionRunsAsTool(t) {
    const loaded = await HisabSiteTest.load();
    const registry = await HisabSiteTest.registry();
    const model = new ScriptedModel([
      { tool: `website_${READ_ACTION}`, arguments: {} },
      { text: "Here is what I found." },
    ]);
    const ctx = HisabSiteTest.context(loaded, registry, model, HisabSiteTest.approve);
    const result = await runAgent(ctx, ctx.frontMan, "What bills can you check?", null, []);
    assert.ok(model.toolNames(0).includes(`website_${READ_ACTION}`));
    assert.equal(model.toolResults(1)[0].status, "succeeded");
    assert.match(result.text, /found/);
    const sent = model.calls[0];
    const prompt = sent.messages[0].content.length;
    const tools = JSON.stringify(sent.tools).length;
    t.diagnostic(`Each model call sends ${prompt} characters of system prompt and ${tools} of tool definitions.`);
    assert.ok(prompt + tools <= CALL_BUDGET, `Each model call sends ${prompt + tools} characters, over the ${CALL_BUDGET} budget.`);
  }

  // The full check flow through the site actions: refuse, then check, then flag.
  static async testCheckFlow() {
    const loaded = await HisabSiteTest.load();
    const registry = await HisabSiteTest.registry();
    const ctx = HisabSiteTest.context(loaded, registry, new ScriptedModel([]), HisabSiteTest.approve);

    // Submitting before a bill type is picked is a site refusal, not an error.
    const early = await HisabSiteTest.call(registry, "submit_bill_text", { text: "Energy charges Rs 100" });
    assert.equal(early.result.ok, false);
    assert.match(early.result.reason, /pick a bill type/);

    // An unknown bill type is refused by the site and changes nothing.
    const badType = await HisabSiteTest.call(registry, "start_check", { billType: "water-bill" });
    assert.equal(badType.result.ok, false);
    assert.match(badType.result.reason, /unknown bill type/);

    const entry = await HisabSiteTest.tool(loaded, ctx, WRITE_ACTION);
    const started = await dispatchToolCall(ctx, entry, { billType: "electricity-tn" }, null, []);
    assert.equal(started.status, "succeeded");
    assert.equal(started.result.ok, true, started.result.reason);

    const sample = SAMPLE_BILLS.find((s) => s.id === "sample-tneb");
    const submitted = await HisabSiteTest.call(registry, "submit_bill_text", { text: sample.text });
    assert.equal(submitted.result.ok, true, submitted.result.reason);
    assert.equal(submitted.result.summary.flags, 1);

    const flags = await HisabSiteTest.call(registry, "get_flags", {});
    assert.equal(flags.result.ok, true);
    assert.equal(flags.result.flags.length, 1);
    const flag = flags.result.flags[0];
    assert.equal(flag.delta, 378);
    assert.equal(flag.expected, 902.4);
    assert.match(flag.cite.source.url, /^https:\/\/www\.tnpdcl\.org\//);
    assert.ok(flags.result.cantCheck.length > 0, "The unchecked lines are not reported.");

    const draft = await HisabSiteTest.call(registry, "get_complaint_draft", {});
    assert.equal(draft.result.ok, true);
    assert.match(draft.result.draft, /Rs 378\.00/);
    assert.match(draft.result.draft, /TNERC|tnpdcl/);
  }

  // fetch_rate_card refuses a non-URL and a URL off the desk, without touching state.
  static async testFetchRateCardRefusals() {
    const registry = await HisabSiteTest.registry();
    const bad = await HisabSiteTest.call(registry, "fetch_rate_card", { url: "definitely-not-a-url" });
    assert.equal(bad.result.ok, false);
    const offDesk = await HisabSiteTest.call(registry, "fetch_rate_card", { url: "https://evil.example/rates/x.json" });
    assert.equal(offDesk.result.ok, false);
    assert.match(offDesk.result.reason, /refused/);
    const good = await HisabSiteTest.call(registry, "fetch_rate_card", { url: `${DESK_ORIGIN}/rates/mobile-prepaid.json` });
    assert.equal(good.result.ok, true);
    assert.equal(good.result.card.id, "mobile-prepaid");
  }

  // The checker is deterministic across all three bill types and their samples.
  static async testCheckerDeterminism() {
    const tn = await loadCard("tn-electricity-domestic");
    assert.equal(slabCharge(342, tn.tables.le500.slabs).total, 902.4);
    assert.equal(slabCharge(100, tn.tables.le500.slabs).total, 0);
    assert.equal(slabCharge(600, tn.tables.gt500.slabs).total, 0 + 300 * 4.7 + 100 * 6.3 + 100 * 8.4);

    for (const sample of SAMPLE_BILLS) {
      const type = BILL_TYPES.find((t) => t.id === sample.billType);
      const cardId = type.cardUrl.split("/").pop().replace(".json", "");
      const card = await loadCard(cardId);
      const first = runCheck(sample.billType, sample.text, card);
      const second = runCheck(sample.billType, sample.text, card);
      assert.equal(first.summary.flags, sample.expect.flags, `${sample.id} flagged ${first.summary.flags}`);
      assert.equal(first.summary.flaggedTotal, sample.expect.overBy, `${sample.id} over by ${first.summary.flaggedTotal}`);
      assert.deepEqual(
        { ...first, summary: { ...first.summary, checkedAt: null } },
        { ...second, summary: { ...second.summary, checkedAt: null } },
        `${sample.id} checks differently on a second run.`,
      );
      const draft = draftComplaint(sample.billType, first);
      assert.ok(draft.includes(String(sample.expect.overBy.toFixed(2))), `${sample.id} draft lost the total.`);
    }

    // A correct bill flags nothing.
    const clean = runCheck("electricity-tn", "Units consumed: 342 units\nEnergy charges Rs 902.40", tn);
    assert.equal(clean.flags.length, 0);
  }

  // Every rate card the desk ships passes the shared validator.
  static async testRateCardsValidate() {
    for (const id of ["tn-electricity-domestic", "mobile-prepaid", "restaurant-bill"]) {
      const card = await loadCard(id);
      assert.deepEqual(validateRateCard(card), [], `${id} failed validation`);
      assert.match(card.source.url, /^https:\/\//, `${id} has a non-https source`);
    }
  }

  // The greeting, the assistant section and the page have no template text left.
  static async testTemplateFilledIn() {
    assert.ok(!AssistantMount.GREETING.includes("TODO"), "GREETING in site.js is not filled in.");
    assert.deepEqual(AssistantMount.DIALOGS, {}, "Hisab has no irreversible actions; DIALOGS stays empty.");
    const section = await readFile(new URL("../index.html", import.meta.url), "utf8");
    assert.ok(!section.includes("TODO"), "index.html still has a TODO.");
    assert.ok(!section.includes("<Site name>"), "index.html still names the template site.");
  }
}

test("network is valid, grounded and matches the manifest", HisabSiteTest.testNetworkIsValid);
test("agentTools are registered local-only actions with no TODO left", HisabSiteTest.testActionsMatchManifest);
test("the bridge shares public reads only", HisabSiteTest.testBridgeSharesPublicReadsOnly);
test("the front agent reads bill types through a website tool", HisabSiteTest.testReadActionRunsAsTool);
test("the check flow refuses bad input, then flags the sample overcharge", HisabSiteTest.testCheckFlow);
test("fetch_rate_card refuses bad and off-desk URLs", HisabSiteTest.testFetchRateCardRefusals);
test("the checker is deterministic and matches the sample expectations", HisabSiteTest.testCheckerDeterminism);
test("every rate card passes the shared validator", HisabSiteTest.testRateCardsValidate);
test("no template text is left", HisabSiteTest.testTemplateFilledIn);
