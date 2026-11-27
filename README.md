# LadrHex

A free, non-custodial HEX staking ladder for [PulseChain](https://ladrhex.com) and Ethereum.

Live site: [ladrhex.com](https://ladrhex.com) · [@LadrHex](https://x.com/LadrHex)

LadrHex never holds funds. Your stakes live only in the official HEX contract:

`0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39`

(same address on PulseChain and Ethereum)

## Security model

- No admin keys, no LadrHex contract, no custody.
- Transaction mode is off on every load and is never saved.
- Approvals are exact amounts only (never unlimited).
- Every transaction is simulated and shown in plain English before a wallet opens.
- No external scripts, fonts or tracking. A strict Content-Security-Policy is built in.

The encode / guard / simulate path is frozen on purpose. Do not change it unless you know exactly why, and re-run the golden tests below.

## Build

```bash
python3 build.py
```

Writes `app/index.html` and the deploy folder `dist/` (the page, `version.json`, and `_headers` with the CSP).

`PREVIEW=1 python3 build.py` adds a preview ribbon and a noindex header, and writes `app-preview/` plus `dist-preview/` instead. It does not touch `app/` or `dist/`.

Open `dist/index.html` in a browser (or serve that folder). There is no server-side app.

## Test

```bash
npm install
npm test
```

Needs Python 3, Node.js, and (for the browser golden tests) Chrome plus [Foundry](https://book.getfoundry.sh/) `cast` on your `PATH`.

The must-pass checks:

- `tests/test-pls-bytes-dom-v24.js` — golden transaction vectors, 31/31 (no browser)
- `tests/test-pls-bytes.js` — same 31/31 in Chrome
- `tests/test-pls-bytes-v29.js` — v29 good-accounting bytes, 25/25 (Chrome + `cast`)

Unit tests in `tests/` cover Fill The Gap, potential yield, the v32 hub, RPC probing and more. They use fake wallets only (for example `0xaaa0…1001`).

`DOMAPP`, `APP`, `FEAT_DIST`, `CHROME` and `CAST` can override default paths.
