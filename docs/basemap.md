# Regional basemaps

Keep map data separate from the directory. The [Protomaps basemap](https://docs.protomaps.com/basemaps/downloads) combines [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) public domain data with [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Show the OpenStreetMap credit on the map and retain the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) notice when distributing the extracts.

## Reproduce the extracts

Use [PMTiles CLI](https://docs.protomaps.com/pmtiles/cli#extract) 1.31.2 in an empty directory outside the checkout. The [build index](https://build-metadata.protomaps.dev/builds.json) identifies `20270101.pmtiles` as Protomaps 4.15.2. Extract zooms 6 to 15 by HTTP range. The four coordinates are west, south, east and north in degrees. The SHA-256 values cover the complete regional files, 485,208,689 bytes in total.

```sh
set -eu
source_url=https://build.protomaps.com/20270101.pmtiles
while read -r name bounds digest; do
  file="$name.pmtiles"
  pmtiles extract "$source_url" "$file" --bbox="$bounds" --minzoom=6 --maxzoom=15 --download-threads=3
  pmtiles verify "$file"
  printf '%s  %s\n' "$digest" "$file" | shasum -a 256 -c -
done <<'REGIONS'
shanghai 120.80,30.62,122.15,31.89 c0bcdea82fca8fb8a1ae12870809955d93b44282b1cc9cc748e30d2d236f9bc1
hong-kong 113.80,22.13,114.49,22.59 9b07251d7331af748f64f14de99252a3ab5210cf73f0b23d0464487660cdcff7
tokyo 139.42,35.44,140.49,35.91 b1475485e5de62516c9fc7de1cf4daa7ebffd4b541ddd38179f8659702e1191b
taipei 121.12,24.65,122.05,25.34 3959fe1b855c8aa921b54a00b200c34422fafeb19cf39a12dac62a8de8ac1302
new-york -74.315,40.43,-73.645,40.97 bc6af36a856f177ef9372a27873b2a6d2c086a8b3896cebe8fc757d87e91fd30
REGIONS
```

Protomaps rotates daily builds. If the source expires, recover the verified files from `r2://atlas-ground/20270101/<name>.pmtiles`. Never substitute another date under an existing key.

## Singapore

The site serves the Singapore archive itself. The GitHub release `streets-d82647af7665` holds it as `streets.pmtiles`, and a build keeps its copy in `.cache/`. Use the same source and extraction command with `--bbox=103.59,1.19,104.06,1.47`. Require SHA256 `d82647af7665b67d27b759b072c940e910c9293a1a1f51970595a47b49b3cda3` and 24,303,094 bytes. Reassemble the 256 KiB parts in order and verify the complete digest before deployment. No bucket upload is required for Singapore.

## Publish a new revision

1. Select one build for all regions. Run the extraction with `--dry-run` first and check its estimated size against the storage budget, including retained revisions.
2. Check the [layer schema](https://docs.protomaps.com/basemaps/layers), bounds, zooms and attribution with `pmtiles show`. Check city centers and airports at multiple scales. For example, `pmtiles tile shanghai.pmtiles 15 27428 13392 | gzip -t` checks the tile containing Shanghai Hongqiao Airport.
3. Record the new date, bounds and hashes together. Upload the original bytes to a new date prefix. The individual tiles use gzip compression. Leave the archive itself uncompressed so byte offsets remain valid.
4. Verify each stored file against its digest before switching the map to the new prefix. Keep the previous prefix available for clients still using the earlier map.
