/**
 * TypeScript mirrors of the backend Pydantic schemas (backend/schemas.py).
 * All quantities are strict SI base units: m, N, Pa, N·m, rad.
 */

export type AnalysisType = 'bar' | 'truss' | 'beam' | 'plane_stress';
export type DofKey = 'ux' | 'uy' | 'theta_z';
export type MeshSizingMode = 'divisions' | 'length';

// ---------- Geometry & meshing ----------

export interface Keypoint {
  id: number;
  x: number;
  y: number;
}

export interface MemberInput {
  id: number;
  start_kp: number;
  end_kp: number;
  n_subdivisions?: number | null;
  element_length?: number | null;
  E?: number | null;
  A?: number | null;
  I?: number | null;
  c?: number | null;
  material_id?: number | null;
}

export interface PolygonVertex {
  id: number;
  x: number;
  y: number;
}

export interface MeshRequest {
  analysis_type: AnalysisType;
  keypoints?: Keypoint[];
  members?: MemberInput[];
  default_subdivisions?: number | null;
  default_element_length?: number | null;
  vertices?: PolygonVertex[];
  element_size?: number;
}

export interface MeshNode {
  id: number;
  x: number;
  y: number;
}

export interface MeshElement {
  id: number;
  node_ids: number[];
  member_id?: number | null;
}

/** JSON object keys arrive as strings from the API. */
export interface MeshData {
  analysis_type: AnalysisType;
  nodes: MeshNode[];
  elements: MeshElement[];
  keypoint_to_node: Record<string, number>;
  member_to_elements: Record<string, number[]>;
  vertex_to_node: Record<string, number>;
  edge_to_segments: Record<string, [number, number][]>;
}

// ---------- Properties, BCs & loads ----------

export interface MaterialProperties {
  E: number;
  A?: number | null;
  I?: number | null;
  c?: number | null;
  nu?: number | null;
  t?: number | null;
}

export interface NamedMaterial extends MaterialProperties {
  id: number;
  name: string;
  color?: string;
}

export interface DisplacementBC {
  node_id?: number | null;
  keypoint_id?: number | null;
  vertex_id?: number | null;
  edge_index?: number | null;
  ux?: number | null;
  uy?: number | null;
  theta_z?: number | null;
}

export interface PointLoad {
  node_id?: number | null;
  keypoint_id?: number | null;
  vertex_id?: number | null;
  fx: number;
  fy: number;
  mz: number;
}

export interface DistributedLoad1D {
  member_id?: number | null;
  element_id?: number | null;
  qx?: number | null;
  qx_end?: number | null;
  wy?: number | null;
}

export interface EdgeTraction {
  edge_index: number;
  tx: number;
  ty: number;
}

export interface SolveRequest {
  analysis_type: AnalysisType;
  materials: MaterialProperties;
  materials_library?: NamedMaterial[];
  mesh?: MeshData | null;
  mesh_request?: MeshRequest | null;
  members?: MemberInput[];
  supports?: DisplacementBC[];
  point_loads?: PointLoad[];
  distributed_loads?: DistributedLoad1D[];
  edge_tractions?: EdgeTraction[];
}

// ---------- Results ----------

export interface NodalDisplacement {
  node_id: number;
  x: number;
  y: number;
  ux: number;
  uy: number;
  theta_z: number;
  magnitude: number;
}

export interface SupportReaction {
  node_id: number;
  rx?: number | null;
  ry?: number | null;
  mz?: number | null;
}

export interface ElementResult1D {
  element_id: number;
  member_id?: number | null;
  axial_stress?: number | null;
  axial_force?: number | null;
  max_bending_stress?: number | null;
  local_end_forces?: number[] | null;
}

export interface BeamDiagramPoint {
  x: number;
  v_deflection: number;
  shear: number;
  moment: number;
  element_id: number;
}

export interface ElementResult2D {
  element_id: number;
  sigma_x: number;
  sigma_y: number;
  tau_xy: number;
  sigma_1: number;
  sigma_2: number;
  von_mises: number;
}

export interface NodalStress2D {
  node_id: number;
  sigma_x: number;
  sigma_y: number;
  tau_xy: number;
  von_mises: number;
}

export interface SolveResponse {
  analysis_type: AnalysisType;
  mesh: MeshData;
  displacements: NodalDisplacement[];
  reactions: SupportReaction[];
  element_results_1d: ElementResult1D[];
  beam_diagram: BeamDiagramPoint[];
  element_results_2d: ElementResult2D[];
  nodal_stresses_2d: NodalStress2D[];
}

export interface BenchmarkMetric {
  name: string;
  unit: string;
  fea_value: number;
  analytical_value: number;
  percent_error: number;
}

export interface BenchmarkResult {
  id: string;
  title: string;
  analysis_type: AnalysisType;
  description: string;
  notes?: string | null;
  metrics: BenchmarkMetric[];
  model_input: SolveRequest;
  mesh_request: MeshRequest;
  solve_response: SolveResponse;
}

// ---------- Frontend model state ----------

/** Complete pre-processor model edited in the UI (geometry-attached BCs and loads). */
export interface FeaModel {
  analysisType: AnalysisType;
  keypoints: Keypoint[];
  members: MemberInput[];
  vertices: PolygonVertex[];
  meshMode: MeshSizingMode;
  defaultSubdivisions: number;
  defaultElementLength: number;
  elementSize: number;
  materials: MaterialProperties;
  materialsList: NamedMaterial[];
  defaultMaterialId: number;
  supports: DisplacementBC[];
  pointLoads: PointLoad[];
  distributedLoads: DistributedLoad1D[];
  edgeTractions: EdgeTraction[];
}
