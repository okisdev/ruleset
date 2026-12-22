# Brand directory and contacts

Append each path to the published base URL. [Published rulesets](../README.md#published-rulesets)

## Directory

`catalog/brands.json` joins everything known about a brand by its permanent `id`.

- `types` contains the merchant types, each with an `id` and a name in every language.
- `owners` contains the owners from the service catalog, with an `icon` when one exists.
- `brands` contains every service with its catalog fields and an optional `type`, `about`, `aliases`, `statements`, `icon` and `phones`. `domains` is empty for a brand without one.

An `icon` is a path relative to the base URL. A path ending in `.mono.svg` is a single color mark to draw in the text color. A path ending in `.png` is a bitmap, usually an app icon with its own background. Use the path as it is, because the extension varies. When a brand has no icon, show a generic one for its `type`.

`name` is English, `zh` is Simplified Chinese and `zhHant` is Traditional Chinese. All three are always present. They repeat the name a brand uses when it has no Chinese one.

`statements` holds regular expressions for how bank and card statements write the brand. Match each with the `i` and `u` flags against the merchant on the statement. When none matches, compare the merchant with the names and aliases.

Each phone has a `region`, a national `number`, its `use`, the `source` that publishes it and the date it was `checked`.

Fetch the whole directory and match names locally. Requesting one brand at a time reveals which merchants a person uses.

## Contacts

`contacts/all.vcf` holds one card per brand with a number. `contacts/cn.vcf` and `contacts/hk.vcf` hold the brands with a number in that region. A card is the same in every file and always carries all numbers of its brand. Import one file, because importing two repeats the brands they share.

A CardDAV account stays current and can be removed without touching other contacts. On an iPhone, add a CardDAV account with the server `ruleset.harisfox.com`. For one region, use `https://ruleset.harisfox.com/dav/cn/` or `https://ruleset.harisfox.com/dav/hk/` as the account URL. The server is read only and has no accounts, so any user name and password work.

A name on an incoming call means only that the number matches. Callers can forge a number. For anything about money or verification codes, hang up and dial the brand yourself.
