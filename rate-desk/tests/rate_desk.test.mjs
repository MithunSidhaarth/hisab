import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";
import { ScriptedModel } from "./scripted_model.mjs";
import { matchCard, CARDS } from "../data.js";
import { validateRateCard } from "../../validate_rate_card.mjs";

const NETWORK_NAME = "rate_desk";
const BASE = "http://localhost:8081";
const CALL_BUDGET = 16000;

globalThis.document = StubDocument.fromHtml(
  await readFile(new URL("../index.html", import.meta.url), "utf8"),
  `${BASE}/`,
);

// Card fetches read the desk's files straight from the repo.
globalThis.fetch = async (url) => {
  const path = new URL(url).pathname; // /rates/<id>.json
  try {
    const text = await readFile(new URL(`..${path}`, import.meta.url), "utf8");
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  } catch {
    return { ok: false, status: 404, json: async () => ({}) };
  }
};

const { registerActions } = await import("../site-actions.js");
const { AssistantMount } = await import("../site.js");

class DeskSiteTest {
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
    await registerActions({ register: registry.register.bind(registry, DeskSiteTest.scope()) });
    return registry;
  }

  static context(loaded, registry, model) {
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
    };
  }

  static async bridgeActions() {
    const { registerActions: registerBridge } = await import("../bridge/bridge-actions.js");
    const definitions = [];
    await registerBridge({ register: definitions.push.bind(definitions) });
    const byName = new Map();
    for (const definition of definitions) byName.set(definition.name, definition);
    return byName;
  }

  static async testNetworkIsValid() {
    const loaded = await DeskSiteTest.load();
    assert.deepEqual(validateNetwork(loaded.network).errors, []);
    const text = JSON.stringify(loaded.config);
    assert.ok(!text.includes("demo_mode"), "The network still has demo_mode.");
    assert.ok(text.includes("Facts come only from website_* tool results"), "The grounding rules are missing.");
    const agents = loaded.config.tools.map((a) => a.name);
    assert.deepEqual(agents, ["rate_desk", "curator"]);
    assert.deepEqual(
      loaded.manifest.networks[0].sample_queries,
      loaded.config.metadata.sample_queries,
      "The manifest's sample queries differ from the network's.",
    );
    for (const agent of loaded.config.tools) {
      assert.ok(agent.instructions.length < 5200, `${agent.name}'s instructions are ${agent.instructions.length} characters.`);
    }
  }

  static async testActionsMatchManifest() {
    const loaded = await DeskSiteTest.load();
    const registry = await DeskSiteTest.registry();
    const registered = new Map();
    for (const entry of registry.catalog(DeskSiteTest.scope())) {
      registered.set(entry.name, entry);
      assert.ok(!JSON.stringify(entry.description).includes("TODO"), `${entry.name} still has a TODO.`);
    }
    for (const name of loaded.manifest.actions.agentTools) {
      assert.ok(registered.has(name), `agentTools lists ${name}, but the page does not register it.`);
      assert.equal(registered.get(name).effect, "read", `${name} is not a read; the desk publishes, it changes nothing.`);
    }
  }

  // The bridge shares all three actions with every site, and all are reads.
  static async testBridgeSharesAllReads() {
    const shared = await DeskSiteTest.bridgeActions();
    for (const name of ["get_desk_state", "get_rate_card", "match_rate"]) {
      const def = shared.get(name);
      assert.ok(def, `The bridge does not share ${name}.`);
      assert.equal(def.effect, "read");
      assert.deepEqual(def.callerOrigins, ["*"]);
    }
    const state = await shared.get("get_desk_state").execute();
    const json = JSON.stringify(state);
    assert.ok(json.includes("tn-electricity-domestic") && json.includes("restaurant-bill"), "The desk state lost the cards.");
    assert.ok(json.includes("/rates/"), "The desk state lost the card URLs.");
  }

  // The front agent reads the desk state through a website tool, within budget.
  static async testReadActionRunsAsTool(t) {
    const loaded = await DeskSiteTest.load();
    const registry = await DeskSiteTest.registry();
    const model = new ScriptedModel([
      { tool: "website_get_desk_state", arguments: {} },
      { text: "Here is what I found." },
    ]);
    const ctx = DeskSiteTest.context(loaded, registry, model);
    const result = await runAgent(ctx, ctx.frontMan, "What cards do you publish?", null, []);
    assert.ok(model.toolNames(0).includes("website_get_desk_state"));
    assert.equal(model.toolResults(1)[0].status, "succeeded");
    assert.match(result.text, /found/);
    const sent = model.calls[0];
    const prompt = sent.messages[0].content.length;
    const tools = JSON.stringify(sent.tools).length;
    t.diagnostic(`Each model call sends ${prompt} characters of system prompt and ${tools} of tool definitions.`);
    assert.ok(prompt + tools <= CALL_BUDGET, `Each model call sends ${prompt + tools} characters, over the ${CALL_BUDGET} budget.`);
  }

  // match_rate is deterministic code: the right card wins, and a miss lists all cards.
  static async testMatchRate() {
    const { registerActions: registerBridge } = await import("../bridge/bridge-actions.js");
    const defs = [];
    await registerBridge({ register: defs.push.bind(defs) });
    const match = defs.find((d) => d.name === "match_rate");
    const tn = await match.execute({ billText: "Tamil Nadu domestic electricity bill from TNPDCL" });
    assert.equal(tn.match.id, "tn-electricity-domestic");
    const rest = await match.execute({ billText: "restaurant bill with a service charge" });
    assert.equal(rest.match.id, "restaurant-bill");
    const none = await match.execute({ billText: "water supply charges" });
    assert.equal(none.match, null);
    assert.equal(none.cards.length, CARDS.length);
    assert.ok(matchCard("Jio recharge").score > 0);
  }

  // Every card file passes the shared validator.
  static async testCardsValidate() {
    for (const card of CARDS) {
      const full = JSON.parse(await readFile(new URL(`../${card.url}`, import.meta.url), "utf8"));
      assert.deepEqual(validateRateCard(full), [], `${card.id} failed validation`);
      assert.equal(full.id, card.id);
    }
  }

  static async testTemplateFilledIn() {
    assert.ok(!AssistantMount.GREETING.includes("TODO"), "GREETING in site.js is not filled in.");
    const section = await readFile(new URL("../index.html", import.meta.url), "utf8");
    assert.ok(!section.includes("TODO"), "index.html still has a TODO.");
    assert.ok(!section.includes("Rubric"), "index.html still names the old desk.");
  }
}

test("network is valid, grounded and matches the manifest", DeskSiteTest.testNetworkIsValid);
test("agentTools are registered read actions with no TODO left", DeskSiteTest.testActionsMatchManifest);
test("the bridge shares all three reads with every site", DeskSiteTest.testBridgeSharesAllReads);
test("the front agent reads the desk state through a website tool", DeskSiteTest.testReadActionRunsAsTool);
test("match_rate is deterministic", DeskSiteTest.testMatchRate);
test("every rate card passes the shared validator", DeskSiteTest.testCardsValidate);
test("no template text is left", DeskSiteTest.testTemplateFilledIn);
