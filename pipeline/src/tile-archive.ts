/** Static asset bindings can ignore Range. Bound reads independently of the HTTP implementation. */
export const streets = {
  key: '20270101/sg.pmtiles',
  release: 'streets-d82647af7665',
  bytes: 24303094,
  chunk: 256 * 1024,
  digest: 'd82647af7665b67d27b759b072c940e910c9293a1a1f51970595a47b49b3cda3',
  file: (index: number) => 'catalog/ground/sg/' + index + '.bin',
};
