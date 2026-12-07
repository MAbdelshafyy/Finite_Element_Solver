import type {
  BenchmarkResult,
  FeaModel,
  MaterialProperties,
  MeshData,
  NamedMaterial,
  SolveRequest,
  SolveResponse,
} from '../types/fea';
import type { PlaneStressField, PostViewOptions } from '../types/ui';
import { buildMeshRequest, type Vec2 } from './geometry';
import { DEFAULT_MATERIALS, getDefaultMaterial, MATERIAL_PALETTE } from './presets';

/** Strip UI-only fields (`id`, `name`, `color`) when building backend MaterialProperties. */
function cleanMaterialProps(mat: MaterialProperties): MaterialProperties {
  return {
    E: mat.E,
    A: mat.A ?? null,
    I: mat.I ?? null,
    c: mat.c ?? null,
    nu: mat.nu ?? null,
    t: mat.t ?? null,
  };
}

/** Build the POST /api/solve payload while preserving multi-material and member overrides. */
export function buildSolveRequest(
  model: FeaModel,
  mesh: MeshData | null,
  meshFresh: boolean,
): SolveRequest {
  const defMat = getDefaultMaterial(model);
  const materialsLibrary: NamedMaterial[] = model.materialsList.map((m) => ({
    id: m.id,
    name: m.name,
    ...cleanMaterialProps(m),
  }));

  const meshReq = buildMeshRequest(model);

  return {
    analysis_type: model.analysisType,
    materials: cleanMaterialProps(defMat),
    materials_library: materialsLibrary,
    mesh: meshFresh && mesh ? mesh : null,
    mesh_request: meshReq,
    members: model.members.map((m) => ({
      ...m,
      material_id: m.material_id ?? model.defaultMaterialId,
    })),
    supports: model.supports,
    point_loads: model.pointLoads,
    distributed_loads: model.distributedLoads,
    edge_tractions: model.edgeTractions,
  };
}

/** Convert a backend BenchmarkResult into a full UI FeaModel preserving Phase 2 schema invariants. */
export function benchmarkToFeaModel(bm: BenchmarkResult): FeaModel {
  const type = bm.analysis_type;
  const baseDefaults = DEFAULT_MATERIALS[type];
  const matProps: MaterialProperties = {
    ...baseDefaults,
    ...bm.model_input.materials,
  };

  const rawLib = bm.model_input.materials_library ?? [];
  const materialsList: NamedMaterial[] =
    rawLib.length > 0
      ? rawLib.map((m, idx) => ({
          ...baseDefaults,
          ...m,
          color: m.color ?? MATERIAL_PALETTE[idx % MATERIAL_PALETTE.length],
        }))
      : [
          {
            id: 1,
            name: 'Mat 1 — Benchmark Steel',
            color: MATERIAL_PALETTE[0],
            ...matProps,
          },
        ];

  const defaultMaterialId = materialsList[0]?.id ?? 1;
  const reqMembers = bm.mesh_request.members ?? bm.model_input.members ?? [];
  const firstSub = reqMembers.find((m) => m.n_subdivisions != null)?.n_subdivisions;
  const defaultSubdivisions =
    bm.mesh_request.default_subdivisions ?? firstSub ?? (type === 'truss' ? 1 : 4);

  return {
    analysisType: type,
    keypoints: (bm.mesh_request.keypoints ?? []).map((k) => ({ ...k })),
    members: reqMembers.map((m) => ({
      ...m,
      n_subdivisions: m.n_subdivisions ?? null,
      element_length: m.element_length ?? null,
      material_id: m.material_id ?? defaultMaterialId,
    })),
    vertices: (bm.mesh_request.vertices ?? []).map((v) => ({ ...v })),
    meshMode: type === 'plane_stress' ? 'length' : 'divisions',
    defaultSubdivisions,
    defaultElementLength: type === 'truss' ? 3.0 : 0.5,
    elementSize: bm.mesh_request.element_size ?? 0.1,
    materials: { ...matProps },
    materialsList,
    defaultMaterialId,
    supports: (bm.model_input.supports ?? []).map((s) => ({ ...s })),
    pointLoads: (bm.model_input.point_loads ?? []).map((p) => ({ ...p })),
    distributedLoads: (bm.model_input.distributed_loads ?? []).map((d) => ({
      ...d,
      qx_end: d.qx != null && d.qx_end == null ? d.qx : (d.qx_end ?? null),
    })),
    edgeTractions: (bm.model_input.edge_tractions ?? []).map((t) => ({ ...t })),
  };
}

/**
 * Compute auto-deformation scale factor matching ANSYS's `/DSCALE, AUTO` convention:
 * peak displacement spans 5% (`0.05`) of the largest bounding-box axis span `L_char`.
 */
export function computeAutoDeformScale(solution: SolveResponse | null): number {
  if (!solution || solution.mesh.nodes.length === 0) return 1;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of solution.mesh.nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y);
  }
  const lChar = Math.max(maxX - minX, maxY - minY, 1e-6);

  let maxDisp = 0;
  for (const d of solution.displacements) {
    const mag =
      solution.analysis_type === 'beam'
        ? Math.abs(d.uy)
        : solution.analysis_type === 'bar'
          ? Math.abs(d.ux)
          : Math.hypot(d.ux, d.uy);
    if (mag > maxDisp) maxDisp = mag;
  }
  if (solution.analysis_type === 'beam') {
    for (const pt of solution.beam_diagram) {
      const av = Math.abs(pt.v_deflection);
      if (av > maxDisp) maxDisp = av;
    }
  }

  if (maxDisp <= 1e-15) return 1;
  const raw = (0.05 * lChar) / maxDisp;
  return Number(raw.toPrecision(3));
}

/** Resolve effective world deformation scale (`1` in True Scale, `autoScale * multiplier` otherwise). */
export function resolveDeformScale(autoScale: number, postView: PostViewOptions): number {
  if (!postView.showDeformed) return 0;
  if (postView.trueScale) return 1;
  return autoScale * postView.deformMultiplier;
}

/**
 * Evaluate exact Euler-Bernoulli Hermite cubic shape functions (N1..N4) along a 1D beam element
 * in world coordinates: [x, y0 + deformScale * v(x)].
 */
export function sampleHermiteBeamElement(
  x1: number,
  x2: number,
  y0: number,
  v1: number,
  phi1: number,
  v2: number,
  phi2: number,
  deformScale: number,
  segments = 28,
): Vec2[] {
  const L = x2 - x1;
  const pts: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const xi = i / segments;
    const xi2 = xi * xi;
    const xi3 = xi2 * xi;
    const n1 = 1 - 3 * xi2 + 2 * xi3;
    const n2 = L * (xi - 2 * xi2 + xi3);
    const n3 = 3 * xi2 - 2 * xi3;
    const n4 = L * (-xi2 + xi3);
    const v = n1 * v1 + n2 * phi1 + n3 * v2 + n4 * phi2;
    pts.push([x1 + xi * L, y0 + deformScale * v]);
  }
  return pts;
}

// ---------- Engineering Colormap (Blue -> Cyan -> Green -> Yellow -> Red) ----------

const COLORMAP_STOPS: readonly [number, [number, number, number]][] = [
  [0.0, [37, 99, 235]], // #2563eb blue-600
  [0.25, [6, 182, 212]], // #06b6d4 cyan-500
  [0.5, [34, 197, 94]], // #22c55e green-500
  [0.75, [234, 179, 8]], // #eab308 yellow-500
  [1.0, [239, 68, 68]], // #ef4444 red-500
];

export const COLORBAR_CSS_GRADIENT =
  'linear-gradient(to top, #2563eb 0%, #06b6d4 25%, #22c55e 50%, #eab308 75%, #ef4444 100%)';

export function contourColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0.5));
  for (let i = 0; i < COLORMAP_STOPS.length - 1; i++) {
    const [t0, c0] = COLORMAP_STOPS[i];
    const [t1, c1] = COLORMAP_STOPS[i + 1];
    if (clamped >= t0 && clamped <= t1) {
      const u = (clamped - t0) / (t1 - t0);
      const r = Math.round(c0[0] + u * (c1[0] - c0[0]));
      const g = Math.round(c0[1] + u * (c1[1] - c0[1]));
      const b = Math.round(c0[2] + u * (c1[2] - c0[2]));
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return 'rgb(34, 197, 94)';
}

export interface ContourSummary {
  label: string;
  symbol: string;
  unitKind: 'stress' | 'length';
  min: number;
  max: number;
  isUniform: boolean;
  /** Map keyed by element_id -> scalar value in SI base units (Pa or m). */
  elementValues: Map<number, number>;
  /** Normalized [0..1] color string for an SI scalar value. */
  colorOf: (val: number) => string;
}

export const PLANE_STRESS_FIELDS: readonly {
  value: PlaneStressField;
  label: string;
  symbol: string;
}[] = [
  { value: 'von_mises', label: 'Von Mises (σ_vm)', symbol: 'σ_vm' },
  { value: 'sigma_x', label: 'Normal X (σ_x)', symbol: 'σ_x' },
  { value: 'sigma_y', label: 'Normal Y (σ_y)', symbol: 'σ_y' },
  { value: 'tau_xy', label: 'Shear XY (τ_xy)', symbol: 'τ_xy' },
  { value: 'u_mag', label: 'Displacement |u|', symbol: '|u|' },
];

export function extractContourSummary(
  solution: SolveResponse | null,
  planeStressField: PlaneStressField,
  smooth2D = false,
): ContourSummary | null {
  if (!solution) return null;
  const elementValues = new Map<number, number>();
  let label = 'Axial Stress';
  let symbol = 'σₓ';
  let unitKind: 'stress' | 'length' = 'stress';
  let rangeSamples: number[] = [];

  if (solution.analysis_type === 'bar' || solution.analysis_type === 'truss') {
    label = 'Axial Stress';
    symbol = 'σₓ';
    for (const er of solution.element_results_1d) {
      const v = er.axial_stress ?? 0;
      elementValues.set(er.element_id, v);
      rangeSamples.push(v);
    }
  } else if (solution.analysis_type === 'beam') {
    label = 'Max Bending Stress';
    symbol = 'σ_max';
    for (const er of solution.element_results_1d) {
      const v = er.max_bending_stress ?? 0;
      elementValues.set(er.element_id, v);
      rangeSamples.push(v);
    }
  } else {
    const meta =
      PLANE_STRESS_FIELDS.find((f) => f.value === planeStressField) ?? PLANE_STRESS_FIELDS[0];
    label = meta.label;
    symbol = meta.symbol;

    if (planeStressField === 'u_mag') {
      unitKind = 'length';
      const dispMap = new Map(solution.displacements.map((d) => [d.node_id, d.magnitude]));
      rangeSamples = solution.displacements.map((d) => d.magnitude);
      for (const el of solution.mesh.elements) {
        const vals = el.node_ids.map((nid) => dispMap.get(nid) ?? 0);
        const avg = vals.reduce((s, x) => s + x, 0) / Math.max(1, vals.length);
        elementValues.set(el.id, avg);
      }
    } else if (smooth2D && solution.nodal_stresses_2d.length > 0) {
      const nodalMap = new Map(solution.nodal_stresses_2d.map((ns) => [ns.node_id, ns]));
      const pick = (ns: (typeof solution.nodal_stresses_2d)[number]): number =>
        planeStressField === 'sigma_x'
          ? ns.sigma_x
          : planeStressField === 'sigma_y'
            ? ns.sigma_y
            : planeStressField === 'tau_xy'
              ? ns.tau_xy
              : ns.von_mises;
      rangeSamples = solution.nodal_stresses_2d.map(pick);
      for (const el of solution.mesh.elements) {
        const vals = el.node_ids.map((nid) => {
          const ns = nodalMap.get(nid);
          return ns ? pick(ns) : 0;
        });
        const avg = vals.reduce((s, x) => s + x, 0) / Math.max(1, vals.length);
        elementValues.set(el.id, avg);
      }
    } else {
      for (const er of solution.element_results_2d) {
        const v =
          planeStressField === 'sigma_x'
            ? er.sigma_x
            : planeStressField === 'sigma_y'
              ? er.sigma_y
              : planeStressField === 'tau_xy'
                ? er.tau_xy
                : er.von_mises;
        elementValues.set(er.element_id, v);
        rangeSamples.push(v);
      }
    }
  }

  if (rangeSamples.length === 0) {
    rangeSamples = [0];
  }
  const min = Math.min(...rangeSamples);
  const max = Math.max(...rangeSamples);
  const scaleRef = Math.max(1e-12, Math.abs(max), Math.abs(min));
  const isUniform = Math.abs(max - min) <= 1e-6 * scaleRef;

  const colorOf = (val: number): string => {
    if (isUniform) return contourColor(0.5);
    return contourColor((val - min) / (max - min));
  };

  return {
    label,
    symbol,
    unitKind,
    min: isUniform ? 0.5 * (min + max) : min,
    max: isUniform ? 0.5 * (min + max) : max,
    isUniform,
    elementValues,
    colorOf,
  };
}
