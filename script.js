// Hisab page logic. The page's own buttons and the assistant's site actions call
// the same methods on App.page, so both follow one set of rules. Operations refuse
// bad input by returning {ok: false, reason, field} before changing anything, and
// throw only on unexpected failures. All tariff math lives in data.js.
import {
  SITE, BILL_TYPES, LIMITS, SAMPLE_BILLS,
  billTypeById, runCheck, draftComplaint,
} from "./data.js";

const STORE_KEY = "hisab_state_v1";

// Rate cards are hosted by the Rate Desk on its own origin. A fetch is accepted
// only from this desk and only for JSON files under /rates/.
const DESK_ORIGIN = "https://hisab-rate-desk.vercel.app";

class HisabPage {
  constructor() {
    const saved = this.load();
    this.checksRun = saved.checksRun || 0;
    this.check = null; // {billType, billText, card, result}
    this.pendingType = null;
    this.cardCache = {}; // url -> card JSON
    this.version = saved.version || 0;
  }

  static storage() {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  }

  load() {
    const store = HisabPage.storage();
    if (!store) return {};
    try {
      return JSON.parse(store.getItem(STORE_KEY)) || {};
    } catch {
      return {};
    }
  }

  save() {
    const store = HisabPage.storage();
    if (!store) return;
    store.setItem(STORE_KEY, JSON.stringify({ checksRun: this.checksRun, version: this.version + 1 }));
  }

  state() {
    return {
      checksRun: this.checksRun,
      pendingType: this.pendingType,
      check: this.check
        ? {
            billType: this.check.billType,
            flags: this.check.result.flags.length,
            flaggedTotal: this.check.result.summary.flaggedTotal,
          }
        : null,
    };
  }

  getBillTypes() {
    return {
      billTypes: BILL_TYPES.map((t) => ({ ...t })),
      samples: SAMPLE_BILLS.map((s) => ({ id: s.id, billType: s.billType, label: s.label })),
      desk: { pageUrl: SITE.deskPageUrl, networkUrl: SITE.deskNetworkUrl },
      limits: { billMaxChars: LIMITS.billMaxChars },
      note: "Checking runs in this browser. Bill text is not uploaded anywhere; only the published rate card is fetched from the Rate Desk.",
    };
  }

  startCheck(billTypeId) {
    const type = billTypeById(billTypeId);
    if (!type) {
      return { ok: false, reason: `unknown bill type '${billTypeId}'. Known types: ${BILL_TYPES.map((t) => t.id).join(", ")}`, field: "billType" };
    }
    this.pendingType = billTypeId;
    this.check = null;
    this.render();
    return { ok: true, billType: type, message: `Paste ${type.short} bill text. The check needs ${type.needs}.` };
  }

  async fetchRateCard(url) {
    if (typeof url !== "string" || !url) return { ok: false, reason: "a rate card URL is required", field: "url" };
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, reason: "that is not a URL", field: "url" };
    }
    if (parsed.origin !== DESK_ORIGIN || !parsed.pathname.startsWith("/rates/") || !parsed.pathname.endsWith(".json")) {
      return {
        ok: false,
        reason: `Hisab fetches rate cards only from ${DESK_ORIGIN}/rates/...json. Other URLs are refused.`,
        field: "url",
      };
    }
    if (this.cardCache[url]) return { ok: true, card: this.cardCache[url], cached: true };
    try {
      const res = await fetch(url, { credentials: "omit" });
      if (!res.ok) return { ok: false, reason: `the Rate Desk answered HTTP ${res.status} for that card` };
      const card = await res.json();
      const bad = validateRateCard(card);
      if (bad) return { ok: false, reason: `the card is not a valid rate card: ${bad}` };
      this.cardCache[url] = card;
      return { ok: true, card, cached: false };
    } catch (err) {
      return { ok: false, reason: `could not fetch the card (${err.message}). Check the connection and try again.` };
    }
  }

  async cardFor(billTypeId) {
    const type = billTypeById(billTypeId);
    const res = await this.fetchRateCard(type.cardUrl);
    if (!res.ok) return res;
    return { ok: true, card: res.card };
  }

  async submitBillText(text) {
    const billType = this.pendingType || (this.check && this.check.billType);
    if (!billType) return { ok: false, reason: "pick a bill type first (start_check)", field: "billType" };
    if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "the bill text is empty", field: "text" };
    if (text.length > LIMITS.billMaxChars) {
      return { ok: false, reason: `the bill is over ${LIMITS.billMaxChars} characters; paste just the bill lines`, field: "text" };
    }
    const cardRes = await this.cardFor(billType);
    if (!cardRes.ok) return cardRes;
    const result = runCheck(billType, text, cardRes.card);
    if (!result.ok) return result;
    this.check = { billType, billText: text, card: cardRes.card, result };
    this.pendingType = null;
    this.checksRun += 1;
    this.save();
    this.render();
    return {
      ok: true,
      summary: result.summary,
      card: result.card,
      flags: result.flags.map((f) => ({ id: f.id, title: f.title, delta: f.delta })),
      cantCheck: result.cantCheck,
    };
  }

  getFlags() {
    if (!this.check) return { ok: false, reason: "no check has run yet. Start one with start_check, then submit the bill text." };
    return { ok: true, ...this.check.result };
  }

  getComplaintDraft() {
    if (!this.check) return { ok: false, reason: "no check has run yet. Run a check first." };
    const draft = draftComplaint(this.check.billType, this.check.result);
    if (!draft) return { ok: false, reason: "the current check found no overcharge, so there is nothing to complain about." };
    return { ok: true, draft };
  }

  async loadSample(sampleId) {
    const sample = SAMPLE_BILLS.find((s) => s.id === sampleId);
    if (!sample) return { ok: false, reason: `unknown sample '${sampleId}'` };
    const started = this.startCheck(sample.billType);
    if (!started.ok) return started;
    return this.submitBillText(sample.text);
  }

  render() {
    renderResult(this);
  }
}

// Minimal shape check, mirrors rate-card.schema.json. Returns null when valid,
// else a short reason. The desk runs the full validator; this guards the page.
export function validateRateCard(card) {
  if (!card || typeof card !== "object") return "not an object";
  for (const k of ["id", "title", "category", "currency", "effective_from", "kind", "source"]) {
    if (!(k in card)) return `missing '${k}'`;
  }
  if (!card.source || !/^https:\/\//.test(card.source.url || "")) return "source.url must be https";
  if (card.kind === "slab_table" && !card.tables) return "missing 'tables'";
  if (card.kind === "plan_mrp" && !Array.isArray(card.plans)) return "missing 'plans'";
  if (card.kind === "rules" && !Array.isArray(card.rules)) return "missing 'rules'";
  return null;
}

// ---------------------------------------------------------------------------
// Rendering

function el(id) {
  return document.getElementById(id);
}

// For elements rendered into the page at runtime, which a bare test DOM may not build.
function elOpt(id) {
  try {
    return document.getElementById(id);
  } catch {
    return null;
  }
}

function inr(n) {
  return `₹${Number(n).toFixed(2)}`;
}

function renderTypes(page) {
  const host = el("bill-types");
  if (!host) return;
  host.innerHTML = "";
  for (const t of BILL_TYPES) {
    const card = document.createElement("button");
    card.className = "type-card";
    card.id = `type-${t.id}`;
    card.innerHTML = `<strong>${t.short}</strong><span>${t.blurb}</span><em>Needs: ${t.needs}</em>`;
    card.addEventListener("click", () => {
      page.startCheck(t.id);
      const ta = el("bill-text");
      if (ta) ta.focus();
      renderTypes(page);
    });
    if (page.pendingType === t.id || (page.check && page.check.billType === t.id)) card.classList.add("active");
    host.appendChild(card);
  }
  const samples = el("sample-row");
  if (samples) {
    samples.innerHTML = "<span>Try a sample bill:</span>";
    for (const s of SAMPLE_BILLS) {
      const b = document.createElement("button");
      b.className = "sample-btn";
      b.textContent = s.label;
      b.addEventListener("click", async () => {
        const ta = el("bill-text");
        if (ta) ta.value = s.text;
        setBusy(true);
        await page.loadSample(s.id);
        setBusy(false);
      });
      samples.appendChild(b);
    }
  }
}

function renderResult(page) {
  renderTypes(page);
  const host = el("check-result");
  if (!host) return;
  const check = page.check;
  if (!check) {
    host.innerHTML = page.pendingType
      ? `<p class="muted">Paste the bill text below and press <strong>Check my bill</strong>. Nothing is uploaded; the check runs in your browser against the published rate card.</p>`
      : `<p class="muted">Pick a bill type to start. The checker matches your bill against the published rate card, line by line, with the exact math shown.</p>`;
    return;
  }
  const r = check.result;
  let html = "";
  if (r.flags.length === 0) {
    html += `<div class="flag clean"><strong>No overcharge found.</strong> The checked lines match the rate card "${r.card.title}" (effective ${r.card.effective_from}).</div>`;
  }
  for (const f of r.flags) {
    html += `<div class="flag">
      <strong>${f.title}</strong>
      <p>${f.detail}</p>
      <p class="math">Expected ${inr(f.expected)} · Billed ${inr(f.actual)} · <span class="delta">Over by ${inr(f.delta)}</span></p>
      <p class="cite">Source: <a href="${f.cite.source.url}" target="_blank" rel="noopener">${f.cite.source.name}</a> (card ${f.cite.card}, rule ${f.cite.rule})</p>
    </div>`;
  }
  if (r.cantCheck.length) {
    html += `<div class="flag cant"><strong>Could not check</strong><ul>${r.cantCheck.map((c) => `<li>${c}</li>`).join("")}</ul></div>`;
  }
  if (r.flags.length) {
    html += `<div class="total-flag">Total excess found: <strong>${inr(r.summary.flaggedTotal)}</strong></div>
      <button id="complaint-btn" class="primary">Draft the complaint</button>
      <pre id="complaint-out" class="draft" hidden></pre>`;
  }
  host.innerHTML = html;
  const btn = elOpt("complaint-btn");
  if (btn) {
    btn.addEventListener("click", () => {
      const res = page.getComplaintDraft();
      const out = elOpt("complaint-out");
      if (out && res.ok) {
        out.hidden = false;
        out.textContent = res.draft;
      }
    });
  }
}

function setBusy(on) {
  const b = el("check-btn");
  if (b) {
    b.disabled = on;
    b.textContent = on ? "Checking…" : "Check my bill";
  }
}

function wirePage(page) {
  const btn = el("check-btn");
  if (btn) {
    btn.addEventListener("click", async () => {
      const ta = el("bill-text");
      setBusy(true);
      const res = await page.submitBillText(ta ? ta.value : "");
      setBusy(false);
      if (!res.ok) {
        const host = el("check-result");
        if (host) host.innerHTML = `<div class="flag cant"><strong>Cannot run the check yet.</strong><p>${res.reason}</p></div>`;
      }
    });
  }
}

export class App {
  static page = null;
  static init() {
    App.page = new HisabPage();
    wirePage(App.page);
    App.page.render();
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => App.init());
  } else {
    App.init();
  }
}
