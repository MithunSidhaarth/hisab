# Rate Desk

A small open agentic website that publishes rate cards as public JSON files: tariff slabs, prepaid plan MRPs, consumer rules. Every card carries an effective date and the source URL it came from. This is the second origin Hisab reads its rates from.

Live at https://hisab-rate-desk.vercel.app/

## Cards

Cards live at `rates/<id>.json`, follow `../rate-card.schema.json`, and pass `../validate_rate_card.mjs` before they ship:

```
node ../validate_rate_card.mjs rates/*.json
```

A rate joins a card only when it can be cited to an official source. A card that cannot be cited does not ship.

## For agents

The desk's agent network answers which card covers a bill (`rate_desk.hocon`), and its action bridge shares three reads with every origin: `get_desk_state`, `get_rate_card`, `match_rate`. No account, no key, nothing to sign.

## Publish your own desk

1. Write cards as `rates/<id>.json` files following the schema; validate each one.
2. List them in `data.js` like this site does.
3. Host the folder on any static host with CORS enabled on the public files (`vercel.json` here shows the headers).

## Develop

```
node <path-to>/build_network.mjs rate_desk.hocon --manifest agent-manifest.json
node --test tests/rate_desk.test.mjs
```

Companion of [Hisab](https://mithunsidhaarth.in/hisab/), the bill checker.
