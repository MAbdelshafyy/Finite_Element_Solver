import { useMemo, useState } from 'react';
import type { FeaModel, MeshData, SolveResponse } from '../types/fea';
import type {
  MeshStatus,
  PlaneStressField,
  PostViewOptions,
  StressUnit,
  UnitSystem,
} from '../types/ui';
import { ANALYSIS_INFO } from '../model/presets';
import { computeAutoDeformScale, PLANE_STRESS_FIELDS, resolveDeformScale } from '../model/solve';
import { formatNum, formatSI } from '../utils/format';
import { cleanScale } from '../utils/units';
import BeamDiagrams from './BeamDiagrams';
import { Callout, Hint, Section, SegmentedToggle, SelectField, TD, TH } from './ui';

interface Props {
  model: FeaModel;
  mesh: MeshData | null;
  meshStatus: MeshStatus;
  units: UnitSystem;
  onChangeUnits: (patch: Partial<UnitSystem>) => void;
  solution: SolveResponse | null;
  solving: boolean;
  solveError: string | null;
  onSolve: () => void;
  postView: PostViewOptions;
  onChangePostView: (patch: Partial<PostViewOptions>) => void;
}

const STRESS_TABLE_OPTIONS: readonly { value: StressUnit; label: string }[] = [
  { value: 'MPa', label: 'MPa' },
  { value: 'Pa', label: 'Pa' },
];

type Stress2DMode = 'element' | 'nodal';
const STRESS_2D_MODE_OPTIONS: readonly { value: Stress2DMode; label: string }[] = [
  { value: 'element', label: 'CST Exact' },
  { value: 'nodal', label: 'Nodal Avg' },
];

export default function ResultsPanel({
  model,
  mesh,
  meshStatus,
  units,
  solution,
  solving,
  solveError,
  onSolve,
  postView,
  onChangePostView,
}: Props) {
  const info = ANALYSIS_INFO[model.analysisType];
  const activeSolution =
    solution && solution.analysis_type === model.analysisType ? solution : null;

  // Default stress display in Results table to MPa for crisp SI readability, switchable to Pa
  const [tableStressUnit, setTableStressUnit] = useState<StressUnit>('MPa');
  const [stress2DMode, setStress2DMode] = useState<Stress2DMode>('element');

  const sFactor = tableStressUnit === 'MPa' ? 1e-6 : 1;
  const autoScale = useMemo(() => computeAutoDeformScale(activeSolution), [activeSolution]);
  const effScale = activeSolution ? resolveDeformScale(autoScale, postView) : 0;
  const isTrueActive = postView.showDeformed && postView.trueScale;
  const isAutoActive =
    postView.showDeformed &&
    !postView.trueScale &&
    Math.abs(postView.deformMultiplier - 1) < 1e-6;
  const sliderVal = postView.trueScale
    ? Math.min(3, Math.max(0, 1 / Math.max(autoScale, 1e-9)))
    : postView.deformMultiplier;

  const kpis = useMemo(() => {
    if (!activeSolution) return null;
    let maxDisp = 0;
    let maxDispNode = 0;
    for (const d of activeSolution.displacements) {
      const mag =
        activeSolution.analysis_type === 'beam'
          ? Math.abs(d.uy)
          : activeSolution.analysis_type === 'bar'
            ? Math.abs(d.ux)
            : d.magnitude;
      if (mag >= maxDisp) {
        maxDisp = mag;
        maxDispNode = d.node_id;
      }
    }

    let peakStress = 0;
    let peakStressElem = 0;
    let stressKind = 'Peak |σ|';
    if (activeSolution.analysis_type === 'plane_stress') {
      stressKind = 'Max Von Mises';
      for (const e of activeSolution.element_results_2d) {
        if (e.von_mises >= peakStress) {
          peakStress = e.von_mises;
          peakStressElem = e.element_id;
        }
      }
    } else if (activeSolution.analysis_type === 'beam') {
      stressKind = 'Max Bending σ';
      for (const e of activeSolution.element_results_1d) {
        const s = Math.abs(e.max_bending_stress ?? 0);
        if (s >= peakStress) {
          peakStress = s;
          peakStressElem = e.element_id;
        }
      }
    } else {
      stressKind = 'Peak |σₓ|';
      for (const e of activeSolution.element_results_1d) {
        const s = Math.abs(e.axial_stress ?? 0);
        if (s >= peakStress) {
          peakStress = s;
          peakStressElem = e.element_id;
        }
      }
    }

    let sumRx = 0;
    let sumRy = 0;
    let sumMz = 0;
    for (const r of activeSolution.reactions) {
      sumRx += r.rx ?? 0;
      sumRy += r.ry ?? 0;
      sumMz += r.mz ?? 0;
    }

    return {
      maxDisp,
      maxDispNode,
      peakStress,
      peakStressElem,
      stressKind,
      sumRx,
      sumRy,
      sumMz,
    };
  }, [activeSolution]);

  return (
    <div className="space-y-4">
      <Section title="Solver & Solution Summary">
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded border border-slate-800 bg-slate-950/60 p-2">
            <div className="text-[10px] uppercase text-slate-500">Analysis</div>
            <div className="mt-0.5 font-semibold text-slate-200">{info.title}</div>
          </div>
          <div className="rounded border border-slate-800 bg-slate-950/60 p-2">
            <div className="text-[10px] uppercase text-slate-500">Mesh Status</div>
            <div className="mt-0.5 font-semibold text-slate-200">
              {meshStatus === 'fresh' && mesh
                ? `${mesh.nodes.length} Nodes · ${mesh.elements.length} Elements`
                : meshStatus === 'stale'
                  ? 'Out of date'
                  : 'Not meshed'}
            </div>
          </div>
        </div>

        {solveError && (
          <Callout tone="error">
            <div className="font-semibold text-red-100">Solver Error (HTTP 400 / Validation)</div>
            <div className="mt-0.5">{solveError}</div>
          </Callout>
        )}

        <button
          type="button"
          disabled={solving}
          onClick={onSolve}
          className="w-full rounded border border-emerald-500 bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {solving
            ? 'Solving Finite Element System…'
            : activeSolution
              ? 'Re-Solve Model'
              : 'Solve Model'}
        </button>

        {!activeSolution && !solveError && (
          <Hint>
            Click <b>Solve Model</b> to assemble global stiffness <code>[K]</code>, partition DOFs,
            and compute nodal displacements, support reactions, and element stresses in strict SI
            units.
          </Hint>
        )}

        {activeSolution && kpis && (
          <div className="space-y-2.5 pt-1">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2">
                <div className="text-[10px] uppercase text-emerald-300/80">
                  Max Displacement (N{kpis.maxDispNode})
                </div>
                <div className="mt-0.5 font-mono font-semibold text-emerald-200">
                  {formatSI(kpis.maxDisp, 'm')}
                </div>
              </div>
              <div className="rounded border border-sky-500/30 bg-sky-500/10 p-2">
                <div className="text-[10px] uppercase text-sky-300/80">
                  {kpis.stressKind} (e{kpis.peakStressElem})
                </div>
                <div className="mt-0.5 font-mono font-semibold text-sky-200">
                  {formatSI(kpis.peakStress, 'Pa')}
                </div>
              </div>
            </div>

            {/* Sidebar mirror of viewport deformation & contour controls */}
            <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-300">Deformation Scale</span>
                <span className="font-mono text-sky-300">
                  {formatNum(effScale, 3)}×
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="range"
                  aria-label="Sidebar deformation scale multiplier"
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
                  className="h-1.5 flex-1 accent-sky-500 disabled:opacity-40"
                />
                <button
                  type="button"
                  onClick={() => onChangePostView({ showDeformed: true, trueScale: true })}
                  title="True Scale (1× physical displacement)"
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
                    isTrueActive
                      ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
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
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
                    isAutoActive
                      ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Auto
                </button>
              </div>
              {activeSolution.analysis_type === 'plane_stress' && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-400">2D Contour</span>
                  <SelectField
                    ariaLabel="Results panel 2D contour selector"
                    className="w-48"
                    value={postView.planeStressField}
                    onChange={(v) =>
                      onChangePostView({ planeStressField: v as PlaneStressField })
                    }
                  >
                    {PLANE_STRESS_FIELDS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </SelectField>
                </div>
              )}
            </div>
          </div>
        )}
      </Section>

      {/* Dedicated Beam SFD & BMD Charts */}
      {activeSolution && activeSolution.analysis_type === 'beam' && (
        <Section title="Shear Force & Bending Moment Diagrams">
          <BeamDiagrams points={activeSolution.beam_diagram} units={units} />
        </Section>
      )}

      {/* Table 1: Nodal Displacements */}
      {activeSolution && (
        <Section
          title={`Nodal Displacements (${activeSolution.displacements.length})`}
          actions={
            <span className="font-mono text-[10px] text-slate-500">
              {activeSolution.analysis_type === 'beam' ? 'SI: m, rad' : 'SI: m'}
            </span>
          }
        >
          <div className="scroll-thin max-h-60 overflow-y-auto rounded border border-slate-800/80">
            <table className="w-full table-fixed text-xs">
              <thead className="sticky top-0 bg-slate-900/95 backdrop-blur">
                <tr>
                  <th className={`${TH} w-12`}>Node</th>
                  {activeSolution.analysis_type === 'bar' && (
                    <>
                      <th className={`${TH} text-right`}>x (m)</th>
                      <th className={`${TH} text-right`}>uₓ (m)</th>
                    </>
                  )}
                  {activeSolution.analysis_type === 'beam' && (
                    <>
                      <th className={`${TH} text-right`}>x (m)</th>
                      <th className={`${TH} text-right`}>v (m)</th>
                      <th className={`${TH} text-right`}>θ_z (rad)</th>
                    </>
                  )}
                  {(activeSolution.analysis_type === 'truss' ||
                    activeSolution.analysis_type === 'plane_stress') && (
                    <>
                      <th className={`${TH} text-right`}>uₓ (m)</th>
                      <th className={`${TH} text-right`}>uᵧ (m)</th>
                      <th className={`${TH} text-right`}>|u| (m)</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {activeSolution.displacements.map((d) => (
                  <tr key={d.node_id} className="border-t border-slate-800/60 hover:bg-slate-800/30">
                    <td className={`${TD} font-mono text-[11px] text-slate-300`}>N{d.node_id}</td>
                    {activeSolution.analysis_type === 'bar' && (
                      <>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-400`}>
                          {formatNum(d.x, 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                          {formatNum(d.ux, 5)}
                        </td>
                      </>
                    )}
                    {activeSolution.analysis_type === 'beam' && (
                      <>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-400`}>
                          {formatNum(d.x, 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                          {formatNum(d.uy, 5)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(d.theta_z, 5)}
                        </td>
                      </>
                    )}
                    {(activeSolution.analysis_type === 'truss' ||
                      activeSolution.analysis_type === 'plane_stress') && (
                      <>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(d.ux, 5)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(d.uy, 5)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] font-medium text-sky-300`}>
                          {formatNum(d.magnitude, 5)}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {/* Table 2: Support Reactions */}
      {activeSolution && kpis && (
        <Section
          title={`Support Reactions (${activeSolution.reactions.length})`}
          actions={
            <span className="font-mono text-[10px] text-slate-500">
              {activeSolution.analysis_type === 'beam' ? 'SI: N, N·m' : 'SI: N'}
            </span>
          }
        >
          <div className="scroll-thin max-h-52 overflow-y-auto rounded border border-slate-800/80">
            <table className="w-full table-fixed text-xs">
              <thead className="sticky top-0 bg-slate-900/95 backdrop-blur">
                <tr>
                  <th className={`${TH} w-14`}>Node</th>
                  {activeSolution.analysis_type === 'bar' && (
                    <th className={`${TH} text-right`}>Rₓ (N)</th>
                  )}
                  {activeSolution.analysis_type === 'beam' && (
                    <>
                      <th className={`${TH} text-right`}>Rᵧ (N)</th>
                      <th className={`${TH} text-right`}>M_z (N·m)</th>
                    </>
                  )}
                  {(activeSolution.analysis_type === 'truss' ||
                    activeSolution.analysis_type === 'plane_stress') && (
                    <>
                      <th className={`${TH} text-right`}>Rₓ (N)</th>
                      <th className={`${TH} text-right`}>Rᵧ (N)</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {activeSolution.reactions.map((r) => (
                  <tr key={r.node_id} className="border-t border-slate-800/60 hover:bg-slate-800/30">
                    <td className={`${TD} font-mono text-[11px] text-emerald-300`}>N{r.node_id}</td>
                    {activeSolution.analysis_type === 'bar' && (
                      <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                        {r.rx != null ? formatNum(r.rx, 5) : '—'}
                      </td>
                    )}
                    {activeSolution.analysis_type === 'beam' && (
                      <>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                          {r.ry != null ? formatNum(r.ry, 5) : '—'}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                          {r.mz != null ? formatNum(r.mz, 5) : '—'}
                        </td>
                      </>
                    )}
                    {(activeSolution.analysis_type === 'truss' ||
                      activeSolution.analysis_type === 'plane_stress') && (
                      <>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                          {r.rx != null ? formatNum(r.rx, 5) : '—'}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                          {r.ry != null ? formatNum(r.ry, 5) : '—'}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-slate-700 bg-slate-900/80 font-mono text-[11px] font-semibold text-slate-200">
                <tr>
                  <td className={TD}>Σ R</td>
                  {activeSolution.analysis_type === 'bar' && (
                    <td className={`${TD} text-right`}>{formatNum(kpis.sumRx, 5)}</td>
                  )}
                  {activeSolution.analysis_type === 'beam' && (
                    <>
                      <td className={`${TD} text-right`}>{formatNum(kpis.sumRy, 5)}</td>
                      <td className={`${TD} text-right`}>{formatNum(kpis.sumMz, 5)}</td>
                    </>
                  )}
                  {(activeSolution.analysis_type === 'truss' ||
                    activeSolution.analysis_type === 'plane_stress') && (
                    <>
                      <td className={`${TD} text-right`}>{formatNum(kpis.sumRx, 5)}</td>
                      <td className={`${TD} text-right`}>{formatNum(kpis.sumRy, 5)}</td>
                    </>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        </Section>
      )}

      {/* Table 3: Element Stresses */}
      {activeSolution && (
        <Section
          title={
            activeSolution.analysis_type === 'plane_stress' && stress2DMode === 'nodal'
              ? `Nodal Averaged Stresses (${activeSolution.nodal_stresses_2d.length})`
              : `Element Stresses (${
                  activeSolution.analysis_type === 'plane_stress'
                    ? activeSolution.element_results_2d.length
                    : activeSolution.element_results_1d.length
                })`
          }
          actions={
            <>
              {activeSolution.analysis_type === 'plane_stress' && (
                <SegmentedToggle
                  ariaLabel="2D stress reporting mode"
                  options={STRESS_2D_MODE_OPTIONS}
                  value={stress2DMode}
                  onChange={setStress2DMode}
                />
              )}
              <SegmentedToggle
                ariaLabel="Results table stress unit"
                options={STRESS_TABLE_OPTIONS}
                value={tableStressUnit}
                onChange={setTableStressUnit}
              />
            </>
          }
        >
          <div className="scroll-thin max-h-64 overflow-y-auto rounded border border-slate-800/80">
            {activeSolution.analysis_type === 'plane_stress' ? (
              stress2DMode === 'element' ? (
                <table className="w-full table-fixed text-xs">
                  <thead className="sticky top-0 bg-slate-900/95 backdrop-blur">
                    <tr>
                      <th className={`${TH} w-11`}>Elem</th>
                      <th className={`${TH} text-right`}>σₓ ({tableStressUnit})</th>
                      <th className={`${TH} text-right`}>σᵧ ({tableStressUnit})</th>
                      <th className={`${TH} text-right`}>τ_xy ({tableStressUnit})</th>
                      <th className={`${TH} text-right text-sky-300`}>σ_vm ({tableStressUnit})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeSolution.element_results_2d.map((er) => (
                      <tr
                        key={er.element_id}
                        title={`Principal stresses: σ₁ = ${formatSI(er.sigma_1, 'Pa')}, σ₂ = ${formatSI(er.sigma_2, 'Pa')}`}
                        className="border-t border-slate-800/60 hover:bg-slate-800/30"
                      >
                        <td className={`${TD} font-mono text-[11px] text-slate-300`}>
                          e{er.element_id}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(cleanScale(er.sigma_x, sFactor), 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(cleanScale(er.sigma_y, sFactor), 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(cleanScale(er.tau_xy, sFactor), 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] font-semibold text-sky-300`}>
                          {formatNum(cleanScale(er.von_mises, sFactor), 4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full table-fixed text-xs">
                  <thead className="sticky top-0 bg-slate-900/95 backdrop-blur">
                    <tr>
                      <th className={`${TH} w-11`}>Node</th>
                      <th className={`${TH} text-right`}>σₓ ({tableStressUnit})</th>
                      <th className={`${TH} text-right`}>σᵧ ({tableStressUnit})</th>
                      <th className={`${TH} text-right`}>τ_xy ({tableStressUnit})</th>
                      <th className={`${TH} text-right text-sky-300`}>σ_vm ({tableStressUnit})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeSolution.nodal_stresses_2d.map((ns) => (
                      <tr
                        key={ns.node_id}
                        className="border-t border-slate-800/60 hover:bg-slate-800/30"
                      >
                        <td className={`${TD} font-mono text-[11px] text-slate-300`}>
                          N{ns.node_id}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(cleanScale(ns.sigma_x, sFactor), 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(cleanScale(ns.sigma_y, sFactor), 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(cleanScale(ns.tau_xy, sFactor), 4)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] font-semibold text-sky-300`}>
                          {formatNum(cleanScale(ns.von_mises, sFactor), 4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : activeSolution.analysis_type === 'beam' ? (
              <table className="w-full table-fixed text-xs">
                <thead className="sticky top-0 bg-slate-900/95 backdrop-blur">
                  <tr>
                    <th className={`${TH} w-12`}>Elem</th>
                    <th className={`${TH} w-12`}>Mem</th>
                    <th className={`${TH} text-right`}>|M|_max (N·m)</th>
                    <th className={`${TH} text-right text-sky-300`}>σ_max ({tableStressUnit})</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSolution.element_results_1d.map((er) => {
                    const m1 = er.local_end_forces?.[1] ?? 0;
                    const m2 = er.local_end_forces?.[3] ?? 0;
                    const maxM = Math.max(Math.abs(m1), Math.abs(m2));
                    return (
                      <tr
                        key={er.element_id}
                        className="border-t border-slate-800/60 hover:bg-slate-800/30"
                      >
                        <td className={`${TD} font-mono text-[11px] text-slate-300`}>
                          e{er.element_id}
                        </td>
                        <td className={`${TD} font-mono text-[11px] text-slate-400`}>
                          {er.member_id != null ? `M${er.member_id}` : '—'}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {formatNum(maxM, 5)}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] font-semibold text-sky-300`}>
                          {er.max_bending_stress != null
                            ? formatNum(cleanScale(er.max_bending_stress, sFactor), 4)
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table className="w-full table-fixed text-xs">
                <thead className="sticky top-0 bg-slate-900/95 backdrop-blur">
                  <tr>
                    <th className={`${TH} w-11`}>Elem</th>
                    <th className={`${TH} w-11`}>Mem</th>
                    <th className={`${TH} text-right`}>N (N)</th>
                    <th className={`${TH} text-right text-sky-300`}>σₓ ({tableStressUnit})</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSolution.element_results_1d.map((er) => {
                    const sig = er.axial_stress ?? 0;
                    const stateCls =
                      sig > 1e-6
                        ? 'text-emerald-300'
                        : sig < -1e-6
                          ? 'text-rose-300'
                          : 'text-slate-300';
                    return (
                      <tr
                        key={er.element_id}
                        className="border-t border-slate-800/60 hover:bg-slate-800/30"
                      >
                        <td className={`${TD} font-mono text-[11px] text-slate-300`}>
                          e{er.element_id}
                        </td>
                        <td className={`${TD} font-mono text-[11px] text-slate-400`}>
                          {er.member_id != null ? `M${er.member_id}` : '—'}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] text-slate-200`}>
                          {er.axial_force != null ? formatNum(er.axial_force, 5) : '—'}
                        </td>
                        <td className={`${TD} text-right font-mono text-[11px] font-semibold ${stateCls}`}>
                          {er.axial_stress != null
                            ? formatNum(cleanScale(er.axial_stress, sFactor), 4)
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          {activeSolution.analysis_type === 'plane_stress' && (
            <Hint>
              Hover any 2D row for principal stresses (σ₁, σ₂).{' '}
              {stress2DMode === 'element'
                ? 'Showing exact elemental CST stresses.'
                : 'Showing area-weighted nodal averaged stresses.'}
            </Hint>
          )}
        </Section>
      )}
    </div>
  );
}
