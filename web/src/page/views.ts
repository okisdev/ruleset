import type { View } from './panel.tsx';
import type { Route } from './route.ts';

/** A view that is there only when the data has something for it. */
export type MaybeView = Omit<View, 'to'> | false | undefined;
/** The first view is the page itself, and the address names the others. */
export const viewed = (route: Route, choices: MaybeView[]): View[] =>
  choices
    .filter((choice) => !!choice)
    .map((choice, i) => ({ ...choice, to: { ...route, layer: i ? choice.key : undefined } }));
export const openView = (views: View[], { layer }: Route) =>
  views.find(({ key }) => key === layer)?.key ?? views[0]?.key ?? '';
