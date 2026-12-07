# Hisab — check the bill before you pay it

Hisab is an open agentic website that checks a pasted bill against published rate cards and shows the exact math for every rupee it flags. The rate cards live on a second, independent agentic website, the Rate Desk, fetched over CORS after the visitor agrees.

Built for the [Cognizant Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

- **Hisab (the checker):** https://mithunsidhaarth.in/hisab/
- **Rate Desk (the second origin):** https://hisab-rate-desk.vercel.app/

## What it does

Paste a bill, and the page's own code checks it:

- **Tamil Nadu electricity (domestic):** the bi-monthly energy charge is recomputed slab by slab against the consumer-payable tariff in TNERC Order No. 6 of 2025 (first 100 units free).
- **Mobile prepaid (Jio / Airtel):** the amount paid is compared with the plan's published MRP. Anything above MRP is flagged.
- **Restaurant bill:** a service charge added by default is flagged (voluntary per the CCPA guidelines of 4 July 2022), and GST on food is recomputed at 5%.

Every flag shows expected vs billed, the difference in rupees, and the rule and source URL it rests on. Lines the rate card cannot settle are listed as "could not check", never guessed. One click turns the flags into a complaint draft that cites each rule.

## How it is built

**Code decides, the model relays.** All parsing and money math run in `data.js` in the visitor's browser. The assistant (a small agent network defined in `hisab.hocon`) can run the whole flow — pick the bill type, submit the bill, read the flags, draft the complaint — but it only ever relays the numbers the code computed. Its instructions forbid computing money.

**Two origins, one protocol.** The Rate Desk (`rate-desk/`, deployed separately on Vercel) publishes rate cards as public JSON files, each with an effective date and a source URL. Hisab's assistant asks the desk's assistant which card covers a bill (after the visitor agrees on the consent card), then fetches the card itself over CORS. Both sites publish an `agent-manifest.json`, run the same in-browser runtime, and share actions through their action bridges — the desk's three reads are open to every origin.

**Bring your own key.** The assistant talks to the LLM provider the visitor configures (Groq's free tier by default). Neither site pays for or sees the key. The checker, the flags and the complaint draft work with no key at all.

## The rate cards

Cards follow `rate-card.schema.json` and are validated with `validate_rate_card.mjs` before they ship:

```
node validate_rate_card.mjs rate-desk/rates/*.json
```

| Card | Kind | Source |
| --- | --- | --- |
| `tn-electricity-domestic` | slab_table | [TNERC Order No. 6 of 2025](https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2025/TO062025/TO62025.pdf), effective 1 July 2025 |
| `mobile-prepaid` | plan_mrp | [Jio prepaid plans](https://www.jio.com/selfcare/plans/mobility/prepaid-plans-list/) and [Airtel best plans](https://www.airtel.in/prepaid-recharge/best-plans), verified 7 Dec 2026 |
| `restaurant-bill` | rules | [CCPA guidelines, 4 July 2022](https://consumeraffairs.nic.in/latestnews/guidelines-prevent-unfair-trade-practices-and-protection-consumer-interest-regard-levy) and [GST Trade Notice 044/2017](https://gstchennai.gov.in/pdf/cco-gst-trade-notice-2017/GST%20TRADE%20NOTICE%20NO.044.2017%20Dt.17.11.2017.PDF) |

A rate joins a card only with a citable source. Anything else stays unchecked.

## For agents

Hisab publishes six site actions (`get_bill_types`, `start_check`, `submit_bill_text`, `get_flags`, `get_complaint_draft`, `fetch_rate_card`) and the Rate Desk shares three (`get_desk_state`, `get_rate_card`, `match_rate`) with every origin. Any assistant can check a bill for its user the same way a person can, and anyone can stand up their own rate desk with the same schema and validator.

## Develop

Static sites, no build step beyond the agent network:

```
node <path-to>/build_network.mjs hisab.hocon --manifest agent-manifest.json   # in this folder
node <path-to>/build_network.mjs rate_desk.hocon --manifest agent-manifest.json   # in rate-desk/
node --test tests/hisab.test.mjs        # 9 tests
node --test tests/rate_desk.test.mjs    # in rate-desk/, 7 tests
```

## What it does not do

- It does not guess. A line the rate card does not cover is reported as unchecked.
- It does not pay bills or file complaints. It drafts; you send.
- It does not upload your bill. Bill text never leaves the page.
- Three bill types today, each tied to a published, cited rate card.
