# Data

Everything the project publishes comes from this folder. Run `pnpm build && pnpm test` from the repository root to check it and write the published files to `dist/`. Git ignores the generated files.

- `brands/`, `owners.json`, `types.json` and `trades.json` say who a brand is. `phones/` and `icons/` add to it.
- `carriers/`, `airlines/`, `airports/`, `banks.json` and `card-networks.json` are subjects. They refer to brands by `id`.
- `territories.json`, `cities/` and `stations/` are subjects without brands. Airports and stations refer to `cities/`.
- `routing/` holds the lists and how brands are routed. It reads the brands, and nothing outside it knows about routing.
- `generated/` is written by commands only. Never edit it.
- `sources.json` lists the data of others that the files build on, with its license.
- `review/` records what was looked at and left out.

## Brands

`brands/<id>.json` describes one brand, a product or company as people know it. A published `id` is permanent. Never rename it or give it to another brand, because contact subscriptions and other projects refer to it. A brand needs a type, and a domain or a phone number when it has one.

```json
{"names": {"en": "Example Bank", "zh-Hans": "示例银行", "zh-Hant": "示例銀行"}, "owner": "example-group", "category": "finance", "type": "bank", "domains": ["bank.example"]}
```

- `names` maps the tag of a language to the name in it. Everything with a name has this map, and everything here needs `en`. Write a language only when the name exists in it, and never repeat another one: a brand without a Chinese name has no Chinese entry. `zh-Hans` and `zh-Hant` come together. Use the official name in each script, such as 滙豐 rather than 匯豐, and never put two languages in one entry.
- `owner` is an ID in `owners.json`, which holds companies with two or more brands. A brand with the ID of its owner holds the shared names of the company.
- `category` is one of `ai`, `cloud`, `developer`, `finance`, `gaming`, `lifestyle`, `music`, `news`, `platform`, `productivity`, `shopping`, `social`, `storage` and `video`.
- `type` is an ID in `types.json` and says what kind of merchant it is. Every brand has one, because the page lists brands by it.
- `about` is one line in Chinese. It may open with the territory, as in `美国的休闲服饰`. `trades.json` holds the English of what follows, and the build fails when one is missing or unused. The page adds the territory by itself, so leave it out of the rest of the line: a supermarket in California is `加州的超市`. A nickname is an alias, not a description.
- `domains` lists every domain that identifies the brand, including those its routing rules name. A domain has one brand. Consumers use the longest matching domain on a label boundary. Claim a shared CDN under its operator and use a product’s own zone when known. [Catalog format](../docs/catalog.md)
- `regions` lists the territories it serves that its phones, networks, codes and routing do not already show. The ending of a domain is no evidence, as with `hex.pm`.
- `aliases` lists other public names. An alias is a public name of the brand other than its `names` and belongs to one brand. Never add a person, a private landlord or a name known only from someone's own payments. A chain that trades under one name in several regions is one brand with the domains of every region. Split it by region only when accounts or routing differ, as with banks and carriers.
- `statements` lists regular expressions for how bank and card statements write the brand, such as the company that operates it or a shortened English name. They ignore case and must not match a name of another brand. An order through a platform belongs to the platform, so exclude it from the pattern of the shop. A car park is not the mall above it, so exclude it from the pattern of the mall. The names and aliases need no pattern when a statement writes exactly those. Take a pattern from what any customer of the brand would see. Leave out branches, cities, order numbers and anything else that comes from one person's own payments.

`phones/<region>.json` maps a brand ID to its numbers in that region. Each entry has the `number` as dialled inside the region, with the trunk prefix and without spaces or punctuation, a `use` array of `support`, `outbound` or `card-loss`, the https `source` that publishes it and the date it was `checked`. Accept only a source from the brand or its regulator. Outside mainland China the build accepts a number that is valid in the region's numbering plan or a short code of three to six digits. A number belongs to one brand, except for such a short code, which every network answers itself. When brands share a line, give it to the operator.

`icons/<id>.svg` holds the official vector logo of a brand or an owner. Name it `<id>.mono.svg` when it has one color and should take the text color. An SVG cannot contain scripts, embedded images or outside references. Use `<id>.png` only when the brand offers no usable vector, at most 512 pixels on each side, and record the official page it came from in `icons/sources.json`. Check that the page belongs to the brand, because unrelated companies share names. `icons/shared.json` maps a brand ID to the ID whose icon it uses. An owner's icon does not apply to its brands unless they are listed there. Keep the file name of a published icon, because other projects load it by its path. Use the everyday icon rather than one for a season or a sale. The icon of the brand’s own site is often its square sign, and a web app manifest can offer it at 512 pixels. Prefer the largest verified everyday sign within the limit. Look at every icon before adding it, because a site can serve the default of its hosting or belong to someone else by now. Prefer a square sign to a wide name, which nobody can read in a list. A page in dark mode puts an icon that is dark on nothing on a white plate by itself, and the tests reject one that is white on nothing.

## Subjects

To add another subject, such as railways, add its data, its shape in `pipeline/src/formats.ts`, with a line in `Subjects`, and a definition in `pipeline/src/subjects/` that `index.ts` lists. The build then checks its brands and publishes it as `catalog/<name>.json`, and the page receives its entries.

`carriers/<region>.json` maps a brand ID to what the operator runs in that territory. Name the file after the territory, or `global` for satellite and other networks without one. `access` lists `mobile`, `broadband` or `satellite`. An operator without its own radio network sets `virtual` to `true` and may name the carriers it runs on in `hosts`. `plmns` holds mobile country and network codes as strings, because a leading zero counts. `asns` holds the AS numbers its customers reach the internet from. A code or an AS number belongs to one brand, so give a shared one to the network operator. `sources` lists where the codes were read and `checked` the date. Take a network code only from the ITU list and its amendments, the Android carrier list, the regulator or the operator. Every carrier has the type `telecom`, or `utility` when it is an energy company that also sells connections. An operator with a site of its own in each country is one brand per country, and one with a single site for many is one brand in several files. An operator sold by a shop, a bank or another company under that company's site claims no domain and cites the page in `sources`, because the domain identifies the company. Leave out private networks, such as those of railways and factories, and hosting networks.

`airlines/<region>.json` maps a brand ID to the codes an airline flies under in that territory. Name the file after the territory that licenses it. `iata` holds the codes of two characters on tickets and `icao` those of three letters in flight plans. An airline that carries no passengers sets `cargo` to `true`. A subsidiary that sells under the brand and site of its parent is the same brand, in the file of its own territory. An ICAO code belongs to one brand. IATA gives some codes to two airlines, so check a repeated one before adding it. Take an ICAO code only from the FAA list of company designators or the regulator, and an IATA code only from the airline's own site or a regulator. Never read codes from the site of IATA in bulk, because its terms forbid reuse. Codes move to other airlines, so check that the holder and its country match. Verify each entry of `dot` against the name in the BTS Airline ID table. Match each spoken designator in `callsigns` to its own ICAO code. Use the airline or a regulator for the three digit passenger ticket `prefixes`. Confirm `hubs` and `alliance` with an airline or the alliance itself. Do not infer a hub from traffic volume. Every airline has the type `airline`, or `courier` when it flies parcels for its own service. Leave out airlines that have stopped flying, training schools, private fleets and state flights.

`airports/<region>.json` maps a key to an airport, one per line. Its ID is the territory, a hyphen and the key, which is the English name in lowercase with hyphens. `iata`, `icao`, `type`, `status`, `names`, `city`, `timezone` and `position` are described in the [brand directory](../docs/brands.md#airports). Write `city` as the ID of a city, such as `cn-shanghai`, or as an object with its `names` when `cities/` does not list it. `brand` names a brand of type `airport` that runs it. Check the IANA zone at the airport, including any difference from its city. List an airport only when its own site or an airline that flies there uses the code. A code that moved to a new airport moves with it. The former airport stays with the status `closed` and without the code, and `code-history.json` has the dates of both. Take a Chinese name from the airport, an authority or common use, and leave it out otherwise.

`territories.json` maps a territory to its currencies, emergency numbers, sockets and side of the road, one per line. The fields are described in the [brand directory](../docs/brands.md#territories). Take an emergency number only from an authority of the territory, or when two sources agree on it, and leave the field out unless the numbers reach every service.

`stations/<region>.json` maps a key to a station, one per line. The key is the code of the station in lower case, or its English name where it has no code. `code`, `type`, `names`, `city`, `position` and `wikidata` are described in the [brand directory](../docs/brands.md#stations). Take a station from Wikidata or its operator and list it only when passengers can use it. What this folder lists wins over what `generated/stations/` holds for the same item.

`cities/<region>.json` maps a key to a city, one per line. Its ID is the territory, a hyphen and the key, and it is permanent. The key is the English name, followed by the state or province when the territory has two cities of that name. `subdivision`, `position`, `timezone`, `population` and `wikidata` are described in the [brand directory](../docs/brands.md#cities). Take the position and the names from Natural Earth, Wikidata or an authority. Never copy them from a source that asks for credit, such as GeoNames, and never use the position of an airport for its city.

Use `travel/terminals.json` for usual airline check-in and directed transfers, `travel/facilities.json` for services and access conditions, `travel/airport-stations.json` for the stations and ports that serve an airport on foot and that no terminal names, and `travel/airline-services.json` for verified passenger links, app identifiers and loyalty programs. Verify the operator, service and destination of each link. Omit a link if the page has moved or cannot be confirmed. Preserve the facility access side, service restrictions, checked dates and any attribution notices with the data.

Keep metropolitan codes in `travel/metros.json`. Check the city code and each airport against a published city market or an airline directory. Retain the source and verification date. Do not infer membership from proximity or the city name.

Record verified code changes in `code-history.json` with the local dates on which each holder used the code. Name an airport by its ID. Preserve a null ID and a name for an unlisted airline. Keep codes shared by multiple current airlines separate from chronological changes. Use an airline, airport or authority for evidence.

Record published dimensions and specifications with units in `travel/models.json`. Treat each cabin layout in `travel/fleets.json` as a separate version. Verify counts and link to the official seat map. Record only commercial airframes in `travel/airframes.json`. Exclude owner names and personal data. Keep the serial number, registration periods and evidence separate from the scheduled type.

Keep the IDs in `aircraft-types.json` stable. Use an equipment family when the source does not identify a model. Check each code against the dated sources and carry the attribution notice with every copy.

`banks.json` maps a brand ID to its SWIFT codes of eight characters in `bics`, the ones for money that arrives at its customers. A code that `generated/bics/` does not hold needs the page of the bank that states it as `source` and the date it was `checked`.

`card-networks.json` maps the ID of a `payment` or `bank` brand to a network that carries card payments across merchants. Record its home territory in `regions`, or the member territories of a joint regional scheme. Leave out countries reached only through acceptance agreements. Cite the operator, a participating bank or a payment authority in `sources` and date the check in `checked`. Count a network once, even when it offers several card products. Exclude wallets, single merchant cards, cash withdrawal networks and processors without a card payment network of their own.

## Sources

`sources.json` lists every source whose data is published or steers a review. `license` names its terms, `use` says what comes from it and `reads` holds what the addresses that the commands read start with. The build writes `NOTICE.txt` from it, and `pnpm test` fails when a command reads an address that no entry covers.

Before adding a source, read its terms and leave it out when they forbid redistribution. One that allows single facts only may confirm an entry, but never fill a file. When a license asks for a notice, put the notice into every published file that holds the data and into the generated files here.

`hotels/<brand>.json` maps an ID to a hotel of a brand that the crawl behind `generated/hotels/` misses, one per line. The ID is the code of the hotel group, or the name in kebab case. Each hotel has its `region`, `names`, `city`, `position`, the https `source` that shows it and the date it was `checked`. `address`, `phone` and `url` are optional. Take a Chinese name only from the hotel or its group. List a hotel that is open, and compare the total with the one that the group publishes. When the crawl starts to hold a hotel, the build reports it twice and the one here goes.

## Reviews

`review/unlisted.json` states why a network code in use or a large network is left out of `carriers/`, by code under `plmns` and by AS number under `asns`, and why an airport is left out of `airports/`, by IATA code under `airports`. Remove the entry when the code is published.

Run `pnpm -s review:carriers` to compare the carriers with their sources. It needs `pdftotext` from Poppler and prints JSON without changing files. `codes` lists what the ITU bulletins after the last one cited in `carriers/` add (`ADD`), withdraw (`SUP`) or rename (`LIR`), with the carrier that holds the code now. `networks` lists each AS number with at least one percent of a territory's users that is neither published nor in `review/unlisted.json`. Pass `--since` and a bulletin number to start elsewhere. Decide on each line, because a code can move to another company under the same name.

Run `pnpm -s review:airlines` to read who holds each ICAO code in `airlines/` now. It prints JSON without changing files and accepts regions, such as `pnpm -s review:airlines hk jp`, to read only those. `lost` lists the airlines with a code that nobody holds any more, which often means that they stopped flying or merged. `entries` gives the holder of every ICAO code and repeats the IATA codes. Compare each with the airline, because a code can pass to another company.

Run `pnpm -s review:airports` to compare `airports/` with OurAirports. It prints JSON without changing files. `gone` lists the airports that closed or lost their scheduled flights there, `moved` a new ICAO code, territory or position, and `missing` those with scheduled flights that are neither published nor in `review/unlisted.json`. OurAirports also gives codes that no ticket uses, so confirm each one first. Keep an airport that has only closed for a while, and change one after its own site or an authority confirms the change.

## Generated data

Run `pnpm refresh:flights` to refresh the flight tables. Name one or more of `hk`, `tw`, `tpe`, `kr` and `us` to update only those feeds. The US download needs `unzip`. Check both Korea Airports Corporation releases at the change of season with `pnpm refresh:flights kr`. Keep the local date stated by the source and reject conflicting times. Check that the two publications still allow reuse. Keep the source notice with every copy. Check each time window independently. Discard cancellations, unresolved airlines, unknown airports and duplicate marketing numbers. Use only consecutive stops for a leg. Each feed replaces its own file after validation. A failed download, an older period or a drop of more than a fifth leaves the previous file in place and fails the command. For a verified change in size or timetable period, pass one source and `--accept`. Older observations are always rejected. Keep every file under `generated/flights/history/` intact. A change archives the previous feed before it replaces the current one. Match weekly records only to dated legs with both endpoints, the same number, destination, local clocks, weekday and compatible day offset.

The weekly Refresh flight schedules workflow fetches Hong Kong, Taiwan CAA and US data and validates the retained Taoyuan feed. Download the `flight-schedules` artifact from a successful default branch run into an empty directory. Import only those three sources with `pnpm refresh:flights --from <directory>/data hk tw us`. Run `pnpm refresh:flights tpe` separately where both Taoyuan tables are reachable. Check the outcome for every source, compare coverage and review the generated files before merging an update. Only reviewed changes on the default branch are deployed.

Run `pnpm refresh:bics` to write `generated/bics/` again from the newest BIC to LEI table of SWIFT and GLEIF, which appears at the end of each month. It takes about two minutes, because the names come from an API with a limit. `generated/bics.json` holds the date of the table and the notice that its license requires in every copy. The command fails without changes when a known code is missing or the total changes by more than a fifth. Pass `--accept` once the new size has been confirmed.

Run `pnpm refresh:organizations` to write `generated/universities/` and `generated/hospitals/` again from the newest release of the Research Organization Registry, which appears about once a month. It takes about two minutes. Wikidata tells which of its members are universities or hospitals, and holds their Chinese names and positions. The command leaves out what closed. `kinds` in `pipeline/src/refresh/organizations.ts` says what counts when Wikidata does not know a member. The command fails without changes when a total changes by more than a fifth. Pass `--accept` once the new size has been confirmed.

Run `pnpm refresh:stations` with territories, such as `pnpm refresh:stations kr tw`, to write their files in `generated/stations/` again from Wikidata. It takes a few seconds for each. `complete` in `pipeline/src/refresh/stations.ts` names what `stations/` lists in full, so that only the number of wikis that write about each station is added. The command fails without changes when a total changes by more than a fifth. Pass `--accept` once the new size has been confirmed. Where the state of more than a quarter of the stations is unknown, it takes the metro alone, or nothing when that is as unsure or tiny. To add a territory, compare the total with what its operators publish first.

Run `pnpm refresh:stores` to read the stores of the chains again from All the Places. `pipeline/src/refresh/chains.ts` names the crawls of each brand. Take only a crawl of the site of the chain itself, never one of a government or of another company that lists it, and leave out a territory where it holds far fewer stores than the chain has. The command uses the newest crawl that is about as large as the best of the last ten, and leaves out a store without a position in its territory. `generated/stores.json` names the crawls, the size of each brand and the release that holds the table. The command fails without changes when a brand changes by more than a fifth. Pass `--accept` once the new size has been confirmed. Publish the table before the commit that names it, as with the address tables.

```sh
tag=$(node -p 'require("./data/generated/stores.json").release')
gh release create "$tag" .cache/store.jsonl.gz --latest=false --title "$tag" --notes "Stores that data/generated/stores.json names, from All the Places (CC0 1.0)."
```

Run `pnpm refresh:numbers` to write `generated/numbers/` again from the newest release of libphonenumber, one file per calling code. `generated/numbers.json` names the release. The command fails without changes when the total changes by more than a fifth. Pass `--accept` once the new size has been confirmed. `number-carriers.json` maps the name that the source gives a carrier to its brand, by territory. It is needed only when neither the names nor the ID of the brand match.

Run `pnpm refresh:hotels` to write `generated/hotels/` again from the newest complete crawl of All the Places for each hotel group. `generated/hotels.json` names the crawls. A crawl is often cut short, so the command goes back until it finds a complete one and takes from the shorter ones after it what they hold. For a group whose every crawl misses some hotels, it joins all of them. It prints the hotels that the crawl holds without a name or a position. It fails without changes when a brand is new or its total changes by more than a fifth. Pass `--accept` once the new size has been confirmed. To add a hotel group, list it in `pipeline/src/refresh/hotels.ts` with the brand behind each name in its crawl. Leave out hotels of others whose rooms the group only sells.

`generated/networks/services/<id>.txt` holds the addresses a service publishes as its own, one canonical CIDR on each line. Run `pnpm refresh:networks` to read them again from the pages of the services, which `pipeline/src/refresh/networks.ts` lists. Add a service there only when it publishes its addresses itself. Ranges that it rents to customers stay out when the service lists them apart.

The same command takes a snapshot of three free tables, which state the country that uses each address, the AS that announces it, and the kind and name of each AS. `corrected` in `pipeline/src/refresh/networks.ts` holds the kinds that the source has wrong. `generated/networks/snapshot.json` names the release of this repository that holds them and their digests. `generated/networks/countries/cn.txt` is cut from the first one for `Library/Geo/CN.list`.

A source that fails, misplaces a known address or changes by more than a fifth leaves its files as they were and the command fails. Pass the name, such as `pnpm refresh:networks aws cn`, once the new size has been confirmed.

Publish the snapshot before the commit that names it, because the deployment reads it. Never replace the files of an existing release.

```sh
tag=$(node -p 'require("./data/generated/networks/snapshot.json").release')
gh release create "$tag" .cache/country.csv.gz .cache/network.csv.gz .cache/holder.csv.gz --latest=false --title "$tag" --notes "Address tables that data/generated/networks/snapshot.json names."
```

Run `pnpm refresh:places` once a month to read the table of places again from DB-IP, which publishes it in the first days of the month under CC BY 4.0. It takes about a minute. `generated/networks/places.json` names the release that holds the table and its digest. The build matches the places with `cities/`, so a new city needs no refresh. The command fails without changes when a known address is misplaced or the table changes by more than a fifth. Pass `--accept` once the new size has been confirmed. Publish the table before the commit that names it, as above.

```sh
tag=$(node -p 'require("./data/generated/networks/places.json").release')
gh release create "$tag" .cache/place.jsonl.gz --latest=false --title "$tag" --notes "IP Geolocation by DB-IP (https://db-ip.com), licensed under CC BY 4.0. Cut into chunks, with subdivisions added."
```

## Routing

The array in `routing/lists.json` defines profile order. Each entry has a relative `.list` path, a title, a kind and an array of header paragraphs. Set `sni` to `true` when the list needs matching on the TLS server name. It defaults to `false` in the manifest.

For `policy` and `service` entries, choose a policy from `direct`, `direct-or-proxy`, `proxy`, `mainland`, `reject`, `ai`, `streaming` or `gaming`. The build writes the opening “Expects” sentence from this value. An optional `policySuffix` qualifies the policy phrase before its period, including the joining space or comma. An optional `intro` continues the opening paragraph after that sentence. The `header` array holds the subsequent paragraphs.

A list of kind `policy` owns all its rules in `blocks`. This includes reject sets, certificate validation, geographic ranges and process names. A list of kind `service` draws rules from the services that reference its path. It may also own blocks for names whose operator is unknown. The build reports unclaimed names.

A block has a `rules` array and an optional `note` that explains the rules. The build emits service blocks in the order of their brand IDs, followed by the list’s own blocks. When multiple services contribute, the names of their brands appear above their blocks.

A `region` entry declares a unique kebab case `subcategory` ID at its `path`. It requires an English display name in `title` and a `header` array. It accepts optional `zh`, `intro`, `sni` and `legacy` keys and rejects `policy`, `policySuffix` and `blocks`. This entry groups bank routes at its position in the profile.

```json
{"path": "Bank.list", "kind": "region", "subcategory": "bank", "title": "Banks", "zh": "银行", "header": []}
```

The path stem names the output directory. Services with `exit` set to `direct` contribute to `Bank/Direct.list`, which comes first and expects DIRECT. Other services contribute to a list such as `Bank/HK.list`. Its `region` policy expects an exit in Hong Kong, or DIRECT when the gateway is in Hong Kong. The build emits only lists with routes, and each inherits `header`, `intro` and `sni` from the entry. Region names outside the built-in display table use the uppercase code.

Within an entry, if a rule matches a subset of what a rule in another list matches, the list with the narrower rule comes first. Domain coverage follows exact, label suffix and wildcard matching. In wildcards, `*` matches zero or more characters and `?` matches one character, including dots. Address coverage follows prefix containment within each IP family. Among eligible lists, the build compares region codes by code point. Cycles and regional rules that would need to precede the direct list fail the build. Each rule and each IP network may appear in only one generated list.

Set the optional `legacy` field on a region entry to keep two paths available for older profiles. Give it both paths, for example `{"proxy": "Library/Bank/Proxy.list", "direct": "Library/Bank/Direct.list"}`. Entries can share a path for the same policy. The build collects their blocks in region list order. Services in `cn` and services with `exit: "direct"` contribute to the direct path. All other routed services contribute to the proxy path. Both clients publish these files outside the manifest so new profiles use the region lists.

A block of a `policy` list can name a file of `generated/networks/` instead of `rules`, such as `{"networks": "services/telegram"}`. The build writes one address rule for each of its networks.

`routing/services/<id>.json` holds how the service of one brand is routed. Each key in its optional `lists` names a list path and contains an array of rules or blocks. Every `DOMAIN` and `DOMAIN-SUFFIX` it names must be, or be under, one of the `domains` of the brand. Address ranges, keywords, wildcards and process names affect routing only.

For a regional service, set `subcategory` to an ID declared by a `region` entry and supply a lowercase ISO 3166-1 alpha-2 `region` code and a nonempty `routes` array. The `region`, `routes` and optional `exit` keys require `subcategory`. The `routes` array uses the same format as a `lists` value and accepts only `DOMAIN`, `DOMAIN-SUFFIX`, `DOMAIN-WILDCARD`, `IP-CIDR` and `IP-CIDR6`. CIDRs require `no-resolve`, zero host bits and canonical IPv6 text for IPv6 addresses. Use `lists` alongside `routes` for rules that belong in other service lists. The optional `exit` accepts only `"direct"` and keeps the service’s region in the catalog.

```json
{"subcategory": "bank", "region": "hk", "routes": ["DOMAIN-SUFFIX,bank.example"]}
```

Each entry in `routing/protected.json` records a `host`, the functional reason to protect it, and optionally a `list` that must match it. Validation fails if any reject list matches the host or if its specified list misses it. Record the symptom as the `reason` when narrowing a rule after a false positive.

## Build outputs

`dist/latest/` holds everything published under `/latest/`. [Published files](../README.md#published-files) `dist/page/` is what the map loads, and it is not published: `directory.json` has the English names and those on the signs, and `names/<language>.json` what one other language adds, which a page loads for its reader or for a search in the letters of that language.

For each routing list, the build writes a Surge list under `surge/` and a classical YAML provider under `mihomo/`. Both retain rule order and address options. `manifest.json` lists both paths in profile order. Entries generated from a `region` declaration also contain the `subcategory` ID and the lowercase `region` code. The direct list has `region` set to `null`.
