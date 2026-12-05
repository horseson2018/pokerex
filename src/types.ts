export interface Device {
  id: string;
  name: string;
  url: string;
  remote: string;
  pin: string;
  slot: string;
}
export interface Question {
  id: string;
  question: string;
  options?: {label: string; description?: string}[];
  isOther?: boolean;
}
export interface Approval {
  id: string;
  title: string;
  text: string;
  at: number;
  choices: string[];
  questions?: Question[];
}
export interface AgentActions {
  send: boolean;
  steer: boolean;
  interrupt: boolean;
  answer: boolean;
}
export interface Pane {
  agent?: string;
  icon?: string;
  manual?: boolean;
  ptyWritable?: boolean;
  association?: 'none' | 'process' | 'chosen' | 'screen';
  source?: string;
  actions?: AgentActions;
  id: string;
  name: string;
  tab: string;
  window: string;
  stamp: string;
  mode: 'live' | 'history' | 'terminal';
  run: string;
  thread: string;
  project?: string;
  signal?: string;
  activity?: string;
  preview?: string;
  updatedAt?: number;
  active?: string;
  requests: Approval[];
  local?: boolean;
}
export interface Session {
  id: string;
  name: string;
  blocks: Pane[];
  watching?: boolean;
}
export interface Catalog {
  sessions: Session[];
  projects: {id: string; name: string}[];
}
export interface MediaRef {
  id: string;
  name: string;
  mime: string;
  width?: number;
  height?: number;
  status?: string;
  prompt?: string;
  sourcePath?: string;
}
export interface TerminalImage {
  id: string;
  mediaId: string;
  name: string;
  mime: string;
  row: number;
  col: number;
  cols: number;
  rows: number;
  width?: number;
  height?: number;
  mode?: 'overlay' | 'inline';
  filePath?: string;
}
export interface Item {
  id: string;
  clientUserMessageId?: string;
  type: string;
  text: string;
  output?: string;
  exitCode?: number;
  status?: string;
  files?: {path: string; diff: string}[];
  images?: MediaRef[];
  imageLinks?: Record<string, MediaRef>;
}
export interface PickedFile {
  name: string;
  mime: 'application/octet-stream';
  base64: string;
  size: number;
}
export interface PickedImage extends Omit<PickedFile, 'mime'> {
  mime: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}
export interface UploadedImage {
  id: string;
  path: string;
  name: string;
  mime: string;
  size: number;
}
interface AttachmentProgress {
  localId: string;
  uploadedId?: string;
  status: 'ready' | 'uploading' | 'uploaded' | 'error';
  error?: string;
}
export type PendingImage = PickedImage & AttachmentProgress;
export type PendingAttachment = (PickedImage | PickedFile) & AttachmentProgress;
export interface Turn {
  id: string;
  items: Item[];
  status?: string;
  error?: string;
  diff?: string;
  endedAt?: number;
}
export interface Detail {
  realtime?: boolean;
  preview?: {id: string; turn: string; text: string};
  sourceUpdated?: number;
  stamp: string;
  run: string;
  thread: string;
  mode: Pane['mode'];
  turns: Turn[];
  requests: Approval[];
  active?: string;
}
export interface Target {
  session: string;
  block: string;
  run: string;
  thread: string;
  stamp: string;
}
export interface Location {
  mac: string;
  session: string;
  block: string;
  run?: string;
  thread?: string;
  stamp?: string;
  request?: string;
  event?: string;
}
export interface Notice {
  disposition: string;
  session?: string;
  block?: string;
  request?: string;
  run?: string;
  thread?: string;
  stamp?: string;
  decision?: string;
  message?: string;
  item?: Approval;
}
export type TerminalSize = {columns: number; rows: number};
export type ViewportRequest = TerminalSize & {seq: number; take?: boolean};
export interface Connection {
  handle: string;
  lease: string;
  remote: boolean;
  ready: boolean;
  seq: number;
  terminalViewport?: boolean;
  viewportSeq?: number;
}
export interface Receipt<T = Record<string, unknown>> {
  status: string;
  result?: T & {message?: string};
}
export const targetOf = (session: string, p: Pane): Target => ({
  session,
  block: p.id,
  run: p.run,
  thread: p.thread,
  stamp: p.stamp,
});
export const targetID = (mac: string, t: Target) =>
  JSON.stringify([mac, t.session, t.block, t.run, t.thread, t.stamp]);
export const key = (mac: string, part: string, ...ids: string[]) =>
  JSON.stringify([mac, part, ...ids]);
export const emptyCatalog: Catalog = {sessions: [], projects: []};

export const readingKey = (mac: string, t: Target, view: 'chat' | 'grid' | 'pages') =>
  key(mac, 'reading', t.session, t.block, t.run, t.thread, t.stamp, view);

export type WidthMode = 'auto' | 'original' | 'fit' | 'reflow';
export type RoutePreference = 'automatic' | 'directOnly' | 'relayOnly';
export interface ScreenPrompt {
  id: string;
  title: string;
  summary: string;
  frameID: string;
  kind?: 'yesNo';
  options: {label: string; key: string; text?: string; primary?: boolean}[];
}
export interface ScreenFrame {
  stamp: string;
  run: string;
  thread: string;
  columns: number;
  rows: number;
  altScreen?: boolean;
  frameID?: string;
  images?: TerminalImage[];
}
export interface PaneSyncResult {
  stamp: string;
  run: string;
  thread: string;
  mode?: Pane['mode'];
  actions?: AgentActions;
  ptyWritable?: boolean;
  unchanged?: boolean;
  chatVersion?: string;
  screenHash?: string;
  chat?: Detail;
  screen?: ScreenFrame;
  screenPrompt?: ScreenPrompt | null;
  legacy?: boolean;
  chatError?: string;
  screenError?: string;
}
export interface DiffFile {
  path: string;
  status: string;
}
export interface DockStatus {
  cwd: string;
  isGit: boolean;
  branch: string;
  ahead: number;
  behind: number;
  staged: DiffFile[];
  unstaged: DiffFile[];
  untracked: DiffFile[];
  conflicts: DiffFile[];
}
export interface DockDiff {
  lines: {kind: string; text: string}[];
  truncated?: boolean;
}
export interface DockFileEntry {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  size: number;
}
export interface PrStatus {
  available: boolean;
  title?: string;
  headRefName?: string;
  baseRefName?: string;
  state?: string;
  checks?: string;
  number?: number;
  isDraft?: boolean;
  url?: string;
}
export interface SlashCommand {
  name: string;
  description?: string;
}
export interface QueuedDraft {
  revision: string;
  text: string;
  automatic: boolean;
}
export interface TriageMeta {
  laterUntil?: number;
  handledAt?: number;
  muted?: boolean;
}
export interface DiagEntry {
  at: number;
  level: 'info' | 'warn';
  device: string;
  event: string;
}
