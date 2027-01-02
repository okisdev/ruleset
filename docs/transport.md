# Transport

`catalog/transport/` holds every rail, metro, tram, bus and ferry network in one format. A network is one system that passengers know as a whole, such as the railways of a country or the public transport of a city. A country can have several networks, and a network can cross a border. Nothing in the format, the page or the Worker depends on a country or a city.

## Read a network

Start at `catalog/transport/index.json` under `/latest/`. Each entry names a network with its territories, time zone, currency, sources, terms and capabilities. A capability that is missing means that the data is not there, never that the service does not exist. Read the other files of a network only when its entry lists the capability.

| Path under `catalog/transport/<network>/` | Contents |
| --- | --- |
| `places.json` | Interchanges, stations, stops, ports and their parents |
| `labels.json` | Codes and readings that a source with other terms adds to the places |
| `operators.json` | The brands that run the lines, with their status pages |
| `services.json` | Lines that passengers ride, and through services that join them |
| `infrastructure.json` | Lines of track with their stations |
| `patterns.json` | Each ordered list of calls of a service |
| `timetables/<id>/` | Dated trips in files by place, train numbers, intervals, and the trips under way by hour |
| `fares/<id>.json` | Prices by zone, by boarding or by distance |
| `links.json`, `exits.json` | Walks and changes between places, and station exits |
| `plans/<place>.json`, `graphs/<place>.json` | Floor plans and the ways inside a station |
| `tracks/`, `paths/`, `overview.json`, `spots.json` | Track by map cell, the sections that patterns run over, and the picture of the whole network |
| `demand/`, `facilities.json`, `status.json` | Past passenger counts, accessibility features and recent observations |

`catalog/transport/names/<shard>.json` lists the lines and places of every network by the words in their names. The types are in `pipeline/src/transport/model.ts`, and `net.ts`, `timetable.ts`, `plan.ts` and `fare.ts` beside it answer the usual questions without the page.

## Identity

- Atlas assigns the `id` of every place and line in `data/transport/<network>/identity.tsv`. The codes of a source are attributes with a scheme, and a code can move from one place to another.
- An identity is never derived from a name or a code of the source. A refresh matches by code first and by name, operator and kind after that. What matches nothing for certain goes to a review and gets no identifier on its own.
- Stations of different operators stay separate places. An interchange is their `parent`.
- An operator is a brand of the directory and uses its `id`.
- Two networks that call at the same place use the same `id`, name and position.

## Lines and patterns

- A `service` is what passengers ride, an `infrastructure` line is track with a legal or technical name, and a `corridor` joins services whose trains run through. A service refers to infrastructure only where it shares two stations of it in a row.
- A pattern lists its calls in one direction. Run it backwards only when `both` is set. Keep every visit to a place that a pattern calls at twice.
- `closed` names calls between which passengers cannot ride.

## Time

- Times are seconds from midnight of the service day in the time zone of the network, so a night service goes past 86400. Weekdays start on Monday.
- Select the timetable by the service day of the first call. At a later call include trips that left on the day before, even from an earlier edition.
- Never join editions by train number alone, and never extend a service beyond the published dates.
- Intervals are not departures. Do not turn them into times.
- A missing file or window is no cancellation.

## Maps and estimates

- A null section has no reliable route. Draw it as a sketch or leave it out. Never fill it with a straight line that looks like track.
- Track that lies near a station does not establish passenger service.
- Show times of the timetable apart from estimates, and never present an estimated position or speed as a live one.
- A walk is an approximation of the way on foot. It does not establish access, a lift in service or a change inside the gates, and it leaves out border inspection.

## Fares

- A price that is zero or absent never means that a trip is free.
- Label a price as an estimate when the distance behind it is one.
- Keep the fare products of a source apart, even where they share a station code.

## Live data

The Worker answers `/live/<network>/boards/<key>`, `/live/<network>/trains/<key>` and `/live/<network>/status` for the feeds in `live` of the manifest. A key is a current code in the scheme that the feed names, and any other key gets 404 without a request to the source. A source that does not answer, answers late or sends an old record gives 503, and the page falls back to the timetable. Never forward browser headers, an identifier or a position of the user.

## Add a network

1. Create `data/transport/<network>/network.json` with the territories, time zone, frame, sources and terms, and the adapter that reads its source. The adapters are `gtfs`, `cr`, `lta`, `mtr`, `mlit`, and `list` for lines that are kept by hand in `lines.json`.
2. Create `operators.json` beside it, which maps the brands that run the lines to their codes in the source. Names in other languages go into `names.json`, by the tag of the language.
3. Put the extract into `.cache/transport/<network>/`. For `gtfs` these are the text files of the feed.
4. Run `pnpm refresh:transport <network>`. It lists everything new in `review.tsv`. Read the list, then run it again with `--accept`.
5. Publish the geometry and the extract with the command that it prints, before the commit that names them.

A source in a new format needs an adapter in `pipeline/src/transport/adapters/`. The types, the page and the Worker stay as they are. A hint that they need a special case means that the manifest or the model lacks a field.

## Rebuild an extract

An extract is what the generators in `pipeline/extract/` make from the files of the sources. Rebuild it when a source has a new edition, or when a refresh asks for a review. The commands need uv, pnpm, gh and unzip.

1. Keep the downloads in a folder outside the repository, which the commands call `INPUT`, with the address, date and terms of each file. Download sites replace their files, so keep the reviewed ones.
2. On a machine without `.cache/transport/<network>/`, run `pnpm refresh:transport <network>` first. It restores the stored extract, and a generator reads the parts that you do not rebuild.
3. Compare each file with its digest. Review a new revision before you use it, and change its digest, address and date in every generator that names them.
4. Run the generators from the root of the repository in the order given. They write into `.cache/transport/<network>/`, or into another folder with `--folder`.
5. Import, review and publish the network as in steps 4 and 5 of [Add a network](#add-a-network). A refresh refuses a network in which a count fell by more than 3 in 100. Pass `--shrink` only when you know why it fell.
6. Build and check the result.

```sh
pnpm run build
pnpm exec vp check
pnpm test
pnpm --filter atlas-web build
pnpm check:assets
```

### Daily refresh

A deployment from `main` refreshes China and Hong Kong and checks Japan, on each push and once a day. Singapore is rebuilt by hand only. The refresh follows the same rules for every network.

- It changes a copy of the extract, which replaces the extract only as a whole.
- It keeps the stored edition and prints a warning when an entity matches no identity for certain. Every other failure stops the deployment, and the one before it stays live.
- It commits nothing. To keep an edition, run the same command in a checkout, publish the archives and commit the result.

### Singapore

Save these files in `INPUT` under the names in the first column. All but the last are under the [Singapore Open Data Licence](https://datamall.lta.gov.sg/content/datamall/en/SingaporeOpenDataLicence.html). Fetch a file of a pinned revision with `gh api "repos/OWNER/REPO/contents/PATH?ref=SHA" -H 'Accept: application/vnd.github.raw+json'`.

| File | Source | SHA256 |
| --- | --- | --- |
| `bus-stops.json` | `bus-stops.datamall.json` of [SG Bus Data](https://github.com/cheeaun/sgbusdata/tree/f0a21cb91f57a3949088f128cc2d30f5cdf0abec/data/v1/raw) | `78d8051a264e7e840a0d0995721b081cd6d0632e30fbfb057fe690f37cafa3b3` |
| `bus-routes.json` | `bus-routes.datamall.json` of the same folder | `cd9f63adb473b56dc97cd005b79f8be1ebf120cfa9049aae3399db7a06a42b38` |
| `bus_services.json` | [DataMall archive](https://github.com/Plentk/LTA_DataMall_API_Output/tree/a7908ed896ca3715619a13a6ff70834022bf05aa) | `de968887f8c8988d7675c13f6e0e094ea79b0f35c79cb948b392d4b9fbb6f1b0` |
| `transport_node_bus_202610.csv` | `pv_busstops/` of the same archive | `ef23b9a321356f38e6b90fbc058b966fc3b43e4d1292707e20896af0b92a73f6` |
| `transport_node_train_202610.csv` | `pv_train/` of the same archive | `091a8d20fa0259b804de2d8328a7371745c0014f9d76ac49232ef9dbdc5ad0af` |
| `gtfs-trains.json` | [RailRouter](https://github.com/cheeaun/railrouter-sg/tree/ae5acc3b29539e3919200845246d919fed39ac9f/src) | `8316c7070ee0ae467a4dcdf5f4a3655fe25f80e9f53e6fc84b8284cecdccac0f` |
| `public-holidays.json` | The same folder | `96eab742ddad5db3d347adff9ea5c2a004b01bdcd64fa4974ec7509657fef2e7` |
| `lta/Train%20Station%20Codes%20and%20Chinese%20Names.zip` | Train Station Codes and Chinese Names of the [DataMall static downloads](https://datamall.lta.gov.sg/content/datamall/en/static-data.html) | `2d518f326e0e76444722caa96e784b5b86f8767652a2f730417294f1b4c4f2b6` |
| `lta/stations.zip` | Train Station of the same page | `f6d745bfd3f23af5656f58cbc1cd264e8185f61ec38ac786406a9e2958b2b8f4` |
| `lta/TrainStationExit.zip` | Train Station Exit Point of the same page | `3f4a2a3ea3908ff4b8642aa4665a14543ab6a1d0901227c170ccc40c44bb53ba` |
| `singapore.pbf` | [BBBike Singapore extract](https://download.bbbike.org/osm/bbbike/Singapore/), under the ODbL | `4ee466c2581ff8fb9680593ac2353250ca2c53a45f3daad371699e79ec68fe69` |

```sh
uv run pipeline/extract/singapore/network.py "$INPUT"
uv run pipeline/extract/singapore/rail.py "$INPUT/singapore.pbf"
uv run pipeline/extract/singapore/shapes.py "$INPUT/singapore.pbf" "$INPUT/bus-routes.json" "$INPUT/bus-stops.json"
uv run pipeline/extract/singapore/walk.py "$INPUT/singapore.pbf" "$INPUT/bus-stops.json"
pnpm refresh:transport sg-transit
```

- With new files, set the edition, its first day and the month of the passenger counts in `network.py`.
- Take only the DataMall files from the bus mirror. Do not redistribute its routes with patches of third parties.
- Take only the LTA timetables of MRT and LRT from RailRouter, and leave its map geometry out.
- Use the intervals of a bus service only when its operator and both ends agree with the route. Leave passenger counts without an hour out of the hourly totals.
- Check new openings against the announcements of LTA. Write the name and the position of a station that its tables lack into `network.py`. Never attach an exit to a neighbor of a station that is missing from the timetable.
- Keep the adult card fares in `data/transport/sg-transit/fares.json` in step with the [fares](https://www.ptc.gov.sg/fares/public-transport-fares-and-passes/) and the [transfer rules](https://www.ptc.gov.sg/fares/distance-fares-and-transfer-rules/) of the Public Transport Council.

To publish observations, run `pnpm refresh:status sg-transit FILE` before the build. The file is a JSON object with an ISO time in `updated` and one or more original envelopes of LTA DataMall: TrainServiceAlerts in `alerts`, PCDRealTime in `crowding`, and FacilitiesMaintenance in `lifts` with its records in place of its link. The time must be less than ten minutes ago. Put no credentials and no signed links into the file.

### Hong Kong

Save these files in `INPUT`. The [MTR tables](https://data.gov.hk/en-data/dataset/mtr-data-routes-fares-barrier-free-facilities), the [timetables](https://data.gov.hk/en-data/dataset/hk-td-tis_11-pt-headway-en) and the [tram routes](https://data.gov.hk/en-data/dataset/hk-td-tis_23-routes-fares-geojson) of the Transport Department are under the [terms of DATA.GOV.HK](https://data.gov.hk/en/terms-and-conditions). The maps of the Lands Department are under the [terms of the CSDI portal](https://portal.csdi.gov.hk/csdi-webpage/doc/TNC). Name the Government, the Lands Department and the portal as the sources of the indoor maps and walks.

| File | Source | SHA256 |
| --- | --- | --- |
| `mtr_lines_and_stations.csv`, `light_rail_routes_and_stops.csv`, `mtr_lines_fares.csv`, `light_rail_fares.csv`, `airport_express_fares.csv`, `barrier_free_facility_category.csv`, `barrier_free_facilities.csv` | `https://opendata.mtr.com.hk/data/` with the same names | In `sources` of `release.json.gz` in the extract |
| `tram.json`, `ptram.json` | `JSON_TRAM.json` and `JSON_PTRAM.json` in `https://static.data.gov.hk/td/routes-fares-geojson/` | In the same list |
| `gtfs.zip` | [GTFS in traditional Chinese](https://static.data.gov.hk/td/pt-headway-tc/gtfs.zip) | In the same list |
| `index.geojson` | [Indoor map index](https://portal.csdi.gov.hk/csdi-webpage/dataset/landsd_rcd_1671437329821_60808) | `f257411086e6b4584f3697e2a3dcbea7609034f4ba7b80676d2b3b444267b5b3` |
| `venues/<Venue_ID>.zip` | The GeoJSON archive of each train station that the index lists, in the revision of 1 June 2026 | None |
| `indoor.geojson` | PedestrianRoute layer of the [indoor network](https://portal.csdi.gov.hk/csdi-webpage/dataset/landsd_rcd_1742809197336_78665) | `afa91a9aed24dfa54cdffc3f1c8000d5b7be2ea5e4506aed0d769c690422f56a` |
| `outdoor.geojson` | PedestrianRoute layer of the [pedestrian network](https://portal.csdi.gov.hk/csdi-webpage/dataset/landsd_rcd_1637222018065_52265) | `adce007c0d46b3cbd2d7a53af02e8ee7e6e13d956ef4619b7bb3aab0dbca36c8` |
| `china-261231.osm.pbf` | The Geofabrik extract of [China](#china), under the ODbL | `20d98eb26d0409da2cd1596987a12444b67f2ff2351ffda61a5c571b6dfe7eaa` |

Set `EDITION` to the day of the review as an ISO date.

```sh
uv run pipeline/extract/hongkong/network.py "$INPUT" "$EDITION"
uv run pipeline/extract/hongkong/trams.py "$INPUT"
uv run pipeline/extract/hongkong/rail.py "$INPUT/china-261231.osm.pbf"
uv run pipeline/extract/hongkong/indoor.py "$INPUT"
uv run pipeline/extract/hongkong/walk.py "$INPUT"
pnpm refresh:transport:latest hk-transit "$INPUT"
```

- Never leave out the last command. `network.py` starts a release without facilities, and that command adds them and imports the network.
- Before you publish, inspect the names, station links, holidays, fares, floor anchors and missing track.
- Keep the index of the indoor maps out of the published files.
- Do not read a change inside the gates into two stations that are near each other.

The daily refresh is `pnpm refresh:transport:latest hk-transit`. It accepts new prices, facilities, and tram intervals and calendars. It refuses the following, which need a person and a rebuild.

- Another name, code, position or set of stations, or another order of stops, for MTR, Light Rail, the trams or the Peak Tram.
- Another set of fare pairs in any table.
- A tram route that gains or loses all its intervals, or fewer than 2,800 intervals in all.
- Other than 36 kinds of facilities, fewer than 3,564 rows, or facilities at fewer than 95 stations.

### China

The timetable is the [Chinese Railway GTFS of Jeremy Gao](https://github.com/wensimehrp/chinese-railway-gtfs/releases) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its `coordinates.csv` holds positions of OpenStreetMap under the ODbL. Keep the tag and both digests of each edition.

| Tag | SHA256 of `output_gtfs.zip` | SHA256 of `coordinates.csv` |
| --- | --- | --- |
| `gtfs-20261220-065539` | `ccc68bd4d09fcbbc18439e98b6b3a6badda424c4c7b2ae422879ec386a33da26` | `91428bec8b3e5cfdadc9bf42c767e89eacfdaa2c33878b5c903ac2581a9a3f8a` |
| `gtfs-20270101-094007` | `aa17d59c01b0c2f6d1ebcfc4ee973d5db328c6f4788a0c8294b152f0d7c73e46` | `91428bec8b3e5cfdadc9bf42c767e89eacfdaa2c33878b5c903ac2581a9a3f8a` |

To add one edition by hand, set `TAG` and use an empty `INPUT` for each tag. The last command checks the edition, routes its trains and imports the network.

```sh
gh release download "$TAG" --repo wensimehrp/chinese-railway-gtfs --pattern output_gtfs.zip --dir "$INPUT"
gh api "repos/wensimehrp/chinese-railway-gtfs/contents/coordinates.csv?ref=$TAG" -H 'Accept: application/vnd.github.raw+json' > "$INPUT/coordinates.csv"
pnpm refresh:transport:latest cn-rail "$TAG" "$INPUT"
```

The track is the [Geofabrik China extract](https://download.geofabrik.de/asia/china/china-261231.osm.pbf) of 31 December 2026 under the ODbL, with the SHA256 `20d98eb26d0409da2cd1596987a12444b67f2ff2351ffda61a5c571b6dfe7eaa`. It may change without the timetable. Replace its digest in the generators of China and Hong Kong together, and route every edition again after it.

```sh
uv run pipeline/extract/china/tracks.py "$INPUT/china-261231.osm.pbf"
uv run pipeline/extract/china/paths.py
pnpm refresh:transport cn-rail
```

- When a timetable changes before its release appears, write its first day into `begins` of the manifest.
- Write a second telegraph code of a station into `aliases.json`, and a station that the directory lists in another territory into `stations.json`.
- Settle a station on which the directory and the timetable disagree before you give it a position. It has none until then, and its trains have no track there.
- A train route on the map is no proof of the days or the stops of a train.
- Publish the track and the way to route over it together with the paths, as the ODbL asks.
- Keep room for one more edition under the limit of files in `pnpm check:assets`.

The daily refresh is `pnpm refresh:transport:latest cn-rail`. It accepts a release that is newer than the stored one and not dated after today in China, and adds it to the stored editions. It refuses a release in each of these cases.

- It is older than the stored one, or has the date of the stored one and another digest.
- Its archive has no SHA256, is smaller than 100,000 bytes or larger than 256 MiB, or has another digest than the release states.
- Its time zone is not Asia/Shanghai, its dates contradict its tag, or a table, stop, service or order of calls is not valid.
- It keeps less than 90% of the stop codes or less than 80% of the trips of the edition before it.
- Fewer than 8,000 trains leave on the day of the release, or more than 2% of the trips go back in time.
- Less than 90% of its stop codes have a position that `coordinates.csv` confirms.
- Less than 65% of its trains have track between all their calls, or more than 12% of the intervals have none.

### Japan

Save these files in `INPUT`. The first two come from the Ministry of Land, Infrastructure, Transport and Tourism.

| File | Source and terms | SHA256 |
| --- | --- | --- |
| `N02-25_GML.zip` | [Railways, N02](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2025.html), [Government of Japan Standard Terms of Use 2.0](https://nlftp.mlit.go.jp/ksj/other/agreement.html), compatible with CC BY 4.0 | `aaf76af133b2e771e538fabc4646d2e443dc1d5a67b221382a28d744e706cc9f` |
| `S12-25_GML.zip` | [Passengers by station, S12](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-S12-2024.html), the same terms | `0785e932a32b3ec15e1a1345537ae145eafe1c07bf38d5c16c11ee2b391e7a28` |
| `japan-270101.osm.pbf` | [Geofabrik Japan extract](https://download.geofabrik.de/asia/japan/japan-270101.osm.pbf) of 1 January 2027, ODbL | `2e1d528915f233e63a87d4c722d9ea6ea37aba26493f782d01cee25a7f0cc1e2` |
| `odpt/` | The public endpoints of [ODPT](https://www.odpt.org/) for Toei, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | In `data/generated/transport/jp-rail/release.json` |
| `gtfs/` | The feeds of the [GTFS Data Repository](https://gtfs-data.jp/) below | In the same file |

Save the answers of `https://api-public.odpt.org/api/v4/` in `odpt/`. An answer holds at most 1,000 records, so join the answers for the two large files into one list each, in the order of the requests. Wait a quarter of a second between two requests. The digest is one over the five files in the order of the table. A new download can have another digest and still hold the same trains, so compare the trains as well.

| File | Request |
| --- | --- |
| `Railway.json`, `Station.json`, `TrainType.json` | `odpt:Railway`, `odpt:Station` and `odpt:TrainType`, each with `odpt:operator=odpt.Operator:Toei` |
| `TrainTimetable_full.json` | `odpt:TrainTimetable` for each `odpt:railway=odpt.Railway:Toei.<line>` of `Asakusa`, `Mita`, `Shinjuku`, `Oedo`, `Arakawa` and `NipporiToneri`, and in each line for each `odpt:calendar=odpt.Calendar:<days>` of `Weekday`, `SaturdayHoliday`, `Saturday` and `Holiday` |
| `RailwayFare_full.json` | `odpt:RailwayFare` for each station as `odpt:fromStation`, in the order of their identifiers |

Save `https://api.gtfs-data.jp/v2/organizations/<organization>/feeds/<feed>/files/feed.zip?rid=current` in `gtfs/` as `<organization>_<feed>.zip`.

| Organization and feed | Railway | Terms |
| --- | --- | --- |
| `hirosakicity`, `kounan-tetsudou` | Konan Railway | CC BY 4.0 |
| `yamagatatetsudo`, `flowerliner` | Yamagata Railway | CC BY 4.0 |
| `aketetsu`, `akechirailway` | Akechi Railway | CC BY 4.0 |
| `isetetu`, `iserailway` | Ise Railway | CC BY 4.0 |
| `asatetu`, `asakaigantetsudo` | Asa Coast Railway | CC BY 4.0 |
| `tosaden-kotsu`, `GTFS-Tosadentraffic_Streetcar` | Tosaden streetcar | CC BY 4.0 |
| `chitetsu`, `chitetsushinaidensha` | Toyama Chiho Railway city tram | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `kumamotodentetsu`, `kumamotodentetsu` | Kumamoto Electric Railway | CC0 1.0 |
| `kumamoto-shiden`, `kumamotoshiden` | Kumamoto City Tram | [CC BY 2.1 JP](https://creativecommons.org/licenses/by/2.1/jp/) |

Run the generators in this order, because each one reads the directory and the schedules read the services of the tracks. The dates are those of the map and of the download.

```sh
uv run pipeline/extract/japan/directory.py "$INPUT"
uv run pipeline/extract/japan/tracks.py "$INPUT/japan-270101.osm.pbf" 2027-01-01
uv run pipeline/extract/japan/schedules.py "$INPUT" 2027-01-02
uv run pipeline/extract/japan/access.py "$INPUT/japan-270101.osm.pbf" 2027-01-01
pnpm refresh:transport jp-rail
```

- Give `tracks.py` and `access.py` the same file. Only `tracks.py` compares its digest.
- With a new edition of N02 or S12, change the names of the files in `directory.py` and the versions in `pipeline/src/transport/adapters/mlit.ts`.
- Keep the operators in `data/travel/jp-operators.json` and the through services in `data/travel/jp-through-running.json`, and run all four generators after a change to either.
- Write a name that the sources have in Japanese only into `data/transport/jp-rail/names.json`, by the tag of each language.
- Extend `data/transport/jp-rail/holidays.json` from the [list of the Cabinet Office](https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv) before its last day. A timetable without an end runs until then.
- Take nothing from ODPT that is under its Basic License or its Challenge License.

The daily check is `pnpm refresh:transport:latest jp-rail --check-only`. It asks ODPT for four small answers, reads the GTFS feeds and changes nothing. To take the new timetables and fares, run the command without `--check-only`. Both refuse the following.

- A set of feeds other than the stored one.
- A feed with less than 90% of its stations or less than 80% of its trips.
- A fare table of more than 10 pairs with less than 90% of them.
- In the check, fewer than 6 lines, 140 stations, 5 train types or 6 status records of Toei.

## Terms

Each layer is under the terms of one source, which `layers` in the manifest names. Keep what comes from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) in files of its own. Leave out feeds whose terms do not allow redistribution, such as the ODPT Challenge feeds, and timetables that were scraped from a site.
