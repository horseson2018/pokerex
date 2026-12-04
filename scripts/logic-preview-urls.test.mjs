import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import test from 'node:test';

// SlashMenu.tsx renders React Native components, so load only the pure helper by source.
const source = readFileSync(new URL('../src/SlashMenu.tsx', import.meta.url), 'utf8');
const body = /export function extractPreviewUrls[\s\S]*?\r?\n\}\r?\n/.exec(source)?.[0];
assert.ok(body, 'extractPreviewUrls not found in SlashMenu.tsx');
const {extractPreviewUrls} = await import(
  'data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(body))
);

const mac = 'studio.local';
const urls = (text, host = mac) => extractPreviewUrls(text, host);

test('loopback and wildcard binds are rewritten to the Mac LAN host', () => {
  assert.deepEqual(urls('open http://localhost:3000'), ['http://studio.local:3000']);
  assert.deepEqual(urls('open http://127.0.0.1:8080/app'), ['http://studio.local:8080/app']);
  assert.deepEqual(urls('Serving on http://0.0.0.0:8000/'), ['http://studio.local:8000/']);
  assert.deepEqual(urls('HTTPS://LOCALHOST:5173/Path?Q=1#H'), [
    'https://studio.local:5173/Path?Q=1#H',
  ]);
  assert.deepEqual(urls('bare localhost:4000 works'), ['http://studio.local:4000']);
});

test('loopback links are dropped when the Mac has no usable LAN host', () => {
  for (const host of ['', 'fe80::1', 'has space', '127.0.0.1', '0.0.0.0', 'localhost']) {
    assert.deepEqual(urls('http://localhost:3000', host), [], JSON.stringify(host));
  }
  // LAN addresses do not depend on the Mac host.
  assert.deepEqual(urls('http://10.0.0.5:3000', ''), ['http://10.0.0.5:3000']);
});

test('private IPv4 ranges recognised as LAN by the app are accepted as-is', () => {
  const accepted = [
    '10.1.2.3',
    '192.168.1.20',
    '172.16.0.1',
    '172.20.10.2',
    '172.31.255.255',
    '169.254.10.20',
  ];
  for (const host of accepted) {
    assert.deepEqual(urls(`Network: http://${host}:5173/`), [`http://${host}:5173/`], host);
  }
});

test('public or malformed IPv4 hosts are ignored', () => {
  const rejected = [
    '8.8.8.8',
    '172.15.0.1',
    '172.32.0.1',
    '192.169.1.1',
    '11.0.0.1',
    '10.0.0.256',
    '192.168.1.300',
    '172.16.999.1',
    '127.0.0.2',
  ];
  for (const host of rejected) assert.deepEqual(urls(`http://${host}:3000`), [], host);
});

test('only *.local hostnames are accepted besides loopback and private IPs', () => {
  assert.deepEqual(urls('see http://my-mac.local:3000/x'), ['http://my-mac.local:3000/x']);
  assert.deepEqual(urls('see http://a.b.local:3000'), ['http://a.b.local:3000']);
  assert.deepEqual(urls('see http://example.com:3000 and https://dev.test:8443'), []);
  assert.deepEqual(urls('see http://local:3000'), []);
});

test('ports must be in 1-65535 and links need a port', () => {
  assert.deepEqual(urls('localhost:65535'), ['http://studio.local:65535']);
  assert.deepEqual(urls('localhost:1'), ['http://studio.local:1']);
  assert.deepEqual(urls('localhost:0'), []);
  assert.deepEqual(urls('localhost:65536'), []);
  assert.deepEqual(urls('localhost:123456'), []);
  assert.deepEqual(urls('http://localhost/'), []);
});

test('hosts embedded in larger tokens are not treated as links', () => {
  const rejected = [
    'foo.localhost:3000',
    'user@localhost:22',
    'xlocalhost:3000',
    '110.0.0.1:3000',
    'localhost:3000abc',
    'localhost:3000-dev',
    'localhost:3000@x',
    'localhost:3000%20',
    'git@192.168.1.2:repo',
  ];
  for (const text of rejected) assert.deepEqual(urls(text), [], text);
});

test('trailing prose punctuation and CJK punctuation end the path', () => {
  assert.deepEqual(urls('Visit http://localhost:3000/app.'), ['http://studio.local:3000/app']);
  assert.deepEqual(urls('(see http://localhost:3000/app)'), ['http://studio.local:3000/app']);
  assert.deepEqual(urls('[app](http://localhost:3000)'), ['http://studio.local:3000']);
  assert.deepEqual(urls('<http://localhost:3000/a?b=1>'), ['http://studio.local:3000/a?b=1']);
  assert.deepEqual(urls('打开 http://localhost:3000/app，然后刷新。'), [
    'http://studio.local:3000/app',
  ]);
  assert.deepEqual(urls('"http://localhost:3000/x"'), ['http://studio.local:3000/x']);
  assert.deepEqual(urls('`http://localhost:3000/x`'), ['http://studio.local:3000/x']);
  assert.deepEqual(urls('http://localhost:3000/x?!'), ['http://studio.local:3000/x']);
});

test('URLs inside a curl command on the same line are skipped', () => {
  assert.deepEqual(urls('curl -s http://localhost:3000/health'), []);
  assert.deepEqual(urls('$ curl localhost:3000'), []);
  assert.deepEqual(urls('`curl http://localhost:3000`'), []);
  assert.deepEqual(urls('curl x | open http://localhost:3000'), ['http://studio.local:3000']);
  assert.deepEqual(urls('curl ok\nnow open http://localhost:3000'), ['http://studio.local:3000']);
  assert.deepEqual(urls('no-curl-here http://localhost:3000'), ['http://studio.local:3000']);
});

test('results are de-duplicated after rewriting and keep first-seen order', () => {
  const text = [
    'Local:   http://localhost:5173/',
    'Local:   http://127.0.0.1:5173/',
    'Network: http://192.168.1.5:5173/',
    'again localhost:5173/',
  ].join('\n');
  assert.deepEqual(urls(text), ['http://studio.local:5173/', 'http://192.168.1.5:5173/']);
  assert.deepEqual(urls('https://localhost:3000 http://localhost:3000'), [
    'https://studio.local:3000',
    'http://studio.local:3000',
  ]);
});

test('empty text yields nothing and long non-matching input stays fast', () => {
  assert.deepEqual(urls(''), []);
  const started = performance.now();
  assert.deepEqual(urls('a.'.repeat(5000) + 'local' + ' x'.repeat(5000)), []);
  assert.ok(performance.now() - started < 2000);
});
