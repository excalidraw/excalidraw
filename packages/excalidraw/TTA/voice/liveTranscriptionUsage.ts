/** Live sends usage snapshots for the current turn. Settle each turn once, including
 * any audio still in flight when the socket closes. */
export class LiveTranscriptionUsage {
  private samples = 0;
  private turnSamples = 0;
  private input = 0;
  private output = 0;
  private estimated = false;
  private reported: { promptTokenCount?: number; responseTokenCount?: number } =
    {};

  sentSamples(count: number) {
    this.samples += count;
    this.turnSamples += count;
  }

  update(usage: typeof this.reported) {
    this.reported = { ...this.reported, ...usage };
  }

  finishTurn() {
    const seconds = this.turnSamples / 16000;
    const { promptTokenCount, responseTokenCount } = this.reported;
    this.input += promptTokenCount ?? Math.ceil(seconds * 25);
    this.output += responseTokenCount ?? Math.ceil((seconds * 175) / 60);
    this.estimated ||=
      seconds > 0 && (promptTokenCount == null || responseTokenCount == null);
    this.turnSamples = 0;
    this.reported = {};
  }

  totals() {
    this.finishTurn();
    return {
      audioMs: Math.round(this.samples / 16),
      tokensIn: this.input,
      tokensOut: this.output,
      estimatedTokens: this.estimated,
    };
  }
}
