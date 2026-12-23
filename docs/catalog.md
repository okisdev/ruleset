# Service catalog

The build generates `dist/catalog/services.json` from the service definitions. The catalog identifies domain owners independently of routing policy and profile order. [Source format](../source/README.md#services)

Append `catalog/services.json` to the published base URL to retrieve the catalog. [Published rulesets](../README.md#published-rulesets)

- `owners` contains companies with two or more services. Each owner has an `id`, a `name`, an optional `zh` and an optional `icon`.
- `subcategories` contains the subcategories declared by region entries, in declaration order. Each has a kebab case `id`, an English `name` from the entry’s title and an optional Chinese name in `zh`.
- `services` contains entries with an `id`, a `name`, an optional `zh`, an optional `icon`, an optional `owner`, a `category` and its `domains`. A service with generated routes references an ID in `subcategories` through `subcategory` and includes its lowercase ISO 3166-1 alpha-2 `region`. A service routed through DIRECT retains its region in the catalog. Its subcategory’s direct list has `region: null` in the manifest.
- `icon` is a path relative to the published base URL. An owner’s icon does not stand in for a service without one. [Icon files](brands.md#directory)
- `domains` includes explicit names and all `DOMAIN` and `DOMAIN-SUFFIX` values from the service’s `lists` and `routes`.
- A host matches the longest catalog domain equal to the host or one of its label suffixes. A domain belongs to one service.
