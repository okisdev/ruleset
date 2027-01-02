import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { FOLDS, footNow, mostOf, setFoot, useFoot } from './foot.ts';
import { useWords } from './language.ts';

interface FoldProps extends HTMLAttributes<HTMLDivElement> {
  /** Names the view inside. A new name moves to a new view, and none closes the fold. */
  view: string | undefined;
  /** Names the part of the view that is open. Another part changes the height and not the view. */
  part: string;
  /** How far in the view is. A deeper one comes from the end, a shallower one from the start. */
  depth: number;
  /** Keeps the size that the view has reached, for content that changes with every letter. */
  steady: boolean;
  children: ReactNode;
}

const STEP = 80;
/** A press that moves less than this is a click. */
const SLACK = 4;

/** Folds the card to its head with a click, and gives it any height with a drag or the arrow keys. */
function Grip({ height }: { height: () => number }) {
  const words = useWords();
  const { folded } = useFoot();
  const press = useRef<{ from: number; height: number; moved: boolean }>(undefined);
  const size = (most: number) => mostOf({ most }, window);
  const move = (event: PointerEvent) => {
    const { current } = press;
    if (!current) return;
    const up = current.from - event.clientY;
    if (!current.moved && Math.abs(up) < SLACK) return;
    current.moved = true;
    setFoot({ folded: false, held: true, most: size(current.height + up) });
  };
  const release = () => {
    const { current } = press;
    if (!current?.moved) return;
    const { most } = footNow();
    setFoot(most === FOLDS ? { folded: true, held: false, most: undefined } : { held: false });
  };
  const keys = (event: KeyboardEvent) => {
    const step = { ArrowUp: STEP, ArrowDown: -STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    const most = size(height() + step);
    setFoot(most === FOLDS ? { folded: true, most: undefined } : { folded: false, most });
  };
  return (
    <button
      type="button"
      className="grip"
      aria-label={folded ? words.unfold : words.fold}
      aria-expanded={!folded}
      title={words.resize}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = { from: event.clientY, height: height(), moved: false };
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={keys}
      onClick={() => {
        const { current } = press;
        press.current = undefined;
        if (!current?.moved) setFoot({ folded: !folded });
      }}
    >
      <i />
    </button>
  );
}

/** Opens to the size of its content, first wider and then higher, and slides from one view to the next. */
export function Fold({ view, part, depth, steady, children, ...rest }: FoldProps) {
  const foot = useFoot();
  const [now, setNow] = useState({ view, depth, way: 0 });
  const [gone, setGone] = useState<{ view: string; node: ReactNode; wide: boolean }>();
  const last = useRef<ReactNode>(undefined);
  const frame = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  if (view !== now.view) {
    setNow({ view, depth, way: now.view === undefined || view === undefined ? 0 : Math.sign(depth - now.depth) || 1 });
    setGone(
      now.view === undefined
        ? undefined
        : { view: now.view, node: last.current, wide: frame.current?.hasAttribute('data-wide') ?? false },
    );
  }
  useLayoutEffect(() => {
    last.current = children;
  });

  const folded = foot.folded && !steady;
  const most = mostOf(foot, window);
  const seen = useRef({ view, part });
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { view, part };
    if (before.part !== part || before.view !== view) inner.current?.scrollTo(0, 0);
    if (before.view !== view && footNow().folded) setFoot({ folded: false });
  }, [view, part]);
  useLayoutEffect(() => {
    const [outer, content] = [frame.current!, inner.current];
    if (!steady) outer.toggleAttribute('data-wide', !!content?.querySelector(':scope > header[data-wide]'));
    const open = (moving: boolean) => {
      const reached = steady && !moving ? outer.offsetHeight : 0;
      const head = folded ? content?.querySelector<HTMLElement>(':scope > header > .head') : undefined;
      const height = `${head ? head.offsetHeight : Math.max(content?.offsetHeight ?? 0, reached)}px`;
      if (outer.style.blockSize === height) return;
      outer.toggleAttribute('data-moving', moving);
      outer.style.blockSize = height;
    };
    open(!footNow().held);
    if (!content) return;
    const observer = new ResizeObserver(() => open(false));
    observer.observe(content);
    return () => observer.disconnect();
  }, [view, part, steady, folded, most]);

  return (
    <>
      <Grip height={() => frame.current?.offsetHeight ?? 0} />
      <div
        className="fold"
        ref={frame}
        data-folded={folded || undefined}
        style={{ '--most': `${most}px` } as CSSProperties}
      >
        {gone && (
          <div
            className="card"
            key={`${gone.view} gone`}
            data-gone
            data-wide={gone.wide || undefined}
            data-way={now.way}
            inert
            onAnimationEnd={(event) => event.target === event.currentTarget && setGone(undefined)}
          >
            {gone.node}
          </div>
        )}
        {view !== undefined && (
          <div {...rest} className="card" key={view} ref={inner} data-way={now.way}>
            {children}
          </div>
        )}
      </div>
    </>
  );
}
