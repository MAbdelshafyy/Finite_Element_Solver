import type {
  DisplacementBC,
  FeaModel,
  Keypoint,
  MeshData,
  MeshRequest,
  PolygonVertex,
} from '../types/fea';
import type { CanvasSelection } from '../types/ui';
import { usesMembers } from './presets';

export type Vec2 = [number, number];

export interface GeometryIssue {
  level: 'error' | 'warning';
  message: string;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const EPS = 1e-9;

export function nextId(items: { id: number }[], start = 1): number {
  return items.length ? Math.max(...items.map((i) => i.id)) + 1 : start;
}

/** Build the /api/mesh payload from the UI model. */
export function buildMeshRequest(model: FeaModel): MeshRequest {
  if (model.analysisType === 'plane_stress') {
    let h = model.elementSize;
    if (model.meshMode === 'divisions' && model.vertices.length >= 2) {
      const b = modelBounds(model, null);
      if (b) {
        const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1e-6);
        h = span / Math.max(1, model.defaultSubdivisions);
      }
    }
    return {
      analysis_type: 'plane_stress',
      vertices: model.vertices,
      element_size: h,
    };
  }
  if (model.meshMode === 'length') {
    return {
      analysis_type: model.analysisType,
      keypoints: model.keypoints,
      members: model.members.map((m) => ({
        id: m.id,
        start_kp: m.start_kp,
        end_kp: m.end_kp,
        n_subdivisions: null,
        element_length: m.element_length ?? null,
        material_id: m.material_id ?? model.defaultMaterialId,
      })),
      default_subdivisions: null,
      default_element_length: model.defaultElementLength,
    };
  }
  return {
    analysis_type: model.analysisType,
    keypoints: model.keypoints,
    members: model.members.map((m) => ({
      id: m.id,
      start_kp: m.start_kp,
      end_kp: m.end_kp,
      n_subdivisions: m.n_subdivisions ?? null,
      element_length: null,
      material_id: m.material_id ?? model.defaultMaterialId,
    })),
    default_subdivisions: model.defaultSubdivisions,
    default_element_length: null,
  };
}

/** Signature of everything that affects the mesh; used to detect a stale mesh. */
export function geometrySignature(model: FeaModel): string {
  return JSON.stringify(buildMeshRequest(model));
}

export function memberLength(model: FeaModel, memberId: number): number {
  const m = model.members.find((mm) => mm.id === memberId);
  if (!m) return 0;
  const a = model.keypoints.find((k) => k.id === m.start_kp);
  const b = model.keypoints.find((k) => k.id === m.end_kp);
  if (!a || !b) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

// ---------- Polygon helpers ----------

export function polygonSignedArea(verts: { x: number; y: number }[]): number {
  let a2 = 0;
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const p = verts[i];
    const q = verts[(i + 1) % n];
    a2 += p.x * q.y - q.x * p.y;
  }
  return 0.5 * a2;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsCross(
  p1: PolygonVertex,
  p2: PolygonVertex,
  p3: PolygonVertex,
  p4: PolygonVertex,
): boolean {
  const d1 = orient(p3.x, p3.y, p4.x, p4.y, p1.x, p1.y);
  const d2 = orient(p3.x, p3.y, p4.x, p4.y, p2.x, p2.y);
  const d3 = orient(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
  const d4 = orient(p1.x, p1.y, p2.x, p2.y, p4.x, p4.y);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

export function polygonSelfIntersects(verts: PolygonVertex[]): boolean {
  const n = verts.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // skip adjacent edges (they share a vertex)
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsCross(verts[i], verts[(i + 1) % n], verts[j], verts[(j + 1) % n])) return true;
    }
  }
  return false;
}

export function pointInPolygon(x: number, y: number, verts: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const a = verts[i];
    const b = verts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Outward unit normal of polygon edge i (v_i -> v_{i+1}), honouring CW/CCW orientation. */
export function edgeOutwardNormal(verts: PolygonVertex[], i: number): Vec2 {
  const n = verts.length;
  if (n < 2) return [0, -1];
  const a = verts[i % n];
  const b = verts[(i + 1) % n];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L < EPS) return [0, -1];
  const ccw = polygonSignedArea(verts) >= 0;
  return ccw ? [dy / L, -dx / L] : [-dy / L, dx / L];
}

/** Average outward direction at polygon vertex index i. */
export function vertexOutward(verts: PolygonVertex[], i: number): Vec2 {
  const n = verts.length;
  if (n < 3) return [0, -1];
  const n1 = edgeOutwardNormal(verts, (i - 1 + n) % n);
  const n2 = edgeOutwardNormal(verts, i);
  const sx = n1[0] + n2[0];
  const sy = n1[1] + n2[1];
  const L = Math.hypot(sx, sy);
  return L < 1e-6 ? n2 : [sx / L, sy / L];
}

export function edgeSamplePoints(verts: PolygonVertex[], i: number, segments = 6): Vec2[] {
  const n = verts.length;
  if (n < 2) return [];
  const a = verts[i % n];
  const b = verts[(i + 1) % n];
  const pts: Vec2[] = [];
  for (let k = 0; k <= segments; k++) {
    const t = k / segments;
    pts.push([a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)]);
  }
  return pts;
}

/**
 * Preferred "outside" direction at a point of a 1D frame: opposite to the sum of the unit
 * directions of the members meeting there. Used to place support symbols and load arrows
 * so they do not overlap the structure.
 */
export function outward1D(model: FeaModel, x: number, y: number): Vec2 {
  const kps = new Map<number, Keypoint>(model.keypoints.map((k) => [k.id, k]));
  let sx = 0;
  let sy = 0;
  for (const m of model.members) {
    const a = kps.get(m.start_kp);
    const b = kps.get(m.end_kp);
    if (!a || !b) continue;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < EPS) continue;
    const ux = (b.x - a.x) / L;
    const uy = (b.y - a.y) / L;
    if (Math.hypot(a.x - x, a.y - y) < 1e-9) {
      sx += ux;
      sy += uy;
    } else if (Math.hypot(b.x - x, b.y - y) < 1e-9) {
      sx -= ux;
      sy -= uy;
    }
  }
  const L = Math.hypot(sx, sy);
  if (L < 1e-6) return [0, -1];
  return [-sx / L, -sy / L];
}

// ---------- Bounds ----------

export function modelBounds(model: FeaModel, mesh: MeshData | null): Bounds | null {
  const pts: { x: number; y: number }[] = usesMembers(model.analysisType)
    ? [...model.keypoints]
    : [...model.vertices];
  if (mesh) pts.push(...mesh.nodes);
  if (pts.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, maxX, minY, maxY };
}

// ---------- Validation ----------

export function validateGeometry(model: FeaModel): GeometryIssue[] {
  const issues: GeometryIssue[] = [];
  const err = (message: string) => issues.push({ level: 'error', message });
  const warn = (message: string) => issues.push({ level: 'warning', message });

  if (model.analysisType === 'plane_stress') {
    const v = model.vertices;
    if (v.length < 3) {
      err('At least 3 vertices are required to define a closed 2D region.');
      return issues;
    }
    for (let i = 0; i < v.length; i++) {
      const a = v[i];
      const b = v[(i + 1) % v.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < EPS) {
        err(`Edge E${i} has zero length (V${a.id} and V${b.id} coincide).`);
      }
    }
    if (Math.abs(polygonSignedArea(v)) < 1e-12) err('The polygon encloses zero area.');
    if (polygonSelfIntersects(v)) {
      err('Polygon edges intersect. Order the vertices so the boundary does not cross itself.');
    }
    return issues;
  }

  const kpIds = new Set(model.keypoints.map((k) => k.id));
  if (model.keypoints.length < 2) err('Define at least two keypoints.');
  if (model.members.length === 0) err('Connect keypoints with at least one member.');

  const seenPairs = new Set<string>();
  for (const m of model.members) {
    if (!kpIds.has(m.start_kp) || !kpIds.has(m.end_kp)) {
      err(`Member M${m.id} references a missing keypoint.`);
      continue;
    }
    if (m.start_kp === m.end_kp || memberLength(model, m.id) < EPS) {
      err(`Member M${m.id} has zero length.`);
    }
    const key = [m.start_kp, m.end_kp].sort((p, q) => p - q).join('-');
    if (seenPairs.has(key)) warn(`Member M${m.id} duplicates another member between the same keypoints.`);
    seenPairs.add(key);
  }

  const used = new Set<number>();
  for (const m of model.members) {
    used.add(m.start_kp);
    used.add(m.end_kp);
  }
  for (const k of model.keypoints) {
    if (!used.has(k.id)) warn(`Keypoint K${k.id} is not connected to any member and will not be meshed.`);
  }
  return issues;
}

// ---------- Cascading edits ----------

export function deleteKeypoint(model: FeaModel, id: number): FeaModel {
  const removedMembers = new Set(
    model.members.filter((m) => m.start_kp === id || m.end_kp === id).map((m) => m.id),
  );
  return {
    ...model,
    keypoints: model.keypoints.filter((k) => k.id !== id),
    members: model.members.filter((m) => !removedMembers.has(m.id)),
    supports: model.supports.filter((s) => s.keypoint_id !== id),
    pointLoads: model.pointLoads.filter((p) => p.keypoint_id !== id),
    distributedLoads: model.distributedLoads.filter(
      (d) => d.member_id == null || !removedMembers.has(d.member_id),
    ),
  };
}

export function deleteMember(model: FeaModel, id: number): FeaModel {
  return {
    ...model,
    members: model.members.filter((m) => m.id !== id),
    distributedLoads: model.distributedLoads.filter((d) => d.member_id !== id),
  };
}

/**
 * Remove polygon vertex at array index i. The two edges meeting at the vertex merge into one,
 * so BCs/tractions on those edges are dropped and higher edge indices shift down by one.
 */
export function deleteVertex(model: FeaModel, index: number): FeaModel {
  const n = model.vertices.length;
  const removed = model.vertices[index];
  if (!removed) return model;
  const prev = (index - 1 + n) % n;
  const remap = (e: number): number | null => {
    if (e === index || e === prev) return null;
    return e > index ? e - 1 : e;
  };
  const supports: DisplacementBC[] = [];
  for (const s of model.supports) {
    if (s.vertex_id === removed.id) continue;
    if (s.edge_index != null) {
      const ne = remap(s.edge_index);
      if (ne === null) continue;
      supports.push({ ...s, edge_index: ne });
    } else {
      supports.push(s);
    }
  }
  const edgeTractions = model.edgeTractions.flatMap((t) => {
    const ne = remap(t.edge_index);
    return ne === null ? [] : [{ ...t, edge_index: ne }];
  });
  return {
    ...model,
    vertices: model.vertices.filter((_, i) => i !== index),
    supports,
    edgeTractions,
    pointLoads: model.pointLoads.filter((p) => p.vertex_id !== removed.id),
  };
}

export function deleteVertexById(model: FeaModel, vertexId: number): FeaModel {
  const index = model.vertices.findIndex((v) => v.id === vertexId);
  if (index < 0) return model;
  return deleteVertex(model, index);
}

export function deleteCanvasSelection(model: FeaModel, selection: CanvasSelection): FeaModel {
  if (selection.type === 'keypoint') return deleteKeypoint(model, selection.id);
  if (selection.type === 'member') return deleteMember(model, selection.id);
  return deleteVertexById(model, selection.id);
}

export function isSelectionValid(model: FeaModel, selection: CanvasSelection | null): boolean {
  if (!selection) return false;
  if (usesMembers(model.analysisType)) {
    if (selection.type === 'keypoint') return model.keypoints.some((k) => k.id === selection.id);
    if (selection.type === 'member') return model.members.some((m) => m.id === selection.id);
    return false;
  }
  if (selection.type === 'vertex') return model.vertices.some((v) => v.id === selection.id);
  return false;
}
