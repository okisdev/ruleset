# Ruleset

This repository publishes routing rules for Surge and mihomo, along with a service catalog that identifies domain owners and a brand directory with icons, merchant types and phone numbers. Both clients use the same source rules and profile order.

## Published rulesets

The base URL is `https://ruleset.harisfox.com/latest/`. It serves the ruleset from the most recent successful deployment of `main`.

Read `manifest.json` at the base URL. Its ordered `lists` array gives each routing list’s path, title, expected policy, SNI flag and paths for both clients. Generated region lists include the `subcategory` ID and the required exit code in `region`. The subcategory’s direct list has `region: null`. Append the entry’s `surge` or `mihomo` path to the base URL, bind the policy to a profile group and reference the lists in array order. The first matching list wins.

| Artifact | Path relative to the base URL | Use |
| --- | --- | --- |
| Manifest | `manifest.json` | Discover policies and list order |
| Surge list | `surge/AI/AI.list` | Reference the list with `RULE-SET` and use `extended-matching` when `sni` is true |
| mihomo provider | `mihomo/AI/AI.yaml` | Configure a YAML rule provider with `behavior: classical` |
| Service catalog | `catalog/services.json` | Identify a service by its longest matching domain |
| Brand directory | `catalog/brands.json` | Look up a brand's type, aliases, icon and phone numbers by ID |
| Contacts | `contacts/all.vcf` | Import brand numbers so a phone names the caller |
| Protected hosts | `protected.json` | Identify hosts that must remain reachable and the reasons they are protected |

## Routing layers

The overlay covers tunnel transport, path faults, Apple push and iCloud content pins, AI services, GitHub and registries. These lists take precedence over more general service rules. The library covers local traffic, reject rules, direct services, named platforms and address ranges. Profiles supply their own policy groups, inline transport guards, geographic fallback and final route. The Surge guide explains where those profile rules fit, and the mihomo guide translates that profile for mihomo and OpenClash. [Surge profile guide](docs/surge.md) · [mihomo guide](docs/mihomo.md) · [Library guide](docs/library.md)

The reject lists cover app telemetry, ad SDKs and HTTP DNS bypasses. Include a whole zone when its only purpose is advertising or analytics. Inside a company’s shared zone, include a specific host once its purpose has been confirmed on the gateway. Record functional hosts in the protected host list when narrowing a reject rule.

Domain ownership is independent of routing policy and order. The catalog identifies a service, its owner when applicable, and its category. [Service catalog](docs/catalog.md) · [Brand directory and contacts](docs/brands.md)

## Traffic review

Run `node scripts/audit.mjs < /path/to/usage.json` from the repository root. Keep the input and report outside the repository. The command reads local source files and prints JSON without changing the rules.

Use Unix milliseconds for the window and list the UTC dates with observations in `days`. Group flows by lowercase hostname, observed rule type (`FINAL`, `RULE-SET`, `OTHER` or `null` when unknown) and block status. Sum upload and download bytes within each group.

```json
{"from":0,"to":3600000,"days":["1970-01-01"],"hosts":[{"host":"cdn.example.org","rule":"FINAL","blocked":false,"flows":3,"bytes":4096}]}
```

Check missing UTC dates before comparing windows. Service coverage uses the bytes of exported hostnames. The FINAL rankings count only connections observed on FINAL and show the first domain match in the local lists. Profile overrides, process rules and IP routing can change the actual result. Review the top 20 entries per section against the gateway before changing a policy. A hostname pattern or a shared cloud domain alone does not establish a service's purpose.

## Build

Edit the lists, services and protected hosts under `source/`. Run the build and tests from the repository root.

```sh
node scripts/build.mjs && node --test
```

The build writes both client targets, the catalog, brand directory, icons, contacts, protected hosts and the manifest under `dist/`. The Worker bundles these files as static assets. Git ignores the generated files. Run `node scripts/build.mjs --check` to verify an existing output tree. [Source format](source/README.md)
