import type {
  AnalysisType,
  DisplacementBC,
  DistributedLoad1D,
  EdgeTraction,
  FeaModel,
  Keypoint,
  MaterialProperties,
  MemberInput,
  MeshData,
  MeshElement,
  MeshNode,
  MeshSizingMode,
  NamedMaterial,
  PointLoad,
  PolygonVertex,
} from '../types/fea';
import { geometrySignature } from './geometry';
import { ANALYSIS_TYPES, MATERIAL_PALETTE } from './presets';

export const FEA_PROJECT_SCHEMA_VERSION = 1 as const;
export const LOCAL_STORAGE_PROJECT_KEY = 'mini_ansys.saved_project.v1';

/**
 * Versioned client-side persistence format for Mini-ANSYS pre-processor projects.
 * Intentionally excludes solver results (`SolveResponse`) so saved files stay compact and canonical.
 */
export interface SavedFeaProject {
  schemaVersion: typeof FEA_PROJECT_SCHEMA_VERSION;
  savedAt: string;
  analysisType: AnalysisType;
  geometry: {
    keypoints: Keypoint[];
    members: MemberInput[];
    vertices: PolygonVertex[];
  };
  properties: {
    materials: MaterialProperties;
    materialsList: NamedMaterial[];
    defaultMaterialId: number;
  };
  meshSettings: {
    meshMode: MeshSizingMode;
    defaultSubdivisions: number;
    defaultElementLength: number;
    elementSize: number;
  };
  mesh: MeshData | null;
  meshSignature?: string | null;
  supports: DisplacementBC[];
  loads: {
    pointLoads: PointLoad[];
    distributedLoads: DistributedLoad1D[];
    edgeTractions: EdgeTraction[];
  };
}

export type ImportModelResult =
  | {
      ok: true;
      model: FeaModel;
      mesh: MeshData | null;
      meshedSig: string | null;
      project: SavedFeaProject;
    }
  | {
      ok: false;
      error: string;
    };

// ---------- Serialization & Download ----------

export function buildSavedProject(
  model: FeaModel,
  mesh: MeshData | null = null,
  meshedSig?: string | null,
): SavedFeaProject {
  const validMesh = mesh && mesh.analysis_type === model.analysisType ? cloneMesh(mesh) : null;
  const resolvedSig = validMesh ? (meshedSig ?? geometrySignature(model)) : null;

  return {
    schemaVersion: FEA_PROJECT_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    analysisType: model.analysisType,
    geometry: {
      keypoints: model.keypoints.map((k) => ({ id: k.id, x: k.x, y: k.y })),
      members: model.members.map((m) => ({
        id: m.id,
        start_kp: m.start_kp,
        end_kp: m.end_kp,
        n_subdivisions: m.n_subdivisions ?? null,
        element_length: m.element_length ?? null,
        E: m.E ?? null,
        A: m.A ?? null,
        I: m.I ?? null,
        c: m.c ?? null,
        material_id: m.material_id ?? null,
      })),
      vertices: model.vertices.map((v) => ({ id: v.id, x: v.x, y: v.y })),
    },
    properties: {
      materials: cloneMaterialProperties(model.materials),
      materialsList: model.materialsList.map((m, idx) => ({
        id: m.id,
        name: m.name,
        color: m.color ?? MATERIAL_PALETTE[idx % MATERIAL_PALETTE.length],
        ...cloneMaterialProperties(m),
      })),
      defaultMaterialId: model.defaultMaterialId,
    },
    meshSettings: {
      meshMode: model.meshMode,
      defaultSubdivisions: model.defaultSubdivisions,
      defaultElementLength: model.defaultElementLength,
      elementSize: model.elementSize,
    },
    mesh: validMesh,
    meshSignature: resolvedSig,
    supports: model.supports.map((s) => ({ ...s })),
    loads: {
      pointLoads: model.pointLoads.map((p) => ({ ...p })),
      distributedLoads: model.distributedLoads.map((d) => ({ ...d })),
      edgeTractions: model.edgeTractions.map((t) => ({ ...t })),
    },
  };
}

export function serializeModelToJson(
  model: FeaModel,
  mesh: MeshData | null = null,
  meshedSig?: string | null,
): string {
  return JSON.stringify(buildSavedProject(model, mesh, meshedSig), null, 2);
}

/**
 * Trigger a browser download of `<analysisType>-model.fea.json` formatted with 2-space indentation.
 */
export function exportModelToJson(
  model: FeaModel,
  mesh: MeshData | null = null,
  meshedSig?: string | null,
): string {
  const filename = `${model.analysisType}-model.fea.json`;
  const json = serializeModelToJson(model, mesh, meshedSig);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => URL.revokeObjectURL(url), 100);
  return filename;
}

// ---------- Validation & Import ----------

class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function expectObject(val: unknown, path: string): Record<string, unknown> {
  if (val === undefined) {
    throw new ValidationError(`Missing required field "${path}".`);
  }
  if (!isPlainObject(val)) {
    throw new ValidationError(`Invalid "${path}": expected an object.`);
  }
  return val;
}

function expectArray(val: unknown, path: string): unknown[] {
  if (val === undefined) {
    throw new ValidationError(`Missing required field "${path}".`);
  }
  if (!Array.isArray(val)) {
    throw new ValidationError(`Invalid "${path}": expected an array.`);
  }
  return val;
}

function expectFiniteNumber(val: unknown, path: string): number {
  if (val === undefined) {
    throw new ValidationError(`Missing required field "${path}".`);
  }
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new ValidationError(`Invalid "${path}": expected a finite number.`);
  }
  return val;
}

function expectPositiveNumber(val: unknown, path: string): number {
  const n = expectFiniteNumber(val, path);
  if (n <= 0) {
    throw new ValidationError(`Invalid "${path}": expected a positive number (> 0).`);
  }
  return n;
}

function expectOptionalNumber(val: unknown, path: string): number | null {
  if (val === undefined || val === null) return null;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new ValidationError(`Invalid "${path}": expected a finite number or null.`);
  }
  return val;
}

function expectOptionalPositiveNumber(val: unknown, path: string): number | null {
  const n = expectOptionalNumber(val, path);
  if (n !== null && n <= 0) {
    throw new ValidationError(`Invalid "${path}": expected a positive number (> 0) or null.`);
  }
  return n;
}

function parseMaterialProperties(raw: unknown, path: string): MaterialProperties {
  const obj = expectObject(raw, path);
  const E = expectPositiveNumber(obj.E, `${path}.E`);
  const A = expectOptionalPositiveNumber(obj.A, `${path}.A`);
  const I = expectOptionalPositiveNumber(obj.I, `${path}.I`);
  const c = expectOptionalPositiveNumber(obj.c, `${path}.c`);
  const nu = expectOptionalNumber(obj.nu, `${path}.nu`);
  if (nu !== null && (nu < 0 || nu >= 0.5)) {
    throw new ValidationError(`Invalid "${path}.nu": Poisson's ratio must satisfy 0 <= nu < 0.5.`);
  }
  const t = expectOptionalPositiveNumber(obj.t, `${path}.t`);
  return { E, A, I, c, nu, t };
}

function parseNamedMaterial(raw: unknown, path: string, idx: number): NamedMaterial {
  const obj = expectObject(raw, path);
  const id = expectFiniteNumber(obj.id, `${path}.id`);
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0) {
    throw new ValidationError(`Invalid "${path}.name": expected a non-empty string.`);
  }
  if (obj.color !== undefined && typeof obj.color !== 'string') {
    throw new ValidationError(`Invalid "${path}.color": expected a string.`);
  }
  const props = parseMaterialProperties(obj, path);
  return {
    id,
    name: obj.name,
    color: obj.color ?? MATERIAL_PALETTE[idx % MATERIAL_PALETTE.length],
    ...props,
  };
}

function parseKeypoint(raw: unknown, path: string): Keypoint {
  const obj = expectObject(raw, path);
  return {
    id: expectFiniteNumber(obj.id, `${path}.id`),
    x: expectFiniteNumber(obj.x, `${path}.x`),
    y: expectFiniteNumber(obj.y, `${path}.y`),
  };
}

function parseVertex(raw: unknown, path: string): PolygonVertex {
  const obj = expectObject(raw, path);
  return {
    id: expectFiniteNumber(obj.id, `${path}.id`),
    x: expectFiniteNumber(obj.x, `${path}.x`),
    y: expectFiniteNumber(obj.y, `${path}.y`),
  };
}

function parseMember(raw: unknown, path: string): MemberInput {
  const obj = expectObject(raw, path);
  const nSub = expectOptionalNumber(obj.n_subdivisions, `${path}.n_subdivisions`);
  if (nSub !== null && (!Number.isInteger(nSub) || nSub < 1)) {
    throw new ValidationError(`Invalid "${path}.n_subdivisions": expected an integer >= 1 or null.`);
  }
  return {
    id: expectFiniteNumber(obj.id, `${path}.id`),
    start_kp: expectFiniteNumber(obj.start_kp, `${path}.start_kp`),
    end_kp: expectFiniteNumber(obj.end_kp, `${path}.end_kp`),
    n_subdivisions: nSub,
    element_length: expectOptionalPositiveNumber(obj.element_length, `${path}.element_length`),
    E: expectOptionalPositiveNumber(obj.E, `${path}.E`),
    A: expectOptionalPositiveNumber(obj.A, `${path}.A`),
    I: expectOptionalPositiveNumber(obj.I, `${path}.I`),
    c: expectOptionalPositiveNumber(obj.c, `${path}.c`),
    material_id: expectOptionalNumber(obj.material_id, `${path}.material_id`),
  };
}

function parseSupport(raw: unknown, path: string): DisplacementBC {
  const obj = expectObject(raw, path);
  return {
    node_id: expectOptionalNumber(obj.node_id, `${path}.node_id`),
    keypoint_id: expectOptionalNumber(obj.keypoint_id, `${path}.keypoint_id`),
    vertex_id: expectOptionalNumber(obj.vertex_id, `${path}.vertex_id`),
    edge_index: expectOptionalNumber(obj.edge_index, `${path}.edge_index`),
    ux: expectOptionalNumber(obj.ux, `${path}.ux`),
    uy: expectOptionalNumber(obj.uy, `${path}.uy`),
    theta_z: expectOptionalNumber(obj.theta_z, `${path}.theta_z`),
  };
}

function parsePointLoad(raw: unknown, path: string): PointLoad {
  const obj = expectObject(raw, path);
  return {
    node_id: expectOptionalNumber(obj.node_id, `${path}.node_id`),
    keypoint_id: expectOptionalNumber(obj.keypoint_id, `${path}.keypoint_id`),
    vertex_id: expectOptionalNumber(obj.vertex_id, `${path}.vertex_id`),
    fx: expectFiniteNumber(obj.fx, `${path}.fx`),
    fy: expectFiniteNumber(obj.fy, `${path}.fy`),
    mz: expectFiniteNumber(obj.mz, `${path}.mz`),
  };
}

function parseDistributedLoad(raw: unknown, path: string): DistributedLoad1D {
  const obj = expectObject(raw, path);
  return {
    member_id: expectOptionalNumber(obj.member_id, `${path}.member_id`),
    element_id: expectOptionalNumber(obj.element_id, `${path}.element_id`),
    qx: expectOptionalNumber(obj.qx, `${path}.qx`),
    qx_end: expectOptionalNumber(obj.qx_end, `${path}.qx_end`),
    wy: expectOptionalNumber(obj.wy, `${path}.wy`),
  };
}

function parseEdgeTraction(raw: unknown, path: string): EdgeTraction {
  const obj = expectObject(raw, path);
  return {
    edge_index: expectFiniteNumber(obj.edge_index, `${path}.edge_index`),
    tx: expectFiniteNumber(obj.tx, `${path}.tx`),
    ty: expectFiniteNumber(obj.ty, `${path}.ty`),
  };
}

function parseNumberMap(raw: unknown, path: string): Record<string, number> {
  const obj = expectObject(raw, path);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = expectFiniteNumber(v, `${path}.${k}`);
  }
  return out;
}

function parseNumberArrayMap(raw: unknown, path: string): Record<string, number[]> {
  const obj = expectObject(raw, path);
  const out: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(obj)) {
    const arr = expectArray(v, `${path}.${k}`);
    out[k] = arr.map((item, i) => expectFiniteNumber(item, `${path}.${k}[${i}]`));
  }
  return out;
}

function parseEdgeSegmentsMap(raw: unknown, path: string): Record<string, [number, number][]> {
  const obj = expectObject(raw, path);
  const out: Record<string, [number, number][]> = {};
  for (const [k, v] of Object.entries(obj)) {
    const arr = expectArray(v, `${path}.${k}`);
    out[k] = arr.map((seg, i) => {
      const pair = expectArray(seg, `${path}.${k}[${i}]`);
      if (pair.length !== 2) {
        throw new ValidationError(`Invalid "${path}.${k}[${i}]": expected a 2-node segment pair.`);
      }
      return [
        expectFiniteNumber(pair[0], `${path}.${k}[${i}][0]`),
        expectFiniteNumber(pair[1], `${path}.${k}[${i}][1]`),
      ];
    });
  }
  return out;
}

function parseMeshData(raw: unknown, expectedType: AnalysisType): MeshData | null {
  if (raw === null || raw === undefined) return null;
  const obj = expectObject(raw, 'mesh');
  if (obj.analysis_type !== expectedType) {
    throw new ValidationError(
      `Invalid "mesh.analysis_type": expected "${expectedType}", got "${String(obj.analysis_type)}".`,
    );
  }
  const nodesRaw = expectArray(obj.nodes, 'mesh.nodes');
  const nodes: MeshNode[] = nodesRaw.map((n, i) => {
    const no = expectObject(n, `mesh.nodes[${i}]`);
    return {
      id: expectFiniteNumber(no.id, `mesh.nodes[${i}].id`),
      x: expectFiniteNumber(no.x, `mesh.nodes[${i}].x`),
      y: expectFiniteNumber(no.y, `mesh.nodes[${i}].y`),
    };
  });

  const elemsRaw = expectArray(obj.elements, 'mesh.elements');
  const elements: MeshElement[] = elemsRaw.map((el, i) => {
    const eo = expectObject(el, `mesh.elements[${i}]`);
    const nidsRaw = expectArray(eo.node_ids, `mesh.elements[${i}].node_ids`);
    if (nidsRaw.length < 2) {
      throw new ValidationError(
        `Invalid "mesh.elements[${i}].node_ids": element must connect at least 2 nodes.`,
      );
    }
    return {
      id: expectFiniteNumber(eo.id, `mesh.elements[${i}].id`),
      node_ids: nidsRaw.map((nid, j) =>
        expectFiniteNumber(nid, `mesh.elements[${i}].node_ids[${j}]`),
      ),
      member_id: expectOptionalNumber(eo.member_id, `mesh.elements[${i}].member_id`),
    };
  });

  return {
    analysis_type: expectedType,
    nodes,
    elements,
    keypoint_to_node:
      obj.keypoint_to_node !== undefined
        ? parseNumberMap(obj.keypoint_to_node, 'mesh.keypoint_to_node')
        : {},
    member_to_elements:
      obj.member_to_elements !== undefined
        ? parseNumberArrayMap(obj.member_to_elements, 'mesh.member_to_elements')
        : {},
    vertex_to_node:
      obj.vertex_to_node !== undefined
        ? parseNumberMap(obj.vertex_to_node, 'mesh.vertex_to_node')
        : {},
    edge_to_segments:
      obj.edge_to_segments !== undefined
        ? parseEdgeSegmentsMap(obj.edge_to_segments, 'mesh.edge_to_segments')
        : {},
  };
}

/**
 * Strictly parse and validate a `SavedFeaProject` JSON string into a hydrated `FeaModel` + optional `MeshData`.
 */
export function importModelFromJson(text: string): ImportModelResult {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, error: 'Project file is empty.' };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Malformed JSON file: ${detail}` };
  }

  try {
    if (!isPlainObject(raw)) {
      throw new ValidationError('Invalid project file: root JSON value must be an object.');
    }
    const root = raw;

    if (root.schemaVersion === undefined) {
      throw new ValidationError('Missing required field "schemaVersion".');
    }
    if (root.schemaVersion !== FEA_PROJECT_SCHEMA_VERSION) {
      throw new ValidationError(
        `Unsupported schemaVersion "${String(root.schemaVersion)}". Expected version ${FEA_PROJECT_SCHEMA_VERSION}.`,
      );
    }

    if (root.savedAt === undefined) {
      throw new ValidationError('Missing required field "savedAt".');
    }
    if (typeof root.savedAt !== 'string' || root.savedAt.trim().length === 0) {
      throw new ValidationError('Invalid "savedAt": expected an ISO timestamp string.');
    }

    if (root.analysisType === undefined) {
      throw new ValidationError('Missing required field "analysisType".');
    }
    if (
      typeof root.analysisType !== 'string' ||
      !(ANALYSIS_TYPES as readonly string[]).includes(root.analysisType)
    ) {
      throw new ValidationError(
        `Unsupported analysisType "${String(root.analysisType)}". Supported types: ${ANALYSIS_TYPES.join(', ')}.`,
      );
    }
    const analysisType = root.analysisType as AnalysisType;

    // Geometry
    const geomObj = expectObject(root.geometry, 'geometry');
    const keypoints = expectArray(geomObj.keypoints, 'geometry.keypoints').map((k, i) =>
      parseKeypoint(k, `geometry.keypoints[${i}]`),
    );
    const members = expectArray(geomObj.members, 'geometry.members').map((m, i) =>
      parseMember(m, `geometry.members[${i}]`),
    );
    const vertices = expectArray(geomObj.vertices, 'geometry.vertices').map((v, i) =>
      parseVertex(v, `geometry.vertices[${i}]`),
    );

    // Properties
    const propsObj = expectObject(root.properties, 'properties');
    const materials = parseMaterialProperties(propsObj.materials, 'properties.materials');
    const matListRaw = expectArray(propsObj.materialsList, 'properties.materialsList');
    if (matListRaw.length === 0) {
      throw new ValidationError(
        'Invalid "properties.materialsList": at least one material must be defined.',
      );
    }
    const materialsList = matListRaw.map((m, i) =>
      parseNamedMaterial(m, `properties.materialsList[${i}]`, i),
    );
    const defaultMaterialId = expectFiniteNumber(
      propsObj.defaultMaterialId,
      'properties.defaultMaterialId',
    );
    if (!materialsList.some((m) => m.id === defaultMaterialId)) {
      throw new ValidationError(
        `Invalid "properties.defaultMaterialId": material ID ${defaultMaterialId} was not found in materialsList.`,
      );
    }

    // Mesh settings
    const meshSettingsObj = expectObject(root.meshSettings, 'meshSettings');
    if (meshSettingsObj.meshMode === undefined) {
      throw new ValidationError('Missing required field "meshSettings.meshMode".');
    }
    if (meshSettingsObj.meshMode !== 'divisions' && meshSettingsObj.meshMode !== 'length') {
      throw new ValidationError(
        `Invalid "meshSettings.meshMode": expected "divisions" or "length", got "${String(meshSettingsObj.meshMode)}".`,
      );
    }
    const meshMode = meshSettingsObj.meshMode as MeshSizingMode;
    const defaultSubdivisions = expectPositiveNumber(
      meshSettingsObj.defaultSubdivisions,
      'meshSettings.defaultSubdivisions',
    );
    if (!Number.isInteger(defaultSubdivisions)) {
      throw new ValidationError(
        'Invalid "meshSettings.defaultSubdivisions": expected an integer >= 1.',
      );
    }
    const defaultElementLength = expectPositiveNumber(
      meshSettingsObj.defaultElementLength,
      'meshSettings.defaultElementLength',
    );
    const elementSize = expectPositiveNumber(
      meshSettingsObj.elementSize,
      'meshSettings.elementSize',
    );

    // Optional generated mesh
    const mesh = parseMeshData(root.mesh, analysisType);
    if (
      root.meshSignature !== undefined &&
      root.meshSignature !== null &&
      typeof root.meshSignature !== 'string'
    ) {
      throw new ValidationError('Invalid "meshSignature": expected a string or null.');
    }

    // Supports & Loads
    const supports = expectArray(root.supports, 'supports').map((s, i) =>
      parseSupport(s, `supports[${i}]`),
    );
    const loadsObj = expectObject(root.loads, 'loads');
    const pointLoads = expectArray(loadsObj.pointLoads, 'loads.pointLoads').map((p, i) =>
      parsePointLoad(p, `loads.pointLoads[${i}]`),
    );
    const distributedLoads = expectArray(loadsObj.distributedLoads, 'loads.distributedLoads').map(
      (d, i) => parseDistributedLoad(d, `loads.distributedLoads[${i}]`),
    );
    const edgeTractions = expectArray(loadsObj.edgeTractions, 'loads.edgeTractions').map((t, i) =>
      parseEdgeTraction(t, `loads.edgeTractions[${i}]`),
    );

    const model: FeaModel = {
      analysisType,
      keypoints,
      members,
      vertices,
      meshMode,
      defaultSubdivisions,
      defaultElementLength,
      elementSize,
      materials,
      materialsList,
      defaultMaterialId,
      supports,
      pointLoads,
      distributedLoads,
      edgeTractions,
    };

    const meshedSig = mesh
      ? typeof root.meshSignature === 'string'
        ? root.meshSignature
        : geometrySignature(model)
      : null;

    const project: SavedFeaProject = {
      schemaVersion: FEA_PROJECT_SCHEMA_VERSION,
      savedAt: root.savedAt,
      analysisType,
      geometry: { keypoints, members, vertices },
      properties: { materials, materialsList, defaultMaterialId },
      meshSettings: { meshMode, defaultSubdivisions, defaultElementLength, elementSize },
      mesh,
      meshSignature: meshedSig,
      supports,
      loads: { pointLoads, distributedLoads, edgeTractions },
    };

    return { ok: true, model, mesh, meshedSig, project };
  } catch (err) {
    if (err instanceof ValidationError) {
      return { ok: false, error: err.message };
    }
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Failed to load model: ${detail}` };
  }
}

// ---------- LocalStorage Persistence ----------

export function saveModelToLocalStorage(
  model: FeaModel,
  mesh: MeshData | null,
  meshedSig: string | null,
): void {
  try {
    const project = buildSavedProject(model, mesh, meshedSig);
    window.localStorage.setItem(LOCAL_STORAGE_PROJECT_KEY, JSON.stringify(project));
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}

export function loadModelFromLocalStorage(): {
  model: FeaModel;
  mesh: MeshData | null;
  meshedSig: string | null;
} | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_PROJECT_KEY);
    if (!raw) return null;
    const parsed = importModelFromJson(raw);
    if (!parsed.ok) {
      window.localStorage.removeItem(LOCAL_STORAGE_PROJECT_KEY);
      return null;
    }
    return {
      model: parsed.model,
      mesh: parsed.mesh,
      meshedSig: parsed.meshedSig,
    };
  } catch {
    return null;
  }
}

export function clearModelFromLocalStorage(): void {
  try {
    window.localStorage.removeItem(LOCAL_STORAGE_PROJECT_KEY);
  } catch {
    // Ignore storage access errors
  }
}

// ---------- Internal Cloners ----------

function cloneMaterialProperties(m: MaterialProperties): MaterialProperties {
  return {
    E: m.E,
    A: m.A ?? null,
    I: m.I ?? null,
    c: m.c ?? null,
    nu: m.nu ?? null,
    t: m.t ?? null,
  };
}

function cloneMesh(mesh: MeshData): MeshData {
  return {
    analysis_type: mesh.analysis_type,
    nodes: mesh.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })),
    elements: mesh.elements.map((el) => ({
      id: el.id,
      node_ids: [...el.node_ids],
      member_id: el.member_id ?? null,
    })),
    keypoint_to_node: { ...mesh.keypoint_to_node },
    member_to_elements: Object.fromEntries(
      Object.entries(mesh.member_to_elements).map(([k, v]) => [k, [...v]]),
    ),
    vertex_to_node: { ...mesh.vertex_to_node },
    edge_to_segments: Object.fromEntries(
      Object.entries(mesh.edge_to_segments).map(([k, v]) => [
        k,
        v.map((pair): [number, number] => [pair[0], pair[1]]),
      ]),
    ),
  };
}
