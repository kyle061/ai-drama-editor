// A consumed or cancelled deadline can never approve a later operation.
// The UI additionally checks the current execution version and visibility.
export class StepApprovalGate {
  private key = "";
  private deadline = 0;
  constructor(private readonly now = () => performance.now()) {}
  arm(key: string, seconds: number) {
    this.stop();
    if (!key || !Number.isInteger(seconds) || seconds < 1 || seconds > 60)
      return false;
    this.key = key;
    this.deadline = this.now() + seconds * 1000;
    return true;
  }
  remaining(key: string) {
    return this.key && this.key === key
      ? Math.max(0, this.deadline - this.now())
      : null;
  }
  consume(key: string) {
    if (this.remaining(key) !== 0) return false;
    this.stop();
    return true;
  }
  stop() {
    this.key = "";
    this.deadline = 0;
  }
}
