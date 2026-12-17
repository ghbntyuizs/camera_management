const assert = require('node:assert/strict');
const { test } = require('node:test');
const { CameraStatus, assessHealth, needsHealthCheck } = require('../dist/health/camera-health-state');

const initial = { status: CameraStatus.Connecting, failures: 0, retryStep: 0 };
const observe = (state, success, now, started = now) => assessHealth(state, success, now, started, 20000, 30000);

test('one failure does not change status even after the offline window, a subsequent failure does', () => {
  const online = observe(initial, true, 1000);
  assert.equal(online.event, 'online');
  const first = observe(online.state, false, 32000);
  assert.equal(first.state.status, CameraStatus.Online);
  assert.equal(first.event, undefined);
  const second = observe(first.state, false, 34000);
  assert.equal(second.state.status, CameraStatus.Offline);
  assert.equal(second.event, 'offline');
});

test('stays connecting until the threshold and never emits duplicate offline or online events', () => {
  const first = observe(initial, false, 8000, 0);
  const before = observe(first.state, false, 29000);
  assert.equal(before.state.status, CameraStatus.Connecting);
  const offline = observe(before.state, false, 30000);
  assert.equal(offline.event, 'offline');
  const continued = observe(offline.state, false, 35000);
  assert.equal(continued.event, undefined);
  const recovered = observe(continued.state, true, 40000);
  assert.equal(recovered.event, 'online');
  assert.equal(recovered.state.failures, 0);
  assert.equal(observe(recovered.state, true, 60000).event, undefined);
});

test('offline retry delay starts at 5 seconds and caps at 60 seconds', () => {
  let step = observe(observe(initial, false, 0).state, false, 30000);
  const delays = [step.nextDelay];
  for (let i=0; i<4; i++) {
    step = observe(step.state, false, 40000 + i * 60000);
    delays.push(step.nextDelay);
  }
  assert.deepEqual(delays, [5000, 10000, 30000, 60000, 60000]);
});

test('disabled cameras are never due for health checks', () => {
  assert.equal(needsHealthCheck(false, 0, 60000), false);
  assert.equal(needsHealthCheck(true, 70000, 60000), false);
  assert.equal(needsHealthCheck(true, 60000, 60000), true);
});
