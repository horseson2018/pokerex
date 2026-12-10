import React from 'react';
import {Platform, Text as RNText, type TextProps} from 'react-native';

// iOS uses SF Pro through the system font; Android renders the same hierarchy in Inter.
export function Text(props: TextProps) {
  return <RNText {...props} style={[Platform.OS === 'android' && styles.android, props.style]} />;
}

const styles = {android: {fontFamily: 'Inter'}} as const;
