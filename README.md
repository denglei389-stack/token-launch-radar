# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/denglei389-stack/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/denglei389-stack/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token launch radar: ranks every pre-token protocol in the sealed DefiLlama snapshot by an implied value fitted from the market itself, and gives each one a concrete, costed farm plan. The multiple is not picked by hand — for each category it is the median market cap per dollar of TVL among the protocols in that category that already trade, shrunk toward the whole-market median when a category has few trading peers. The board covers the full 40-protocol watchlist plus every other rankable pre-token protocol in the snapshot. The three screenshots live in `screenshots/` as base64 text (the upload route carries text only) and are decoded into PNGs by `main.ts` when it runs.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=a3tx92k6&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
