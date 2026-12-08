# Surge library

The library groups services by routing policy. The overlay precedes the library in the profile.

Read `manifest.json` at the published base URL. The `Library/` entries and the regional `Bank/` and `Payment/` entries give the expected policy and both client paths. [Published rulesets](../README.md#published-rulesets) · [Policy definitions](surge.md#policies)

## How to use it

1. Keep the overlay block first. Tailscale, the Apple pins, the owned AI sets, and the GitHub set all have to win.
2. Reference the files in manifest order and bind each to a policy of the kind its header expects. Hang ads, HTTP DNS and telemetry on a reject policy that can be switched off, not a hard REJECT; bind the unresolvable names to REJECT itself, keep the reject block ahead of every service list, and reference `Reject/HttpDNSCIDR.list` in the address block.
3. Apple is `Platforms/Apple.list` on DIRECT behind its four exceptions. Microsoft is `Platforms/MicrosoftCDN.list` DIRECT, `Gaming/Xbox.list`, then `Platforms/Microsoft.list` on DIRECT or a proxy policy. Official package registries are `Registries/Registries.list` in the overlay and precede `Developer/Npm.list`.
4. Mainland companies have their own files; mainland addresses that no file names are handled by the `.cn` rule and `GEOIP,CN`. Everything else falls through to `FINAL` on a proxy policy.

## What earns a file

A mainland service earns a file when a named policy avoids relying on GEOIP. A foreign service earns a file when its policy or matching differs from `FINAL`: a policy of its own kind (streaming, gaming, AI, either path for Microsoft), a direct path (downloads), a region pin, or `extended-matching` for clients that arrive with a bare address and an SNI. Developer service consoles and APIs can also take a stable proxy policy so a change to the catch-all group does not move them. Telemetry ingestion belongs in `Reject/Telemetry.list`. Other foreign services reach the proxy through `FINAL`.

Banks are named whichever way they go. A bank ties a session to the address it sees, and GEOIP can split its estate across exits. Bind the regional bank and payment lists in manifest order to give each service one path by name.

## Layout

| Directory | What it holds |
| --- | --- |
| `Reject/` | Ads, HTTP DNS, telemetry and unresolvable names |
| `Direct/` | Private names, mainland CDN, downloads, certificate validation, NTP, carrier, Syncthing, Private Relay |
| `Proxy/` | Speedtest, public DoH resolvers, Safe Browsing, the iTunes Store bag and app backends |
| `Media/` | Streaming, split by service, plus Apple TV and News |
| `Social/` | Messengers and social networks |
| `Developer/` | Forges, clouds, design tools and developer service zones |
| `Gaming/` | Stores, publishers and consoles |
| `Finance/` | Payments, exchanges and Hong Kong brokerages |
| `Bank/` (top level) | Banks by operating region, with BOCHK and ICBC Asia on DIRECT |
| `Payment/` (top level) | UnionPay and its merchant services in China, AlipayHK in Hong Kong |
| `Platforms/` | Company-wide sets. Place after the more specific files |
| `Geo/` | LAN, Telegram DC prefixes and Alibaba's anycast space |
| `Process/` | Download clients and proxy cores |

AI is not in this directory. That category is owned by `AI/AI.list`, `AI/GoogleAI.list` and `AI/AIChina.list` in the overlay.
