import {TurboModuleRegistry, type TurboModule} from 'react-native';

export interface Spec extends TurboModule {
  // Each response is a bounded JSON document. Certificate keys never cross this interface.
  open(address: string, pin: string, slot: string): Promise<string>;
  close(handle: string): void;
  pair(handle: string, token: string): Promise<string>;
  pairStatus(handle: string, transaction: string): Promise<string>;
  rpc(handle: string, request: string): Promise<string>;
  removeIdentity(slot: string): void;
  nearby(enabled: boolean): Promise<string>;
  scan(cancelTitle: string): Promise<string>;
  pickImages(maxCount: number): Promise<string>;
  pickFiles(maxCount: number): Promise<string>;
  systemState(): Promise<string>;
  enablePush(): Promise<boolean>;
  dismissLaunchCover(): void;
  transition(ticket: string, phase: string, reduced: boolean): void;
  haptic(style: string): void;
  load(): Promise<string>;
  store(key: string, value: string | null, durable: boolean): Promise<boolean>;
  flush(): Promise<boolean>;
  markdown(text: string): Promise<string>;
  cacheMedia(id: string, mime: string, base64: string): Promise<string>;
  shareMedia(filePath: string): Promise<boolean>;
  saveToPhotos(filePath: string): Promise<boolean>;
  // Device-owner authentication for App Lock. Both resolve to a status word, never a message:
  // biometry → faceID | touchID | opticID | passcode | none
  // authenticate → success | cancel | fallback | lockout | unavailable | failed
  biometry(): Promise<string>;
  authenticate(reason: string): Promise<string>;
  copy(text: string): void;
  uuid(): string;
}
export default TurboModuleRegistry.getEnforcing<Spec>('NativeFerry');
