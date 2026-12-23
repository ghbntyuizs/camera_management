import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authMessage, countdown, retrySeconds, returnRoute, roles } from '../src/auth-helpers.ts';

test('Chỉ quay lại route hash nội bộ', () => {
  for (const route of ['#/', '#/manage', '#/events', '#/cameras/test-id']) assert.equal(returnRoute(route), route);
  for (const route of ['', 'http://example.test', '//example.test', 'javascript:alert(1)', '#//example.test',
    '#/%2Fexample.test', '#/javascript%3Aalert(1)', '#/http://example.test', '#/login', '#/doi-mat-khau', '#/%00']) {
    assert.equal(returnRoute(route), '#/');
  }
});

test('Đọc Retry-After theo giây và theo ngày HTTP', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(countdown(retrySeconds('75')), '01:15');
  assert.equal(countdown(retrySeconds('Thu, 01 Jan 2026 00:02:03 GMT', now)), '02:03');
  assert.equal(countdown(retrySeconds(null)), '01:00');
  assert.equal(countdown(-1), '00:00');
});

test('Nhãn vai trò và thông báo theo mã lỗi', () => {
  assert.deepEqual(roles, { admin: 'Quản trị viên', operator: 'Vận hành viên', viewer: 'Người xem' });
  assert.equal(authMessage('INVALID_CREDENTIALS', 'Sai tài khoản hoặc mật khẩu.'), 'Sai tài khoản hoặc mật khẩu.');
  assert.equal(authMessage('WEAK_PASSWORD', 'Mật khẩu mới phải khác mật khẩu hiện tại.'), 'Mật khẩu mới phải khác mật khẩu hiện tại.');
  assert.equal(authMessage('WRONG_CURRENT_PASSWORD'), 'Mật khẩu hiện tại không đúng.');
  assert.equal(authMessage('FORBIDDEN'), 'Yêu cầu không hợp lệ. Hãy tải lại trang và thử lại.');
  assert.equal(authMessage('RATE_LIMITED'), 'Bạn đã thử quá nhiều lần.');
  assert.equal(authMessage(undefined, undefined, 503), 'Không kết nối được máy chủ. Vui lòng thử lại.');
});
