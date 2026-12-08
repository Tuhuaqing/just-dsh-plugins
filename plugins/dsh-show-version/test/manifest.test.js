import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

test('declares the required DSH version', () => {
  assert.equal(pkg.engines.dsh, '>=0.2.2-rc.5');
});

test('every exported and packaged file exists', () => {
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json']) {
    assert.ok(existsSync(new URL(file, root)), file);
  }
  assert.equal(pkg.dsh.client.platform, 'web');
});

test('locale files carry title and description', () => {
  for (const name of ['en', 'zh']) {
    const { meta } = JSON.parse(readFileSync(new URL(`locale/${name}.json`, root), 'utf8'));
    assert.ok(meta.title && meta.description, name);
  }
});
