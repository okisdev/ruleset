import { kilometers } from '../distance.ts';
import type { Frame, Point, Section } from './model.ts';

export const frameOf = (points: Iterable<Point>): Frame => {
  const frame: Frame = [180, 90, -180, -90];
  for (const [x, y] of points) {
    frame[0] = Math.min(frame[0], x);
    frame[1] = Math.min(frame[1], y);
    frame[2] = Math.max(frame[2], x);
    frame[3] = Math.max(frame[3], y);
  }
  return frame;
};
export const inside = ([west, south, east, north]: Frame, [x, y]: Point) =>
  x >= west && x <= east && y >= south && y <= north;

/** Kilometers along a path to each of its vertices. */
export function measure(path: Point[]) {
  const along = [0];
  for (let i = 1; i < path.length; i++) along.push(along[i - 1] + kilometers(path[i - 1], path[i]));
  return along;
}

/** Where a path comes closest to a point, from a distance along it on. */
export function project(path: Point[], along: number[], point: Point, from = 0, to = Infinity) {
  let best = { at: from, away: Infinity };
  const scale = Math.cos((point[1] * Math.PI) / 180);
  for (let i = 1; i < path.length; i++) {
    if (along[i] < from || along[i - 1] > to) continue;
    const [[ax, ay], [bx, by]] = [path[i - 1], path[i]];
    const [dx, dy] = [(bx - ax) * scale, by - ay];
    const size = dx * dx + dy * dy;
    const part = size ? Math.max(0, Math.min(1, ((point[0] - ax) * scale * dx + (point[1] - ay) * dy) / size)) : 0;
    const at = along[i - 1] + part * (along[i] - along[i - 1]);
    if (at < from || at > to) continue;
    const away = kilometers(point, [ax + part * (bx - ax), ay + part * (by - ay)]);
    if (away < best.away) best = { at, away };
  }
  return best;
}

const pointAt = (path: Point[], along: number[], at: number): { point: Point; next: number } => {
  const next = Math.max(
    1,
    along.findIndex((sum) => sum >= at),
  );
  const span = along[next] - along[next - 1];
  const part = span ? (at - along[next - 1]) / span : 0;
  const [a, b] = [path[next - 1], path[next]];
  const round = (value: number) => Math.round(value * 1e5) / 1e5;
  return { point: [round(a[0] + part * (b[0] - a[0])), round(a[1] + part * (b[1] - a[1]))], next };
};
/** The part of a path between two distances along it. */
export function slice(path: Point[], along: number[], from: number, to: number): Point[] {
  const [start, end] = [pointAt(path, along, from), pointAt(path, along, to)];
  return [start.point, ...path.slice(start.next, end.next), end.point].filter(
    ([x, y], i, all) => !i || x !== all[i - 1][0] || y !== all[i - 1][1],
  );
}

/**
 * Cuts the path of a vehicle at its calls. Hints are the distances a source gives, and keep a loop from matching the
 * wrong pass. A call farther away than the limit leaves its two sections unknown.
 */
export function cut(path: Point[], calls: Point[], limit: number, hints?: number[]): (Point[] | null)[] {
  const along = measure(path);
  const total = along.at(-1)!;
  const scale = hints?.at(-1) ? total / hints.at(-1)! : 0;
  const places: (number | null)[] = [];
  let from = 0;
  for (const [i, call] of calls.entries()) {
    const near = hints && scale ? hints[i] * scale : undefined;
    const slack = Math.max(0.4, total * 0.03);
    const { at, away } =
      near === undefined
        ? project(path, along, call, from)
        : project(path, along, call, Math.max(from, near - slack), near + slack);
    if (away > limit) {
      places.push(null);
      continue;
    }
    places.push(at);
    from = at;
  }
  return places.slice(1).map((at, i) => {
    const start = places[i];
    if (at === null || start === null || at <= start) return null;
    const part = slice(path, along, start, at);
    return part.length > 1 ? part : null;
  });
}

/** Collects sections without repeating one. */
export class Sections {
  readonly list: Section[] = [];
  private readonly seen = new Map<string, number>();
  add(section: Section) {
    const key = JSON.stringify([section.from, section.to, section.lines, section.path, section.inferred]);
    let at = this.seen.get(key);
    if (at === undefined) {
      at = this.list.push(section) - 1;
      this.seen.set(key, at);
    }
    return at;
  }
}

/**
 * Track as a map has it: pieces that touch, run side by side and have no order. It finds the way between two calls
 * along the pieces, and nothing where no piece passes within the limit of both.
 */
export class Web {
  private readonly points: Point[] = [];
  private readonly next: [to: number, length: number][][] = [];
  private readonly doors: [at: number, away: number][][];
  private readonly calls: Point[];
  constructor(pieces: Point[][], calls: Point[], limit: number, gap = 0.04) {
    this.calls = calls;
    const frames = pieces.map(frameOf);
    const marks = pieces.map((): [at: number, vertex: number][] => []);
    const along = pieces.map(measure);
    const near = (point: Point, within: number, but = -1) =>
      pieces.flatMap((piece, i) => {
        const margin = within / 80;
        const [west, south, east, north] = frames[i];
        if (i === but || !inside([west - margin, south - margin, east + margin, north + margin], point)) return [];
        const { at, away } = project(piece, along[i], point);
        if (away > within) return [];
        const vertex = this.add(piece.length > 1 ? pointAt(piece, along[i], at).point : piece[0]);
        marks[i].push([at, vertex]);
        return [[vertex, away] as [number, number]];
      });
    this.doors = calls.map((call) => near(call, limit));
    for (const [i, piece] of pieces.entries())
      for (const [at, end] of [
        [0, piece[0]],
        [along[i].at(-1)!, piece.at(-1)!],
      ] as [number, Point][]) {
        const others = near(end, gap, i);
        if (!others.length) continue;
        const vertex = this.add(end);
        marks[i].push([at, vertex]);
        for (const [other, away] of others) this.join(vertex, other, away);
      }
    for (const [i, piece] of pieces.entries()) {
      for (const [n, point] of piece.entries()) marks[i].push([along[i][n], this.add(point)]);
      marks[i].sort(([a], [b]) => a - b);
      for (let n = 1; n < marks[i].length; n++)
        this.join(marks[i][n - 1][1], marks[i][n][1], marks[i][n][0] - marks[i][n - 1][0]);
    }
  }
  private add(point: Point) {
    this.next.push([]);
    return this.points.push(point) - 1;
  }
  private join(a: number, b: number, length: number) {
    this.next[a].push([b, length]);
    this.next[b].push([a, length]);
  }
  between(from: number, to: number): Point[] | null {
    const ends = new Map(this.doors[to]);
    if (!ends.size || !this.doors[from].length) return null;
    const most = kilometers(this.calls[from], this.calls[to]) * 3 + 2;
    const cost = new Map<number, number>();
    const before = new Map<number, number>();
    const queue = new Heap();
    for (const [at, away] of this.doors[from]) {
      cost.set(at, away * 3);
      queue.push(at, away * 3);
    }
    let best: { at: number; cost: number } | undefined;
    for (let top = queue.pop(); top; top = queue.pop()) {
      const [at, so] = top;
      if (so > (cost.get(at) ?? Infinity)) continue;
      if (so > most || (best && so >= best.cost)) break;
      const away = ends.get(at);
      if (away !== undefined && (!best || so + away * 3 < best.cost)) best = { at, cost: so + away * 3 };
      for (const [next, length] of this.next[at]) {
        const sum = so + length;
        if (sum >= (cost.get(next) ?? Infinity)) continue;
        cost.set(next, sum);
        before.set(next, at);
        queue.push(next, sum);
      }
    }
    if (!best) return null;
    const path: Point[] = [];
    for (let at: number | undefined = best.at; at !== undefined; at = before.get(at)) path.push(this.points[at]);
    const clean = path.reverse().filter(([x, y], i, all) => !i || x !== all[i - 1][0] || y !== all[i - 1][1]);
    return clean.length > 1 ? clean : null;
  }
}

/** A queue that gives the smallest cost first. */
export class Heap {
  private readonly rows: [item: number, cost: number][] = [];
  push(item: number, cost: number) {
    const { rows } = this;
    let at = rows.push([item, cost]) - 1;
    while (at) {
      const above = (at - 1) >> 1;
      if (rows[above][1] <= cost) break;
      [rows[at], rows[above]] = [rows[above], rows[at]];
      at = above;
    }
  }
  pop() {
    const { rows } = this;
    const top = rows[0];
    const last = rows.pop();
    if (rows.length && last) {
      rows[0] = last;
      for (let at = 0; ;) {
        const left = at * 2 + 1;
        if (left >= rows.length) break;
        const least = rows[left + 1]?.[1] < rows[left][1] ? left + 1 : left;
        if (rows[least][1] >= last[1]) break;
        [rows[at], rows[least]] = [rows[least], rows[at]];
        at = least;
      }
    }
    return top as [item: number, cost: number] | undefined;
  }
}

/**
 * The order in which one line visits points that a source lists without an order. It starts at one of the two that are
 * farthest apart, and then undoes every crossing.
 */
export function visit(points: Point[]): number[] {
  if (points.length < 3) return [...points.keys()];
  const apart = (a: number, b: number) => kilometers(points[a], points[b]);
  const farthest = (from: number) =>
    [...points.keys()].reduce((best, at) => (apart(from, at) > apart(from, best) ? at : best), from);
  const order = [farthest(0)];
  const left = new Set(points.keys());
  left.delete(order[0]);
  while (left.size) {
    const last = order.at(-1)!;
    const next = [...left].reduce((best, at) => (apart(last, at) < apart(last, best) ? at : best));
    order.push(next);
    left.delete(next);
  }
  for (let better = true; better;) {
    better = false;
    for (let i = 0; i < order.length - 1; i++)
      for (let j = i + 1; j < order.length; j++) {
        const before =
          (i ? apart(order[i - 1], order[i]) : 0) + (order[j + 1] === undefined ? 0 : apart(order[j], order[j + 1]));
        const after =
          (i ? apart(order[i - 1], order[j]) : 0) + (order[j + 1] === undefined ? 0 : apart(order[i], order[j + 1]));
        if (after < before - 1e-9) {
          order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse());
          better = true;
        }
      }
  }
  return order;
}

/**
 * How much longer a list of calls is than the shortest way through the same points. Track doubles back a little. A list
 * whose order is wrong is a quarter longer or more.
 */
export function detour(points: Point[]) {
  const length = (order: Point[]) => order.slice(1).reduce((sum, point, i) => sum + kilometers(order[i], point), 0);
  const best = length(visit(points).map((at) => points[at]));
  return best ? length(points) / best : 1;
}
