/** UI-only types shared between the sidebar, viewport and app shell. */

export type TabKey = 'geometry' | 'properties' | 'loads' | 'results' | 'verify';

export type ToolMode = 'select' | 'add_point' | 'add_member';

export type MeshStatus = 'none' | 'fresh' | 'stale';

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
