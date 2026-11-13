// Owner notification through Resend (build/09 "Notification email").
// The message goes to the owner only. It names the requester and links to the review page, and it
// says that opening the link does not approve access. It carries no token and no decision
// capability. Delivery never grants access. The idempotency key is stable per request, so a retry
// cannot send a second email.

import type { OwnerNotifier, OwnerRequestNotice } from './access.js';

export const DEFAULT_RESEND_API_URL = 'https://api.resend.com';

export interface ResendOptions {
  apiKey: string;
  /** A verified production sender. */
  from: string;
  ownerEmail: string;
  /** `APP_PUBLIC_URL` without a trailing slash. */
  appUrl: string;
  apiUrl?: string;
  fetch?: typeof fetch;
}

/** Plain-text safe: control characters and line breaks become spaces. */
function oneLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

export class ResendNotifier implements OwnerNotifier {
  private readonly fetchFn: typeof fetch;
  private readonly apiUrl: string;

  constructor(private readonly options: ResendOptions) {
    this.fetchFn = options.fetch ?? fetch;
    this.apiUrl = (options.apiUrl ?? DEFAULT_RESEND_API_URL).replace(/\/+$/, '');
  }

  async notify(notice: OwnerRequestNotice, signal: AbortSignal): Promise<void> {
    const name = oneLine(notice.name);
    const link = `${this.options.appUrl}/access-review?user=${encodeURIComponent(notice.userId)}`;
    const text = [
      `${name} asked for access to AI Against Humanity.`,
      '',
      `Name: ${name}`,
      `Verified email: ${oneLine(notice.email)}`,
      `Requested at: ${notice.requestedAt}`,
      '',
      `Review the request: ${link}`,
      '',
      'Opening this link does not approve access. Sign in as the owner and choose a decision on the review page.',
    ].join('\n');

    const response = await this.fetchFn(`${this.apiUrl}/emails`, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': notice.idempotencyKey,
      },
      body: JSON.stringify({
        from: this.options.from,
        to: [this.options.ownerEmail],
        subject: `Access request from ${name}`,
        text,
      }),
    });
    if (!response.ok) {
      throw new Error(`Email provider answered ${response.status}.`);
    }
  }
}
