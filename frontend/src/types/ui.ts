/** UI-only types shared between the sidebar, viewport and app shell. */

export type TabKey = 'geometry' | 'properties' | 'loads' | 'results' | 'verify';

export type ToolMode = 'select' | 'add_point' | 'add_member';

export type MeshStatus = 'none' | 'fresh' | 'stale';

export type LengthUnit = 'm' | 'mm';
export type StressUnit = 'Pa' | 'MPa';
export type AreaUnit = 'm2' | 'mm2';
export type ForceUnit = 'N' | 'kN';

export interface UnitSystem {
  /** Shared between Viewport Grid and Geometry (and length-based distances). */
  length: LengthUnit;
  /** Modulus & stress unit in Mesh & Props (Pa or MPa). */
  stress: StressUnit;
  /** Cross-sectional area unit in Mesh & Props (m² or mm²). */
  area: AreaUnit;
  /** Force & load unit in BCs & Loads (N or kN). */
  force: ForceUnit;
}

export const DEFAULT_UNITS: UnitSystem = {
  length: 'm',
  stress: 'Pa',
  area: 'm2',
  force: 'N',
};

export interface ViewOptions {
  showGrid: boolean;
  snap: boolean;
  showMesh: boolean;
  showNodeIds: boolean;
  showElementIds: boolean;
  showGeomLabels: boolean;
  showSupports: boolean;
  showLoads: boolean;
}

export const DEFAULT_VIEW_OPTIONS: ViewOptions = {
  showGrid: true,
  snap: true,
  showMesh: true,
  showNodeIds: false,
  showElementIds: false,
  showGeomLabels: true,
  showSupports: true,
  showLoads: true,
};

export type Hover =
  | { kind: 'node'; id: number }
  | { kind: 'element'; id: number }
  | { kind: 'keypoint'; id: number }
  | { kind: 'member'; id: number }
  | { kind: 'vertex'; index: number }
  | { kind: 'edge'; index: number };
