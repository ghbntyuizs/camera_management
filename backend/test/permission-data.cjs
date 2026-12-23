const matrix = new Map(Object.entries({
  'GET /health': 'public', 'POST /auth/login': 'public',
  'GET /auth/me': 'viewer', 'GET /auth/verify': 'viewer', 'POST /auth/logout': 'viewer',
  'POST /auth/change-password': 'viewer',
  'GET /cameras': 'viewer', 'GET /cameras/summary': 'viewer', 'GET /cameras/:id': 'viewer',
  'GET /cameras/:id/stream-info': 'viewer', 'POST /cameras': 'operator',
  'POST /cameras/test-connection': 'operator', 'PATCH /cameras/:id': 'operator',
  'PATCH /cameras/:id/enabled': 'operator', 'DELETE /cameras/:id': 'admin',
  'GET /targets': 'viewer', 'GET /events': 'viewer', 'POST /targets': 'operator',
  'PATCH /targets/:targetId': 'operator', 'DELETE /targets/:targetId': 'admin',
  'POST /targets/:targetId/checkpoints': 'operator', 'PATCH /targets/:targetId/checkpoints/:id': 'operator',
  'DELETE /targets/:targetId/checkpoints/:id': 'admin',
  'GET /api/docs': 'admin', 'GET /api/docs-json': 'admin', 'GET /api/docs-yaml': 'admin',
  'GET /api/docs/LICENSE': 'admin', 'GET /api/docs/index.html': 'admin',
  'GET /api/docs/swagger-ui-init.js': 'admin', 'GET /api/docs/docs/swagger-ui-init.js': 'admin',
}));
const roles = ['viewer', 'operator', 'admin'];
const allowedBeforeChange = new Set(['GET /auth/me', 'POST /auth/logout', 'POST /auth/change-password']);
module.exports = { matrix, roles, allowedBeforeChange };
