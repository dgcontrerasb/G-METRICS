import type { Vector3 } from 'three';
import type { CourtEvent, CourtSport, Spot } from '../../services/liveCourt';

export interface Path { segs: { t: number; s: number }[]; /** Segundos que necesita el balón. */ need: number; /** Cuándo llega el tiro o el pase. */ hit: number; end: Vector3 }

export interface Court {
  setMatch(sport: CourtSport): void;
  /** null: el balón y las últimas jugadas. heat: zonas. time: línea de tiempo. empty: cancha vacía. */
  view(kind: null | 'heat' | 'time' | 'empty', events: CourtEvent[]): void;
  goal(side: 0 | 1 | null): void;
  showCard(red: boolean): void;
  plan(event: CourtEvent, start: Vector3, target: Spot | null | undefined, room: number): Path;
  move(path: Path, second: number): void;
  setFollow(follow: boolean): void;
  onFrame(run: (dt: number) => void): void;
  jump(to?: Vector3): void;
  spot(height: number): [x: number, y: number];
  where(): Vector3;
  stop(): void;
}

export function createCourt(box: HTMLElement, files: Record<string, string>): Promise<Court>;
