// Ported from roughjs@4.6.4 (src/math.ts): https://github.com/pshihn/rough/blob/7944f1c/src/math.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

export class Random {
  private seed: number;

  constructor(seed: number) {
    this.seed = seed;
  }

  next(): number {
    if (this.seed) {
      return (
        ((2 ** 31 - 1) & (this.seed = Math.imul(48271, this.seed))) / 2 ** 31
      );
    }
    return Math.random();
  }
}
