/**
 * Runs async jobs one at a time. The runner's transactions (draws, payouts, try-a-draw, Walrus storage)
 * share one signer and its gas coin, so they are sent one after another and each waits for finality
 * before the next is built.
 */
export class Serial {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.tail.then(job, job);
    this.tail = next.catch(() => undefined);
    return next;
  }
}
