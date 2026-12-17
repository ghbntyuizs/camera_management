import { createHash, randomBytes } from 'node:crypto';

const quote = (value: string) => '"' + value.replace(/[\\"]/g, '\\$&') + '"';

export function rtspAuthorization(challenges: string[], username: string, password: string, uri: string) {
  const digest = challenges.find(header => /^Digest\s/i.test(header) && !/[\x00-\x08\x0a-\x1f\x7f]/.test(header));
  if (digest && !/[\x00-\x1f\x7f]/.test(username)) {
    const fields = new Map(Array.from(digest.matchAll(/([\w-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^,\s]+))/g),
      ([, key, quoted, token]) => [key.toLowerCase(), quoted?.replace(/\\(.)/g, '$1') ?? token]));
    const realm = fields.get('realm');
    const nonce = fields.get('nonce');
    const algorithm = (fields.get('algorithm') ?? 'MD5').toUpperCase();
    const hashAlgorithm = algorithm.replace(/-SESS$/, '');
    const qop = fields.get('qop');
    const options = qop?.toLowerCase().split(',').map(value => value.trim()) ?? [];
    const selectedQop = options.includes('auth') ? 'auth' : options.includes('auth-int') ? 'auth-int' : undefined;
    if (realm !== undefined && nonce && (hashAlgorithm === 'MD5' || hashAlgorithm === 'SHA-256') && (!qop || selectedQop)) {
      const hash = (value: string) => createHash(hashAlgorithm).update(value).digest('hex');
      const cnonce = randomBytes(12).toString('hex');
      const nc = '00000001';
      const initial = hash(`${username}:${realm}:${password}`);
      const a1 = algorithm.endsWith('-SESS') ? hash(`${initial}:${nonce}:${cnonce}`) : initial;
      const a2 = hash('DESCRIBE:' + uri + (selectedQop === 'auth-int' ? ':' + hash('') : ''));
      const response = hash(selectedQop ? `${a1}:${nonce}:${nc}:${cnonce}:${selectedQop}:${a2}` : `${a1}:${nonce}:${a2}`);
      const parts = [
        'username=' + quote(username), 'realm=' + quote(realm), 'nonce=' + quote(nonce),
        'uri=' + quote(uri), 'response=' + quote(response), 'algorithm=' + algorithm,
      ];
      const opaque = fields.get('opaque');
      if (opaque !== undefined) parts.push('opaque=' + quote(opaque));
      if (selectedQop) parts.push('qop=' + selectedQop, 'nc=' + nc);
      if (selectedQop || algorithm.endsWith('-SESS')) parts.push('cnonce=' + quote(cnonce));
      return 'Digest ' + parts.join(', ');
    }
  }
  if (challenges.some(header => /^Basic(?:\s|$)/i.test(header))) {
    return 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  }
}
