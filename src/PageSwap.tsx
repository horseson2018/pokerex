import React, {createContext, useContext} from 'react';
import {Animated, View, type ViewProps} from 'react-native';

// While NavStack replaces a page with a sibling (swiping between panes of the
// same tab), both pages stay in place and only the regions wrapped in
// <SwapSlide> move horizontally. Everything else, such as the header and the
// input bars, swaps instantly: the incoming page is drawn on top with its own
// opaque chrome, and the outgoing page hides its chrome so nothing of it shows
// through while the content slides.
export type SwapRole = 'incoming' | 'outgoing';
export type PageSwap = {
  role: SwapRole;
  offset: number | Animated.AnimatedInterpolation<number>;
};

const Context = createContext<PageSwap | null>(null);

export const PageSwapProvider = Context.Provider;

export function usePageSwap() {
  return useContext(Context);
}

/** Moves with the page swap. Give it an opaque background. */
export function SwapSlide({style, ...rest}: ViewProps) {
  // Always the same host component so children are never remounted when a
  // swap starts or ends.
  const offset = usePageSwap()?.offset ?? 0;
  return <Animated.View {...rest} style={[style, {transform: [{translateX: offset}]}]} />;
}

/** Stays put during a page swap and is hidden on the outgoing page. */
export function SwapChrome({style, pointerEvents, ...rest}: ViewProps) {
  const outgoing = usePageSwap()?.role === 'outgoing';
  return (
    <View
      {...rest}
      pointerEvents={outgoing ? 'none' : pointerEvents}
      style={[style, outgoing && {opacity: 0}]}
    />
  );
}
