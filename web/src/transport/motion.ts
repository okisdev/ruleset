import { kilometers } from 'atlas-pipeline/distance';
import type { Point } from 'atlas-pipeline/transport/model';

export interface Sample {
  /** The number of the last call. */
  index: number;
  position?: Point;
  /** Kilometers an hour. */
  speed?: number;
  bearing?: number;
  status: 'before' | 'stopped' | 'moving' | 'gap' | 'arrived' | 'after';
}

/** Where a vehicle is on a path that it leaves and reaches standing still, by the part of the time that has passed. */
export function measure(path: Point[]) {
  const distances = [0];
  for (let i = 1; i < path.length; i++) distances.push(distances[i - 1] + kilometers(path[i - 1], path[i]));
  const length = distances.at(-1)!;
  if (!Number.isFinite(length) || length <= 0) return;
  return (progress: number, seconds: number) => {
    const ramp = Math.min(0.2, 120 / seconds);
    const cruise = length / (1 - ramp);
    const elapsed = Math.min(progress, 1 - progress);
    const fraction = elapsed < ramp ? elapsed ** 2 / (2 * ramp) : elapsed - ramp / 2;
    const distance = progress > 0.5 ? length - cruise * fraction : cruise * fraction;
    let [low, high] = [0, path.length - 1];
    while (high - low > 1) {
      const middle = (high + low) >>> 1;
      if (distances[middle] <= distance) low = middle;
      else high = middle;
    }
    const [[x, y], [u, v]] = [path[low], path[high]];
    const ratio = (distance - distances[low]) / (distances[high] - distances[low] || 1);
    return {
      position: [x + ratio * (u - x), y + ratio * (v - y)] as Point,
      bearing: (Math.atan2((u - x) * Math.cos((y * Math.PI) / 180), v - y) * 180) / Math.PI,
      speed: ((cruise * 3600) / seconds) * Math.min(1, elapsed / ramp),
    };
  };
}
export type Measured = ReturnType<typeof measure>;

/**
 * Where a trip is at a second of its service day. `times` holds an arrival and a departure for each call, and `between`
 * gives the path after a call. A part without one is a gap, because a straight line would be a guess.
 */
export function motionOf(
  times: number[],
  positions: (Point | undefined)[],
  between: (index: number) => Measured,
): (second: number) => Sample {
  const last = positions.length - 1;
  return (second) => {
    if (second < times[1]) return { index: 0, status: 'before' };
    if (second > times[2 * last]) return { index: last, status: 'after' };
    let index = last;
    while (index > 0 && times[2 * index] > second) index--;
    const departs = times[2 * index + 1];
    if (index === last || second <= departs)
      return { index, status: index === last ? 'arrived' : 'stopped', speed: 0, position: positions[index] };
    const seconds = times[2 * index + 2] - departs;
    const sample = between(index);
    if (!sample || seconds <= 0) return { index, status: 'gap' };
    return { index, status: 'moving', ...sample((second - departs) / seconds, seconds) };
  };
}
