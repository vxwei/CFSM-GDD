import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProviderHost } from '../src/handlers/providerIcon.js';

test('normalizeProviderHost accepts bare provider hostnames', () => {
  assert.equal(normalizeProviderHost('www.dmit.io'), 'www.dmit.io');
  assert.equal(normalizeProviderHost('HKCloudX.com'), 'hkcloudx.com');
  assert.equal(normalizeProviderHost(' oracle.com '), 'oracle.com');
});

test('normalizeProviderHost rejects IPs, ports, paths and internal names', () => {
  for (const bad of ['', null, '1.2.3.4', 'localhost', 'nas.local', 'example.com:8080',
                     'example.com/path', 'https://example.com', '-bad.com', 'a..com', 'com']) {
    assert.equal(normalizeProviderHost(bad), '', String(bad));
  }
});
