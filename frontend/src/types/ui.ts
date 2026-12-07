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

export type CanvasSelection =
  | { type: 'keypoint'; id: number }
  | { type: 'member'; id: number }
  | { type: 'vertex'; id: number };

export type PlaneStressField = 'von_mises' | 'sigma_x' | 'sigma_y' | 'tau_xy' | 'u_mag';

export interface PostViewOptions {
  showDeformed: boolean;
  showUndeformed: boolean;
  showContour: boolean;
  /** True Scale (1×) override matching ANSYS /DSCALE,,1.0. */
  trueScale: boolean;
  /** Multiplier applied to the auto-computed deformation scale (1.0 = auto-scaled). */
  deformMultiplier: number;
  planeStressField: PlaneStressField;
  /** Optional area-averaged nodal contour for 2D CST (false = exact elemental CST). */
  smooth2D: boolean;
}

export const DEFAULT_POST_VIEW_OPTIONS: PostViewOptions = {
  showDeformed: true,
  showUndeformed: true,
  showContour: true,
  trueScale: false,
  deformMultiplier: 1.0,
  planeStressField: 'von_mises',
  smooth2D: false,
};

