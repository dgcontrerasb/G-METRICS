import type { EntranceMatches, EntranceSport } from '../../../services/matchOfDay';

export interface Crests { home: CanvasImageSource; away: CanvasImageSource }

export interface SceneOptions {
  matches: EntranceMatches;
  sport: EntranceSport;
  crests: Partial<Record<EntranceSport, Crests>> & { logo: CanvasImageSource; marca: CanvasImageSource };
  /** Texturas ya volteadas para la tarjeta gráfica, por nombre de archivo. */
  surfaces: Record<string, ImageBitmap | HTMLCanvasElement>;
  /** Botones que la escena coloca sobre la cancha, en el orden de los pronósticos. */
  pins: HTMLElement[];
  /** El equipo no alcanza a mover la escena con fluidez. */
  onSlow?: () => void;
}

export interface Scene {
  /** Avance del recorrido: 0 camerino, 1 túnel, 2 pizarra, 3 cancha, 4 tu turno. */
  go(progress: number, instant?: boolean): void;
  sport(id: EntranceSport, pins: HTMLElement[]): Promise<void>;
  /** Dónde se ve cada casillero, en píxeles. */
  lockers(): Record<EntranceSport, [x: number, y: number]>;
  kick(): void;
  stop(): void;
  readonly info: { now: number; quality: number; ms: number };
}

export function startScene(canvas: HTMLCanvasElement, options: SceneOptions): Promise<Scene>;
