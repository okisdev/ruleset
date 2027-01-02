# Atlas

Atlas is an open directory of the brands, carriers, airlines, airports, banks, card networks and IP networks of every territory, with the domains, phone numbers and codes that belong to them. It also publishes routing rules for Surge and mihomo, which share the same source rules and profile order. Explore it on a map at [atlas.harisfox.com](https://atlas.harisfox.com/).

## Published files

The base URL is `https://atlas.harisfox.com/latest/`. It serves the files from the most recent successful deployment of `main`.

Read `manifest.json` at the base URL. Its ordered `lists` array gives each routing list’s path, title, expected policy, SNI flag and paths for both clients. Generated region lists include the `subcategory` ID and the required exit code in `region`. The subcategory’s direct list has `region: null`. Append the entry’s `surge` or `mihomo` path to the base URL, bind the policy to a profile group and reference the lists in array order. The first matching list wins.

| Artifact | Path relative to the base URL | Use |
| --- | --- | --- |
| Manifest | `manifest.json` | Discover policies and list order |
| Surge list | `surge/AI/AI.list` | Reference the list with `RULE-SET` and use `extended-matching` when `sni` is true |
| mihomo provider | `mihomo/AI/AI.yaml` | Configure a YAML rule provider with `behavior: classical` |
| Service catalog | `catalog/services.json` | Identify a service by its longest matching domain |
| Brand directory | `catalog/brands.json` | Look up a brand's type, aliases, icon and phone numbers by ID |
| Calling codes | `catalog/calling-codes.json` | Find the calling code of a territory, or the territory of a number |
| Universities | `catalog/universities/hk.json` | Find a university, its site and its city, one file per territory |
| Hospitals | `catalog/hospitals/hk.json` | Find a hospital, its site and its city, one file per territory |
| Stores | `catalog/stores/shell/hk.json` | Find the stores of a chain and their positions, one file per brand and territory |
| Phone numbers | `numbers/index.json` | Find the city and the carrier that a phone number was issued in and to, one file per range |
| Carriers | `catalog/carriers.json` | Find the operator behind a mobile network code or an AS number |
| Service networks | `networks/services/telegram.txt` | Read the addresses that a service publishes, one CIDR per line |
| Airlines | `catalog/airlines.json` | Find an airline by IATA or ICAO code, call sign or ticket prefix |
| Aircraft | `catalog/aircraft.json` | Compare aircraft specifications, cabin versions, registrations and operator history |
| Aircraft types | `catalog/aircraft-types.json` | Match equipment codes to aircraft models and families |
| Flight legs | `catalog/flights.json` | Look up routes by airline or airport, with dated schedules and operating records where available |
| Departures by date | `catalog/flight-days.json` | Compare local departure dates, scheduled durations and weekly counts by airline and direction |
| Flight archives | `catalog/flights/history.json` | Find earlier snapshots by source and period |
| Banks | `catalog/banks.json` | Find the SWIFT codes of a brand |
| [Card networks](docs/brands.md#card-networks) | `catalog/card-networks.json` | Look up payment networks and their home markets by brand ID |
| SWIFT codes | `catalog/bics/hk.json` | Find the institution behind a SWIFT code, one file per territory |
| Airport guide | `catalog/airport-guide.json` | Find terminal access, airline services and airport facilities |
| Airports | `catalog/airports.json` | Look up airports by ID, IATA, ICAO or metropolitan code, with the former ones |
| Territories | `catalog/territories.json` | Find the currency, emergency numbers, sockets and side of the road of a territory |
| [Rail and transit](docs/transport.md) | `catalog/transport/index.json` | Find the lines, stops, timetables, fares, exits, floor plans and track of every network in one format |
| Stations | `catalog/stations/kr.json` | Find a railway or metro station by its name or code, one file per territory |
| Cities | `catalog/cities.json` | Find a city, its names and its position |
| Address places | `networks/places/index.json` | Find the city of an address without sending it, one file per range |
| Country networks | `networks/countries/hk.txt` | Read the addresses in use in a territory, one CIDR per line |
| Carrier networks | `networks/carriers/hkt.txt` | Read the addresses that the AS numbers of a carrier announce, one CIDR per line |
| Address lookup | `https://atlas.harisfox.com/ip/203.198.7.66` | Find the country, the city, the network, the carrier and the service of an address |
| Contacts | `contacts/all.vcf` | Import brand numbers so a phone names the caller |
| Terms | `NOTICE.txt` | Read the license and the sources of the data |
| Protected hosts | `protected.json` | Identify hosts that must remain reachable and the reasons they are protected |

## Routing layers

The overlay covers tunnel transport, path faults, Apple push and iCloud content pins, AI services, GitHub and registries. These lists take precedence over more general service rules. The library covers local traffic, reject rules, direct services, named platforms and address ranges. Profiles supply their own policy groups, inline transport guards, geographic fallback and final route. The Surge guide explains where those profile rules fit, and the mihomo guide translates that profile for mihomo and OpenClash. [Surge profile guide](docs/surge.md) · [mihomo guide](docs/mihomo.md) · [Library guide](docs/library.md)

The reject lists cover app telemetry, ad SDKs and HTTP DNS bypasses. Include a whole zone when its only purpose is advertising or analytics. Inside a company’s shared zone, include a specific host once its purpose has been confirmed on the gateway. Record functional hosts in the protected host list when narrowing a reject rule.

Domain ownership is independent of routing policy and order. The catalog identifies a service, its owner when applicable, and its category. [Service catalog](docs/catalog.md) · [Brand directory and contacts](docs/brands.md)

## Traffic review

Run `pnpm -s traffic < /path/to/usage.json` from the repository root. Keep the input and report outside the repository. The command reads local source files and prints JSON without changing the rules.

Use Unix milliseconds for the window and list the UTC dates with observations in `days`. Group flows by lowercase hostname, observed rule type (`FINAL`, `RULE-SET`, `OTHER` or `null` when unknown) and block status. Sum upload and download bytes within each group.

```json
{"from":0,"to":3600000,"days":["1970-01-01"],"hosts":[{"host":"cdn.example.org","rule":"FINAL","blocked":false,"flows":3,"bytes":4096}]}
```

Check missing UTC dates before comparing windows. Service coverage uses the bytes of exported hostnames. The FINAL rankings count only connections observed on FINAL and show the first domain match in the local lists. Profile overrides, process rules and IP routing can change the actual result. Review the top 20 entries per section against the gateway before changing a policy. A hostname pattern or a shared cloud domain alone does not establish a service's purpose.

## Build

`data/` holds the facts, `pipeline/` checks them and writes the published files, and `web/` serves them. Edit `data/`, then run the build and tests from the repository root.

```sh
pnpm build && pnpm exec vp check && pnpm test
```

`vp check` covers the format, the lint rules and the types of the code, which `vite.config.ts` sets for the whole repository. Add `--fix` to correct what it can. It leaves `data/` alone.

The build writes everything under `/latest/` to `dist/latest/`, and removes what is no longer part of it. It takes the country and carrier networks from the address tables that `snapshot.json` and `places.json` in `data/generated/networks/` pin and the stores from the one that `data/generated/stores.json` pins, and downloads those once to `.cache/`. `web/public/latest` links to it, so the Worker serves it next to the page. Git ignores the generated files. Run `pnpm check` to verify an existing `dist/`. [Data format](data/README.md)

## Page and Worker

`web/` is one app: the map in `src/page/`, and the Worker in `src/worker/` that serves the published files, `/ip/` and the contacts. Both read `dist/`, so build that first.

```sh
pnpm build && pnpm --filter atlas-web dev
```

- A new subject is one more entry in `src/page/kinds.ts`, with map layers of its own when it has lines or points.
- Search asks every reader in `src/search/` at once and ranks what they find. A new kind of code or number is one more reader. `test/search.test.ts` checks that nothing goes missing while a query is typed.
- `public/robots.txt` and `public/llms.txt` tell crawlers what to read. Crawlers and models may use the data, so never turn on a zone setting that challenges bots: Surge, mihomo and phones cannot answer one.
- `src/worker/limit.ts` limits `/ip/` and the contacts, which run code. Files stay without a limit, because a profile that fails to load its lists breaks the network of its owner.
- `src/lookup/` reads the address tables for both the Worker and the page, which looks an address up without a request for each letter.
- A new language is one more file in `src/page/words/` and one more entry in `src/page/words/index.ts`.
- Every category and type has an icon in `src/page/signs.ts`, and `test/search.test.ts` fails when one is missing. `flags.mjs` draws the flags in `public/flags/` from the component library. Run it by hand after an update of the library.
- `ground.mjs` cuts the base map in `public/ground/` from Natural Earth, which is in the public domain. Run it by hand after changing a layer.

## License

The code is under the [MIT License](LICENSE). `data/` and the files built from it are under [CC BY 4.0](data/LICENSE): use them for anything, and credit Atlas with a link to [atlas.harisfox.com](https://atlas.harisfox.com/).

Neither license covers the icons, names and logos, which are trademarks of their owners and appear only to identify them, nor the data of others, which stays under the terms in [`data/sources.json`](data/sources.json). [`NOTICE.txt`](https://atlas.harisfox.com/latest/NOTICE.txt) states all of this next to the published files, and every one of them names it in a `Link` header.

See [CONTRIBUTING.md](CONTRIBUTING.md) to correct or add an entry, or to have one removed, and [SECURITY.md](SECURITY.md) to report a security problem.
