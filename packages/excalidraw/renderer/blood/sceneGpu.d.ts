type Grid = {
  size: number;
  step: number;
  dpr: number;
  regular: number[];
  bold: number[];
};

/** TypeScript has no types for WebGPU yet. */
type WebGPUAdapter = object;

/** Draws the records of the Blood module with WebGPU. */
export class SceneGpu {
  /** Null when there is no graphics card to be had. */
  static findAdapter(
    window: Window,
    any?: boolean,
  ): Promise<WebGPUAdapter | null>;

  static open(
    canvas: HTMLCanvasElement,
    core: {
      x: any;
      h: any;
      readonly memory: ArrayBuffer;
      alloc(bytes: number): number;
      room(bytes: number): number;
    },
    adapter: WebGPUAdapter,
  ): Promise<SceneGpu>;

  /** The WebGPU device, for which TypeScript has no types yet. */
  device: any;
  /** How far the elements of the module's group have moved. */
  shift: [number, number];
  stats: { plan: number; upload: number; made: number };

  draw(
    moving: boolean,
    dpr: number,
    grid: Grid | null,
    paint: (list: Uint32Array, atlas: unknown) => void,
  ): void;
  /** The number of the texture made from it. */
  addImage(image: HTMLImageElement): Promise<number>;
  destroy(): void;
}
