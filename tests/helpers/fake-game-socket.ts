// Test-only browser socket stand-in for the relay gateway: the members of a `ws` WebSocket the
// gateway uses, plus controls to play the browser side. Nothing under src/ imports this file.

import { EventEmitter } from 'node:events';

export class FakeGameSocket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: string[] = [];
  readonly closes: { code: number; reason: string }[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  /** The server closes the socket; the close event follows a moment later, as with `ws`. */
  close(code = 1000, reason = ''): void {
    if (this.readyState !== 1) {
      return;
    }
    this.readyState = 2;
    this.closes.push({ code, reason });
    queueMicrotask(() => {
      this.readyState = 3;
      this.emit('close', code, Buffer.from(reason, 'utf8'));
    });
  }

  /** The browser sends a text frame. */
  browserSends(text: string): void {
    this.emit('message', Buffer.from(text, 'utf8'), false);
  }

  /** The browser closes the socket. */
  browserCloses(code = 1000, reason = ''): void {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.emit('close', code, Buffer.from(reason, 'utf8'));
  }

  /** Parsed frames sent to the browser. */
  messages(): unknown[] {
    return this.sent.map((frame) => JSON.parse(frame) as unknown);
  }
}
