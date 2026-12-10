import React, {useEffect, useRef, useState} from 'react';
import {
  Animated,
  AppState,
  Easing,
  Image,
  Platform,
  PlatformColor,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Native from '../specs/NativeFerry';
import {t} from './i18n';
import {haptic} from './theme';

const mark = require('../ios/PaneFerryRN/Images.xcassets/BrandMark.imageset/Mark.png');
const claw = require('../assets/pokerex-logo-parts/claw.png');
const phone = require('../assets/pokerex-logo-parts/phone.png');
const size = 104;
const markScale = size / 76;
const ink = Platform.OS === 'ios' ? PlatformColor('label') : '#000000';
const background = Platform.OS === 'ios' ? PlatformColor('systemBackground') : '#FFFFFF';

// Coordinates are relative to the 76 pt mark. Each ray grows about its root.
const rays = [
  {x: 55.3, y: 16.5, width: 3.3, length: 8.4, angle: '21deg'},
  {x: 59.4, y: 18.3, width: 3.1, length: 8.3, angle: '47deg'},
  {x: 61.5, y: 21.6, width: 3, length: 5.7, angle: '84deg'},
];

type Mode = 'tap' | 'restore' | 'reduced';

export function LaunchAnimation({
  exit,
  reduced,
  restoreDetail,
  onFinish,
}: {
  exit: Animated.Value;
  reduced: boolean;
  restoreDetail: boolean;
  onFinish: () => void;
}) {
  const [mode, setMode] = useState<Mode>();
  const [laidOut, setLaidOut] = useState(false);
  const [markReady, setMarkReady] = useState(false);
  const preference = useRef({reduced, restoreDetail});
  preference.current = {reduced, restoreDetail};
  const [gesture] = useState(() => new Animated.Value(0));
  const [rayScales] = useState(() => rays.map(() => new Animated.Value(1)));

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background') onFinish();
    });
    return () => listener.remove();
  }, [onFinish]);

  useEffect(() => {
    if (!laidOut || !markReady) return;
    // The matching native cover stays on top until both layout and image loading are done.
    const frame = requestAnimationFrame(() => Native.dismissLaunchCover?.());
    const hold = setTimeout(() => {
      const current = preference.current;
      setMode(current.reduced ? 'reduced' : current.restoreDetail ? 'restore' : 'tap');
    }, 120);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(hold);
    };
  }, [laidOut, markReady]);

  useEffect(() => {
    if (!mode) return;
    const fade = Animated.timing(exit, {
      toValue: 1,
      duration: mode === 'reduced' ? 180 : 300,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    if (mode !== 'tap') {
      fade.start(({finished}) => {
        if (finished) onFinish();
      });
      return () => fade.stop();
    }

    const action = Animated.timing(gesture, {
      toValue: 480,
      duration: 480,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    const signals = rayScales.map((scale, index) =>
      Animated.sequence([
        Animated.timing(scale, {toValue: 0, duration: 120, useNativeDriver: true}),
        Animated.delay(140 + 60 * index),
        Animated.spring(scale, {
          toValue: 1,
          stiffness: 420,
          damping: 18,
          mass: 0.45,
          useNativeDriver: true,
        }),
      ]),
    );
    const reveal = Animated.sequence([Animated.delay(480), fade]);
    const impact = setTimeout(() => {
      if (!preference.current.reduced) haptic('light');
    }, 270);
    action.start();
    signals.forEach((signal) => signal.start());
    reveal.start(({finished}) => {
      if (finished) onFinish();
    });
    return () => {
      clearTimeout(impact);
      action.stop();
      signals.forEach((signal) => signal.stop());
      reveal.stop();
    };
  }, [mode, exit, gesture, onFinish, rayScales]);

  useEffect(() => {
    if (reduced && mode === 'tap') {
      exit.setValue(0);
      setMode('reduced');
    }
  }, [exit, mode, reduced]);

  const keyframe = (values: number[]) =>
    gesture.interpolate({
      inputRange: [0, 100, 200, 235, 274, 315, 360, 480],
      outputRange: values,
      extrapolate: 'clamp',
    });
  const opacity = exit.interpolate({inputRange: [0, 1], outputRange: [1, 0]});
  const moves = mode === 'tap' || mode === 'restore';
  const rising = (distance: number) =>
    exit.interpolate({inputRange: [0, 1], outputRange: [0, -distance]});

  return (
    <Pressable
      testID="launch.skip"
      accessibilityRole="button"
      accessibilityLabel={t('skipLaunchAnimation')}
      style={StyleSheet.absoluteFill}
      onLayout={() => setLaidOut(true)}
      onPress={onFinish}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {backgroundColor: background, opacity},
          moves && {transform: [{translateY: rising(44)}]},
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.markAnchor,
          {opacity},
          moves && {
            transform: [
              {translateY: rising(45)},
              {scale: exit.interpolate({inputRange: [0, 1], outputRange: [1, 0.7]})},
            ],
          },
        ]}
      >
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {opacity: mode === 'tap' ? 1 : 0},
            mode === 'tap' && {
              transformOrigin: [17 * markScale, 62 * markScale, 0],
              transform: [
                {translateX: keyframe([0, -1, -4.2, 0.5, 6.2, 2.6, 3.4, 3.4])},
                {translateY: keyframe([0, 0.4, 2.2, -0.3, -3.8, -1.5, -2, -2])},
                {
                  rotate: gesture.interpolate({
                    inputRange: [0, 200, 274, 315, 480],
                    outputRange: ['0deg', '-6deg', '5deg', '0deg', '1deg'],
                  }),
                },
                {scaleY: keyframe([1, 0.99, 0.92, 1.01, 1.03, 0.99, 1, 1])},
              ],
            },
          ]}
        >
          <Animated.Image
            source={phone}
            fadeDuration={0}
            style={[
              styles.image,
              mode === 'tap' && {
                transform: [
                  {
                    rotate: gesture.interpolate({
                      inputRange: [0, 200, 235, 274, 315, 360, 480],
                      outputRange: [
                        '0deg',
                        '-1.2deg',
                        '-1deg',
                        '1.3deg',
                        '-0.7deg',
                        '0deg',
                        '0deg',
                      ],
                    }),
                  },
                ],
              },
            ]}
          />
          <Image source={claw} fadeDuration={0} style={styles.image} />
          {rays.map((ray, index) => (
            <View
              key={ray.angle}
              style={{
                position: 'absolute',
                left: (ray.x - ray.width / 2) * markScale,
                top: (ray.y - ray.length) * markScale,
                width: ray.width * markScale,
                height: ray.length * markScale,
                transformOrigin: ['50%', '100%', 0],
                transform: [{rotate: ray.angle}],
              }}
            >
              <Animated.View
                style={{
                  flex: 1,
                  backgroundColor: ink,
                  borderRadius: (ray.width * markScale) / 2,
                  opacity: rayScales[index].interpolate({
                    inputRange: [0, 0.35, 1],
                    outputRange: [0, 1, 1],
                    extrapolate: 'clamp',
                  }),
                  transformOrigin: ['50%', '100%', 0],
                  transform: [{scaleY: rayScales[index]}],
                }}
              />
            </View>
          ))}
        </Animated.View>
        <Image
          source={mark}
          fadeDuration={0}
          onLoadEnd={() => setMarkReady(true)}
          style={[styles.image, mode === 'tap' && {opacity: 0}]}
        />
      </Animated.View>
      <Animated.Text
        accessible={false}
        pointerEvents="none"
        allowFontScaling={false}
        style={[styles.title, {opacity}, moves && {transform: [{translateY: rising(56)}]}]}
      >
        Pokerex
      </Animated.Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Match LaunchScreen.storyboard: the mark is centered 28 pt above the window midpoint.
  markAnchor: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: size,
    height: size,
    marginLeft: -size / 2,
    marginTop: -size / 2 - 28,
  },
  image: {position: 'absolute', left: 0, top: 0, width: size, height: size, tintColor: ink},
  title: {
    position: 'absolute',
    top: '50%',
    marginTop: size / 2 - 28 + 14,
    left: 0,
    right: 0,
    color: ink,
    textAlign: 'center',
    fontSize: 24,
    fontWeight: '600',
    lineHeight: 29,
  },
});
