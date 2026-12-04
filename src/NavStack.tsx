import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  PanResponder,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {haptic, useTheme} from './theme';
import {PageSwapProvider, type PageSwap} from './PageSwap';

type NavStackProps<T> = {
  stack: T[];
  renderItem: (item: T, index: number, isTop: boolean) => React.ReactNode;
  onPop: () => void;
  keyExtractor: (item: T, index: number) => string;
  replaceFrom?: (item: T) => SlideFrom | undefined;
};

export const BACK_SWIPE_EDGE = 28;
export type SlideFrom = 'left' | 'right';

type Replacement<T> = {outgoing: T; incomingKey: string; side: SlideFrom};

function slide(position: Animated.Value, toValue: number, done: () => void) {
  Animated.spring(position, {
    toValue,
    stiffness: 310,
    damping: 34,
    mass: 1,
    overshootClamping: true,
    useNativeDriver: true,
  }).start(({finished}) => {
    if (finished) done();
  });
}

let cachedReduceMotion: boolean | undefined;

export function useReduceMotion() {
  const [reduced, setReduced] = useState(() => cachedReduceMotion ?? true);
  useEffect(() => {
    let acceptInitial = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      acceptInitial = false;
      cachedReduceMotion = value;
      setReduced(value);
    });
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (typeof value === 'boolean') {
          cachedReduceMotion = value;
          if (acceptInitial) setReduced(value);
        }
      })
      .catch(() => {});
    return () => {
      acceptInitial = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

function Layer({
  index,
  width,
  position,
  active,
  interactive,
  transparent = false,
  children,
}: {
  index: number;
  width: number;
  position: Animated.Value;
  active: boolean;
  interactive: boolean;
  transparent?: boolean;
  children: React.ReactNode;
}) {
  const {palette} = useTheme();
  const motion = useMemo(
    () => ({
      translateX: position.interpolate({
        inputRange: [index - 1, index, index + 1],
        outputRange: [width, 0, -0.28 * width],
        extrapolate: 'clamp',
      }),
      opacity: position.interpolate({
        inputRange: [index, index + 1],
        outputRange: [0, 0.1],
        extrapolate: 'clamp',
      }),
    }),
    [index, width, position],
  );
  return (
    <Animated.View
      pointerEvents={interactive ? 'auto' : 'none'}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: transparent ? 'transparent' : palette.bg,
          transform: [{translateX: motion.translateX}],
        },
      ]}
    >
      {children}
      <Animated.View
        accessible={false}
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, {backgroundColor: '#000000', opacity: motion.opacity}]}
      />
    </Animated.View>
  );
}

export function NavStack<T>({
  stack,
  renderItem,
  onPop,
  keyExtractor,
  replaceFrom,
}: NavStackProps<T>) {
  const index = stack.length - 1;
  const top = stack[index];
  const topKey = index >= 0 ? keyExtractor(top, index) : null;
  const side = index >= 0 ? replaceFrom?.(top) : undefined;
  const [position] = useState(() => new Animated.Value(index));
  const [replaceProgress] = useState(() => new Animated.Value(0));
  const [replacing, setReplacing] = useState<Replacement<T> | null>(null);
  const [retained, setRetained] = useState(stack);
  const window = useWindowDimensions();
  const [layoutWidth, setLayoutWidth] = useState(0);
  const width = layoutWidth || window.width;
  const reduced = useReduceMotion();
  const latestStack = useRef(stack);
  const popCallback = useRef(onPop);
  const previous = useRef({index, topKey, top});
  const moving = useRef(false);
  const dragging = useRef(false);
  const completedSwipe = useRef<string | null>(null);
  const startX = useRef(0);

  // A programmatic pop removes its route immediately. Keep that screen mounted
  // until the same animated position has revealed the destination underneath.
  const leaving =
    index >= 0 && retained.length > stack.length && keyExtractor(retained[index], index) === topKey;
  const pages = leaving && !reduced ? retained : stack;
  const prior = previous.current;
  const pendingReplacement =
    !reduced && side && topKey && prior.topKey && prior.topKey !== topKey && prior.index === index
      ? {outgoing: prior.top, incomingKey: topKey, side}
      : null;
  const replacement = !reduced
    ? pendingReplacement ?? (replacing?.incomingKey === topKey ? replacing : null)
    : null;
  const displacement = (replacement?.side === 'left' ? -1 : 1) * width;
  const incomingOffset = useMemo(
    () => replaceProgress.interpolate({inputRange: [0, 1], outputRange: [displacement, 0]}),
    [displacement, replaceProgress],
  );
  const outgoingOffset = useMemo(
    () => replaceProgress.interpolate({inputRange: [0, 1], outputRange: [0, -displacement]}),
    [displacement, replaceProgress],
  );
  useLayoutEffect(() => {
    popCallback.current = onPop;
    latestStack.current = stack;
    setRetained((held) => (stack.length >= held.length ? stack : held));
  }, [onPop, stack]);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = {index, topKey, top};
    const alreadyPopped =
      completedSwipe.current !== null &&
      completedSwipe.current === from.topKey &&
      index === from.index - 1;
    completedSwipe.current = null;
    dragging.current = false;
    position.stopAnimation();
    replaceProgress.stopAnimation();
    if (
      !reduced &&
      side &&
      topKey &&
      from.topKey &&
      from.topKey !== topKey &&
      from.index === index
    ) {
      moving.current = true;
      position.setValue(index);
      replaceProgress.setValue(0);
      setReplacing({outgoing: from.top, incomingKey: topKey, side});
      const animation = Animated.timing(replaceProgress, {
        toValue: 1,
        duration: 285,
        easing: Easing.bezier(0.25, 0.7, 0.25, 1),
        useNativeDriver: true,
      });
      animation.start(({finished}) => {
        if (finished) {
          moving.current = false;
          setReplacing(null);
        }
      });
      return () => animation.stop();
    }
    setReplacing(null);
    if (
      reduced ||
      index < 0 ||
      from.index === index ||
      from.index < 0 ||
      from.topKey === topKey ||
      alreadyPopped
    ) {
      moving.current = false;
      position.setValue(index);
      setRetained(latestStack.current);
    } else {
      moving.current = true;
      slide(position, index, () => {
        moving.current = false;
        setRetained(latestStack.current);
      });
    }
    return () => position.stopAnimation();
  }, [index, topKey, top, side, reduced, position, replaceProgress]);

  const responder = useMemo(() => {
    function finish(pop: boolean) {
      if (!dragging.current) return;
      dragging.current = false;
      moving.current = true;
      const settle = () => {
        moving.current = false;
        if (pop) {
          completedSwipe.current = topKey;
          haptic('light');
          popCallback.current();
        }
      };
      if (reduced) settle();
      else slide(position, pop ? index - 1 : index, settle);
    }
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: (event) => {
        startX.current = event.nativeEvent.touches.length === 1 ? event.nativeEvent.pageX : -1;
        return false;
      },
      onMoveShouldSetPanResponderCapture: (_, gesture) =>
        index > 0 &&
        !moving.current &&
        gesture.numberActiveTouches === 1 &&
        startX.current >= 0 &&
        startX.current <= BACK_SWIPE_EDGE &&
        gesture.dx > 6 &&
        gesture.dx > 1.5 * Math.abs(gesture.dy),
      onPanResponderGrant: () => {
        dragging.current = true;
      },
      onPanResponderMove: (event) => {
        if (!dragging.current || reduced) return;
        const fraction = (event.nativeEvent.pageX - startX.current) / width;
        position.setValue(index - Math.max(0, Math.min(1, fraction)));
      },
      onPanResponderRelease: (event, gesture) => {
        const dx = event.nativeEvent.pageX - startX.current;
        finish(dx > width * 0.32 || gesture.vx > 0.45);
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderTerminate: () => finish(false),
    });
  }, [index, topKey, position, reduced, width]);

  return (
    <View
      style={styles.stack}
      {...responder.panHandlers}
      onLayout={(event) => setLayoutWidth(event.nativeEvent.layout.width)}
    >
      {pages.flatMap((item, i) => {
        const key = keyExtractor(item, i);
        const active = i === index && key === topKey;
        const incoming = active && replacement;
        // A sibling replacement keeps both pages in place: only the regions a
        // page marks with <SwapSlide> move, the rest swaps instantly.
        const incomingSwap: PageSwap | null = incoming
          ? {role: 'incoming', offset: pendingReplacement ? displacement : incomingOffset}
          : null;
        const current = (
          <Layer
            key={key}
            index={i}
            width={width}
            position={position}
            active={active}
            interactive={active && !incoming && i === pages.length - 1}
            transparent={!!incoming}
          >
            <PageSwapProvider value={incomingSwap}>
              <React.Activity mode={i >= index - 1 ? 'visible' : 'hidden'}>
                {renderItem(item, i, active)}
              </React.Activity>
            </PageSwapProvider>
          </Layer>
        );
        if (!incoming) return current;
        const outgoingSwap: PageSwap = {
          role: 'outgoing',
          offset: pendingReplacement ? 0 : outgoingOffset,
        };
        return [
          <Layer
            key={keyExtractor(incoming.outgoing, i)}
            index={i}
            width={width}
            position={position}
            active={false}
            interactive={false}
          >
            <PageSwapProvider value={outgoingSwap}>
              <React.Activity mode="visible">
                {renderItem(incoming.outgoing, i, false)}
              </React.Activity>
            </PageSwapProvider>
          </Layer>,
          current,
        ];
      })}
    </View>
  );
}

const styles = StyleSheet.create({stack: {flex: 1, overflow: 'hidden'}});
