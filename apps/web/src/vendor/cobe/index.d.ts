export default function createGlobe(
  canvas: HTMLCanvasElement,
  options: Record<string, unknown>,
): {
  update(partial: Record<string, unknown>): void;
  destroy(): void;
};
