import type {HostComponent, ViewProps} from 'react-native';
import {codegenNativeComponent} from 'react-native';
import type {CodegenTypes} from 'react-native';
export interface NativeProps extends ViewProps {
  snapshot: string;
  target: string;
  keyboardActive: boolean;
  inputLabel?: string;
  screenLabel?: string;
  widthMode?: string;
  fontScale?: CodegenTypes.WithDefault<CodegenTypes.Double, 1>;
  initialX: CodegenTypes.Double;
  initialY: CodegenTypes.Double;
  onPosition?: CodegenTypes.DirectEventHandler<
    Readonly<{owner: string; x: CodegenTypes.Double; y: CodegenTypes.Double}>
  >;
  onViewport?: CodegenTypes.DirectEventHandler<
    Readonly<{owner: string; columns: CodegenTypes.Int32; rows: CodegenTypes.Int32}>
  >;
  onCommit?: CodegenTypes.DirectEventHandler<Readonly<{text: string}>>;
  onInputTap?: CodegenTypes.DirectEventHandler<Readonly<{owner: string}>>;
  onInputBlur?: CodegenTypes.DirectEventHandler<Readonly<{owner: string}>>;
  onImageTap?: CodegenTypes.DirectEventHandler<Readonly<{owner: string; mediaId: string}>>;
}
export default codegenNativeComponent<NativeProps>('FerryGrid') as HostComponent<NativeProps>;
