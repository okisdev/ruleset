import type { Code, Labels, Line, Link, NamedOperator, NetworkEntry, Pattern, Place, Point } from './model.ts';

/** What the page loads of a network before it can show a place or a line. */
export interface NetParts {
  entry: NetworkEntry;
  places: Place[];
  labels?: Labels;
  operators?: NamedOperator[];
  lines?: Line[];
  patterns?: Pattern[];
}
export interface Stop {
  pattern: Pattern;
  index: number;
}

const group = <T>(pairs: Iterable<readonly [string, T]>) => {
  const map = new Map<string, T[]>();
  for (const [key, value] of pairs) {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  }
  return map;
};
const current = (codes: Code[] = []) => codes.filter(({ to }) => !to);

/** One network with an index for each question that the page, the search and the planner ask. */
export class Net {
  readonly entry: NetworkEntry;
  readonly places: Place[];
  readonly lines: Line[];
  readonly patterns: Pattern[];
  readonly operators: Map<string, NamedOperator>;
  private readonly byPlace: Map<string, Place>;
  private readonly byLine: Map<string, Line>;
  private readonly byPattern: Map<string, Pattern>;
  private readonly below: Map<string, Place[]>;
  private readonly running: Map<string, Pattern[]>;
  private stops?: Map<string, Stop[]>;
  private laid?: Map<string, Line[]>;
  private joined?: Map<string, Line[]>;
  private coded?: Map<string, Place[]>;

  constructor({ entry, places, labels = {}, operators = [], lines = [], patterns = [] }: NetParts) {
    this.entry = entry;
    this.places = places.map((place) => {
      const label = labels[place.id];
      return label
        ? { ...place, ...label, ...(label.codes ? { codes: [...(place.codes ?? []), ...label.codes] } : {}) }
        : place;
    });
    this.lines = lines;
    this.patterns = patterns;
    this.operators = new Map(operators.map((operator) => [operator.id, operator]));
    this.byPlace = new Map(this.places.map((place) => [place.id, place]));
    this.byLine = new Map(lines.map((line) => [line.id, line]));
    this.byPattern = new Map(patterns.map((pattern) => [pattern.id, pattern]));
    this.below = group(this.places.flatMap((place) => (place.parent ? [[place.parent, place] as const] : [])));
    this.running = group(patterns.flatMap((pattern) => pattern.lines.map((line) => [line, pattern] as const)));
  }

  has = (capability: NetworkEntry['capabilities'][number]) => this.entry.capabilities.includes(capability);
  place = (id?: string) => (id === undefined ? undefined : this.byPlace.get(id));
  line = (id?: string) => (id === undefined ? undefined : this.byLine.get(id));
  pattern = (id?: string) => (id === undefined ? undefined : this.byPattern.get(id));
  parts = (id: string) => this.below.get(id) ?? [];
  patternsOf = (line: string) => this.running.get(line) ?? [];

  /** A place with everything that is part of it. */
  members(id: string): string[] {
    const found = [id];
    for (const at of found) for (const part of this.parts(at)) if (!found.includes(part.id)) found.push(part.id);
    return found;
  }
  /** The outermost place that holds it. */
  whole(id: string) {
    let place = this.place(id);
    for (let i = 0; place?.parent && i < 8; i++) place = this.place(place.parent) ?? place;
    return place;
  }

  callsAt(ids: Iterable<string>): Stop[] {
    this.stops ??= group(
      this.patterns.flatMap((pattern) => pattern.calls.map((call, index) => [call, { pattern, index }] as const)),
    );
    return [...ids].flatMap((id) => this.stops!.get(id) ?? []);
  }
  /** The services that call at some places, and the infrastructure that they are on. */
  linesAt(ids: Iterable<string>, role: 'service' | 'infrastructure' = 'service'): Line[] {
    if (role === 'infrastructure') {
      this.laid ??= group(this.lines.flatMap((line) => (line.places ?? []).map((place) => [place, line] as const)));
      return [...new Set([...ids].flatMap((id) => this.laid!.get(id) ?? []))];
    }
    const at = new Set(this.callsAt(ids).flatMap(({ pattern }) => pattern.lines));
    return [...at].flatMap((id) => this.line(id) ?? []);
  }
  /** The corridors that a service runs through, or the services that run over infrastructure. */
  over(id: string): Line[] {
    this.joined ??= group(this.lines.flatMap((line) => (line.over ?? []).map((base) => [base, line] as const)));
    return this.joined.get(id) ?? [];
  }

  /** What the signs of a place show first. */
  signs({ codes }: { codes?: Code[] }): string[] {
    const own = current(codes);
    for (const scheme of this.entry.signs ?? []) {
      const values = own.filter((code) => code.scheme === scheme).map(({ value }) => value);
      if (values.length) return values;
    }
    return [];
  }
  code = ({ codes }: { codes?: Code[] }, scheme: string) =>
    current(codes).find((code) => code.scheme === scheme)?.value;
  /** Current codes come before former ones, because a code can move to another place. */
  withCode(value: string) {
    this.coded ??= group(
      this.places.flatMap((place) => (place.codes ?? []).map((code) => [code.value.toLowerCase(), place] as const)),
    );
    const found = this.coded.get(value.toLowerCase()) ?? [];
    const now = (place: Place) => current(place.codes).some((code) => code.value.toLowerCase() === value.toLowerCase());
    return [...new Set(found)].sort((a, b) => Number(now(b)) - Number(now(a)));
  }
  positions(ids: Iterable<string>): Point[] {
    return [...ids].map((id) => this.place(id)?.position).filter((point) => point !== undefined);
  }
}

/** The way to walk from each place, in both directions where there are two. */
export function waysFrom(links: Link[]) {
  return group(
    links.flatMap((link) => {
      const { from, to, exit, entry, ...rest } = link;
      const back: Link = {
        ...rest,
        from: to,
        to: from,
        ...(entry ? { exit: entry } : {}),
        ...(exit ? { entry: exit } : {}),
      };
      return link.oneWay
        ? [[from, link] as const]
        : ([
            [from, link],
            [to, back],
          ] as const);
    }),
  );
}
