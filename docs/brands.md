# Brand directory and contacts

Append each path to the published base URL. [Published files](../README.md#published-files)

## Directory

`catalog/brands.json` joins everything known about a brand by its permanent `id`.

- `types` contains the merchant types, each with an `id` and a name in every language.
- `owners` contains the owners from the service catalog, with an `icon` when one exists.
- `brands` contains every service with its catalog fields and an optional `type`, `about`, `aliases`, `statements`, `icon` and `phones`. `domains` is empty for a brand without one.

An `icon` is a path relative to the base URL. A path ending in `.mono.svg` is a single color mark to draw in the text color. A path ending in `.png` is a bitmap, usually an app icon with its own background. Use the path as it is, because the extension varies. When a brand has no icon, show a generic one for its `type`.

### Names

`names` maps the [tag of a language](https://www.rfc-editor.org/rfc/rfc5646) to the name in it, such as `en`, `zh-Hans`, `zh-Hant`, `ja` or `ko`. Everything in the catalog that has a name has this map. A language without a name of its own is absent, and nothing is repeated to fill it. Expect more languages over time.

```json
{"names": {"en": "Ochanomizu Station", "zh-Hans": "御茶之水站", "zh-Hant": "御茶之水站", "ja": "御茶ノ水駅"}, "local": ["ja"]}
```

`local` lists the languages of the signs there, the main one first. It is absent where they are in English alone. Show the name in the language of the reader first. Without one, show a reader of Chinese the name in the other script, and a reader of Chinese or Japanese a name of `local` that is all in Han characters. Then comes the English one, then the first one of `local`. Show the name in `local` beside it, because that is what the signs say.

`statements` holds regular expressions for how bank and card statements write the brand. Match each with the `i` and `u` flags against the merchant on the statement. When none matches, compare the merchant with the names and aliases.

Each phone has a `region`, a national `number` as dialled inside it, the `international` form with the calling code such as `+85222333000`, its `use`, the `source` that publishes it and the date it was `checked`. Outside mainland China a number of three to six digits works only from the brand's own network and several brands may share it. A number without an `international` form works only inside its region. For a service number of mainland China, such as `+8695588`, the form is what a phone shows for an incoming call, and networks abroad may not connect it.

Fetch the whole directory and match names locally. Requesting one brand at a time reveals which merchants a person uses.

## Calling codes

`catalog/calling-codes.json` lists under `callingCodes` one entry per territory.

- `region` is a lowercase territory code.
- `code` holds the digits after the plus sign, `852` for Hong Kong.
- `areas` holds what a number starts with after the code when the territory shares the code with a larger one, `658` and `876` for Jamaica under `1`. It is empty for a territory with a code of its own, for the one that a shared code is named after, and where the numbers do not tell the territories apart.

Territories that share a code follow each other, with the one the code is named after first. To place a number, take the entries whose `code` and one of the `areas` start it, and otherwise those of its `code` without `areas`. More than one can remain, such as the United States and Canada. Codes without a territory, such as those of satellite networks, are left out.

## Phone numbers

`numbers/` tells where a phone number was issued and to which carrier. Write the number with its calling code and without signs, such as `8613016681234`. `files` in `numbers/index.json` lists the first digits that each file covers. Read the one that the number starts with, such as `numbers/861301.json`, and look for its longest start in `prefixes`.

```json
{"places": [{"region": "cn", "names": {"en": "Shantou, Guangdong", "zh-Hans": "广东省汕头市", "zh-Hant": "廣東省汕頭市"}, "city": "cn-shantou"}], "carriers": [{"region": "cn", "names": {"en": "China Unicom", "zh-Hans": "中国联通", "zh-Hant": "中國聯通"}, "brand": "china-unicom"}], "prefixes": {"861301668": [0, 0]}}
```

- Each start holds the position of its place in `places` and of its carrier in `carriers`, or `null` when that is unknown.
- `region` is absent when several territories share the start. `city` is an ID in [`cities.json`](#cities), and `brand` one in `brands.json`.
- A number keeps its digits when it moves to another carrier, so `carriers` says who it was issued to and not who runs it now.
- Every file has the `version` of the index that it belongs to. Read the index again when the two differ.
- `notice` names the source and its license. Keep it with every copy.

## Carriers

`catalog/carriers.json` lists telecom operators under `carriers`, with one entry per operator and territory. Its `id` is the brand's, so names, domains and icons come from the brand directory or the service catalog.

- `region` is a lowercase territory code. It is `null` for a network without a territory, such as a satellite one. Kosovo uses `xk`.
- `access` lists `mobile`, `broadband` and `satellite`.
- `virtual` is `true` for an operator that runs on the radio network of another. `hosts` names those carriers when they are known.
- `plmns` holds the mobile country and network codes and `asns` the AS numbers. Both may be empty.
- `sources` and `checked` state where the codes were read and when.

A modem or a SIM reports a PLMN and an IP lookup gives an AS number. Each leads to one `id`. Compare the whole PLMN, because in some countries one code is the start of another. A virtual operator without a code of its own appears as its host, so the code names the network and not always the brand on the bill. A code that is absent is unknown, not invalid.

The choice of networks draws on the per network user estimates of APNIC Labs.

## Airlines

`catalog/airlines.json` lists under `airlines` one entry per airline and the territory that licenses it. Its `id` is the brand's. An airline with subsidiaries abroad, such as AirAsia, has an entry for each.

- `iata` holds the codes of two characters that start a flight number on a ticket, `CX` in `CX888`.
- `icao` holds the codes of three letters that flight trackers use, `CPA` in `CPA888`. Either list may be empty.
- `callsigns` maps an ICAO code to its spoken designator when known.
- `dot` lists the five digit airline identifiers of the US Department of Transportation. A reporting carrier can use a different code from the one printed on tickets.
- `prefixes` lists the first three digits of passenger ticket numbers issued by the airline. Keep leading zeroes. An issuer need not fly any particular leg of the trip.
- `hubs` lists verified hub airports by their `id`. `alliance` is `oneworld`, `skyteam` or `star`. A missing field means no information.
- `cargo` is `true` for an airline that carries no passengers.
- `sources` and `checked` state where the codes were read and when.

An ICAO code leads to one `id`. IATA lets two airlines share a code when their routes do not meet, so a lookup by it can give more than one. A flight number names the airline that sells the flight, which may not be the one that flies it.

## Code history

Both airline and airport files carry `codeHistory` and `codeConflicts` beside their current entries. A history row gives the `kind` (`iata` or `icao`), `code`, `region`, `id`, `sources` and `checked` date. An airport ID points to an entry in `airports`, closed ones included. An airline ID points to a brand, including a former airline whose brand remains. An airline outside the directory has a null ID and a name.

Check a dated record against the inclusive local dates `start` and `end`. An absent boundary is unknown. Two assignments can meet on the day of a handover. A conflict lists the kind and code when there are multiple holders across time or in the current directory. Keep multiple candidates when a date cannot resolve the holder. Never attach an old airport to its replacement merely because the code is the same.

## Aircraft types

`catalog/aircraft-types.json` contains a separate `notice` and `aircraftTypes`. Preserve its attribution and license. Use the stable `id` when linking a type, its `name` for display and `manufacturer` for grouping. The optional `icao` designator and optional `iata` list belong to different code systems. Some equipment codes identify only a family. Do not infer a variant, a registration or an actual aircraft from a scheduled type.

## Aircraft and cabins

`catalog/aircraft.json` links to the aircraft type directory by stable ID. Preserve the source notice, evidence and verification dates. Coverage is selective.

- `models` gives dimensions in metres, published range and speed with units, engine options and known milestones. The figures describe particular configurations, not a guarantee of performance. The optional dates retain the precision of the source. Open `views` relative to the published base for an original schematic of the aircraft from above, the side and the front. The views follow overall length, span and height. They approximate component shapes.
- `fleets` links an airline and a type to alternative cabin versions. Seat pitch, width and bed length are in inches. A range has two endpoints. Missing amenities or bed information are unknown. Check the operator's seat map before selecting a seat. Do not infer a layout from capacity or equipment code alone. A dated fleet total counts aircraft once across all cabin versions.
- `airframes` identifies individual aircraft by stable ID, with the manufacturer serial number in `msn`. Use a registration, an ICAO hex address or a serial preceded by `MSN` to search. Serial numbers can repeat across types. Preserve all matches and narrow them by type and date.
- Registration and operator histories track separate facts. Here `start` is inclusive, `end` is exclusive and an absent start does not establish a dated assignment. Do not extend an assignment past `checked`. A registration does not prove operation. Whole years since first flight are available only with a known first flight date. For airframes recorded as retired, preserved, destroyed or scrapped, omit the age beyond the last known registration period.

## Flight legs

`catalog/flights.json` holds a `notice` to preserve with every copy and a list of `feeds`. Each has a `source`, inclusive `start` and `end` dates and a list of `flights`. Coverage is partial. Check the dates before using a record. Neither a scheduled service nor a past flight guarantees that a route runs today.

Join `id` and `region` to one entry in `airlines`, and `id` to the brand for its name and icon. Each directed leg joins `from` and `to` to airport IATA codes. A through flight has a separate leg for each consecutive pair of airports that a source confirms. When available, `itinerary` gives the stops in order.

- `hk` covers passenger arrivals and departures recorded at Hong Kong. The first listed flight number and its ICAO code identify the reporting airline. This does not verify the operator independently. Only the leg adjacent to Hong Kong is counted.
- `tw` covers international passenger schedules published by the Civil Aviation Administration of Taiwan. `tpe` covers dated flight pairs published by Taoyuan International Airport, including services at other airports in Taiwan.
- `kr` carries selected Korea Airports Corporation domestic and international timetables. Check the published season. Isolated movements, unresolved operators, conflicting local clocks and inbound records with an unclear overnight date are omitted. Times without a day offset do not establish a duration.
- `us` reports monthly `count` of scheduled international passenger departures performed to or from the United States and its territories. A count has no flight number or timetable. Optional `departuresScheduled`, `seats` and `passengers` are monthly totals. `aircraftMix` maps BTS aircraft codes to departures performed with a known type. The codes belong to BTS, even when they resemble IATA equipment codes. When seat counts are complete, `averagePassengers` and `averageSeats` use the performed departure count as denominator. `loadFactor` is passengers divided by available seats on that segment, rounded to four decimal places. Omit it for missing capacity or excess passengers. Aggregate totals before computing ratios.

Numbered records give the primary `number`, optional marketing numbers in `shares`, and scheduled local clock times in `departure` or `arrival` or both. These times do not specify elapsed time. The inclusive dates refer to the source's local schedule. `days` lists operating weekdays from `1` for Monday to `7` for Sunday and is absent on a single date. For airport records it describes observations only. Do not add the shared numbers, schedules and operating counts together. A service can appear in multiple feeds.

Each feed lists its `sources`, verification date `checked` and `coverage`. A sample contains selected verified records. Partial coverage also omits records the source does not supply or that cannot be resolved. Use `dateBasis` when reading dates and weekdays. For `airport`, use the local day at `airport` (Hong Kong for both directions), including when an arrival left the origin on a different day. For `departure`, use the local departure day. For `month`, use the reporting month.

`departureTerminal` and `arrivalTerminal` belong to the named end of the leg. Keep the source label as written. The signed integer `arrivalDayOffset` is the local arrival date minus the local departure date in calendar days. An absent offset is unknown, even when both clocks are present. A scheduled `aircraftType` refers to the type directory by ID.

`catalog/flights/history.json` lists prior versions in `snapshots`. Each carries the feed metadata, a row count in `total` and a `file` relative to the published base. Each file has its own notice and one feed. Periods may overlap. Pick one applicable snapshot per source instead of adding revisions together.

### Scheduled departures by date

`catalog/flight-days.json` carries the source notice, timetable metadata in `feeds`, a `months` index and `weeks` beginning on Mondays. Each month gives the `file` relative to the published base and its `total` row count. Read `departures` from that file. Only timetables indexed by departure date belong here. Compare airport observations and monthly operating counts in their own feeds.

A departure uses the same local date for `start` and `end`. Join its `evidence` codes to the feeds. To combine rows, require one per source, matching airline and region, primary number ignoring numeric padding, endpoints, local date and both clocks. Keep conflicting records separately with `ambiguous` set and exclude them from totals. A shared number can find the same departure. Never count it as another flight. Use `minutes` for scheduled elapsed time only when the arrival date offset and both local instants are known. An ambiguous or nonexistent clock during a daylight saving transition gives no duration.

A weekly row groups one airline and region, direction and Monday `start`. It gives the resolved `count`, the number of excluded source records in `unresolved`, the distinct planned type IDs in `aircraft` and the approximate great circle distance in `km`. Compare like periods. Coverage can be partial, especially on the first or last week of a feed.

## Airport guide

`catalog/airport-guide.json` joins selected airports, stations and airlines by their directory codes and IDs. Keep its `notice`, per-record notices, verification dates and sources. A missing record means coverage is unknown.

- `terminals` gives usual check-in locations, a terminal map, station IDs and directed transfers. Follow `stationVia` when the station serves the terminal through another building. The small `stations` list names these stations. Walking and transfer minutes exclude time at counters and border checks. Confirm the operating flight before travelling.
- `facilities` lists passenger services, access sides and locations. Check `eligibility` for admission rules and `hours` for opening times and temporary closures. Both links must appear in `sources`.
- `services` uses the airline brand ID. The optional links in `links` lead to the airline. `apps` holds Apple app IDs and Android package names. Airlines can share a `loyalty` program ID.

Stations, lines and ferries of an airport are in the [transport networks](transport.md). A place that serves an airport on foot names it in `airport` and its terminals in `terminals`.

## Airports

`catalog/airports.json` lists under `airports` the airports with scheduled flights, one entry each, and those that are planned, under construction or closed.

- `id` is the territory and the English name, `hk-hong-kong-international-airport`. It belongs to one airport, while a code can move to the next one.
- `status` is `planned`, `construction` or `closed`. It is absent while the airport has scheduled flights.
- The optional `metro` code joins the airport to the `metros` list of city codes, selected airport members, sources and verification dates. These groups help find nearby alternatives. Check interchangeability with the airline.
- `timezone` is the IANA zone of the airport. Use this field for the local clock and keep the airport file’s attribution notice.
- `iata` is the code of three letters on a ticket, `HKG`. It is unique in the file, and absent before an airport has one and after another airport took it over.
- `icao` is the code of four characters that pilots and flight trackers use, `VHHH`. It is absent when the airport has none.
- `region` is the lowercase code of the territory it stands in.
- `type` is `hub`, `large`, `medium`, `small`, `heliport` or `seaplane`. A hub has had more than ten million passengers in a year.
- [`names`](#names) and `local` name the airport. `city` holds the `names` of the city it serves, which can lie in another municipality or a neighboring country, and its `id` when `catalog/cities.json` lists it.
- `position` is a longitude and a latitude.
- `brand` is the `id` of the operator in the brand directory, when it has an entry there.

An airport without flights for a while, such as those of Ukraine, keeps its entry without a `status`. One that lost them for good is `closed`. A listed airport is no promise that flights run today.

The positions and codes start from OurAirports and the Chinese names from Wikidata, both free of copyright. An IATA code is listed when tickets use it.

## Territories

`catalog/territories.json` lists under `territories` what a visitor needs to know about each one. A field is absent when it is not known.

- `region` is its lowercase code.
- `currencies` are codes of ISO 4217, the main one first.
- `emergency` holds the numbers to call. `use` lists `police`, `ambulance` or `fire`, and a number without it reaches all three.
- `plugs` are the letters of the plugs that fit, and `voltage` is in volts.
- `drives` is the side of the road, `left` or `right`.

An emergency number is listed only when two sources agree that it is one and the numbers of the territory reach every service, so many territories have none here. That says nothing about whether they have a service. Check a number with an authority before relying on it.

The currencies come from the CLDR of Unicode, the numbers from Wikidata and the travel advice of the governments of the United Kingdom and Canada, checked with each other and the short numbers of libphonenumber, and the rest mostly from Wikidata. The voltage is absent where it differs from town to town, as in Brazil.

## Stations

`catalog/stations/<region>.json` lists under `stations` the railway, metro and light rail stations of a territory, the best known first. `catalog/stations/index.json` tells how many each territory has. The files in `catalog/stations/names/` cut the names of all of them for the search of the page and can change at any time. `catalog/stations.json` holds only those with a code or a high speed train: railway stations of mainland China, the stations and light rail stops of the MTR, and the stations that the Shinkansen calls at.

- `id` is unique and permanent. It is the `region` and the code, `cn-vnp`, the name where there is no code, `jp-tokyo`, or the item in Wikidata, `kr-q20415`.
- `code` is the telegraph code of China Railway, which its tickets are booked by, or the code of the MTR. Other stations have none.
- `type` is `railway`, `metro` or `light-rail`.
- [`names`](#names) and `local` name the station. A few stations have no English name.
- `city` is the `id` in `catalog/cities.json` of the city it is in or next to, when that file lists it.
- `position` is a longitude and a latitude, and `wikidata` its item in Wikidata.

The stations come from Wikidata, which is free of copyright. A railway station of mainland China is listed when it sold tickets under the same name in December 2026. Wikidata has no code for about a third of those, so a station that is absent can still be open. Elsewhere a station is listed when Wikidata says that it is in use, or gives it a code and no day on which it closed. Tram stops are left out. A station that several companies share is listed once.

## Cities

`catalog/cities.json` lists under `cities` the larger cities of every territory and those that an airport serves.

- `id` is unique in the file and permanent, `cn-yulin-shaanxi`. It starts with the `region`.
- [`names`](#names) and `local` name the city.
- `subdivision` is the part of its ISO 3166-2 code after the country, `SN` of `CN-SN`. It is absent when none is known.
- `position` is a longitude and a latitude in the city. An airport can be far from it.
- `timezone` is its name in the IANA time zone database, `Asia/Shanghai`. All of mainland China keeps Beijing time. It is absent where the zone is not certain.
- `population` is a rough number of people in and around the city, for putting cities in order and not for statistics. It is absent when none is known.
- `wikidata` is its item in Wikidata, when it has one.

The cities come from Natural Earth and Wikidata, both free of copyright. The list is a selection, so a place that is absent can still be a city.

## Card networks

`catalog/card-networks.json` lists international, regional and domestic payment card networks under `cardNetworks`. Coverage is partial. Each network has one entry.

- `id` joins to `catalog/brands.json` for names, aliases, domains and icons. A brand can operate a network and issue cards, so its type may be `bank` or `payment`.
- `regions` lists the home market or the member territories of a joint regional network. A card can be issued or accepted elsewhere.
- `sources` links to evidence for the network. `checked` is the date of the review.

For example, a bank can issue a card that works on both a domestic network and Visa. Look up the two networks separately. Neither entry identifies the issuing bank or guarantees acceptance at a merchant.

## SWIFT codes

A SWIFT code, or BIC, names a bank or another institution in a transfer. `catalog/bics/<region>.json` lists under `bics` the codes of one territory, which characters 5 and 6 of a code name: `HSBCHKHH` is in `hk.json`.

- `bic` holds the eight characters that name the institution. A code of eleven adds a branch, and `XXX` stands for the head office. Look up the first eight.
- [`names`](#names) holds the legal name, under `en` in Latin letters and under its own language when it is registered in another script.
- `lei` is the legal entity identifier of the holder. The branches of one company abroad share it.

The codes and identifiers come from the BIC to LEI table that SWIFT and GLEIF publish every month, and the names from the LEI records of GLEIF, which are in the public domain. The table covers institutions that have an LEI, so a code that is absent is unknown, not invalid. Its license lets anyone reuse it for any purpose as long as every copy carries the text in `notice`, which `catalog/banks.json` holds too. Keep that text when you pass the data on.

`catalog/banks.json` lists under `banks` the codes of the brands in the directory, one entry per brand and territory, with its `id`, `region` and `bics`. These are the codes of the head office or the main bank in that territory. Other branches and companies of a group have more, which the files above hold. Some banks ask for a longer code, so follow the instructions of the receiving bank when they differ.

A code says where money goes, never that a request for it is honest.

## Networks

`networks/countries/<region>.txt` holds the addresses in use in a territory. `networks/carriers/<id>.txt` holds those that the `asns` of a carrier announce, in all its territories together. `networks/services/<id>.txt` holds those that a service publishes as its own. Each line is one CIDR, IPv4 first, and the ranges of a file never overlap.

- A country is an estimate from routing records and from what networks declare about themselves. It says where an address is used, never where a person is.
- The networks of a carrier include those of companies that connect through it. An address there identifies the network and not the subscriber.
- A carrier has no file when it has no AS number or its AS numbers announce nothing, which is common for virtual operators. Use the file of its host.

`https://atlas.harisfox.com/ip/<address>` looks up one IPv4 or IPv6 address. Every field but `ip` is `null` when it is unknown, as for private addresses. Text that is not an address answers with status 400.

```json
{"ip":"203.198.7.66","country":"hk","asn":4760,"network":"HKT Limited","kind":"isp","carrier":"hkt","service":null,"place":{"name":"Central","subdivision":null,"city":"hk-hong-kong","position":[114.16,22.2836]}}
```

The lookup and the CardDAV server answer about 300 requests a minute from one client, and then answer with status 429 and a `Retry-After` header. The published files have no such limit.

`network` is the name of the AS, `kind` what its holder does (`isp`, `hosting` for clouds and content networks, `business`, `education` or `government`), `carrier` the `id` that holds it and `service` the `id` that publishes the address as its own. To look up addresses without sending them, read `networks/lookup/index.json`. It lists under `4` and `6` the first address of every chunk in hex. The chunk `networks/lookup/<4 or 6>-<first address>.json` holds `rows` of a first address, a country, an AS number and a service. A row lasts until the next one starts. The `networks` of a chunk give the name, the `kind` and the `carrier` of each AS number in it. The index and its chunks carry the same `version`, which changes when the addresses are cut into other chunks. Read the index again when a chunk is missing or has another version.

`place` is where the address is thought to be. Its `name` is in English and `city` the `id` in `catalog/cities.json` of the city that it is or is part of. It is an estimate and often names the place of the network and not of its user. It is `null` when the table of places puts the address in another country than `country`, which is the more reliable of the two.

`networks/places/` holds the same places as files, cut like the lookup. The first addresses are in hex without their trailing zeros, so compare them as text. A row of a chunk is a first address and the index of an entry in its `places`, or `null`. Each entry has a `country`, a `name`, a `position` and, when known, a `subdivision` and a `city`. Ignore an entry whose `country` is not the one that `networks/lookup/` gives.

A `kind` describes the company and not one address: a carrier also rents out servers, and a person can sit behind a VPN in a cloud. When one service publishes a range inside the range of another, the narrower one is the `service`. The addresses of `icloud` are the exits of Private Relay, which hide where a person is.

The country and AS tables are in the public domain. The files follow them weekly. The places come from [IP Geolocation by DB-IP](https://db-ip.com) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and follow it monthly. Keep that credit when you pass them on, and link to DB-IP.com on every page that shows them.

## Hotels

`catalog/hotels/<id>.json` lists under `hotels` every known hotel of the brand with that `id`. The brands of a group name it as their `owner` in `catalog/brands.json`. The file of the group itself, such as `ihg`, holds the hotels that carry its own name or no brand. IHG, Marriott, Hilton, Hyatt, Accor, Wyndham, Choice, Best Western and Jin Jiang are covered. Route Inn, Super Hotel, Four Seasons, Shangri-La with Kerry, JEN and Traders, Mandarin Oriental, The Peninsula, Aman, Rosewood and The Langham with Cordis are covered too. Of Jin Jiang, only the hotels of Radisson and Louvre Hotels and a few of its own in China are listed.

- `id` is the code that the group gives the hotel, `tperg` for Regent Taipei, or its name when the code is not known. Two groups may use the same code.
- `region` is the lowercase code of the territory it stands in, `city` the city as the hotel states it.
- [`names`](#names) is in English, or in Japanese for Super Hotel, which gives no English names. The `city` of a Japanese address is in Japanese. A Chinese name is there when the hotel or its group states it.
- `position` is a longitude and a latitude.
- `address`, `phone` and `url`, its own page, may be absent.

The lists come from weekly crawls and hold some hotels that take bookings before they open.

## Universities and hospitals

`catalog/universities/<region>.json` lists under `universities` the universities and other schools of higher education in a territory, the best known first. `catalog/universities/names.json` holds the names and domains of all of them in one file. `catalog/hospitals/` holds the hospitals in the same form, under `hospitals`.

- `id` is the last part of its ID in the [Research Organization Registry](https://ror.org), so `02zhqgq86` stands for `https://ror.org/02zhqgq86`.
- [`names`](#names) and `local` name it, with the name in the main language of the territory where the registry has it.
- `aliases` lists short and former names, such as `HKU`.
- `place` is its city as the registry names it, and `city` the ID of that city in [`cities.json`](#cities).
- `position` is where it stands. When `near` is `true` it is the position of its city.
- `domains` and `url` are its site, `established` the year it was founded. A domain that more than five of them share, such as `nhs.uk`, belongs to a group and is not in `domains`.
- `brand` is its ID in `brands.json` when it is a brand too.

## Stores

`catalog/stores/<id>/<region>.json` lists under `stores` the stores, stations or restaurants that a chain has in a territory. `<id>` is the brand in `catalog/brands.json`, and a file exists only where the chain has a store.

- `id` is the code that the chain gives the store, or its position when it gives none. It is unique in its file.
- [`names`](#names) is what tells the store from the others, in the one language that the chain writes it in. It is absent when the store is called like its brand.
- `city`, `address` and `phone` are as the chain states them, and absent when it does not.
- `position` is its longitude and latitude.

The lists come from weekly crawls of the sites of the chains. A store that opened or closed lately may be missing or still listed.

## Contacts

The cards cover mainland China and Hong Kong, so that an address book is not filled with numbers from the rest of the world. Those are in the brand directory only. `contacts/all.vcf` holds one card per brand with a number in either region. `contacts/cn.vcf` and `contacts/hk.vcf` hold the brands with a number in that region. A card is the same in every file and carries the numbers of its brand in both regions. Import one file, because importing two repeats the brands they share.

A CardDAV account stays current and can be removed without touching other contacts. On an iPhone, add a CardDAV account with the server `atlas.harisfox.com`. For one region, use `https://atlas.harisfox.com/dav/cn/` or `https://atlas.harisfox.com/dav/hk/` as the account URL. The server is read only and has no accounts, so any user name and password work.

A name on an incoming call means only that the number matches. Callers can forge a number.
