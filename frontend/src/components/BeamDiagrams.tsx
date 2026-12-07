import { useMemo, useState } from 'react';
import type { BeamDiagramPoint } from '../types/fea';
import type { UnitSystem } from '../types/ui';
import { formatNum, formatSI } from '../utils/format';
import { cleanScale, lengthFactor } from '../utils/units';

interface Props {
  points: BeamDiagramPoint[];
  units: UnitSystem;
}

/** Order beam diagram points monotonically along x while preserving element-boundary jumps. */
function orderDiagramPoints(points: BeamDiagramPoint[]): BeamDiagramPoint[] {
  if (points.length === 0) return [];
  const byElem = new Map<number, BeamDiagramPoint[]>();
  for (const pt of points) {
    const arr = byElem.get(pt.element_id);
    if (arr) arr.push(pt);
    else byElem.set(pt.element_id, [pt]);
  }
  const groups = Array.from(byElem.values()).sort(
    (a, b) => (a[0]?.x ?? 0) - (b[0]?.x ?? 0),
  );
  return groups.flat();
}

export default function BeamDiagrams({ points, units }: Props) {
  const ordered = useMemo(() => orderDiagramPoints(points), [points]);

  if (ordered.length < 2) {
    return null;
  }

  return (
    <div className="space-y-3">
      <DiagramCard
        title="Shear Force Diagram V(x)"
        symbol="V"
        baseUnit="N"
        points={ordered}
        pickValue={(p) => p.shear}
        stroke="#38bdf8"
        fill="rgba(56, 189, 248, 0.2)"
        lengthUnit={units.length}
      />
      <DiagramCard
        title="Bending Moment Diagram M(x)"
        symbol="M"
        baseUnit="N·m"
        points={ordered}
        pickValue={(p) => p.moment}
        stroke="#f59e0b"
        fill="rgba(245, 158, 11, 0.2)"
        lengthUnit={units.length}
      />
    </div>
  );
}

function DiagramCard(props: {
  title: string;
  symbol: string;
  baseUnit: 'N' | 'N·m';
  points: BeamDiagramPoint[];
  pickValue: (p: BeamDiagramPoint) => number;
  stroke: string;
  fill: string;
  lengthUnit: UnitSystem['length'];
}) {
  const { title, symbol, baseUnit, points, pickValue, stroke, fill, lengthUnit } = props;
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = 356;
  const H = 128;
  const padL = 48;
  const padR = 12;
  const padT = 14;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xMin = points[0].x;
  const xMax = Math.max(points[points.length - 1].x, xMin + 1e-9);
  const vals = points.map(pickValue);
  const vMinRaw = Math.min(0, ...vals);
  const vMaxRaw = Math.max(0, ...vals);
  const absPeak = Math.max(Math.abs(vMinRaw), Math.abs(vMaxRaw));

  const ySpan = absPeak > 1e-12 ? Math.max(vMaxRaw - vMinRaw, absPeak * 1.15) : 1;
  const yMin = absPeak > 1e-12 ? vMinRaw - 0.06 * ySpan : -1;
  const yMax = absPeak > 1e-12 ? vMaxRaw + 0.06 * ySpan : 1;

  // Choose clean SI display prefix (kN vs N) for Y-axis ticks
  const useKilo = absPeak >= 1e3;
  const valFactor = useKilo ? 1e-3 : 1;
  const dispUnit = useKilo ? `k${baseUnit}` : baseUnit;
  const lFac = lengthFactor(lengthUnit);

  const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const toY = (v: number) => padT + ((yMax - v) / (yMax - yMin)) * plotH;
  const yZero = toY(0);

  const linePts = points.map((p) => `${toX(p.x).toFixed(2)},${toY(pickValue(p)).toFixed(2)}`).join(' ');
  const areaPts = `${toX(xMin).toFixed(2)},${yZero.toFixed(2)} ${linePts} ${toX(xMax).toFixed(2)},${yZero.toFixed(2)}`;

  // Find peak signed value for header readout
  let peakVal = 0;
  let peakX = xMin;
  for (const p of points) {
    const v = pickValue(p);
    if (Math.abs(v) >= Math.abs(peakVal)) {
      peakVal = v;
      peakX = p.x;
    }
  }

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(padL, Math.min(W - padR, relX));
    const targetX = xMin + ((clamped - padL) / plotW) * (xMax - xMin);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const d = Math.abs(points[i].x - targetX);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const hovPt = hoverIdx !== null ? points[hoverIdx] : null;
  const hovVal = hovPt ? pickValue(hovPt) : 0;

  return (
    <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-200">{title}</span>
        <span className="font-mono text-[10px] text-slate-400">
          |{symbol}|_max ={' '}
          <b className="text-slate-200">{formatSI(Math.abs(peakVal), baseUnit)}</b> @{' '}
          {formatNum(cleanScale(peakX, lFac), 3)} {lengthUnit}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full select-none overflow-visible"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Plot frame */}
        <rect
          x={padL}
          y={padT}
          width={plotW}
          height={plotH}
          fill="rgba(2, 6, 23, 0.65)"
          stroke="rgba(51, 65, 85, 0.7)"
          strokeWidth={1}
          rx={2}
        />

        {/* Zero reference axis */}
        <line
          x1={padL}
          y1={yZero}
          x2={W - padR}
          y2={yZero}
          stroke="rgba(148, 163, 184, 0.55)"
          strokeWidth={1}
          strokeDasharray="4 3"
        />

        {/* Shaded area & diagram curve */}
        <polygon points={areaPts} fill={fill} />
        <polyline
          points={linePts}
          fill="none"
          stroke={stroke}
          strokeWidth={1.9}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Y-axis labels (top, zero, bottom) */}
        <text
          x={padL - 5}
          y={padT + 4}
          textAnchor="end"
          className="fill-slate-400 font-mono text-[9px]"
        >
          {formatNum(cleanScale(vMaxRaw, valFactor), 3)}
        </text>
        <text
          x={padL - 5}
          y={Math.min(Math.max(yZero + 3, padT + 14), H - padB - 8)}
          textAnchor="end"
          className="fill-slate-500 font-mono text-[8.5px]"
        >
          0 ({dispUnit})
        </text>
        <text
          x={padL - 5}
          y={H - padB}
          textAnchor="end"
          className="fill-slate-400 font-mono text-[9px]"
        >
          {formatNum(cleanScale(vMinRaw, valFactor), 3)}
        </text>

        {/* X-axis labels */}
        <text
          x={padL}
          y={H - 5}
          textAnchor="start"
          className="fill-slate-400 font-mono text-[9px]"
        >
          {formatNum(cleanScale(xMin, lFac), 3)} {lengthUnit}
        </text>
        <text
          x={padL + plotW * 0.5}
          y={H - 5}
          textAnchor="middle"
          className="fill-slate-500 font-mono text-[9px]"
        >
          x = {formatNum(cleanScale(0.5 * (xMin + xMax), lFac), 3)} {lengthUnit}
        </text>
        <text
          x={W - padR}
          y={H - 5}
          textAnchor="end"
          className="fill-slate-400 font-mono text-[9px]"
        >
          {formatNum(cleanScale(xMax, lFac), 3)} {lengthUnit}
        </text>

        {/* Hover crosshair & point marker */}
        {hovPt && (
          <g>
            <line
              x1={toX(hovPt.x)}
              y1={padT}
              x2={toX(hovPt.x)}
              y2={H - padB}
              stroke="rgba(226, 232, 240, 0.45)"
              strokeWidth={1}
            />
            <circle
              cx={toX(hovPt.x)}
              cy={toY(hovVal)}
              r={3.3}
              fill="#fde047"
              stroke="#0f172a"
              strokeWidth={1}
            />
          </g>
        )}
      </svg>

      {hovPt && (
        <div className="mt-1 flex items-center justify-between rounded bg-slate-900/90 px-2 py-0.5 font-mono text-[10px] text-slate-300">
          <span>
            x = {formatNum(cleanScale(hovPt.x, lFac), 4)} {lengthUnit} (e{hovPt.element_id})
          </span>
          <span className="font-semibold text-sky-300">
            {symbol}(x) = {formatSI(hovVal, baseUnit)}
          </span>
        </div>
      )}
    </div>
  );
}
