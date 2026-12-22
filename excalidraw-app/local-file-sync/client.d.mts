export interface CanvasAdapter {
  subscribe(callback: () => void): (() => void) | undefined;
  interacting?(): unknown;
  lock?(): () => void;
  serialize(): Promise<string> | string;
  apply(text: string): Promise<void> | void;
}
export function mountCanvasSync(
  container: HTMLElement,
  adapter: CanvasAdapter,
  extension: string,
): {
  linked(): boolean;
  dispose(): void;
};
