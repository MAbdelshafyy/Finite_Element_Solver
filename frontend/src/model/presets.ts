import type {
  AnalysisType,
  DisplacementBC,
  DofKey,
  FeaModel,
  MaterialProperties,
  MemberInput,
  NamedMaterial,
} from '../types/fea';

export const ANALYSIS_TYPES: AnalysisType[] = ['bar', 'truss', 'beam', 'plane_stress'];

export const ANALYSIS_INFO: Record<
  AnalysisType,
  { title: string; subtitle: string; dofs: string; description: string }
> = {
  bar: {
    title: 'Axial Bar',
    subtitle: '1D · 1 DOF / node',
    dofs: 'uₓ',
    description:
      '2-node linear bar elements along the x-axis with concentrated and (linearly) distributed axial loads.',
  },
  truss: {
    title: 'Planar Truss',
    subtitle: '2D · 2 DOF / node',
    dofs: 'uₓ, uᵧ',
    description: 'Pin-jointed axial members in the x–y plane with pin and roller supports.',
  },
  beam: {
    title: 'Euler–Bernoulli Beam',
    subtitle: '1D · 2 DOF / node',
    dofs: 'v, θ',
    description:
      'Hermite cubic beam elements with transverse forces, moments and uniform distributed loads.',
  },
  plane_stress: {
    title: '2D Plane Stress',
    subtitle: 'CST · 2 DOF / node',
    dofs: 'u, v',
    description:
      'Constant Strain Triangles meshed with Gmsh, vertex/edge constraints and edge tractions.',
  },
};

/** Active displacement DOFs per analysis type (as named in the backend schemas). */
export const DOF_KEYS: Record<AnalysisType, DofKey[]> = {
  bar: ['ux'],
  truss: ['ux', 'uy'],
  beam: ['uy', 'theta_z'],
  plane_stress: ['ux', 'uy'],
};

export const DOF_LABELS: Record<AnalysisType, Partial<Record<DofKey, string>>> = {
  bar: { ux: 'uₓ' },
  truss: { ux: 'uₓ', uy: 'uᵧ' },
  beam: { uy: 'v', theta_z: 'θ' },
  plane_stress: { ux: 'uₓ', uy: 'uᵧ' },
};

export const dofUnit = (k: DofKey): string => (k === 'theta_z' ? 'rad' : 'm');

export function usesMembers(type: AnalysisType): boolean {
  return type !== 'plane_stress';
}

/** Bar and beam members must lie on the x-axis. */
export function isAxisLocked(type: AnalysisType): boolean {
  return type === 'bar' || type === 'beam';
}

export interface SupportPreset {
  key: string;
  label: string;
  dofs: Partial<Record<DofKey, number>>;
}

export const SUPPORT_PRESETS: Record<AnalysisType, SupportPreset[]> = {
  bar: [{ key: 'fixed', label: 'Fixed (uₓ = 0)', dofs: { ux: 0 } }],
  truss: [
    { key: 'pin', label: 'Pin (uₓ = uᵧ = 0)', dofs: { ux: 0, uy: 0 } },
    { key: 'roller_y', label: 'Roller — restrains uᵧ', dofs: { uy: 0 } },
    { key: 'roller_x', label: 'Roller — restrains uₓ', dofs: { ux: 0 } },
  ],
  beam: [
    { key: 'fixed', label: 'Fixed (v = 0, θ = 0)', dofs: { uy: 0, theta_z: 0 } },
    { key: 'pin', label: 'Pin / Roller (v = 0)', dofs: { uy: 0 } },
    { key: 'guided', label: 'Guided (θ = 0)', dofs: { theta_z: 0 } },
  ],
  plane_stress: [
    { key: 'fixed', label: 'Fixed (uₓ = uᵧ = 0)', dofs: { ux: 0, uy: 0 } },
    { key: 'roller_x', label: 'Roller — restrains uₓ', dofs: { ux: 0 } },
    { key: 'roller_y', label: 'Roller — restrains uᵧ', dofs: { uy: 0 } },
  ],
};

/** Returns the preset key matching a BC exactly (all zero values), or 'custom'. */
export function matchPreset(type: AnalysisType, bc: DisplacementBC): string {
  const keys = DOF_KEYS[type];
  for (const p of SUPPORT_PRESETS[type]) {
    const ok = keys.every((k) => {
      const want = p.dofs[k];
      const have = bc[k];
      if (want === undefined) return have === null || have === undefined;
      return have === want;
    });
    if (ok) return p.key;
  }
  return 'custom';
}

export const DEFAULT_MATERIALS: Record<AnalysisType, MaterialProperties> = {
  bar: { E: 200e9, A: 1e-3 },
  truss: { E: 200e9, A: 1e-3 },
  beam: { E: 200e9, I: 2e-4, c: 0.15 },
  plane_stress: { E: 200e9, nu: 0.3, t: 0.01 },
};

export const MATERIAL_PALETTE = [
  '#38bdf8', // sky-400
  '#f59e0b', // amber-500
  '#a855f7', // purple-500
  '#10b981', // emerald-500
  '#f43f5e', // rose-500
  '#eab308', // yellow-500
] as const;

const PRESET_MAT_TEMPLATES: { name: string; E: number; nu: number }[] = [
  { name: 'Steel', E: 200e9, nu: 0.3 },
  { name: 'Aluminum', E: 70e9, nu: 0.33 },
  { name: 'Titanium', E: 110e9, nu: 0.34 },
  { name: 'Concrete', E: 30e9, nu: 0.2 },
];

export function createNextMaterial(type: AnalysisType, existing: NamedMaterial[]): NamedMaterial {
  const nextIdVal = existing.length ? Math.max(...existing.map((m) => m.id)) + 1 : 1;
  const idx = existing.length;
  const tpl = PRESET_MAT_TEMPLATES[idx];
  const base = DEFAULT_MATERIALS[type];
  return {
    ...base,
    id: nextIdVal,
    name: tpl ? `Mat ${nextIdVal} — ${tpl.name}` : `Mat ${nextIdVal}`,
    color: MATERIAL_PALETTE[idx % MATERIAL_PALETTE.length],
    E: tpl ? tpl.E : base.E,
    nu: type === 'plane_stress' ? (tpl ? tpl.nu : (base.nu ?? 0.3)) : base.nu,
  };
}

export function getDefaultMaterial(model: FeaModel): NamedMaterial {
  return (
    model.materialsList.find((m) => m.id === model.defaultMaterialId) ??
    model.materialsList[0] ?? {
      id: 1,
      name: 'Mat 1 — Steel',
      color: MATERIAL_PALETTE[0],
      ...model.materials,
    }
  );
}

export function getMemberMaterial(model: FeaModel, member: MemberInput): NamedMaterial {
  if (member.material_id != null) {
    const found = model.materialsList.find((m) => m.id === member.material_id);
    if (found) return found;
  }
  return getDefaultMaterial(model);
}

function baseModel(type: AnalysisType): FeaModel {
  const mat1: NamedMaterial = {
    id: 1,
    name: 'Mat 1 — Steel',
    color: MATERIAL_PALETTE[0],
    ...DEFAULT_MATERIALS[type],
  };
  return {
    analysisType: type,
    keypoints: [],
    members: [],
    vertices: [],
    meshMode: type === 'plane_stress' ? 'length' : 'divisions',
    defaultSubdivisions: type === 'truss' ? 1 : type === 'plane_stress' ? 20 : 4,
    defaultElementLength: type === 'truss' ? 3.0 : 0.5,
    elementSize: 0.1,
    materials: { ...DEFAULT_MATERIALS[type] },
    materialsList: [mat1],
    defaultMaterialId: 1,
    supports: [],
    pointLoads: [],
    distributedLoads: [],
    edgeTractions: [],
  };
}

/** Example starting model for each analysis type. */
export function createTemplate(type: AnalysisType): FeaModel {
  const base = baseModel(type);
  switch (type) {
    case 'bar':
      return {
        ...base,
        keypoints: [
          { id: 1, x: 0, y: 0 },
          { id: 2, x: 2, y: 0 },
        ],
        members: [{ id: 1, start_kp: 1, end_kp: 2, n_subdivisions: null }],
        supports: [{ keypoint_id: 1, ux: 0 }],
        pointLoads: [{ keypoint_id: 2, fx: 50e3, fy: 0, mz: 0 }],
        distributedLoads: [{ member_id: 1, qx: 100e3, qx_end: 100e3 }],
      };
    case 'truss':
      return {
        ...base,
        keypoints: [
          { id: 1, x: 0, y: 0 },
          { id: 2, x: 0, y: 3 },
          { id: 3, x: 3, y: 3 },
          { id: 4, x: 3, y: 0 },
        ],
        members: [
          { id: 1, start_kp: 1, end_kp: 2, n_subdivisions: null },
          { id: 2, start_kp: 1, end_kp: 3, n_subdivisions: null },
          { id: 3, start_kp: 1, end_kp: 4, n_subdivisions: null },
        ],
        supports: [
          { keypoint_id: 2, ux: 0, uy: 0 },
          { keypoint_id: 3, ux: 0, uy: 0 },
          { keypoint_id: 4, ux: 0, uy: 0 },
        ],
        pointLoads: [{ keypoint_id: 1, fx: 0, fy: -50e3, mz: 0 }],
      };
    case 'beam':
      return {
        ...base,
        keypoints: [
          { id: 1, x: 0, y: 0 },
          { id: 2, x: 4, y: 0 },
          { id: 3, x: 6, y: 0 },
        ],
        members: [
          { id: 1, start_kp: 1, end_kp: 2, n_subdivisions: null },
          { id: 2, start_kp: 2, end_kp: 3, n_subdivisions: null },
        ],
        supports: [
          { keypoint_id: 1, uy: 0 },
          { keypoint_id: 2, uy: 0 },
        ],
        pointLoads: [{ keypoint_id: 3, fx: 0, fy: -15e3, mz: 0 }],
        distributedLoads: [{ member_id: 1, wy: -10e3 }],
      };
    case 'plane_stress':
      return {
        ...base,
        elementSize: 0.1,
        vertices: [
          { id: 0, x: 0, y: 0 },
          { id: 1, x: 2, y: 0 },
          { id: 2, x: 2, y: 0.5 },
          { id: 3, x: 0.5, y: 0.5 },
          { id: 4, x: 0.5, y: 1.5 },
          { id: 5, x: 0, y: 1.5 },
        ],
        supports: [{ edge_index: 5, ux: 0, uy: 0 }],
        edgeTractions: [{ edge_index: 1, tx: 0, ty: -2e6 }],
      };
  }
}

/** Same type and material defaults but with no geometry, BCs or loads. */
export function createEmpty(type: AnalysisType): FeaModel {
  return baseModel(type);
}
