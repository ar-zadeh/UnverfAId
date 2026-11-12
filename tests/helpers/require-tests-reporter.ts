import type { Reporter, TestModule } from 'vitest/node';

// Vitest exits 0 when a `-t` filter matches nothing. This reporter turns a run
// with zero executed tests (passed or failed) into exit code 1.
// Vitest 5 instantiates custom reporters with `new`, so the default export is a class.
export default class RequireTestsReporter implements Reporter {
  onTestRunEnd(testModules: ReadonlyArray<TestModule>): void {
    let executed = 0;
    for (const testModule of testModules) {
      for (const testCase of testModule.children.allTests()) {
        const state = testCase.result().state;
        if (state === 'passed' || state === 'failed') {
          executed += 1;
        }
      }
    }
    if (executed === 0) {
      process.stderr.write('No tests ran\n');
      process.exitCode = 1;
    }
  }
}
