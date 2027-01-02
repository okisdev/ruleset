# Contributing

Open an issue to report a wrong entry or to ask for a removal. Open a pull request to change one yourself. [data/README.md](data/README.md) describes every file and what a source must be.

## What an entry needs

- A public source: the brand, its regulator or the standards body that assigns the code. A search result, another directory or a guess is not a source.
- Facts about companies and networks. Never add a person, a private number, or a name known only from someone's own payments.
- Data that may be passed on. Read the terms of a new source first and add it to [`data/sources.json`](data/sources.json). Data under terms that forbid redistribution stays out.
- An `id` that stays the same when its source renames or renumbers the entry. Never give it to something else. Published paths and fields follow the current shape of the data and can change.

## Removals

The owner of a brand can ask for its icon or a wrong entry to be removed. Say who you are and which entry it is. Public facts, such as a domain or a support number, stay when they are correct.

## Before a pull request

```sh
pnpm install
pnpm build && pnpm exec vp check && pnpm test
```

Original contributions to `data/` use [CC BY 4.0](data/LICENSE). Code uses the [MIT License](LICENSE). Third party data retains the terms in [the source list](data/sources.json), including [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) for the aircraft type directory. Keep the attribution notices with the data.
