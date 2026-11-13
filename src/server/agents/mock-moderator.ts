// MockModerator: the engine's built-in Narrator screening for mock play (ENG-MOCK-04).
// It allows every message. It never calls a model, never reads a clock, and holds no state.
// It implements the Moderator interface from ./contract.js, so the Game reaches it through
// the same services seam as any other Moderator (ENG-MOCK-05).

import type { Moderator, ScreenInput, ScreenVerdict } from './contract.js';

export class MockModerator implements Moderator {
  /**
   * Resolves { allowed: true } for every message. A call whose signal is already aborted
   * rejects with the signal's reason, so the caller maps it to the unverified strike like any
   * other failed screening. The budget is not used: the answer is immediate.
   */
  async screen(input: ScreenInput, _budgetMs: number): Promise<ScreenVerdict> {
    if (input.signal.aborted) {
      throw input.signal.reason;
    }
    return { allowed: true };
  }
}
