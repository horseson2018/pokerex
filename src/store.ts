import {reconcileMessages, type Echo, type LocalMessage} from './outbox';
import {useSyncExternalStore} from 'react';
import {NativeModules, TurboModuleRegistry} from 'react-native';
import {
  configureSystemLanguage,
  localizeError,
  localizeMessage,
  syncLanguage,
  t as translateText,
  type LanguagePreference,
  type SystemLanguageSettings,
} from './i18n';
import {appendDiagnostic, beginStartup, readyStartup} from './triage';
import {normalizeSnippets, type Snippet} from './snippets';
import {normalizeLockSetting, type LockSetting} from './lockPolicy';
import Native from '../specs/NativeFerry';
import {
  emptyCatalog,
  key,
  targetOf,
  type Catalog,
  type Connection,
  type ViewportRequest,
  type Device,
  type DiagEntry,
  type RoutePreference,
  type PaneSyncResult,
  type Detail,
  type ScreenFrame,
  type Location,
  type Pane,
  type PickedImage,
  type PendingImage,
  type Turn,
  type PickedFile,
  type Receipt,
  type Target,
  type UploadedImage,
  type TriageMeta,
} from './types';

type Draft = {text: string; revision: string};
type Pending = {
  target?: Target;
  request?: string;
  event?: string;
  session?: string;
  project?: string;
  name?: string;
  mac: string;
  op: string;
  outbox?: string;
  inlineError?: boolean;
  kind: string;
  scope?: string;
  revision?: string;
  text?: string;
};
type Fields = Record<string, unknown>;
const parse = <T>(s: string): T => JSON.parse(s) as T;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const wait = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
const languageKey = 'language.preference';
const snippetsKey = 'snippets';
const lockKey = 'appLock';
configureSystemLanguage(() => {
  const manager = TurboModuleRegistry.get('SettingsManager') as {
    getConstants?: () => {settings?: SystemLanguageSettings};
  } | null;
  return manager?.getConstants?.()?.settings ?? NativeModules.SettingsManager?.settings;
});
class PhoneStore {
  private records = new Map<string, unknown>();
  private listeners = new Set<() => void>();
  private revision = 0;
  private routes: Record<string, string> = {};
  private connecting = new Set<string>();
  private lastProbe = new Map<string, number>();
  private inFlight = new Set<string>();
  private keyQueues = new Map<string, Promise<unknown>>();
  private generation = 0;
  private starting = false;
  private legacy = new WeakSet<Connection>();
  private routeRevision = new Map<string, number>();
  safeMode = false;
  get languagePreference(): LanguagePreference {
    const value = this.get<unknown>(languageKey, 'system');
    return value === 'en' || value === 'zh' ? value : 'system';
  }
  setLanguagePreference(preference: LanguagePreference) {
    return this.set(languageKey, preference, true);
  }
  get snippets(): Snippet[] {
    const raw = this.get<unknown>(snippetsKey, undefined);
    // Normalising on every read is cheap (≤ 50 rows) and shields the UI from old or corrupt rows.
    if (raw !== this.snippetSource) {
      this.snippetSource = raw;
      this.snippetCache = normalizeSnippets(raw);
    }
    return this.snippetCache;
  }
  private snippetSource: unknown = undefined;
  private snippetCache: Snippet[] = [];
  saveSnippets(list: Snippet[]) {
    if (list === this.snippets) return Promise.resolve();
    return this.set(snippetsKey, list.length ? list : undefined, true);
  }
  get lockSetting(): LockSetting {
    return normalizeLockSetting(this.get<unknown>(lockKey, undefined));
  }
  setLockSetting(setting: LockSetting) {
    return this.set(lockKey, normalizeLockSetting(setting), true);
  }
  /**
   * Whether the user has authenticated since the app last required it. Deliberately kept in
   * memory only: a relaunch always starts locked when App Lock is on.
   */
  sessionUnlocked = false;
  get locked() {
    return this.initialized && this.lockSetting.enabled && !this.sessionUnlocked;
  }
  markUnlocked() {
    if (this.sessionUnlocked) return;
    this.sessionUnlocked = true;
    this.changed();
  }
  requireUnlock() {
    if (!this.sessionUnlocked) return;
    this.sessionUnlocked = false;
    this.changed();
  }
  zoomKey(mac: string, t: Pick<Target, 'session' | 'block'>) {
    return key(mac, 'zoom', t.session, t.block);
  }
  zoomed(mac: string, t: Pick<Target, 'session' | 'block'>) {
    return this.get<boolean>(this.zoomKey(mac, t), false) === true;
  }
  /** Maximizes or restores the pane inside its Rex tab on the Mac. */
  async zoomPane(mac: string, t: Target, on: boolean, c?: Connection) {
    const result = await this.rpc<{ok: boolean; on: boolean}>(mac, 'rexZoomPane', {...t, on}, c);
    await this.set(this.zoomKey(mac, t), result?.on === true ? true : undefined);
    return result?.on === true;
  }
  /** Brings the Mac Rex window to this pane's session. */
  focusOnMac(mac: string, t: Target, c?: Connection) {
    return this.rpc<{ok: boolean}>(mac, 'rexFocusMac', {...t}, c);
  }
  statusText(mac: string) {
    return localizeMessage(this.status.get(mac) || '');
  }
  get diagnostics() {
    return this.get<DiagEntry[]>('diagnostics', []);
  }
  private log(mac: string, code: Parameters<typeof appendDiagnostic>[2]) {
    // Stable even when the catalog is reordered. Never log a name, URL or device identifier.
    let deviceNumber = 0;
    for (const char of mac) deviceNumber = (31 * deviceNumber + char.charCodeAt(0)) % 1000003;
    this.set('diagnostics', appendDiagnostic(this.diagnostics, deviceNumber, code)).catch((e) =>
      this.report(e),
    );
  }
  routePreference(mac: string) {
    return this.get<RoutePreference>(key(mac, 'routePreference'), 'automatic');
  }
  async setRoutePreference(mac: string, value: RoutePreference) {
    if (this.routePreference(mac) === value) return;
    this.routeRevision.set(mac, (this.routeRevision.get(mac) ?? 0) + 1);
    this.log(mac, 'switching');
    const write = this.set(key(mac, 'routePreference'), value, true);
    this.disconnect(mac);
    await write;
    await this.refresh(mac);
  }
  lanHost(mac: string) {
    const device = this.device(mac);
    for (const url of [device?.url, this.routes[mac]]) {
      if (!url || url === device?.remote) continue;
      const host = /^https?:\/\/([\w.-]+)(?::\d+)?(?:\/|$)/i.exec(url)?.[1]?.replace(/\.$/, '');
      if (
        host &&
        (/\.local$/i.test(host) ||
          /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host))
      )
        return host;
    }
    return '';
  }
  markReady() {
    return this.set('startup.unfinished', readyStartup(), true);
  }
  push = false;
  private token = '';
  private registered = new Map<string, string>();
  get hasPushToken() {
    return !!this.token;
  }
  async system() {
    const state = parse<{push: boolean; token: string; event: string; url: string}>(
      await Native.systemState(),
    );
    if (this.push !== state.push || this.token !== state.token) {
      this.push = state.push;
      this.token = state.token;
      this.changed();
    }
    return state;
  }
  active = true;
  initialized = false;
  alert = '';
  connections = new Map<string, Connection>();
  mediaUris = new Map<string, string>();
  mediaErrors = new Map<string, string>();
  mediaPending = new Map<string, Promise<string | undefined>>();
  status = new Map<string, string>();
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  version = () => this.revision;
  changed() {
    this.revision++;
    this.listeners.forEach((f) => f());
  }
  report(error: unknown) {
    this.alert = message(error);
    this.changed();
  }
  get<T>(k: string, fallback: T) {
    return (this.records.get(k) as T | undefined) ?? fallback;
  }
  async set(k: string, value: unknown, durable = false) {
    if (value === undefined) this.records.delete(k);
    else this.records.set(k, value);
    if (k === languageKey) syncLanguage(this.languagePreference);
    const written = Native.store(k, value === undefined ? null : JSON.stringify(value), durable);
    this.changed();
    await written;
  }
  saveReading(mac: string, k: string, value: unknown) {
    if (!this.device(mac)) return;
    this.records.set(k, value);
    Native.store(k, JSON.stringify(value), false).catch((e) => this.report(e));
  }
  outbox(k: string) {
    return this.get<LocalMessage[]>(k, []);
  }
  saveOutbox(k: string, rows: LocalMessage[]) {
    return this.set(k, rows.length ? rows : undefined, true);
  }
  changeMessage(k: string, op: string, update: (m: LocalMessage) => LocalMessage) {
    const rows = this.outbox(k);
    if (rows.some((m) => m.op === op))
      return this.saveOutbox(
        k,
        rows.map((m) => (m.op === op ? update(m) : m)),
      );
  }
  reconcile(mac: string, k: string, turns: Turn[]) {
    const rows = this.outbox(k);
    let echo: Echo | undefined;
    const left = reconcileMessages(rows, turns, (match) => {
      echo = match;
    });
    if (left === rows) return;
    this.saveOutbox(k, left).catch((e) => this.report(e));
    for (const row of rows)
      if (!left.some((m) => m.id === row.id))
        for (const id of row.images)
          this.set(key(mac, 'photo', id), undefined).catch((e) => this.report(e));
    return echo;
  }
  photo(mac: string, id: string) {
    return this.get<PendingImage | undefined>(key(mac, 'photo', id), undefined);
  }
  async initialize() {
    if (this.starting || this.initialized) return;
    this.starting = true;
    try {
      const doc = parse<Record<string, string>>(await Native.load());
      for (const [k, v] of Object.entries(doc)) this.records.set(k, parse(v));
      syncLanguage(this.languagePreference);
      for (const [k, val] of [...this.records]) {
        if (!k.startsWith('[')) continue;
        const [mac, part] = JSON.parse(k);
        if (part !== 'outbox') continue;
        const rows = val as LocalMessage[];
        if (rows.some((m) => m.status === 'sending')) {
          await this.saveOutbox(
            k,
            rows.map((m) =>
              m.status !== 'sending'
                ? m
                : this.get(key(mac, 'pending', m.op), undefined)
                ? {...m, status: 'confirming'}
                : {...m, status: 'failed', error: translateText('sendInterrupted')},
            ),
          );
        }
      }
      const startup = beginStartup(this.get('startup.unfinished', 0));
      this.safeMode = startup.safeMode;
      await this.set('startup.unfinished', startup.unfinished, true);
      this.initialized = true;
      this.changed();
      await this.refreshAll();
    } finally {
      this.starting = false;
    }
  }
  devices() {
    return this.get<Device[]>('devices', []);
  }
  device(mac: string) {
    return this.devices().find((d) => d.id === mac);
  }
  catalog(mac: string) {
    return this.get(key(mac, 'catalog'), emptyCatalog);
  }
  session(mac: string, s: string) {
    return this.catalog(mac).sessions.find((x) => x.id === s);
  }
  pane(loc: Location) {
    return this.session(loc.mac, loc.session)?.blocks.find((b) => b.id === loc.block);
  }
  markRead(mac: string, session: string, p: Pick<Pane, 'id'>, at: number) {
    const k = key(mac, 'lastReadAt', session, p.id);
    if (at > this.get(k, 0)) this.set(k, at).catch((e) => this.report(e));
  }
  unread(mac: string, session: string, p: Pane) {
    return (
      (p.updatedAt ?? 0) > this.get(key(mac, 'lastReadAt', session, p.id), 0) &&
      !this.get<TriageMeta>(key(mac, 'triage', session), {}).muted &&
      !this.get<TriageMeta>(key(mac, 'triage', session, p.id, p.stamp), {}).muted
    );
  }
  matches(mac: string, t: Target, c: Connection) {
    const p = this.session(mac, t.session)?.blocks.find((b) => b.id === t.block);
    return (
      this.active &&
      c.ready &&
      this.connections.get(mac) === c &&
      p?.stamp === t.stamp &&
      p?.thread === t.thread &&
      p?.run === t.run
    );
  }
  draft(k: string) {
    return this.get<Draft>(k, {text: '', revision: ''});
  }
  draftKey(mac: string, t: Target) {
    return key(mac, 'draft', t.session, t.block, t.run, t.thread || t.stamp);
  }
  edit(k: string, text: string) {
    if (this.draft(k).text !== text)
      this.set(k, {text, revision: Native.uuid()}).catch((e) => this.report(e));
  }
  async record(d: Device) {
    await this.set('devices', [...this.devices().filter((x) => x.id !== d.id), d], true);
  }
  disconnect(mac: string, status = translateText('reconnectingPaused')) {
    const c = this.connections.get(mac);
    if (c) {
      c.ready = false;
      if (c.viewportSeq) {
        this.raw(c.handle, {
          kind: 'terminalViewport',
          lease: c.lease,
          seq: ++c.viewportSeq,
          size: null,
        })
          .catch(() => {})
          .finally(() => Native.close(c.handle));
      } else Native.close(c.handle);
      this.log(mac, 'offline');
    }
    this.connections.delete(mac);
    this.status.set(mac, status);
    this.changed();
  }
  async remove(mac: string) {
    const d = this.device(mac);
    if (!d) return;
    this.disconnect(mac);
    await this.set(
      'devices',
      this.devices().filter((x) => x.id !== mac),
      true,
    );
    for (const k of [...this.records.keys()])
      if (k.startsWith('[') && JSON.parse(k)[0] === mac) await this.set(k, undefined);
    if (this.get<Location | undefined>('startup.last', undefined)?.mac === mac)
      await this.set('startup.last', undefined);
    await Native.flush();
    Native.removeIdentity(d.slot);
  }
  async foreground(active: boolean) {
    if (this.active === active) return;
    this.active = active;
    if (active) syncLanguage(this.languagePreference);
    this.generation++;
    if (!active) {
      for (const mac of [...this.connections.keys()]) this.disconnect(mac);
      await Native.flush();
    } else if (this.initialized) await this.refreshAll();
  }
  async nearby(enabled = true) {
    const found = parse<{
      hosts: Record<string, string>;
      routes: Record<string, string>;
      error: string;
    }>(await Native.nearby(enabled));
    this.routes = found.routes;
    return found;
  }
  async pair(
    address: string,
    token: string,
    pin: string,
    expectedMac: string,
    onCode: (code: string) => void,
    isCurrent: () => boolean,
  ) {
    const slot = Native.uuid();
    let handle = '',
      saved = false;
    try {
      handle = await Native.open(address, pin, slot);
      const proof = parse<{mac: string; pin: string; code: string; handle: string}>(
        await Native.pair(handle, token),
      );
      if (expectedMac && proof.mac !== expectedMac)
        throw Error(translateText('macIdentityMismatch'));
      if (!isCurrent()) throw Error(translateText('pairingCancelled'));
      const known = this.device(proof.mac);
      if (known?.pin === proof.pin) return known;
      onCode(proof.code);
      for (let i = 0; i < 150 && isCurrent(); i++) {
        const s = parse<{status: string; remote?: string}>(
          await Native.pairStatus(handle, proof.handle),
        );
        if (!isCurrent()) throw Error(translateText('pairingCancelled'));
        if (s.status === 'approved') {
          const d = {
            id: proof.mac,
            name: 'Mac',
            url: address,
            remote: s.remote || '',
            pin: proof.pin,
            slot,
          };
          await this.record(d);
          saved = true;
          await this.refresh(d.id);
          return d;
        }
        if (s.status !== 'pending')
          throw Error(
            s.status === 'denied'
              ? translateText('pairingDenied')
              : translateText('pairingExpired'),
          );
        await wait(650);
      }
      throw Error(
        isCurrent() ? translateText('pairingExpired') : translateText('pairingCancelled'),
      );
    } finally {
      if (handle) Native.close(handle);
      if (!saved) Native.removeIdentity(slot);
    }
  }
  private raw<T>(handle: string, args: Fields) {
    return Native.rpc(handle, JSON.stringify(args)).then((s) => parse<T>(s));
  }
  async rpc<T>(mac: string, kind: string, args: Fields = {}, expect?: Connection): Promise<T> {
    const c = this.connections.get(mac);
    if (!this.active || !c?.ready || (expect && c !== expect))
      throw Error(translateText('reconnectingPaused'));
    try {
      const data = await this.raw<T>(c.handle, {...args, kind, lease: c.lease});
      if (this.connections.get(mac) !== c) throw Error(translateText('reconnectingPaused'));
      return data;
    } catch (e) {
      if (
        this.connections.get(mac) === c &&
        /NETWORK|连接代数|未配对|已撤销|设备未经/.test(message(e))
      )
        this.disconnect(mac);
      throw e;
    }
  }
  async paneSync(
    mac: string,
    args: Target & {
      chatVersion?: string;
      screenHash?: string;
      waitMs?: number;
      event?: string;
      viewport?: ViewportRequest;
    },
    c: Connection,
  ): Promise<PaneSyncResult> {
    if (!this.legacy.has(c)) {
      try {
        return await this.rpc<PaneSyncResult>(mac, 'paneSync', {...args}, c);
      } catch (error) {
        // Old hosts reject an event-scoped unknown RPC before dispatching its kind.
        if (
          /未知操作|未知请求|unknown (?:operation|method|kind)|unsupported (?:operation|method|kind)/i.test(
            message(error),
          )
        ) {
          this.legacy.add(c);
          this.log(mac, 'legacy');
        } else if (!(args.event && message(error).includes('此操作不属于原提醒'))) throw error;
      }
    }
    const {session, block, run, thread, stamp, event} = args;
    const target = {session, block, run, thread, stamp};
    const pane = this.pane({mac, session, block});
    const readChat = pane?.mode !== 'terminal' && (!pane?.manual || !!thread);
    const [chat, screen] = await Promise.allSettled([
      readChat ? this.rpc<Detail>(mac, 'detail', target, c) : undefined,
      this.rpc<ScreenFrame>(mac, 'screen', {...target, event}, c),
    ]);
    if (screen.status === 'rejected' && (chat.status === 'rejected' || !readChat))
      throw screen.reason;
    return {
      ...target,
      legacy: true,
      ...(chat.status === 'fulfilled' ? {chat: chat.value} : {chatError: message(chat.reason)}),
      ...(screen.status === 'fulfilled'
        ? {screen: screen.value}
        : {screenError: message(screen.reason)}),
    };
  }
  autoAssociate(mac: string, target: Target, c: Connection) {
    return this.rpc<{matched: boolean; thread?: string}>(mac, 'autoAssociate', {...target}, c);
  }
  async pickImages(maxCount = 4): Promise<PickedImage[]> {
    const limit = Math.min(4, Math.trunc(maxCount));
    if (!(limit > 0)) return [];
    const raw = await Native.pickImages(limit);
    let images: unknown;
    try {
      images = JSON.parse(raw);
    } catch {
      throw Error(translateText('cannotReadImage'));
    }
    if (
      !Array.isArray(images) ||
      !images.every(
        (image): image is PickedImage =>
          image != null &&
          typeof image.name === 'string' &&
          (image.mime === 'image/jpeg' || image.mime === 'image/png') &&
          typeof image.base64 === 'string' &&
          image.base64.length > 0 &&
          [image.width, image.height, image.size].every((n) => Number.isSafeInteger(n) && n > 0),
      )
    )
      throw Error(translateText('cannotReadImage'));
    return images.slice(0, limit);
  }
  mediaKey(mac: string, mediaId: string, variant: 'thumb' | 'full' = 'thumb') {
    return `${mac}:${mediaId}:${variant}`;
  }
  mediaUri(mac: string, mediaId: string, variant: 'thumb' | 'full' = 'thumb') {
    return this.mediaUris.get(this.mediaKey(mac, mediaId, variant));
  }
  mediaError(mac: string, mediaId: string, variant: 'thumb' | 'full' = 'thumb') {
    return this.mediaErrors.get(this.mediaKey(mac, mediaId, variant));
  }
  loadMedia(mac: string, mediaId: string, variant: 'thumb' | 'full' = 'thumb') {
    const cacheKey = this.mediaKey(mac, mediaId, variant);
    const existing = this.mediaUris.get(cacheKey);
    if (existing) return Promise.resolve(existing);
    const inflight = this.mediaPending.get(cacheKey);
    if (inflight) return inflight;
    if (!mac || !mediaId || mediaId.startsWith('pending_')) return Promise.resolve(undefined);
    const task = (async () => {
      try {
        this.mediaErrors.delete(cacheKey);
        const res = await this.rpc<{
          id: string;
          name: string;
          mime: string;
          width?: number;
          height?: number;
          data: string;
        }>(mac, 'readMedia', {mediaId, variant});
        let uri: string;
        if (typeof Native.cacheMedia === 'function') {
          try {
            uri = await Native.cacheMedia(`${mac}_${mediaId}_${variant}`, res.mime, res.data);
          } catch {
            uri = `data:${res.mime};base64,${res.data}`;
          }
        } else {
          uri = `data:${res.mime};base64,${res.data}`;
        }
        if (this.mediaUris.size >= 160) {
          const oldest = this.mediaUris.keys().next().value as string | undefined;
          if (oldest) this.mediaUris.delete(oldest);
        }
        this.mediaUris.set(cacheKey, uri);
        this.changed();
        return uri;
      } catch (e) {
        this.mediaErrors.set(cacheKey, e instanceof Error ? e.message : String(e));
        this.changed();
        return undefined;
      } finally {
        this.mediaPending.delete(cacheKey);
      }
    })();
    this.mediaPending.set(cacheKey, task);
    return task;
  }
  uploadImage(
    mac: string,
    target: Target,
    image: PickedImage,
    c?: Connection,
    valid?: () => boolean,
    inlineError = false,
  ) {
    return this.operation<UploadedImage>(
      mac,
      'uploadImage',
      {...target, name: image.name, mime: image.mime, data: image.base64},
      {target, connection: c, valid, inlineError},
    );
  }
  async pickFiles(maxCount: number): Promise<PickedFile[]> {
    const files: PickedFile[] = JSON.parse(await Native.pickFiles(maxCount));
    if (
      !Array.isArray(files) ||
      files.length > maxCount ||
      !files.every(
        (file) =>
          file &&
          typeof file.name === 'string' &&
          file.mime === 'application/octet-stream' &&
          typeof file.base64 === 'string' &&
          Number.isSafeInteger(file.size) &&
          file.size >= 0 &&
          file.size <= 4 * 1024 * 1024 &&
          file.base64.length === Math.ceil(file.size / 3) * 4,
      )
    )
      throw Error(translateText('cannotReadFile'));
    return files;
  }
  uploadTerminalAttachment(
    mac: string,
    target: Target,
    file: PickedFile | PickedImage,
    c: Connection,
    valid: () => boolean,
  ) {
    return this.operation<UploadedImage>(
      mac,
      'uploadFile',
      {...target, name: file.name, mime: file.mime, data: file.base64},
      {target, connection: c, valid},
    );
  }
  ptySend(
    mac: string,
    target: Target,
    text: string,
    opts: {
      connection: Connection;
      op?: string;
      outbox?: string;
      scope?: string;
      frameID: string;
      mode?: 'send' | 'steer';
      images?: string[];
      valid?: () => boolean;
    },
  ) {
    return this.operation(
      mac,
      'ptySend',
      {
        ...target,
        text,
        frameID: opts.frameID,
        mode: opts.mode ?? 'send',
        ...(opts.images?.length ? {images: opts.images} : {}),
      },
      {...opts, target},
    );
  }
  ptyInterrupt(
    mac: string,
    target: Target,
    c: Connection,
    frameID?: string,
    valid?: () => boolean,
  ) {
    return this.operation(
      mac,
      'ptyInterrupt',
      {...target, frameID},
      {target, connection: c, valid},
    );
  }
  ptyAnswer(mac: string, target: Target, args: Fields, c: Connection, valid?: () => boolean) {
    return this.operation(mac, 'ptyAnswer', {...target, ...args}, {target, connection: c, valid});
  }
  dockRpc<T>(
    mac: string,
    kind:
      | 'dockStatus'
      | 'dockDiff'
      | 'dockGitAction'
      | 'dockFiles'
      | 'dockFileRead'
      | 'dockPrStatus',
    args: Target & Fields,
  ) {
    return kind === 'dockGitAction'
      ? this.operation<T>(mac, kind, args, {target: args})
      : this.rpc<T>(mac, kind, args);
  }
  slashCommands(mac: string, args: Target & Fields) {
    return this.rpc<{commands: {name: string; description?: string}[]}>(
      mac,
      'rexSlashCommands',
      args,
    );
  }
  async refreshAll() {
    if (!this.active) return;
    if (this.devices().some((d) => this.routePreference(d.id) !== 'relayOnly'))
      await this.nearby().catch(() => {});
    await Promise.all(this.devices().map((d) => this.refresh(d.id)));
  }
  async refresh(mac: string) {
    const d = this.device(mac),
      generation = this.generation,
      routeRevision = this.routeRevision.get(mac),
      preference = this.routePreference(mac);
    if (!d || !this.active || this.connecting.has(mac)) return;
    this.connecting.add(mac);
    const current = () =>
      this.active &&
      this.generation === generation &&
      this.routeRevision.get(mac) === routeRevision &&
      this.device(mac)?.slot === d.slot;
    let c = this.connections.get(mac);
    try {
      const probe =
        preference === 'automatic' &&
        !!c?.remote &&
        Date.now() - (this.lastProbe.get(mac) ?? 0) > 12000;
      if (!c || probe) {
        this.lastProbe.set(mac, Date.now());
        const direct = [this.routes[mac], d.url].filter((addr) => addr && addr !== d.remote);
        const addresses = [
          ...new Set([
            ...(preference === 'relayOnly' ? [] : direct),
            ...(preference === 'directOnly' || probe || !d.remote ? [] : [d.remote]),
          ]),
        ];
        if (!c && this.status.has(mac)) this.log(mac, 'reconnect');
        let failure = translateText('macUnavailable');
        for (const addr of addresses) {
          let handle = '';
          try {
            handle = await Native.open(addr, d.pin, d.slot);
            if (!current()) break;
            // open verifies the pinned endpoint before retiring a working relay lease.
            if (c) {
              this.log(mac, 'switching');
              this.disconnect(mac);
              c = undefined;
            }
            const r = await this.raw<{
              mac: string;
              name: string;
              remote: string;
              lease: string;
              terminalViewport?: boolean;
            }>(handle, {kind: 'connect'});
            if (r.mac !== mac || !r.lease) throw Error(translateText('deviceIdentityChanged'));
            if (!current()) break;
            c = {
              handle,
              lease: r.lease,
              remote: addr === d.remote,
              seq: 0,
              ready: false,
              terminalViewport: r.terminalViewport,
            };
            this.connections.set(mac, c);
            this.log(mac, c.remote ? 'relay' : 'direct');
            handle = '';
            if (d.name !== r.name || d.remote !== r.remote)
              await this.record({...d, name: r.name, remote: r.remote});
            break;
          } catch (e) {
            failure = message(e);
          } finally {
            if (handle) Native.close(handle);
          }
        }
        if (!c) {
          if (current()) this.log(mac, 'unavailable');
          throw Error(failure);
        }
      }
      const captured = c;
      const cat = await this.raw<Catalog>(c.handle, {kind: 'catalog', lease: c.lease});
      if (!current() || this.connections.get(mac) !== captured) return;
      for (const [k, val] of [...this.records]) {
        if (!k.startsWith('[')) continue;
        const [m, part] = JSON.parse(k);
        const op = val as Pending;
        if (m !== mac || part !== 'pending' || this.inFlight.has(op.op)) continue;
        const r = await this.raw<Receipt>(c.handle, {kind: 'receipt', lease: c.lease, op: op.op});
        if (!current() || this.connections.get(mac) !== captured) return;
        await this.settle(op, r);
      }
      if (!current() || this.connections.get(mac) !== captured) return;
      if (JSON.stringify(this.catalog(mac)) !== JSON.stringify(cat))
        await this.set(key(mac, 'catalog'), cat);
      c.ready = true;
      const token = this.token;
      if (token && this.registered.get(mac) !== token) {
        await this.rpc(mac, 'registerPush', {token}, c);
        this.registered.set(mac, token);
      }
      this.status.set(
        mac,
        c.remote ? translateText('relayConnection') : translateText('directConnection'),
      );
      await this.set(key(mac, 'sync'), Date.now());
    } catch (e) {
      if (current() && this.connections.get(mac) === c)
        this.disconnect(
          mac,
          translateText('macUnavailableDetails', {error: localizeError(message(e))}),
        );
    } finally {
      this.connecting.delete(mac);
      if (this.routeRevision.get(mac) !== routeRevision) await this.refresh(mac);
    }
  }
  private async settle(op: Pending, r: Receipt) {
    if (!['completed', 'rejected', 'unknown', 'absent'].includes(r.status)) return;
    this.log(op.mac, r.status as 'completed' | 'rejected' | 'unknown' | 'absent');
    if (r.status === 'completed' && op.scope) {
      const draft = this.draft(op.scope);
      if (draft.revision === op.revision && draft.text === op.text)
        await this.set(op.scope, undefined, true);
    }
    if (op.outbox)
      await this.changeMessage(op.outbox, op.op, (m) => ({
        ...m,
        dispatched: r.status === 'rejected' || r.status === 'absent' ? false : m.dispatched,
        status: r.status === 'completed' ? 'sent' : 'failed',
        error:
          r.status === 'rejected'
            ? r.result?.message || translateText('actionRejected')
            : r.status === 'completed'
            ? undefined
            : translateText('checkSessionThenRetry'),
      }));
    if (!op.outbox && !op.inlineError && (r.status === 'unknown' || r.status === 'absent'))
      this.report(translateText('checkSession'));
    if (!op.outbox && !op.inlineError && r.status === 'rejected')
      this.report(r.result?.message || translateText('actionRejected'));
    await this.set(key(op.mac, 'pending', op.op), undefined, true);
  }
  async operation<T = Fields>(
    mac: string,
    kind: string,
    args: Fields,
    opts: {
      op?: string;
      outbox?: string;
      inlineError?: boolean;
      scope?: string;
      target?: Target;
      connection?: Connection;
      valid?: () => boolean;
    } = {},
  ) {
    const c = opts.connection ?? this.connections.get(mac);
    if (!c?.ready) throw Error(translateText('reconnectingPaused'));
    const op: Pending = {
      mac,
      kind,
      op: opts.op ?? Native.uuid(),
      outbox: opts.outbox,
      inlineError: opts.inlineError,
      target: opts.target,
      request: args.request as string | undefined,
      event: args.event as string | undefined,
      session: args.session as string | undefined,
      project: args.project as string | undefined,
      name: args.name as string | undefined,
      scope: opts.scope,
      text: args.text as string | undefined,
      revision: opts.scope ? this.draft(opts.scope).revision : undefined,
    };
    const pending = key(mac, 'pending', op.op);
    this.inFlight.add(op.op);
    try {
      await this.set(pending, op, true);
      if (
        this.connections.get(mac) !== c ||
        (opts.valid && !opts.valid()) ||
        (opts.target && !this.matches(mac, opts.target, c))
      ) {
        await this.set(pending, undefined, true);
        throw Error(translateText('runChangedCheck'));
      }
      const r = await this.rpc<Receipt<T>>(mac, kind, {...args, op: op.op}, c);
      await this.settle(op, r as Receipt);
      if (r.status !== 'completed') throw Error(r.result?.message || translateText('checkReceipt'));
      return r.result as T;
    } finally {
      this.inFlight.delete(op.op);
    }
  }
  sendKey(mac: string, t: Target, c: Connection, args: Fields, valid: () => boolean) {
    const previous = this.keyQueues.get(mac) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(() => {
        if (!valid() || !this.matches(mac, t, c)) throw Error(translateText('screenSyncPending'));
        return this.rpc(mac, 'key', {...t, ...args, seq: ++c.seq}, c);
      });
    this.keyQueues.set(mac, next);
    return next;
  }
  async remember(loc: Location) {
    await this.set(key(loc.mac, 'last', loc.session), {
      ...loc,
      request: undefined,
      event: undefined,
    });
    await this.set(key(loc.mac, 'recent', loc.session), Date.now());
  }
  currentTarget(loc: Location) {
    const p: Pane | undefined = this.pane(loc);
    return p ? targetOf(loc.session, p) : undefined;
  }
}
export const phone = new PhoneStore();
export const usePhone = () => useSyncExternalStore(phone.subscribe, phone.version);
