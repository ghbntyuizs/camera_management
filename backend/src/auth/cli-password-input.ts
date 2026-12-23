import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { stdin, stderr } from 'node:process';

export class UserCliError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export async function readPassword(): Promise<string> {
  if (!stdin.isTTY) {
    const buffers: Buffer[] = [];
    let length = 0;
    for await (const chunk of stdin as AsyncIterable<Buffer>) {
      length += chunk.length;
      if (length > 16384) throw new UserCliError('INVALID_PASSWORD_INPUT', 'Dữ liệu mật khẩu quá dài.');
      buffers.push(chunk);
    }
    const password = Buffer.concat(buffers).toString('utf8').replace(/\r?\n$/u, '');
    if (/[\r\n]/u.test(password)) {
      throw new UserCliError('INVALID_PASSWORD_INPUT', 'Hãy nhập đúng một dòng mật khẩu qua đầu vào chuẩn.');
    }
    return password;
  }

  const mute = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const input = createInterface({ input: stdin, output: mute, terminal: true, historySize: 0 });
  const quit = new AbortController();
  input.once('SIGINT', () => quit.abort());
  input.once('close', () => quit.abort());
  async function prompt(label: string) {
    stderr.write(label + ' ');
    const line = await input.question('', { signal: quit.signal });
    stderr.write('\n');
    return line;
  }
  try {
    const first = await prompt('Nhập mật khẩu.');
    const second = await prompt('Nhập lại mật khẩu.');
    if (first !== second) throw new UserCliError('PASSWORD_MISMATCH', 'Hai lần nhập mật khẩu không khớp.');
    return first;
  } catch (error) {
    if (quit.signal.aborted) throw new UserCliError('PASSWORD_INPUT_CANCELLED', 'Đã hủy nhập mật khẩu.');
    throw error;
  } finally {
    input.close();
    mute.end();
  }
}
