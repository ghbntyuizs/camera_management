import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRtspUrls, hasRtspTemplate, withoutCredentials } from '../src/rtsp.ts';

const base = 'rtsp://192.168.1.20:554';
const cameraPaths = {
  tapo: ['/stream1', '/stream2'],
  hikvision: ['/Streaming/Channels/101', '/Streaming/Channels/102'],
  dahua: ['/cam/realmonitor?channel=1&subtype=0', '/cam/realmonitor?channel=1&subtype=1'],
  imou: ['/cam/realmonitor?channel=1&subtype=0', '/cam/realmonitor?channel=1&subtype=1'],
};

for (const [brand, [main, sub]] of Object.entries(cameraPaths)) {
  test(`generates the correct main and sub paths for ${brand}`, () => {
    assert.equal(hasRtspTemplate(brand), true);
    assert.deepEqual(buildRtspUrls(brand, ' 192.168.1.20 '), { main: base + main, sub: base + sub });
  });
}

test('accepts IPv6 and brackets the address in RTSP URLs', () => {
  assert.deepEqual(buildRtspUrls('tapo', '2001:0db8:0::20'), {
    main: 'rtsp://[2001:db8::20]:554/stream1',
    sub: 'rtsp://[2001:db8::20]:554/stream2',
  });
  assert.equal(buildRtspUrls('tapo', '[::1]').main, 'rtsp://[::1]:554/stream1');
});

test('rejects malformed IPs and leaves other and fake cameras in manual mode', () => {
  for (const ip of ['', 'camera.local', '192.168.1.999', '192.168.1.20:8554', '192.168.1.20/path', 'user@127.0.0.1']) {
    assert.equal(buildRtspUrls('tapo', ip), null);
  }
  for (const brand of ['fake', 'other']) {
    assert.equal(hasRtspTemplate(brand), false);
    assert.equal(buildRtspUrls(brand, '192.168.1.20'), null);
  }
});

test('removes account placeholders from an existing URL without changing its stream query', () => {
  assert.equal(
    withoutCredentials('rtsp://operator:****@192.168.1.20:554/cam/realmonitor?channel=1&subtype=1'),
    base + '/cam/realmonitor?channel=1&subtype=1',
  );
});
