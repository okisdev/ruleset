# Source

Edit routing lists, service identities and protected hosts in this directory. Run `node scripts/build.mjs && node --test` from the repository root to validate the source and produce the Surge and mihomo targets under `dist/`. Git ignores the generated files.

## Lists

The array in `lists.json` defines profile order. Each entry has a relative `.list` path, a title, a kind and an array of header paragraphs. Set `sni` to `true` when the list needs matching on the TLS server name. It defaults to `false` in the manifest.

For `policy` and `service` entries, choose a policy from `direct`, `direct-or-proxy`, `proxy`, `mainland`, `reject`, `ai`, `streaming` or `gaming`. The build writes the opening “Expects” sentence from this value. An optional `policySuffix` qualifies the policy phrase before its period, including the joining space or comma. An optional `intro` continues the opening paragraph after that sentence. The `header` array holds the subsequent paragraphs.

A list of kind `policy` owns all its rules in `blocks`. This includes reject sets, certificate validation, geographic ranges and process names. A list of kind `service` draws rules from the services that reference its path. It may also own blocks for names whose operator is unknown. The build reports unclaimed names.

A block has a `rules` array and an optional `note` that explains the rules. The build emits service blocks in source file order, followed by the list’s own blocks. When multiple services contribute, their names appear above their blocks.

A `region` entry declares a unique kebab case `subcategory` ID at its `path`. It requires an English display name in `title` and a `header` array. It accepts optional `zh`, `intro`, `sni` and `legacy` keys and rejects `policy`, `policySuffix` and `blocks`. This entry groups bank routes at its position in the profile.

```json
{"path": "Bank.list", "kind": "region", "subcategory": "bank", "title": "Banks", "zh": "银行", "header": []}
```

The path stem names the output directory. Services with `exit` set to `direct` contribute to `Bank/Direct.list`, which comes first and expects DIRECT. Other services contribute to a list such as `Bank/HK.list`. Its `region` policy expects an exit in Hong Kong, or DIRECT when the gateway is in Hong Kong. The build emits only lists with routes, and each inherits `header`, `intro` and `sni` from the entry. Region names outside the built-in display table use the uppercase code.

Within an entry, if a rule matches a subset of what a rule in another list matches, the list with the narrower rule comes first. Domain coverage follows exact, label suffix and wildcard matching. In wildcards, `*` matches zero or more characters and `?` matches one character, including dots. Address coverage follows prefix containment within each IP family. Among eligible lists, the build compares region codes by code point. Cycles and regional rules that would need to precede the direct list fail the build. Each rule and each IP network may appear in only one generated list.

Set the optional `legacy` field on a region entry to keep two paths available for older profiles. Give it both paths, for example `{"proxy": "Library/Bank/Proxy.list", "direct": "Library/Bank/Direct.list"}`. Entries can share a path for the same policy. The build collects their blocks in region list order. Services in `cn` and services with `exit: "direct"` contribute to the direct path. All other routed services contribute to the proxy path. Both clients publish these files outside the manifest so new profiles use the region lists.

## Services

A service represents one product. It has an `id`, a `category`, and a name in each of three fields: English in `name`, Simplified Chinese in `zh` and Traditional Chinese in `zhHant`. Owners and merchant types need all three too. Never put two languages in one field. Use the official name in each script, such as 滙豐 rather than 匯豐, and repeat the name the brand uses when it has no Chinese one. It also accepts optional `lists` and `names`. Each key in `lists` names a list path and contains an array of rules or blocks. Use `names` for domains that identify the service independently of routing.

For a regional service, set `subcategory` to an ID declared by a `region` entry and supply a lowercase ISO 3166-1 alpha-2 `region` code and a nonempty `routes` array. The `region`, `routes` and optional `exit` keys require `subcategory`. The `routes` array uses the same format as a `lists` value and accepts only `DOMAIN`, `DOMAIN-SUFFIX`, `DOMAIN-WILDCARD`, `IP-CIDR` and `IP-CIDR6`. CIDRs require `no-resolve`, zero host bits and canonical IPv6 text for IPv6 addresses. Use `lists` alongside `routes` for rules that belong in other service lists. The optional `exit` accepts only `"direct"` and keeps the service’s region in the catalog.

```json
{"id": "example-bank", "name": "Example Bank", "zh": "示例银行", "zhHant": "示例銀行", "category": "finance", "subcategory": "bank", "region": "hk", "routes": ["DOMAIN-SUFFIX,bank.example"]}
```

A company with at least two services has a file named after its owner ID. The file contains the `owner` and its `services`. A service whose ID equals the owner ID holds the company’s shared names. Other services live in the file for their category. The categories are `ai`, `cloud`, `developer`, `finance`, `gaming`, `lifestyle`, `music`, `news`, `platform`, `productivity`, `shopping`, `social`, `storage` and `video`.

A published `id` is permanent. Never rename it or give it to another service, because brand data, contact subscriptions and other projects refer to it. A service needs a domain, a phone number or an entry in `merchants.json`. The service catalog omits a service without a domain.

Each service claims its `DOMAIN` and `DOMAIN-SUFFIX` values plus any explicit `names`. A domain has one owner in the catalog. Consumers use the longest matching domain on a label boundary. Claim a shared CDN under its operator and use a product’s own zone when known. Address ranges, keywords, wildcards and process names affect routing only. [Catalog format](../docs/catalog.md)

## Brand data

Each kind of brand data has its own path and refers to services by `id`. Names, owners and domains stay in `services/`. To add another kind, add its source, a loader under `src/facets/` and its join in `src/brands.mjs`.

`phones/<region>.json` maps a service ID to its numbers in that region. Each entry has the `number` as dialled inside the region without spaces, a `use` array of `support`, `outbound` or `card-loss`, the https `source` that publishes it and the date it was `checked`. Accept only a source from the brand or its regulator. A number belongs to one service. When brands share a line, give it to the operator.

`merchants.json` declares merchant `types` and maps service IDs under `brands` to a `type`, an optional `about` line in Chinese and optional `aliases`. An alias is a public name of the brand other than its three names and belongs to one service. Never add a person, a private landlord or a name known only from someone's own payments. A chain that trades under one name in several regions is one service with the domains of every region. Split it by region only when accounts or routing differ, as with banks and carriers.

`statements.json` maps a service ID to regular expressions for how bank and card statements write it, such as the company that operates it or a shortened English name. They ignore case and must not match a name of another brand. An order through a platform belongs to the platform, so exclude it from the pattern of the shop. A car park is not the mall above it, so exclude it from the pattern of the mall. The names and aliases need no pattern when a statement writes exactly those. Take a pattern from what any customer of the brand would see. Leave out branches, cities, order numbers and anything else that comes from one person's own payments.

`icons/<id>.svg` holds the official vector logo of a service or an owner. Name it `<id>.mono.svg` when it has one color and should take the text color. An SVG cannot contain scripts, embedded images or outside references. Use `<id>.png` only when the brand offers no usable vector, at most 256 pixels on each side, and record the official page it came from in `icons/sources.json`. Check that the page belongs to the brand, because unrelated companies share names. `icons/shared.json` maps a service ID to the ID whose icon it uses. An owner's icon does not apply to its services unless they are listed there.

## Protected hosts

Each entry in `protected.json` records a `host`, the functional reason to protect it, and optionally a `list` that must match it. Validation fails if any reject list matches the host or if its specified list misses it. Record the symptom as the `reason` when narrowing a rule after a false positive.

## Build outputs

For each routing list, the build emits a Surge list under `dist/surge/` and a classical YAML provider under `dist/mihomo/`. Both retain rule order and address options. The build also emits `dist/catalog/services.json` and copies `protected.json` verbatim.

It joins the brand data into `dist/catalog/brands.json`, copies the icons and renders `dist/contacts/`. [Brand directory](../docs/brands.md)

`dist/manifest.json` lists both client paths in profile order. Entries generated from a `region` declaration also contain the `subcategory` ID and the lowercase `region` code. The direct list has `region` set to `null`. Resolve each path against the published base URL. [Published rulesets](../README.md#published-rulesets)
