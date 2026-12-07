import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DisplacementBC,
  FeaModel,
  Keypoint,
  MeshData,
  PointLoad,
  SolveResponse,
} from '../types/fea';
import type {
  CanvasSelection,
  Hover,
  LengthUnit,
  MeshStatus,
  PlaneStressField,
  PostViewOptions,
  ToolMode,
  UnitSystem,
  ViewOptions,
} from '../types/ui';
import {
  getDefaultMaterial,
  getMemberMaterial,
  isAxisLocked,
  MATERIAL_PALETTE,
  usesMembers,
} from '../model/presets';
import {
  edgeOutwardNormal,
  edgeSamplePoints,
  modelBounds,
  nextId,
  outward1D,
  pointInPolygon,
  vertexOutward,
  type Vec2,
} from '../model/geometry';
import {
  COLORBAR_CSS_GRADIENT,
  computeAutoDeformScale,
  extractContourSummary,
  PLANE_STRESS_FIELDS,
  resolveDeformScale,
  sampleHermiteBeamElement,
} from '../model/solve';
import { formatNum, formatSI } from '../utils/format';
import {
  cleanScale,
  formatForce,
  formatLength,
  formatLineLoad,
  formatMoment,
  formatStress,
  lengthFactor,
} from '../utils/units';
import { SegmentedToggle } from './ui';

interface Props {
  model: FeaModel;
  updateModel: (fn: (m: FeaModel) => FeaModel) => void;
  mesh: MeshData | null;
  meshStatus: MeshStatus;
  meshing: boolean;
  onMesh: () => void;
  solution: SolveResponse | null;
  postView: PostViewOptions;
  onChangePostView: (patch: Partial<PostViewOptions>) => void;
  tool: ToolMode;
  onChangeTool: (t: ToolMode) => void;
  selection: CanvasSelection | null;
  onChangeSelection: (sel: CanvasSelection | null) => void;
  view: ViewOptions;
  onChangeView: (patch: Partial<ViewOptions>) => void;
  units: UnitSystem;
  onChangeUnits: (patch: Partial<UnitSystem>) => void;
  fitTrigger: number;
}

const GRID_UNIT_OPTIONS: readonly { value: LengthUnit; label: string }[] = [
  { value: 'm', label: 'm' },
  { value: 'mm', label: 'mm' },
];

const CLICK_THRESHOLD_PX = 5;
const POINT_SELECT_RADIUS_PX = 12;
const MEMBER_SELECT_TOL_PX = 9;

interface Camera {
  cx: number;
  cy: number;
  scale: number; // CSS px per world meter
}

function niceGridStep(pxPerMeter: number): number {
  const targetWorld = 90 / Math.max(pxPerMeter, 1e-6);
  const exp = Math.floor(Math.log10(targetWorld));
  const base = Math.pow(10, exp);
  const frac = targetWorld / base;
  if (frac <= 1.5) return base;
  if (frac <= 3.5) return 2 * base;
  if (frac <= 7.5) return 5 * base;
  return 10 * base;
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fg: string,
  bg = 'rgba(2, 6, 23, 0.86)',
  border = 'rgba(71, 85, 105, 0.7)',
) {
  ctx.save();
  ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const metrics = ctx.measureText(text);
  const padX = 5;
  const h = 16;
  const w = metrics.width + padX * 2;
  const rx = x - w / 2;
  const ry = y - h / 2;

  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 4);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawArrowScreen(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth = 2,
  headLen = 8,
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const hl = Math.min(headLen, len * 0.55);
  const hw = hl * 0.52;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - ux * hl * 0.65, y2 - uy * hl * 0.65);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - ux * hl + px * hw, y2 - uy * hl + py * hw);
  ctx.lineTo(x2 - ux * hl - px * hw, y2 - uy * hl - py * hw);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSelectedPointRing(ctx: CanvasRenderingContext2D, sx: number, sy: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, 14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(34, 211, 238, 0.22)';
  ctx.fill();

  ctx.shadowColor = '#22d3ee';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(sx, sy, 10.5, 0, Math.PI * 2);
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

function drawSelectedPolylineHighlight(
  ctx: CanvasRenderingContext2D,
  pts: Vec2[],
  coreWidth = 3.6,
) {
  if (pts.length < 2) return;
  const trace = () => {
    ctx.beginPath();
    pts.forEach(([x, y], idx) => {
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.shadowColor = '#22d3ee';
  ctx.shadowBlur = 15;
  trace();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.36)';
  ctx.lineWidth = coreWidth + 9.5;
  ctx.stroke();

  ctx.shadowBlur = 6;
  trace();
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = coreWidth + 4;
  ctx.stroke();

  ctx.shadowBlur = 0;
  trace();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = Math.max(2, coreWidth * 0.65);
  ctx.stroke();

  ctx.restore();
}

type SupportSymbolKind = 'fixed' | 'pin' | 'roller_y' | 'roller_x' | 'guided';

function classifySupport(type: FeaModel['analysisType'], bc: DisplacementBC): SupportSymbolKind {
  if (type === 'bar') return 'fixed';
  if (type === 'beam') {
    if (bc.uy != null && bc.theta_z != null) return 'fixed';
    if (bc.uy != null) return 'pin';
    return 'guided';
  }
  if (bc.ux != null && bc.uy != null) {
    return type === 'truss' ? 'pin' : 'fixed';
  }
  if (bc.uy != null) return 'roller_y';
  return 'roller_x';
}

/**
 * Draw an engineering support symbol anchored at screen point (sx, sy), extending toward
 * screen-space outward unit vector (ox, oy). Note screen +y is downward!
 */
function drawSupportSymbol(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  outScreen: Vec2,
  kind: SupportSymbolKind,
  scale = 1,
) {
  let [ox, oy] = outScreen;
  const olen = Math.hypot(ox, oy);
  if (olen < 1e-6) {
    ox = 0;
    oy = 1;
  } else {
    ox /= olen;
    oy /= olen;
  }
  // Force rollers to orient along their restrained axis
  if (kind === 'roller_y') {
    ox = 0;
    oy = oy < 0 ? -1 : 1;
  } else if (kind === 'roller_x') {
    oy = 0;
    ox = ox < 0 ? -1 : 1;
  }

  const tx = -oy;
  const ty = ox;
  const color = '#34d399'; // emerald-400

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
  ctx.lineWidth = 1.75;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'fixed') {
    const halfW = 13 * scale;
    ctx.beginPath();
    ctx.moveTo(sx - tx * halfW, sy - ty * halfW);
    ctx.lineTo(sx + tx * halfW, sy + ty * halfW);
    ctx.stroke();

    const hatchLen = 7.5 * scale;
    for (let i = -2; i <= 2; i++) {
      const bx = sx + tx * (i * 5 * scale);
      const by = sy + ty * (i * 5 * scale);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(
        bx + ox * hatchLen - tx * 3.5 * scale,
        by + oy * hatchLen - ty * 3.5 * scale,
      );
      ctx.stroke();
    }
  } else if (kind === 'pin') {
    const h = 14 * scale;
    const halfW = 9.5 * scale;
    const bx = sx + ox * h;
    const by = sy + oy * h;

    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(bx - tx * halfW, by - ty * halfW);
    ctx.lineTo(bx + tx * halfW, by + ty * halfW);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Ground line + hatch
    const gw = 13 * scale;
    ctx.beginPath();
    ctx.moveTo(bx - tx * gw, by - ty * gw);
    ctx.lineTo(bx + tx * gw, by + ty * gw);
    ctx.stroke();
    for (let i = -2; i <= 2; i++) {
      const hx = bx + tx * (i * 4.8 * scale);
      const hy = by + ty * (i * 4.8 * scale);
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx + ox * 5 * scale - tx * 2.5 * scale, hy + oy * 5 * scale - ty * 2.5 * scale);
      ctx.stroke();
    }
  } else if (kind === 'roller_y' || kind === 'roller_x') {
    const h = 11 * scale;
    const halfW = 8.5 * scale;
    const r = 2.6 * scale;
    const bx = sx + ox * h;
    const by = sy + oy * h;

    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(bx - tx * halfW, by - ty * halfW);
    ctx.lineTo(bx + tx * halfW, by + ty * halfW);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    for (const sgn of [-0.52, 0.52]) {
      const cx = bx + ox * (r + 1) + tx * (halfW * sgn);
      const cy = by + oy * (r + 1) + ty * (halfW * sgn);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    const gx = bx + ox * (2 * r + 2.2);
    const gy = by + oy * (2 * r + 2.2);
    const gw = 12 * scale;
    ctx.beginPath();
    ctx.moveTo(gx - tx * gw, gy - ty * gw);
    ctx.lineTo(gx + tx * gw, gy + ty * gw);
    ctx.stroke();
  } else {
    // Guided rotation restraint
    const halfW = 10 * scale;
    ctx.beginPath();
    ctx.moveTo(sx - 4 * scale, sy - halfW);
    ctx.lineTo(sx - 4 * scale, sy + halfW);
    ctx.moveTo(sx + 4 * scale, sy - halfW);
    ctx.lineTo(sx + 4 * scale, sy + halfW);
    ctx.stroke();
  }

  ctx.restore();
}

export default function Viewport2D({
  model,
  updateModel,
  mesh,
  meshStatus,
  meshing,
  onMesh,
  solution,
  postView,
  onChangePostView,
  tool,
  onChangeTool,
  selection,
  onChangeSelection,
  view,
  onChangeView,
  units,
  onChangeUnits,
  fitTrigger,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [cam, setCam] = useState<Camera>({ cx: 1.5, cy: 0.75, scale: 140 });
  const [cursorWorld, setCursorWorld] = useState<Vec2 | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [memberStartKp, setMemberStartKp] = useState<number | null>(null);

  const activeSolution =
    solution && solution.analysis_type === model.analysisType ? solution : null;

  const autoScale = useMemo(
    () => computeAutoDeformScale(activeSolution),
    [activeSolution],
  );

  const effScale = activeSolution ? resolveDeformScale(autoScale, postView) : 0;
  const isTrueActive = postView.showDeformed && postView.trueScale;
  const isAutoActive =
    postView.showDeformed &&
    !postView.trueScale &&
    Math.abs(postView.deformMultiplier - 1) < 1e-6;
  const sliderVal = postView.trueScale
    ? Math.min(3, Math.max(0, 1 / Math.max(autoScale, 1e-9)))
    : postView.deformMultiplier;

  const contour = useMemo(
    () => extractContourSummary(activeSolution, postView.planeStressField, postView.smooth2D),
    [activeSolution, postView.planeStressField, postView.smooth2D],
  );

  const dispMap = useMemo(
    () =>
      activeSolution
        ? new Map(activeSolution.displacements.map((d) => [d.node_id, d]))
        : new Map(),
    [activeSolution],
  );

  const nodeWorldPos = useCallback(
    (nid: number, baseMesh: MeshData): Vec2 | null => {
      const n = baseMesh.nodes[nid];
      if (!n) return null;
      if (!activeSolution || effScale === 0) return [n.x, n.y];
      const d = dispMap.get(nid);
      if (!d) return [n.x, n.y];
      if (activeSolution.analysis_type === 'beam') {
        return [n.x, n.y + effScale * d.uy];
      }
      if (activeSolution.analysis_type === 'bar') {
        return [n.x + effScale * d.ux, n.y];
      }
      return [n.x + effScale * d.ux, n.y + effScale * d.uy];
    },
    [activeSolution, effScale, dispMap],
  );

  const dragRef = useRef<{
    active: boolean;
    button: number;
    canPan: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    startCx: number;
    startCy: number;
  }>({
    active: false,
    button: 0,
    canPan: false,
    moved: false,
    startX: 0,
    startY: 0,
    startCx: 0,
    startCy: 0,
  });

  // Reset pending member start if switching tools or model types
  useEffect(() => {
    setMemberStartKp(null);
  }, [tool, model.analysisType]);

  // ResizeObserver for crisp responsive DPI canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setSize({ w: Math.round(r.width), h: Math.round(r.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = useCallback(() => {
    const b = modelBounds(model, mesh);
    const padPx = 110;
    const availW = Math.max(160, size.w - padPx * 2);
    const availH = Math.max(140, size.h - padPx * 2);
    if (!b) {
      setCam({ cx: 1, cy: 0.5, scale: 140 });
      return;
    }
    const spanX = Math.max(b.maxX - b.minX, 0.8);
    const spanY = Math.max(b.maxY - b.minY, spanX * 0.45, 0.8);
    const scale = Math.max(15, Math.min(2000, Math.min(availW / spanX, availH / spanY)));
    setCam({
      cx: 0.5 * (b.minX + b.maxX),
      cy: 0.5 * (b.minY + b.maxY),
      scale,
    });
  }, [model, mesh, size.w, size.h]);

  useEffect(() => {
    fitView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, size.w === 800]);

  const worldToScreen = useCallback(
    (wx: number, wy: number): Vec2 => [
      size.w / 2 + (wx - cam.cx) * cam.scale,
      size.h / 2 - (wy - cam.cy) * cam.scale,
    ],
    [size.w, size.h, cam],
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Vec2 => [
      cam.cx + (sx - size.w / 2) / cam.scale,
      cam.cy - (sy - size.h / 2) / cam.scale,
    ],
    [size.w, size.h, cam],
  );

  const majorStep = useMemo(() => niceGridStep(cam.scale), [cam.scale]);
  const snapStep = majorStep / 5;

  const snapWorld = useCallback(
    (wx: number, wy: number): Vec2 => {
      let x = wx;
      let y = wy;
      if (view.snap) {
        x = Math.round(x / snapStep) * snapStep;
        y = Math.round(y / snapStep) * snapStep;
        // clean floating rounding noise
        x = Number(x.toPrecision(10));
        y = Number(y.toPrecision(10));
      } else {
        x = Number(x.toFixed(4));
        y = Number(y.toFixed(4));
      }
      if (isAxisLocked(model.analysisType)) y = 0;
      return [x, y];
    },
    [view.snap, snapStep, model.analysisType],
  );

  const hitTest = useCallback(
    (sx: number, sy: number): Hover | null => {
      const [wx, wy] = screenToWorld(sx, sy);
      const is1D = usesMembers(model.analysisType);

      // Post-solve node & element inspection takes priority in Pan/Inspect mode
      if (activeSolution && tool === 'select') {
        const sMesh = activeSolution.mesh;
        for (const n of sMesh.nodes) {
          const p = nodeWorldPos(n.id, sMesh);
          if (!p) continue;
          const [nx, ny] = worldToScreen(p[0], p[1]);
          if (Math.hypot(sx - nx, sy - ny) <= 8) return { kind: 'node', id: n.id };
        }
        if (is1D) {
          for (const el of sMesh.elements) {
            const n0 = sMesh.nodes[el.node_ids[0]];
            const n1 = sMesh.nodes[el.node_ids[1]];
            if (!n0 || !n1) continue;
            if (activeSolution.analysis_type === 'beam' && effScale !== 0) {
              const d0 = dispMap.get(n0.id);
              const d1 = dispMap.get(n1.id);
              const curve = sampleHermiteBeamElement(
                n0.x,
                n1.x,
                n0.y,
                d0?.uy ?? 0,
                d0?.theta_z ?? 0,
                d1?.uy ?? 0,
                d1?.theta_z ?? 0,
                effScale,
                10,
              );
              for (let k = 0; k < curve.length - 1; k++) {
                const [ax, ay] = worldToScreen(curve[k][0], curve[k][1]);
                const [bx, by] = worldToScreen(curve[k + 1][0], curve[k + 1][1]);
                if (distToSegment(sx, sy, ax, ay, bx, by) <= 7.5) {
                  return { kind: 'element', id: el.id };
                }
              }
            } else {
              const p0 = nodeWorldPos(n0.id, sMesh);
              const p1 = nodeWorldPos(n1.id, sMesh);
              if (!p0 || !p1) continue;
              const [ax, ay] = worldToScreen(p0[0], p0[1]);
              const [bx, by] = worldToScreen(p1[0], p1[1]);
              if (distToSegment(sx, sy, ax, ay, bx, by) <= 7.5) {
                return { kind: 'element', id: el.id };
              }
            }
          }
        } else {
          for (const el of sMesh.elements) {
            const [i0, i1, i2] = el.node_ids;
            const p0 = nodeWorldPos(i0, sMesh);
            const p1 = nodeWorldPos(i1, sMesh);
            const p2 = nodeWorldPos(i2, sMesh);
            if (
              p0 &&
              p1 &&
              p2 &&
              pointInTriangle(wx, wy, p0[0], p0[1], p1[0], p1[1], p2[0], p2[1])
            ) {
              return { kind: 'element', id: el.id };
            }
          }
        }
      }

      // 1. Keypoints / Vertices (highest priority for clicking)
      if (is1D) {
        for (const k of model.keypoints) {
          const [kx, ky] = worldToScreen(k.x, k.y);
          if (Math.hypot(sx - kx, sy - ky) <= 10) return { kind: 'keypoint', id: k.id };
        }
      } else {
        for (let i = 0; i < model.vertices.length; i++) {
          const v = model.vertices[i];
          const [vx, vy] = worldToScreen(v.x, v.y);
          if (Math.hypot(sx - vx, sy - vy) <= 10) return { kind: 'vertex', index: i };
        }
      }

      // 2. Mesh nodes (when visible)
      if (view.showMesh && mesh) {
        for (const n of mesh.nodes) {
          const [nx, ny] = worldToScreen(n.x, n.y);
          if (Math.hypot(sx - nx, sy - ny) <= 7.5) return { kind: 'node', id: n.id };
        }
      }

      // 3. 1D Members or 2D Polygon Edges
      if (is1D) {
        const kpMap = new Map<number, Keypoint>(model.keypoints.map((k) => [k.id, k]));
        if (view.showMesh && mesh) {
          for (const el of mesh.elements) {
            const a = mesh.nodes[el.node_ids[0]];
            const b = mesh.nodes[el.node_ids[1]];
            if (!a || !b) continue;
            const [ax, ay] = worldToScreen(a.x, a.y);
            const [bx, by] = worldToScreen(b.x, b.y);
            if (distToSegment(sx, sy, ax, ay, bx, by) <= 7) return { kind: 'element', id: el.id };
          }
        }
        for (const m of model.members) {
          const a = kpMap.get(m.start_kp);
          const b = kpMap.get(m.end_kp);
          if (!a || !b) continue;
          const [ax, ay] = worldToScreen(a.x, a.y);
          const [bx, by] = worldToScreen(b.x, b.y);
          if (distToSegment(sx, sy, ax, ay, bx, by) <= 7) return { kind: 'member', id: m.id };
        }
      } else {
        const verts = model.vertices;
        for (let i = 0; i < verts.length; i++) {
          const a = verts[i];
          const b = verts[(i + 1) % verts.length];
          const [ax, ay] = worldToScreen(a.x, a.y);
          const [bx, by] = worldToScreen(b.x, b.y);
          if (distToSegment(sx, sy, ax, ay, bx, by) <= 7) return { kind: 'edge', index: i };
        }
        if (view.showMesh && mesh) {
          for (const el of mesh.elements) {
            const [i0, i1, i2] = el.node_ids;
            const n0 = mesh.nodes[i0];
            const n1 = mesh.nodes[i1];
            const n2 = mesh.nodes[i2];
            if (
              n0 &&
              n1 &&
              n2 &&
              pointInTriangle(wx, wy, n0.x, n0.y, n1.x, n1.y, n2.x, n2.y)
            ) {
              return { kind: 'element', id: el.id };
            }
          }
        }
      }
      return null;
    },
    [
      model,
      mesh,
      view.showMesh,
      activeSolution,
      tool,
      effScale,
      dispMap,
      nodeWorldPos,
      screenToWorld,
      worldToScreen,
    ],
  );

  /**
   * Direct geometry selection hit-test for clicks in Pan / Inspect mode.
   * Priority order: 1) keypoint / polygon vertex, 2) member.
   */
  const hitTestSelection = useCallback(
    (sx: number, sy: number): CanvasSelection | null => {
      const is1D = usesMembers(model.analysisType);

      // 1. Keypoints (1D) or Vertices (2D) take highest priority
      if (is1D) {
        let bestKp: { id: number; dist: number } | null = null;
        for (const k of model.keypoints) {
          const [kx, ky] = worldToScreen(k.x, k.y);
          let d = Math.hypot(sx - kx, sy - ky);
          if (activeSolution && postView.showDeformed && effScale !== 0) {
            const nid = activeSolution.mesh.keypoint_to_node[String(k.id)];
            const pDef = nid !== undefined ? nodeWorldPos(nid, activeSolution.mesh) : null;
            if (pDef) {
              const [dx, dy] = worldToScreen(pDef[0], pDef[1]);
              const dDef = Math.hypot(sx - dx, sy - dy);
              d = postView.showUndeformed ? Math.min(d, dDef) : dDef;
            }
          }
          if (d <= POINT_SELECT_RADIUS_PX && (!bestKp || d < bestKp.dist)) {
            bestKp = { id: k.id, dist: d };
          }
        }
        if (bestKp) return { type: 'keypoint', id: bestKp.id };

        // 2. Members (point-to-segment distance in screen pixels)
        const kpMap = new Map<number, Keypoint>(model.keypoints.map((k) => [k.id, k]));
        let bestMem: { id: number; dist: number } | null = null;
        for (const m of model.members) {
          const a = kpMap.get(m.start_kp);
          const b = kpMap.get(m.end_kp);
          if (!a || !b) continue;
          const [ax, ay] = worldToScreen(a.x, a.y);
          const [bx, by] = worldToScreen(b.x, b.y);
          let d = distToSegment(sx, sy, ax, ay, bx, by);

          if (activeSolution && postView.showDeformed && effScale !== 0) {
            const sMesh = activeSolution.mesh;
            let dDef = Infinity;
            for (const el of sMesh.elements) {
              if (el.member_id !== m.id) continue;
              const n0 = sMesh.nodes[el.node_ids[0]];
              const n1 = sMesh.nodes[el.node_ids[1]];
              if (!n0 || !n1) continue;
              if (activeSolution.analysis_type === 'beam') {
                const d0 = dispMap.get(n0.id);
                const d1 = dispMap.get(n1.id);
                const curve = sampleHermiteBeamElement(
                  n0.x,
                  n1.x,
                  n0.y,
                  d0?.uy ?? 0,
                  d0?.theta_z ?? 0,
                  d1?.uy ?? 0,
                  d1?.theta_z ?? 0,
                  effScale,
                  12,
                );
                for (let idx = 0; idx < curve.length - 1; idx++) {
                  const [p0x, p0y] = worldToScreen(curve[idx][0], curve[idx][1]);
                  const [p1x, p1y] = worldToScreen(curve[idx + 1][0], curve[idx + 1][1]);
                  dDef = Math.min(dDef, distToSegment(sx, sy, p0x, p0y, p1x, p1y));
                }
              } else {
                const p0 = nodeWorldPos(n0.id, sMesh);
                const p1 = nodeWorldPos(n1.id, sMesh);
                if (p0 && p1) {
                  const [p0x, p0y] = worldToScreen(p0[0], p0[1]);
                  const [p1x, p1y] = worldToScreen(p1[0], p1[1]);
                  dDef = Math.min(dDef, distToSegment(sx, sy, p0x, p0y, p1x, p1y));
                }
              }
            }
            if (Number.isFinite(dDef)) {
              d = postView.showUndeformed ? Math.min(d, dDef) : dDef;
            }
          }

          if (d <= MEMBER_SELECT_TOL_PX && (!bestMem || d < bestMem.dist)) {
            bestMem = { id: m.id, dist: d };
          }
        }
        if (bestMem) return { type: 'member', id: bestMem.id };
        return null;
      }

      // 2D Plane Stress: boundary polygon vertices
      let bestVert: { id: number; dist: number } | null = null;
      for (const v of model.vertices) {
        const [vx, vy] = worldToScreen(v.x, v.y);
        let d = Math.hypot(sx - vx, sy - vy);
        if (activeSolution && postView.showDeformed && effScale !== 0) {
          const nid = activeSolution.mesh.vertex_to_node[String(v.id)];
          const pDef = nid !== undefined ? nodeWorldPos(nid, activeSolution.mesh) : null;
          if (pDef) {
            const [dx, dy] = worldToScreen(pDef[0], pDef[1]);
            const dDef = Math.hypot(sx - dx, sy - dy);
            d = postView.showUndeformed ? Math.min(d, dDef) : dDef;
          }
        }
        if (d <= POINT_SELECT_RADIUS_PX && (!bestVert || d < bestVert.dist)) {
          bestVert = { id: v.id, dist: d };
        }
      }
      return bestVert ? { type: 'vertex', id: bestVert.id } : null;
    },
    [
      model,
      activeSolution,
      postView.showDeformed,
      postView.showUndeformed,
      effScale,
      dispMap,
      nodeWorldPos,
      worldToScreen,
    ],
  );

  // Canvas Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    // Background gradient
    const bg = ctx.createRadialGradient(
      size.w * 0.5,
      size.h * 0.45,
      40,
      size.w * 0.5,
      size.h * 0.5,
      Math.max(size.w, size.h) * 0.75,
    );
    bg.addColorStop(0, '#0b1224');
    bg.addColorStop(1, '#030712');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size.w, size.h);

    const [minWX, maxWY] = screenToWorld(0, 0);
    const [maxWX, minWY] = screenToWorld(size.w, size.h);

    // 1. Grid & Origin Axes
    if (view.showGrid) {
      const minor = majorStep / 5;
      if (minor * cam.scale >= 11) {
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        const x0 = Math.floor(minWX / minor) * minor;
        for (let x = x0; x <= maxWX; x += minor) {
          const [sx] = worldToScreen(x, 0);
          ctx.moveTo(Math.round(sx) + 0.5, 0);
          ctx.lineTo(Math.round(sx) + 0.5, size.h);
        }
        const y0 = Math.floor(minWY / minor) * minor;
        for (let y = y0; y <= maxWY; y += minor) {
          const [, sy] = worldToScreen(0, y);
          ctx.moveTo(0, Math.round(sy) + 0.5);
          ctx.lineTo(size.w, Math.round(sy) + 0.5);
        }
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(51, 65, 85, 0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const X0 = Math.floor(minWX / majorStep) * majorStep;
      for (let x = X0; x <= maxWX; x += majorStep) {
        const [sx] = worldToScreen(x, 0);
        ctx.moveTo(Math.round(sx) + 0.5, 0);
        ctx.lineTo(Math.round(sx) + 0.5, size.h);
      }
      const Y0 = Math.floor(minWY / majorStep) * majorStep;
      for (let y = Y0; y <= maxWY; y += majorStep) {
        const [, sy] = worldToScreen(0, y);
        ctx.moveTo(0, Math.round(sy) + 0.5);
        ctx.lineTo(size.w, Math.round(sy) + 0.5);
      }
      ctx.stroke();

      // World origin axes
      const [ox, oy] = worldToScreen(0, 0);
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.65)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      if (oy >= 0 && oy <= size.h) {
        ctx.moveTo(0, oy);
        ctx.lineTo(size.w, oy);
      }
      if (ox >= 0 && ox <= size.w) {
        ctx.moveTo(ox, 0);
        ctx.lineTo(ox, size.h);
      }
      ctx.stroke();

      // Grid tick numbers along axes/edges (scaled to active Grid unit m or mm)
      const lFac = lengthFactor(units.length);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const labelY = Math.min(Math.max(oy + 4, 6), size.h - 18);
      for (let x = X0; x <= maxWX; x += majorStep) {
        if (Math.abs(x) < majorStep * 1e-6) continue;
        const [sx] = worldToScreen(x, 0);
        if (sx > 36 && sx < size.w - 36) {
          ctx.fillText(formatNum(cleanScale(x, lFac), 4), sx, labelY);
        }
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const labelX = Math.min(Math.max(ox + 5, 6), size.w - 48);
      for (let y = Y0; y <= maxWY; y += majorStep) {
        if (Math.abs(y) < majorStep * 1e-6) continue;
        const [, sy] = worldToScreen(0, y);
        if (sy > 44 && sy < size.h - 36) {
          ctx.fillText(formatNum(cleanScale(y, lFac), 4), labelX, sy);
        }
      }
    }

    const type = model.analysisType;
    const is1D = usesMembers(type);
    const kpMap = new Map<number, Keypoint>(model.keypoints.map((k) => [k.id, k]));

    // 2. 2D Polygon Domain & CST Mesh
    if (!is1D) {
      const verts = model.vertices;
      if (activeSolution && activeSolution.analysis_type === 'plane_stress') {
        const sMesh = activeSolution.mesh;

        // 2a. Undeformed dashed reference outline (& faint CST mesh when deformed is shifted)
        if (postView.showUndeformed) {
          if (view.showMesh && postView.showDeformed && effScale > 0) {
            ctx.save();
            ctx.setLineDash([3, 4]);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
            ctx.lineWidth = 0.8;
            for (const el of sMesh.elements) {
              const n0 = sMesh.nodes[el.node_ids[0]];
              const n1 = sMesh.nodes[el.node_ids[1]];
              const n2 = sMesh.nodes[el.node_ids[2]];
              if (!n0 || !n1 || !n2) continue;
              const [x0, y0] = worldToScreen(n0.x, n0.y);
              const [x1, y1] = worldToScreen(n1.x, n1.y);
              const [x2, y2] = worldToScreen(n2.x, n2.y);
              ctx.beginPath();
              ctx.moveTo(x0, y0);
              ctx.lineTo(x1, y1);
              ctx.lineTo(x2, y2);
              ctx.closePath();
              ctx.stroke();
            }
            ctx.restore();
          }

          if (verts.length >= 2) {
            ctx.save();
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.78)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            verts.forEach((v, idx) => {
              const [sx, sy] = worldToScreen(v.x, v.y);
              if (idx === 0) ctx.moveTo(sx, sy);
              else ctx.lineTo(sx, sy);
            });
            if (verts.length >= 3) ctx.closePath();
            ctx.stroke();
            ctx.restore();
          }
        }

        // 2b. Deformed (or unshifted contour) CST elements
        if (postView.showDeformed || postView.showContour) {
          ctx.save();
          let hoveredTri: [Vec2, Vec2, Vec2] | null = null;

          for (const el of sMesh.elements) {
            const p0 = nodeWorldPos(el.node_ids[0], sMesh);
            const p1 = nodeWorldPos(el.node_ids[1], sMesh);
            const p2 = nodeWorldPos(el.node_ids[2], sMesh);
            if (!p0 || !p1 || !p2) continue;
            const [x0, y0] = worldToScreen(p0[0], p0[1]);
            const [x1, y1] = worldToScreen(p1[0], p1[1]);
            const [x2, y2] = worldToScreen(p2[0], p2[1]);

            const val = contour?.elementValues.get(el.id) ?? 0;
            const fillCol =
              postView.showContour && contour
                ? contour.colorOf(val)
                : 'rgba(56, 189, 248, 0.22)';

            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.closePath();

            ctx.fillStyle = fillCol;
            ctx.fill();

            if (view.showMesh) {
              ctx.strokeStyle = postView.showContour
                ? 'rgba(15, 23, 42, 0.42)'
                : 'rgba(56, 189, 248, 0.5)';
              ctx.lineWidth = 0.85;
            } else {
              // Stroke with fill color to eliminate subpixel anti-aliasing seams
              ctx.strokeStyle = fillCol;
              ctx.lineWidth = 0.75;
            }
            ctx.stroke();

            if (hover?.kind === 'element' && hover.id === el.id) {
              hoveredTri = [
                [x0, y0],
                [x1, y1],
                [x2, y2],
              ];
            }

            if (view.showElementIds) {
              const cx = (x0 + x1 + x2) / 3;
              const cy = (y0 + y1 + y2) / 3;
              ctx.fillStyle = '#f8fafc';
              ctx.font = '600 9.5px ui-monospace, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(`e${el.id}`, cx, cy);
            }
          }

          // Crisp deformed outer boundary silhouette
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (const segs of Object.values(sMesh.edge_to_segments)) {
            for (const [na, nb] of segs) {
              const pa = nodeWorldPos(na, sMesh);
              const pb = nodeWorldPos(nb, sMesh);
              if (!pa || !pb) continue;
              const [ax, ay] = worldToScreen(pa[0], pa[1]);
              const [bx, by] = worldToScreen(pb[0], pb[1]);
              ctx.moveTo(ax, ay);
              ctx.lineTo(bx, by);
            }
          }
          ctx.stroke();

          if (hoveredTri) {
            ctx.beginPath();
            ctx.moveTo(hoveredTri[0][0], hoveredTri[0][1]);
            ctx.lineTo(hoveredTri[1][0], hoveredTri[1][1]);
            ctx.lineTo(hoveredTri[2][0], hoveredTri[2][1]);
            ctx.closePath();
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 2.2;
            ctx.stroke();
          }

          // Deformed mesh nodes
          for (const n of sMesh.nodes) {
            const isHov = hover?.kind === 'node' && hover.id === n.id;
            if (!view.showMesh && !view.showNodeIds && !isHov) continue;
            const p = nodeWorldPos(n.id, sMesh);
            if (!p) continue;
            const [nx, ny] = worldToScreen(p[0], p[1]);
            ctx.beginPath();
            ctx.arc(nx, ny, isHov ? 5 : 2.1, 0, Math.PI * 2);
            ctx.fillStyle = isHov ? '#fde047' : '#f8fafc';
            ctx.fill();
            if (view.showNodeIds) {
              ctx.fillStyle = '#f8fafc';
              ctx.font = '9.5px ui-monospace, monospace';
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillText(String(n.id), nx + 4, ny - 2);
            }
          }
          ctx.restore();
        }

        // Geometry edge/vertex labels when toggled on
        if (view.showGeomLabels && verts.length >= 2) {
          for (let i = 0; i < verts.length; i++) {
            if (verts.length === 2 && i === 1) break;
            const a = verts[i];
            const b = verts[(i + 1) % verts.length];
            const [ax, ay] = worldToScreen(a.x, a.y);
            const [bx, by] = worldToScreen(b.x, b.y);
            const [nx, ny] = edgeOutwardNormal(verts, i);
            drawPill(
              ctx,
              `E${i}`,
              0.5 * (ax + bx) + nx * 14,
              0.5 * (ay + by) - ny * 14,
              '#fdba74',
              'rgba(15, 23, 42, 0.85)',
            );
          }
          verts.forEach((v, idx) => {
            const [vx, vy] = worldToScreen(v.x, v.y);
            const [ox, oy] = vertexOutward(verts, idx);
            drawPill(ctx, `V${v.id}`, vx + ox * 16, vy - oy * 16, '#e0f2fe');
          });
        }

        if (selection?.type === 'vertex') {
          const selVert = verts.find((v) => v.id === selection.id);
          if (selVert) {
            let [vx, vy] = worldToScreen(selVert.x, selVert.y);
            if (postView.showDeformed && effScale !== 0) {
              const nid = sMesh.vertex_to_node[String(selVert.id)];
              const pDef = nid !== undefined ? nodeWorldPos(nid, sMesh) : null;
              if (pDef) [vx, vy] = worldToScreen(pDef[0], pDef[1]);
            }
            drawSelectedPointRing(ctx, vx, vy);
            ctx.beginPath();
            ctx.arc(vx, vy, 5.8, 0, Math.PI * 2);
            ctx.fillStyle = '#22d3ee';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
      } else {
        if (verts.length >= 2) {
          ctx.save();
          ctx.beginPath();
          verts.forEach((v, idx) => {
            const [sx, sy] = worldToScreen(v.x, v.y);
            if (idx === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          });
          if (verts.length >= 3) {
            ctx.closePath();
            ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
            ctx.fill();
          }
          ctx.restore();
        }

        // CST Mesh Triangles
        if (view.showMesh && mesh && mesh.analysis_type === 'plane_stress') {
          ctx.save();
          for (const el of mesh.elements) {
            const n0 = mesh.nodes[el.node_ids[0]];
            const n1 = mesh.nodes[el.node_ids[1]];
            const n2 = mesh.nodes[el.node_ids[2]];
            if (!n0 || !n1 || !n2) continue;
            const [x0, y0] = worldToScreen(n0.x, n0.y);
            const [x1, y1] = worldToScreen(n1.x, n1.y);
            const [x2, y2] = worldToScreen(n2.x, n2.y);

            const isHovered = hover?.kind === 'element' && hover.id === el.id;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.closePath();

            if (isHovered) {
              ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
              ctx.fill();
              ctx.strokeStyle = '#7dd3fc';
              ctx.lineWidth = 1.8;
            } else {
              ctx.strokeStyle =
                meshStatus === 'stale'
                  ? 'rgba(251, 191, 36, 0.32)'
                  : 'rgba(56, 189, 248, 0.36)';
              ctx.lineWidth = 1;
            }
            ctx.stroke();

            if (view.showElementIds) {
              const cx = (x0 + x1 + x2) / 3;
              const cy = (y0 + y1 + y2) / 3;
              ctx.fillStyle = '#93c5fd';
              ctx.font = '9.5px ui-monospace, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(`e${el.id}`, cx, cy);
            }
          }

          // Mesh nodes
          for (const n of mesh.nodes) {
            const [nx, ny] = worldToScreen(n.x, n.y);
            const isHov = hover?.kind === 'node' && hover.id === n.id;
            ctx.beginPath();
            ctx.arc(nx, ny, isHov ? 5 : 2.3, 0, Math.PI * 2);
            ctx.fillStyle = isHov ? '#fde047' : '#7dd3fc';
            ctx.fill();
            if (view.showNodeIds) {
              ctx.fillStyle = '#cbd5e1';
              ctx.font = '9.5px ui-monospace, monospace';
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillText(String(n.id), nx + 4, ny - 2);
            }
          }
          ctx.restore();
        }

        // Polygon Boundary Edges & Vertices
        const activePlateColor = getDefaultMaterial(model).color ?? '#38bdf8';
        if (verts.length >= 2) {
          for (let i = 0; i < verts.length; i++) {
            if (verts.length === 2 && i === 1) break;
            const a = verts[i];
            const b = verts[(i + 1) % verts.length];
            const [ax, ay] = worldToScreen(a.x, a.y);
            const [bx, by] = worldToScreen(b.x, b.y);
            const isHov = hover?.kind === 'edge' && hover.index === i;

            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = isHov ? '#fbbf24' : activePlateColor;
            ctx.lineWidth = isHov ? 3.2 : 2.2;
            ctx.stroke();

            if (view.showGeomLabels) {
              const [nx, ny] = edgeOutwardNormal(verts, i);
              const mx = 0.5 * (ax + bx) + nx * 14;
              const my = 0.5 * (ay + by) - ny * 14;
              drawPill(ctx, `E${i}`, mx, my, '#fdba74', 'rgba(15, 23, 42, 0.85)');
            }
          }
        }
        verts.forEach((v, idx) => {
          const [vx, vy] = worldToScreen(v.x, v.y);
          const isHov = hover?.kind === 'vertex' && hover.index === idx;
          const isSel = selection?.type === 'vertex' && selection.id === v.id;
          if (isSel) {
            drawSelectedPointRing(ctx, vx, vy);
          }
          ctx.beginPath();
          ctx.arc(vx, vy, isSel || isHov ? 6.5 : 4.8, 0, Math.PI * 2);
          ctx.fillStyle = isSel ? '#22d3ee' : isHov ? '#fde047' : '#0ea5e9';
          ctx.fill();
          ctx.strokeStyle = isSel ? '#ffffff' : '#e0f2fe';
          ctx.lineWidth = isSel ? 2 : 1.5;
          ctx.stroke();

          if (view.showGeomLabels) {
            const [ox, oy] = vertexOutward(verts, idx);
            drawPill(
              ctx,
              `V${v.id}`,
              vx + ox * 16,
              vy - oy * 16,
              isSel ? '#67e8f9' : '#e0f2fe',
              isSel ? 'rgba(8, 51, 68, 0.92)' : undefined,
              isSel ? 'rgba(34, 211, 238, 0.85)' : undefined,
            );
          }
        });
      }
    }

    // 3. 1D Members, Subdivided Mesh Elements & Keypoints
    if (is1D) {
      if (activeSolution && activeSolution.analysis_type !== 'plane_stress') {
        const sMesh = activeSolution.mesh;
        const barOffsetRef =
          type === 'bar' && postView.showUndeformed && postView.showDeformed && effScale > 0
            ? 24
            : 0;

        // 3a. Undeformed dashed reference shape
        if (postView.showUndeformed) {
          ctx.save();
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.72)';
          ctx.lineWidth = 2;
          for (const el of sMesh.elements) {
            const n0 = sMesh.nodes[el.node_ids[0]];
            const n1 = sMesh.nodes[el.node_ids[1]];
            if (!n0 || !n1) continue;
            const [x0, y0] = worldToScreen(n0.x, n0.y);
            const [x1, y1] = worldToScreen(n1.x, n1.y);
            ctx.beginPath();
            ctx.moveTo(x0, y0 + barOffsetRef);
            ctx.lineTo(x1, y1 + barOffsetRef);
            ctx.stroke();
          }
          ctx.setLineDash([]);
          for (const n of sMesh.nodes) {
            const [nx, ny] = worldToScreen(n.x, n.y);
            if (barOffsetRef > 0) {
              const pDef = nodeWorldPos(n.id, sMesh);
              if (pDef) {
                const [dxScr, dyScr] = worldToScreen(pDef[0], pDef[1]);
                ctx.save();
                ctx.setLineDash([2, 3]);
                ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(nx, ny + barOffsetRef);
                ctx.lineTo(dxScr, dyScr);
                ctx.stroke();
                ctx.restore();
              }
            }
            ctx.beginPath();
            ctx.arc(nx, ny + barOffsetRef, 2.5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
            ctx.fill();
          }
          ctx.restore();
        }

        // 3b. Deformed (or unshifted contour) 1D elements — Hermite cubic for beams!
        if (postView.showDeformed || postView.showContour) {
          for (const el of sMesh.elements) {
            const n0 = sMesh.nodes[el.node_ids[0]];
            const n1 = sMesh.nodes[el.node_ids[1]];
            if (!n0 || !n1) continue;
            const isHov = hover?.kind === 'element' && hover.id === el.id;

            const mem =
              el.member_id != null
                ? model.members.find((mm) => mm.id === el.member_id)
                : undefined;
            const fallbackCol = mem
              ? (getMemberMaterial(model, mem).color ?? '#38bdf8')
              : '#38bdf8';
            const val = contour?.elementValues.get(el.id) ?? 0;
            const elemCol =
              postView.showContour && contour ? contour.colorOf(val) : fallbackCol;

            let midScreen: Vec2;
            ctx.save();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';

            if (type === 'beam') {
              const d0 = dispMap.get(n0.id);
              const d1 = dispMap.get(n1.id);
              const curve = sampleHermiteBeamElement(
                n0.x,
                n1.x,
                n0.y,
                d0?.uy ?? 0,
                d0?.theta_z ?? 0,
                d1?.uy ?? 0,
                d1?.theta_z ?? 0,
                effScale,
                28,
              );
              if (isHov) {
                ctx.beginPath();
                curve.forEach(([wx, wy], idx) => {
                  const [sx, sy] = worldToScreen(wx, wy);
                  if (idx === 0) ctx.moveTo(sx, sy);
                  else ctx.lineTo(sx, sy);
                });
                ctx.strokeStyle = '#fde047';
                ctx.lineWidth = 7.5;
                ctx.stroke();
              }
              ctx.beginPath();
              curve.forEach(([wx, wy], idx) => {
                const [sx, sy] = worldToScreen(wx, wy);
                if (idx === 0) ctx.moveTo(sx, sy);
                else ctx.lineTo(sx, sy);
              });
              ctx.strokeStyle = elemCol;
              ctx.lineWidth = 4.6;
              ctx.stroke();

              const midPt = curve[Math.floor(curve.length / 2)];
              midScreen = worldToScreen(midPt[0], midPt[1]);
            } else {
              const p0 = nodeWorldPos(n0.id, sMesh);
              const p1 = nodeWorldPos(n1.id, sMesh);
              if (!p0 || !p1) {
                ctx.restore();
                continue;
              }
              const [x0, y0] = worldToScreen(p0[0], p0[1]);
              const [x1, y1] = worldToScreen(p1[0], p1[1]);

              if (isHov) {
                ctx.beginPath();
                ctx.moveTo(x0, y0);
                ctx.lineTo(x1, y1);
                ctx.strokeStyle = '#fde047';
                ctx.lineWidth = 7.2;
                ctx.stroke();
              }
              ctx.beginPath();
              ctx.moveTo(x0, y0);
              ctx.lineTo(x1, y1);
              ctx.strokeStyle = elemCol;
              ctx.lineWidth = 4.2;
              ctx.stroke();

              midScreen = [0.5 * (x0 + x1), 0.5 * (y0 + y1)];
            }
            ctx.restore();

            if (view.showElementIds) {
              drawPill(
                ctx,
                `e${el.id}`,
                midScreen[0],
                midScreen[1] - 14,
                '#67e8f9',
                'rgba(8, 47, 73, 0.88)',
              );
            }
          }

          // Deformed mesh nodes
          for (const n of sMesh.nodes) {
            const p = nodeWorldPos(n.id, sMesh);
            if (!p) continue;
            const [nx, ny] = worldToScreen(p[0], p[1]);
            const isHov = hover?.kind === 'node' && hover.id === n.id;
            ctx.beginPath();
            ctx.arc(nx, ny, isHov ? 5.6 : 3.6, 0, Math.PI * 2);
            ctx.fillStyle = isHov ? '#fde047' : '#0f172a';
            ctx.fill();
            ctx.strokeStyle = '#f8fafc';
            ctx.lineWidth = 1.6;
            ctx.stroke();

            if (view.showNodeIds) {
              ctx.fillStyle = '#e2e8f0';
              ctx.font = '10px ui-monospace, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(`N${n.id}`, nx, ny - 6);
            }
          }
        }

        // Keypoint labels on undeformed anchors when Geom IDs toggled on
        if (view.showGeomLabels) {
          for (const k of model.keypoints) {
            const [kx, ky] = worldToScreen(k.x, k.y);
            const isSel = selection?.type === 'keypoint' && selection.id === k.id;
            drawPill(
              ctx,
              `K${k.id}`,
              kx,
              ky - 16,
              isSel ? '#67e8f9' : '#e2e8f0',
              isSel ? 'rgba(8, 51, 68, 0.92)' : undefined,
              isSel ? 'rgba(34, 211, 238, 0.85)' : undefined,
            );
          }
        }

        // Active geometry selection overlay when solved
        if (selection?.type === 'member') {
          const selMem = model.members.find((mm) => mm.id === selection.id);
          if (selMem) {
            const memberEls = sMesh.elements.filter((el) => el.member_id === selMem.id);
            if (memberEls.length > 0 && (postView.showDeformed || postView.showContour)) {
              for (const el of memberEls) {
                const n0 = sMesh.nodes[el.node_ids[0]];
                const n1 = sMesh.nodes[el.node_ids[1]];
                if (!n0 || !n1) continue;
                if (type === 'beam') {
                  const d0 = dispMap.get(n0.id);
                  const d1 = dispMap.get(n1.id);
                  const curve = sampleHermiteBeamElement(
                    n0.x,
                    n1.x,
                    n0.y,
                    d0?.uy ?? 0,
                    d0?.theta_z ?? 0,
                    d1?.uy ?? 0,
                    d1?.theta_z ?? 0,
                    effScale,
                    28,
                  );
                  drawSelectedPolylineHighlight(
                    ctx,
                    curve.map(([wx, wy]) => worldToScreen(wx, wy)),
                    4.6,
                  );
                } else {
                  const p0 = nodeWorldPos(n0.id, sMesh);
                  const p1 = nodeWorldPos(n1.id, sMesh);
                  if (p0 && p1) {
                    drawSelectedPolylineHighlight(
                      ctx,
                      [worldToScreen(p0[0], p0[1]), worldToScreen(p1[0], p1[1])],
                      4.2,
                    );
                  }
                }
              }
            } else {
              const a = kpMap.get(selMem.start_kp);
              const b = kpMap.get(selMem.end_kp);
              if (a && b) {
                drawSelectedPolylineHighlight(
                  ctx,
                  [worldToScreen(a.x, a.y), worldToScreen(b.x, b.y)],
                  4.2,
                );
              }
            }
          }
        } else if (selection?.type === 'keypoint') {
          const selKp = kpMap.get(selection.id);
          if (selKp) {
            let [kx, ky] = worldToScreen(selKp.x, selKp.y);
            if (postView.showDeformed && effScale !== 0) {
              const nid = sMesh.keypoint_to_node[String(selKp.id)];
              const pDef = nid !== undefined ? nodeWorldPos(nid, sMesh) : null;
              if (pDef) [kx, ky] = worldToScreen(pDef[0], pDef[1]);
            }
            drawSelectedPointRing(ctx, kx, ky);
            ctx.beginPath();
            ctx.arc(kx, ky, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#22d3ee';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
      } else {
        // Base structural members (colored by assigned material)
        for (const m of model.members) {
          const a = kpMap.get(m.start_kp);
          const b = kpMap.get(m.end_kp);
          if (!a || !b) continue;
          const [ax, ay] = worldToScreen(a.x, a.y);
          const [bx, by] = worldToScreen(b.x, b.y);
          const isHov = hover?.kind === 'member' && hover.id === m.id;
          const isSel = selection?.type === 'member' && selection.id === m.id;
          const matColor = getMemberMaterial(model, m).color ?? '#38bdf8';
          const baseWidth = type === 'beam' ? 4.4 : 3.4;

          if (isSel) {
            drawSelectedPolylineHighlight(ctx, [[ax, ay], [bx, by]], baseWidth);
          } else {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = isHov ? '#fde047' : matColor;
            ctx.lineWidth = isHov ? 5.2 : baseWidth;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          }

          if (view.showGeomLabels) {
            const dx = bx - ax;
            const dy = by - ay;
            const L = Math.hypot(dx, dy) || 1;
            const nx = -dy / L;
            const ny = dx / L;
            drawPill(
              ctx,
              `M${m.id}`,
              0.5 * (ax + bx) + nx * 15,
              0.5 * (ay + by) + ny * 15,
              isSel ? '#67e8f9' : '#93c5fd',
              isSel ? 'rgba(8, 51, 68, 0.92)' : undefined,
              isSel ? 'rgba(34, 211, 238, 0.85)' : undefined,
            );
          }
        }

        // Rubber-band preview when adding a member
        if (tool === 'add_member' && memberStartKp != null && cursorWorld) {
          const startKp = kpMap.get(memberStartKp);
          if (startKp) {
            const [ax, ay] = worldToScreen(startKp.x, startKp.y);
            const [bx, by] = worldToScreen(cursorWorld[0], cursorWorld[1]);
            ctx.save();
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Subdivided 1D Mesh overlay
        if (view.showMesh && mesh && mesh.analysis_type !== 'plane_stress') {
          for (const el of mesh.elements) {
            const n0 = mesh.nodes[el.node_ids[0]];
            const n1 = mesh.nodes[el.node_ids[1]];
            if (!n0 || !n1) continue;
            const [x0, y0] = worldToScreen(n0.x, n0.y);
            const [x1, y1] = worldToScreen(n1.x, n1.y);
            const isHov = hover?.kind === 'element' && hover.id === el.id;

            if (isHov) {
              ctx.beginPath();
              ctx.moveTo(x0, y0);
              ctx.lineTo(x1, y1);
              ctx.strokeStyle = '#fde047';
              ctx.lineWidth = 6;
              ctx.stroke();
            }

            if (view.showElementIds) {
              drawPill(
                ctx,
                `e${el.id}`,
                0.5 * (x0 + x1),
                0.5 * (y0 + y1) - 13,
                '#67e8f9',
                'rgba(8, 47, 73, 0.88)',
              );
            }
          }

          // Subdivision mesh nodes (distinct ticks/circles)
          for (const n of mesh.nodes) {
            const [nx, ny] = worldToScreen(n.x, n.y);
            const isHov = hover?.kind === 'node' && hover.id === n.id;
            ctx.beginPath();
            ctx.arc(nx, ny, isHov ? 5.5 : 3.4, 0, Math.PI * 2);
            ctx.fillStyle = isHov ? '#fde047' : '#0f172a';
            ctx.fill();
            ctx.strokeStyle = '#22d3ee';
            ctx.lineWidth = 1.6;
            ctx.stroke();

            if (view.showNodeIds) {
              ctx.fillStyle = '#a5f3fc';
              ctx.font = '10px ui-monospace, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(`N${n.id}`, nx, ny - 6);
            }
          }
        }

        // Keypoints
        for (const k of model.keypoints) {
          const [kx, ky] = worldToScreen(k.x, k.y);
          const isHov = hover?.kind === 'keypoint' && hover.id === k.id;
          const isSel = selection?.type === 'keypoint' && selection.id === k.id;
          const isStart = memberStartKp === k.id;
          if (isSel) {
            drawSelectedPointRing(ctx, kx, ky);
          }
          ctx.beginPath();
          ctx.arc(kx, ky, isSel || isHov || isStart ? 6.8 : 5, 0, Math.PI * 2);
          ctx.fillStyle = isSel || isStart ? '#22d3ee' : isHov ? '#fde047' : '#0284c7';
          ctx.fill();
          ctx.strokeStyle = isSel ? '#ffffff' : '#f8fafc';
          ctx.lineWidth = isSel ? 2.1 : 1.6;
          ctx.stroke();

          if (view.showGeomLabels) {
            drawPill(
              ctx,
              `K${k.id}`,
              kx,
              ky - 16,
              isSel ? '#67e8f9' : '#e2e8f0',
              isSel ? 'rgba(8, 51, 68, 0.92)' : undefined,
              isSel ? 'rgba(34, 211, 238, 0.85)' : undefined,
            );
          }
        }
      }
    }

    // 4. Displacement Supports
    if (view.showSupports) {
      for (const bc of model.supports) {
        const kind = classifySupport(type, bc);
        const nonZeroBadges: string[] = [];
        if (bc.ux != null && bc.ux !== 0)
          nonZeroBadges.push(`uₓ=${formatLength(bc.ux, units.length)}`);
        if (bc.uy != null && bc.uy !== 0)
          nonZeroBadges.push(
            `${type === 'beam' ? 'v' : 'uᵧ'}=${formatLength(bc.uy, units.length)}`,
          );
        if (bc.theta_z != null && bc.theta_z !== 0)
          nonZeroBadges.push(`θ=${formatSI(bc.theta_z, 'rad')}`);

        if (bc.edge_index != null && !is1D && model.vertices.length >= 2) {
          const pts = edgeSamplePoints(model.vertices, bc.edge_index, 5);
          const [nwX, nwY] = edgeOutwardNormal(model.vertices, bc.edge_index);
          const outScr: Vec2 = [nwX, -nwY];
          pts.forEach(([wx, wy]) => {
            const [sx, sy] = worldToScreen(wx, wy);
            drawSupportSymbol(ctx, sx, sy, outScr, kind, 0.78);
          });
          if (nonZeroBadges.length > 0 && pts.length > 0) {
            const mid = pts[Math.floor(pts.length / 2)];
            const [mx, my] = worldToScreen(mid[0], mid[1]);
            drawPill(
              ctx,
              nonZeroBadges.join(', '),
              mx + outScr[0] * 28,
              my + outScr[1] * 28,
              '#6ee7b7',
            );
          }
          continue;
        }

        // Point support (keypoint / vertex / mesh node)
        let wx: number | null = null;
        let wy: number | null = null;
        let outScr: Vec2 = [0, 1];

        if (bc.keypoint_id != null) {
          const k = kpMap.get(bc.keypoint_id);
          if (k) {
            wx = k.x;
            wy = k.y;
            if (type === 'beam' && kind === 'pin') {
              outScr = [0, 1]; // draw beam pins underneath the beam
            } else {
              const [ox, oy] = outward1D(model, k.x, k.y);
              outScr = [ox, -oy];
            }
          }
        } else if (bc.vertex_id != null) {
          const vIdx = model.vertices.findIndex((v) => v.id === bc.vertex_id);
          if (vIdx >= 0) {
            wx = model.vertices[vIdx].x;
            wy = model.vertices[vIdx].y;
            const [ox, oy] = vertexOutward(model.vertices, vIdx);
            outScr = [ox, -oy];
          }
        } else if (bc.node_id != null && mesh?.nodes[bc.node_id]) {
          wx = mesh.nodes[bc.node_id].x;
          wy = mesh.nodes[bc.node_id].y;
          outScr = [0, 1];
        }

        if (wx !== null && wy !== null) {
          const [sx, sy] = worldToScreen(wx, wy);
          drawSupportSymbol(ctx, sx, sy, outScr, kind, 1);
          if (nonZeroBadges.length > 0) {
            drawPill(
              ctx,
              nonZeroBadges.join(', '),
              sx + outScr[0] * 32,
              sy + outScr[1] * 32,
              '#6ee7b7',
            );
          }
        }
      }
    }

    // 5. Loads (Distributed 1D, Edge Tractions 2D, Point Forces & Moments)
    if (view.showLoads) {
      // 5a. 1D Distributed Member Loads
      if (is1D) {
        for (const dl of model.distributedLoads) {
          const m = model.members.find((mm) => mm.id === dl.member_id);
          if (!m) continue;
          const a = kpMap.get(m.start_kp);
          const b = kpMap.get(m.end_kp);
          if (!a || !b) continue;
          const xLeft = Math.min(a.x, b.x);
          const xRight = Math.max(a.x, b.x);
          const [sx1, sy] = worldToScreen(xLeft, a.y);
          const [sx2] = worldToScreen(xRight, b.y);
          const spanPx = sx2 - sx1;
          if (spanPx < 6) continue;

          if (type === 'beam' && dl.wy != null && dl.wy !== 0) {
            const wy = dl.wy;
            const downward = wy < 0;
            const arrowH = 32;
            const topY = downward ? sy - arrowH - 6 : sy + arrowH + 6;
            const tipY = downward ? sy - 5 : sy + 5;
            const nArrows = Math.max(4, Math.min(11, Math.round(spanPx / 34) + 1));

            ctx.save();
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(sx1, topY);
            ctx.lineTo(sx2, topY);
            ctx.stroke();
            ctx.restore();

            for (let i = 0; i < nArrows; i++) {
              const t = i / (nArrows - 1);
              const x = sx1 + t * spanPx;
              drawArrowScreen(ctx, x, topY, x, tipY, '#fbbf24', 1.6, 6.5);
            }
            drawPill(
              ctx,
              `wᵧ = ${formatLineLoad(wy, units.force)}`,
              0.5 * (sx1 + sx2),
              downward ? topY - 12 : topY + 12,
              '#fde68a',
            );
          }

          if (type === 'bar' && dl.qx != null && (dl.qx !== 0 || (dl.qx_end ?? dl.qx) !== 0)) {
            const q1 = dl.qx;
            const q2 = dl.qx_end ?? q1;
            const qMax = Math.max(Math.abs(q1), Math.abs(q2), 1e-12);
            const nArrows = Math.max(3, Math.min(8, Math.round(spanPx / 48)));
            const yTrack = sy - 22;

            for (let i = 0; i < nArrows; i++) {
              const t = (i + 0.5) / nArrows;
              const qVal = q1 + t * (q2 - q1);
              if (Math.abs(qVal) < 1e-9) continue;
              const len = 10 + 16 * (Math.abs(qVal) / qMax);
              const dir = qVal >= 0 ? 1 : -1;
              const cx = sx1 + t * spanPx;
              drawArrowScreen(
                ctx,
                cx - dir * len * 0.5,
                yTrack,
                cx + dir * len * 0.5,
                yTrack,
                '#fbbf24',
                1.8,
                6.5,
              );
            }
            const label =
              Math.abs(q2 - q1) < 1e-9
                ? `qₓ = ${formatLineLoad(q1, units.force)}`
                : `qₓ: ${formatLineLoad(q1, units.force)} → ${formatLineLoad(q2, units.force)}`;
            drawPill(ctx, label, 0.5 * (sx1 + sx2), yTrack - 15, '#fde68a');
          }
        }
      }

      // 5b. 2D Boundary Edge Tractions
      if (!is1D && model.vertices.length >= 2) {
        for (const tr of model.edgeTractions) {
          const mag = Math.hypot(tr.tx, tr.ty);
          if (mag < 1e-12) continue;
          const pts = edgeSamplePoints(model.vertices, tr.edge_index, 5);
          if (pts.length === 0) continue;

          // Screen direction of traction (+tx right, +ty up -> -ty in screen y)
          const ux = tr.tx / mag;
          const uy = -tr.ty / mag;
          const [nwX, nwY] = edgeOutwardNormal(model.vertices, tr.edge_index);
          const outScr: Vec2 = [nwX, -nwY];
          const arrowLen = 28;
          // Does traction pull away from the surface (dot > 0) or push into it?
          const pullsOut = ux * outScr[0] + uy * outScr[1] >= 0;

          pts.forEach(([wx, wy]) => {
            const [sx, sy] = worldToScreen(wx, wy);
            if (pullsOut) {
              drawArrowScreen(
                ctx,
                sx + outScr[0] * 3,
                sy + outScr[1] * 3,
                sx + outScr[0] * 3 + ux * arrowLen,
                sy + outScr[1] * 3 + uy * arrowLen,
                '#fb923c',
                1.8,
                6.5,
              );
            } else {
              drawArrowScreen(
                ctx,
                sx - ux * (arrowLen + 4),
                sy - uy * (arrowLen + 4),
                sx - ux * 4,
                sy - uy * 4,
                '#fb923c',
                1.8,
                6.5,
              );
            }
          });

          const mid = pts[Math.floor(pts.length / 2)];
          const [mx, my] = worldToScreen(mid[0], mid[1]);
          const parts: string[] = [];
          if (tr.tx !== 0) parts.push(`tₓ=${formatStress(tr.tx, units.stress)}`);
          if (tr.ty !== 0) parts.push(`tᵧ=${formatStress(tr.ty, units.stress)}`);
          drawPill(
            ctx,
            parts.join(', '),
            mx + outScr[0] * 44,
            my + outScr[1] * 44,
            '#fed7aa',
          );
        }
      }

      // 5c. Concentrated Point Forces & Moments
      for (const pl of model.pointLoads) {
        const pt = resolvePointLoadCoords(pl, model, mesh, kpMap);
        if (!pt) continue;
        const [sx, sy] = worldToScreen(pt[0], pt[1]);

        const fx = type === 'beam' ? 0 : pl.fx;
        const fy = type === 'bar' ? 0 : pl.fy;
        const fMag = Math.hypot(fx, fy);
        if (fMag > 1e-12) {
          const ux = fx / fMag;
          const uy = -fy / fMag; // screen y
          const len = 42;
          // Place arrow starting from the anchor pointing in force direction if space is cleaner,
          // or for downward loads draw pointing into the node from above when outside is above.
          let startX = sx + ux * 6;
          let startY = sy + uy * 6;
          let endX = sx + ux * (len + 6);
          let endY = sy + uy * (len + 6);

          if (type === 'beam' && fy < 0) {
            // Classic downward arrow pressing onto top of beam
            startX = sx;
            startY = sy - len - 6;
            endX = sx;
            endY = sy - 6;
          }

          drawArrowScreen(ctx, startX, startY, endX, endY, '#f97316', 2.4, 8.5);
          const lblX = type === 'beam' && fy < 0 ? startX : endX + ux * 16;
          const lblY = type === 'beam' && fy < 0 ? startY - 12 : endY + uy * 14;
          drawPill(ctx, formatForce(fMag, units.force), lblX, lblY, '#fdba74');
        }

        if (type === 'beam' && Math.abs(pl.mz) > 1e-12) {
          const ccw = pl.mz > 0;
          const r = 20;
          ctx.save();
          ctx.strokeStyle = '#c084fc';
          ctx.lineWidth = 2.1;
          ctx.beginPath();
          // Screen coords: +angle is clockwise, so CCW in world is counter-clockwise on screen
          const startA = ccw ? Math.PI * 0.65 : -Math.PI * 0.65;
          const endA = ccw ? -Math.PI * 0.65 : Math.PI * 0.65;
          ctx.arc(sx, sy, r, startA, endA, ccw);
          ctx.stroke();

          // Arrowhead at endA
          const ex = sx + r * Math.cos(endA);
          const ey = sy + r * Math.sin(endA);
          const tanX = ccw ? Math.sin(endA) : -Math.sin(endA);
          const tanY = ccw ? -Math.cos(endA) : Math.cos(endA);
          drawArrowScreen(
            ctx,
            ex - tanX * 8,
            ey - tanY * 8,
            ex + tanX * 2,
            ey + tanY * 2,
            '#c084fc',
            2,
            7,
          );
          ctx.restore();
          drawPill(ctx, formatMoment(pl.mz, units.force), sx, sy + r + 14, '#e9d5ff');
        }
      }
    }

    // 6. Add-Point Cursor Snap Preview
    if (tool === 'add_point' && cursorWorld) {
      const [px, py] = worldToScreen(cursorWorld[0], cursorWorld[1]);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.moveTo(px - 10, py);
      ctx.lineTo(px + 10, py);
      ctx.moveTo(px, py - 10);
      ctx.lineTo(px, py + 10);
      ctx.stroke();
      ctx.restore();
    }
  }, [
    size,
    cam,
    view,
    postView,
    units,
    majorStep,
    model,
    mesh,
    meshStatus,
    activeSolution,
    effScale,
    contour,
    dispMap,
    nodeWorldPos,
    hover,
    selection,
    tool,
    memberStartKp,
    cursorWorld,
    screenToWorld,
    worldToScreen,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const canPan = e.button === 1 || e.button === 2 || (e.button === 0 && tool === 'select');

    dragRef.current = {
      active: true,
      button: e.button,
      canPan,
      moved: false,
      startX: sx,
      startY: sy,
      startCx: cam.cx,
      startCy: cam.cy,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = sx - dragRef.current.startX;
      const dy = sy - dragRef.current.startY;
      if (Math.hypot(dx, dy) >= CLICK_THRESHOLD_PX) {
        dragRef.current.moved = true;
      }
      if (dragRef.current.canPan && dragRef.current.moved) {
        setCam((c) => ({
          ...c,
          cx: dragRef.current.startCx - dx / c.scale,
          cy: dragRef.current.startCy + dy / c.scale,
        }));
        return;
      }
    }

    const [wx, wy] = screenToWorld(sx, sy);
    setCursorWorld(snapWorld(wx, wy));
    setHover(hitTest(sx, sy));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const dist = Math.hypot(sx - dragRef.current.startX, sy - dragRef.current.startY);
    const wasActive = dragRef.current.active;
    const wasMoved = dragRef.current.moved || dist >= CLICK_THRESHOLD_PX;
    dragRef.current.active = false;

    if (!wasActive || e.button !== 0 || wasMoved) return;

    // Move DOM focus to the canvas so Delete/Backspace acts on canvas selection rather than a previous input
    e.currentTarget.focus({ preventScroll: true });

    if (tool === 'select') {
      onChangeSelection(hitTestSelection(sx, sy));
      return;
    }

    const [rawX, rawY] = screenToWorld(sx, sy);
    const [x, y] = snapWorld(rawX, rawY);

    if (tool === 'add_point') {
      if (usesMembers(model.analysisType)) {
        updateModel((m) => {
          // Avoid duplicate coincident keypoint
          if (m.keypoints.some((k) => Math.hypot(k.x - x, k.y - y) < 1e-6)) return m;
          return {
            ...m,
            keypoints: [...m.keypoints, { id: nextId(m.keypoints, 1), x, y }],
          };
        });
      } else {
        updateModel((m) => {
          if (m.vertices.some((v) => Math.hypot(v.x - x, v.y - y) < 1e-6)) return m;
          return {
            ...m,
            vertices: [...m.vertices, { id: nextId(m.vertices, 0), x, y }],
          };
        });
      }
      return;
    }

    if (tool === 'add_member' && usesMembers(model.analysisType)) {
      const hit = hitTest(sx, sy);
      if (hit?.kind !== 'keypoint') {
        setMemberStartKp(null);
        return;
      }
      if (memberStartKp === null) {
        setMemberStartKp(hit.id);
      } else if (memberStartKp !== hit.id) {
        const aId = memberStartKp;
        const bId = hit.id;
        updateModel((m) => {
          const exists = m.members.some(
            (mm) =>
              (mm.start_kp === aId && mm.end_kp === bId) ||
              (mm.start_kp === bId && mm.end_kp === aId),
          );
          if (exists) return m;
          return {
            ...m,
            members: [
              ...m.members,
              { id: nextId(m.members, 1), start_kp: aId, end_kp: bId, n_subdivisions: null },
            ],
          };
        });
        setMemberStartKp(bId);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const [wx, wy] = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setCam((c) => {
      const nextScale = Math.max(8, Math.min(8000, c.scale * factor));
      return {
        scale: nextScale,
        cx: wx - (sx - size.w / 2) / nextScale,
        cy: wy + (sy - size.h / 2) / nextScale,
      };
    });
  };

  const hoverDescription = useMemo(
    () => describeHover(hover, model, activeSolution?.mesh ?? mesh, activeSolution, units),
    [hover, model, activeSolution, mesh, units],
  );
  const selectionDescription = useMemo(
    () => describeSelection(selection, model, units),
    [selection, model, units],
  );
  const is1D = usesMembers(model.analysisType);

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-w-0 h-full overflow-hidden select-none bg-slate-950"
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        tabIndex={-1}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          dragRef.current.active = false;
        }}
        onPointerLeave={() => {
          dragRef.current.active = false;
          setCursorWorld(null);
          setHover(null);
        }}
        onWheel={handleWheel}
        className={`block h-full w-full outline-none ${
          tool === 'add_point' || tool === 'add_member'
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Top-left stack: drawing/layer bar + post-processing controls + material swatches */}
      <div className="pointer-events-none absolute top-3 left-3 right-44 flex flex-col items-start gap-1.5">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-1.5 backdrop-blur">
          <ToolChip
            active={tool === 'select'}
            onClick={() => onChangeTool('select')}
            title="Pan & Inspect (V)"
          >
            Pan / Inspect
          </ToolChip>
          <ToolChip
            active={tool === 'add_point'}
            onClick={() => onChangeTool('add_point')}
            title="Click canvas to add keypoint or polygon vertex (P)"
          >
            + {is1D ? 'Keypoint' : 'Vertex'}
          </ToolChip>
          {is1D && (
            <ToolChip
              active={tool === 'add_member'}
              onClick={() => onChangeTool('add_member')}
              title="Click two keypoints to connect with a member (M)"
            >
              + Member
            </ToolChip>
          )}

          <span className="mx-1 h-4 w-px bg-slate-700" />

          <ToggleChip active={view.showGrid} onClick={() => onChangeView({ showGrid: !view.showGrid })}>
            Grid
          </ToggleChip>
          <SegmentedToggle
            ariaLabel="Grid length unit (synced with Geometry)"
            options={GRID_UNIT_OPTIONS}
            value={units.length}
            onChange={(length) => onChangeUnits({ length })}
          />
          <ToggleChip active={view.snap} onClick={() => onChangeView({ snap: !view.snap })}>
            Snap
          </ToggleChip>
          <ToggleChip active={view.showMesh} onClick={() => onChangeView({ showMesh: !view.showMesh })}>
            Mesh
          </ToggleChip>
          <ToggleChip
            active={view.showGeomLabels}
            onClick={() => onChangeView({ showGeomLabels: !view.showGeomLabels })}
          >
            Geom IDs
          </ToggleChip>
          <ToggleChip
            active={view.showNodeIds}
            onClick={() => onChangeView({ showNodeIds: !view.showNodeIds })}
          >
            Node IDs
          </ToggleChip>
          <ToggleChip
            active={view.showElementIds}
            onClick={() => onChangeView({ showElementIds: !view.showElementIds })}
          >
            Elem IDs
          </ToggleChip>
          <ToggleChip
            active={view.showSupports}
            onClick={() => onChangeView({ showSupports: !view.showSupports })}
          >
            Supports
          </ToggleChip>
          <ToggleChip
            active={view.showLoads}
            onClick={() => onChangeView({ showLoads: !view.showLoads })}
          >
            Loads
          </ToggleChip>
        </div>

        {/* Post-processing toolbar when solved */}
        {activeSolution && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/35 bg-slate-900/92 px-2.5 py-1.5 text-xs shadow-md backdrop-blur">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-400">
              Post
            </span>

            <ToggleChip
              active={postView.showUndeformed}
              onClick={() => onChangePostView({ showUndeformed: !postView.showUndeformed })}
            >
              Undeformed
            </ToggleChip>

            <ToggleChip
              active={postView.showDeformed}
              onClick={() => onChangePostView({ showDeformed: !postView.showDeformed })}
            >
              Deformed
            </ToggleChip>

            <div className="flex items-center gap-1.5 rounded border border-slate-800 bg-slate-950/70 px-2 py-0.5">
              <span className="text-[10px] text-slate-400">Scale</span>
              <input
                type="range"
                aria-label="Deformation scale multiplier"
                min={0}
                max={3}
                step={0.05}
                disabled={!postView.showDeformed}
                value={sliderVal}
                onChange={(e) =>
                  onChangePostView({
                    trueScale: false,
                    deformMultiplier: Number(e.target.value),
                  })
                }
                className="h-1.5 w-24 accent-sky-500 disabled:opacity-40"
              />
              <span className="min-w-[3.2rem] text-right font-mono text-[10px] text-sky-300">
                {formatNum(effScale, 3)}×
              </span>
              <button
                type="button"
                onClick={() => onChangePostView({ showDeformed: true, trueScale: true })}
                title="True Scale (1× physical displacement)"
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                  isTrueActive
                    ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                    : 'border-slate-700/80 bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                1×
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangePostView({
                    showDeformed: true,
                    trueScale: false,
                    deformMultiplier: 1,
                  })
                }
                title="Auto Scale (ANSYS /DSCALE, AUTO — 5% of max span)"
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                  isAutoActive
                    ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                    : 'border-slate-700/80 bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Auto
              </button>
            </div>

            <span className="h-4 w-px bg-slate-700" />

            <ToggleChip
              active={postView.showContour}
              onClick={() => onChangePostView({ showContour: !postView.showContour })}
            >
              Contour
            </ToggleChip>

            {model.analysisType === 'plane_stress' && (
              <>
                <select
                  aria-label="2D contour field"
                  value={postView.planeStressField}
                  disabled={!postView.showContour}
                  onChange={(e) =>
                    onChangePostView({
                      planeStressField: e.target.value as PlaneStressField,
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-950/85 px-2 py-0.5 text-[11px] font-medium text-slate-100 outline-none focus:border-sky-500 disabled:opacity-40"
                >
                  {PLANE_STRESS_FIELDS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                {postView.planeStressField !== 'u_mag' && (
                  <ToggleChip
                    active={postView.smooth2D}
                    onClick={() => onChangePostView({ smooth2D: !postView.smooth2D })}
                  >
                    Nodal Avg
                  </ToggleChip>
                )}
              </>
            )}
          </div>
        )}

        {/* Multi-material color legend when >1 material is defined and contour isn't overriding member colors */}
        {model.materialsList.length > 1 && !(activeSolution && postView.showContour) && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-800 bg-slate-900/88 px-2.5 py-1 text-[11px] text-slate-300 backdrop-blur">
            {model.materialsList.map((mat, idx) => (
              <span key={mat.id} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{
                    backgroundColor: mat.color ?? MATERIAL_PALETTE[idx % MATERIAL_PALETTE.length],
                  }}
                />
                <span className="truncate max-w-32">{mat.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Top-right stack: view zoom controls + post-processing colorbar legend */}
      <div className="pointer-events-none absolute top-3 right-3 flex flex-col items-end gap-2">
        <div className="pointer-events-auto flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-1.5 backdrop-blur">
          <button
            type="button"
            onClick={() => setCam((c) => ({ ...c, scale: Math.min(8000, c.scale * 1.25) }))}
            title="Zoom in"
            className="rounded px-2 py-0.5 text-xs font-semibold text-slate-300 hover:bg-slate-800"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => setCam((c) => ({ ...c, scale: Math.max(8, c.scale / 1.25) }))}
            title="Zoom out"
            className="rounded px-2 py-0.5 text-xs font-semibold text-slate-300 hover:bg-slate-800"
          >
            −
          </button>
          <button
            type="button"
            onClick={fitView}
            title="Fit model to viewport (F)"
            className="rounded px-2 py-0.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Fit View
          </button>
          {meshStatus !== 'fresh' && (
            <>
              <span className="mx-0.5 h-4 w-px bg-slate-700" />
              <button
                type="button"
                disabled={meshing}
                onClick={onMesh}
                className="rounded bg-sky-600 px-2.5 py-0.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
              >
                {meshing ? 'Meshing…' : 'Mesh'}
              </button>
            </>
          )}
        </div>

        {activeSolution && postView.showContour && contour && (
          <ColorbarLegend
            symbol={contour.symbol}
            label={contour.label}
            unitKind={contour.unitKind}
            min={contour.min}
            max={contour.max}
            isUniform={contour.isUniform}
            units={units}
          />
        )}
      </div>

      {/* Bottom-left selection & hover inspection cards */}
      {(selectionDescription || hoverDescription) && (
        <div className="pointer-events-none absolute bottom-3 left-3 flex max-w-lg flex-col items-start gap-1.5">
          {selectionDescription && (
            <div className="rounded-md border border-cyan-500/50 bg-slate-900/95 px-3 py-1.5 text-xs text-cyan-100 shadow-lg backdrop-blur">
              <span className="font-semibold text-cyan-300">Selected:</span>{' '}
              {selectionDescription}{' '}
              <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                (Del to delete · Esc to clear)
              </span>
            </div>
          )}
          {hoverDescription && (
            <div className="rounded-md border border-slate-700/80 bg-slate-900/92 px-3 py-1.5 text-xs text-slate-200 shadow-lg backdrop-blur">
              {hoverDescription}
            </div>
          )}
        </div>
      )}

      {/* Bottom-right coordinate & scale HUD */}
      <div className="pointer-events-none absolute bottom-3 right-3 flex items-center gap-3 rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-slate-400 backdrop-blur">
        <span>Grid: {formatLength(majorStep, units.length)}</span>
        {cursorWorld && (
          <span className="text-slate-200">
            x = {formatLength(cursorWorld[0], units.length)}, y ={' '}
            {formatLength(cursorWorld[1], units.length)}
          </span>
        )}
        {!is1D && cursorWorld && model.vertices.length >= 3 && (
          <span
            className={
              pointInPolygon(cursorWorld[0], cursorWorld[1], model.vertices)
                ? 'text-emerald-400'
                : 'text-slate-600'
            }
          >
            {pointInPolygon(cursorWorld[0], cursorWorld[1], model.vertices) ? 'inside Ω' : 'outside'}
          </span>
        )}
      </div>
    </div>
  );
}

function resolvePointLoadCoords(
  pl: PointLoad,
  model: FeaModel,
  mesh: MeshData | null,
  kpMap: Map<number, Keypoint>,
): Vec2 | null {
  if (pl.keypoint_id != null) {
    const k = kpMap.get(pl.keypoint_id);
    return k ? [k.x, k.y] : null;
  }
  if (pl.vertex_id != null) {
    const v = model.vertices.find((vv) => vv.id === pl.vertex_id);
    return v ? [v.x, v.y] : null;
  }
  if (pl.node_id != null && mesh?.nodes[pl.node_id]) {
    const n = mesh.nodes[pl.node_id];
    return [n.x, n.y];
  }
  return null;
}

function ColorbarLegend(props: {
  symbol: string;
  label: string;
  unitKind: 'stress' | 'length';
  min: number;
  max: number;
  isUniform: boolean;
  units: UnitSystem;
}) {
  const { symbol, label, unitKind, min, max, isUniform, units } = props;
  const maxAbs = Math.max(Math.abs(min), Math.abs(max));

  let factor = 1;
  let dispUnit = 'Pa';
  if (unitKind === 'stress') {
    if (units.stress === 'MPa' || maxAbs >= 1e4) {
      factor = 1e-6;
      dispUnit = 'MPa';
    } else {
      factor = 1;
      dispUnit = 'Pa';
    }
  } else {
    if (units.length === 'mm' || (maxAbs > 0 && maxAbs < 0.05)) {
      factor = 1000;
      dispUnit = 'mm';
    } else {
      factor = 1;
      dispUnit = 'm';
    }
  }

  const ticks = [1, 0.75, 0.5, 0.25, 0].map((t) => min + t * (max - min));

  return (
    <div
      title={label}
      className="pointer-events-auto w-32 rounded-lg border border-slate-800 bg-slate-900/92 p-2.5 text-xs shadow-lg backdrop-blur"
    >
      <div className="flex items-baseline justify-between gap-1 border-b border-slate-800 pb-1">
        <span className="font-mono text-[11px] font-bold text-sky-300">{symbol}</span>
        <span className="font-mono text-[10px] text-slate-400">({dispUnit})</span>
      </div>
      {isUniform && (
        <div className="mt-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-center font-mono text-[9.5px] text-emerald-300">
          Uniform field
        </div>
      )}
      <div className="mt-2 flex items-stretch gap-2">
        <div
          className="w-3.5 shrink-0 rounded border border-white/15"
          style={{ background: COLORBAR_CSS_GRADIENT, minHeight: '132px' }}
        />
        <div className="flex flex-1 flex-col justify-between py-0.5 font-mono text-[10px] text-slate-200">
          {ticks.map((val, idx) => (
            <div key={idx} className="leading-none text-right">
              {formatNum(cleanScale(val, factor), 4)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function describeSelection(
  selection: CanvasSelection | null,
  model: FeaModel,
  units: UnitSystem,
): string | null {
  if (!selection) return null;
  const uLen = units.length;
  switch (selection.type) {
    case 'keypoint': {
      const k = model.keypoints.find((kp) => kp.id === selection.id);
      if (!k) return null;
      return `Keypoint K${k.id} · (${formatLength(k.x, uLen)}, ${formatLength(k.y, uLen)})`;
    }
    case 'member': {
      const m = model.members.find((mm) => mm.id === selection.id);
      if (!m) return null;
      const a = model.keypoints.find((k) => k.id === m.start_kp);
      const b = model.keypoints.find((k) => k.id === m.end_kp);
      const L = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
      return `Member M${m.id} (K${m.start_kp} → K${m.end_kp}) · L = ${formatLength(L, uLen)}`;
    }
    case 'vertex': {
      const v = model.vertices.find((vv) => vv.id === selection.id);
      if (!v) return null;
      return `Vertex V${v.id} · (${formatLength(v.x, uLen)}, ${formatLength(v.y, uLen)})`;
    }
  }
}

function describeHover(
  hover: Hover | null,
  model: FeaModel,
  mesh: MeshData | null,
  solution: SolveResponse | null,
  units: UnitSystem,
): string | null {
  if (!hover) return null;
  const uLen = units.length;
  switch (hover.kind) {
    case 'keypoint': {
      const k = model.keypoints.find((kp) => kp.id === hover.id);
      if (!k) return null;
      return `Keypoint K${k.id} · (${formatLength(k.x, uLen)}, ${formatLength(k.y, uLen)})`;
    }
    case 'vertex': {
      const v = model.vertices[hover.index];
      if (!v) return null;
      return `Polygon Vertex V${v.id} · (${formatLength(v.x, uLen)}, ${formatLength(v.y, uLen)})`;
    }
    case 'edge': {
      const a = model.vertices[hover.index];
      const b = model.vertices[(hover.index + 1) % model.vertices.length];
      if (!a || !b) return null;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      return `Boundary Edge E${hover.index} (V${a.id} → V${b.id}) · L = ${formatLength(L, uLen)}`;
    }
    case 'member': {
      const m = model.members.find((mm) => mm.id === hover.id);
      if (!m) return null;
      const a = model.keypoints.find((k) => k.id === m.start_kp);
      const b = model.keypoints.find((k) => k.id === m.end_kp);
      const L = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
      const mat = getMemberMaterial(model, m);
      return `Member M${m.id} (K${m.start_kp} → K${m.end_kp}) · L = ${formatLength(L, uLen)} · ${mat.name}`;
    }
    case 'node': {
      const n = mesh?.nodes[hover.id];
      if (!n) return null;
      const base = `Node N${n.id} · (${formatLength(n.x, uLen)}, ${formatLength(n.y, uLen)})`;
      if (!solution) return base;
      const d = solution.displacements.find((dd) => dd.node_id === n.id);
      if (!d) return base;
      if (solution.analysis_type === 'bar') {
        return `${base} · uₓ = ${formatSI(d.ux, 'm')}`;
      }
      if (solution.analysis_type === 'beam') {
        return `${base} · v = ${formatSI(d.uy, 'm')}, θ = ${formatSI(d.theta_z, 'rad')}`;
      }
      const ns = solution.nodal_stresses_2d.find((s) => s.node_id === n.id);
      const vmSuffix = ns ? ` · σ_vm(avg) = ${formatSI(ns.von_mises, 'Pa')}` : '';
      return `${base} · uₓ = ${formatSI(d.ux, 'm')}, uᵧ = ${formatSI(d.uy, 'm')}${vmSuffix}`;
    }
    case 'element': {
      const el = mesh?.elements[hover.id];
      if (!el) return null;
      const nodesStr = el.node_ids.map((id) => `N${id}`).join(', ');
      const mem =
        el.member_id != null ? model.members.find((mm) => mm.id === el.member_id) : undefined;
      const matSuffix = mem ? ` · ${getMemberMaterial(model, mem).name}` : '';
      const base = `Element e${el.id}${el.member_id != null ? ` (M${el.member_id})` : ''}${matSuffix} · [${nodesStr}]`;
      if (!solution) return base;
      if (solution.analysis_type === 'plane_stress') {
        const er2 = solution.element_results_2d.find((e) => e.element_id === el.id);
        if (!er2) return base;
        return `Element e${el.id} · σ_vm = ${formatSI(er2.von_mises, 'Pa')} · σₓ = ${formatSI(er2.sigma_x, 'Pa')}, σᵧ = ${formatSI(er2.sigma_y, 'Pa')}, τ_xy = ${formatSI(er2.tau_xy, 'Pa')}`;
      }
      const er1 = solution.element_results_1d.find((e) => e.element_id === el.id);
      if (!er1) return base;
      if (solution.analysis_type === 'beam') {
        return `${base} · σ_max = ${er1.max_bending_stress != null ? formatSI(er1.max_bending_stress, 'Pa') : '—'}`;
      }
      return `${base} · σₓ = ${er1.axial_stress != null ? formatSI(er1.axial_stress, 'Pa') : '—'} · N = ${er1.axial_force != null ? formatSI(er1.axial_force, 'N') : '—'}`;
    }
  }
}

function ToolChip(props: {
  active: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={props.title}
      onClick={props.onClick}
      className={`rounded px-2.5 py-1 text-xs font-medium transition ${
        props.active
          ? 'bg-sky-600 text-white shadow-sm'
          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
      }`}
    >
      {props.children}
    </button>
  );
}

function ToggleChip(props: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`rounded border px-2 py-0.5 text-[11px] font-medium transition ${
        props.active
          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
          : 'border-transparent text-slate-500 hover:bg-slate-800 hover:text-slate-300'
      }`}
    >
      {props.children}
    </button>
  );
}
