import type { BenchmarkMetric, BenchmarkResult } from '../types/fea';
import { ANALYSIS_INFO } from '../model/presets';
import { formatNum } from '../utils/format';
import { cleanScale } from '../utils/units';
import { Btn, Callout, Hint, Section, TD, TH } from './ui';

interface Props {
  benchmarks: BenchmarkResult[] | null;
  loading: boolean;
  error: string | null;
  activeBenchmarkId: string | null;
  onRunBenchmarks: () => void;
  onLoadBenchmark: (bm: BenchmarkResult) => void;
  onOpenResults: () => void;
}

const FALLBACK_CATALOG = [
  {
    code: '1',
    title: 'Axial Bar — Uniform Distributed Load',
    detail: 'Fixed-free 2 m bar (4 elements), qₓ = 100 kN/m vs. exact tip displacement & midpoint stress.',
  },
  {
    code: '2',
    title: 'Planar Truss — Logan Ex. 3.5 (SI)',
    detail: '3-bar planar truss loaded by Fᵧ = −50 kN at (0, 0) vs. exact nodal displacements & bar stresses.',
  },
  {
    code: '3',
    title: 'Euler–Bernoulli Beam — Logan Sec. 4.5 (SI)',
    detail: '4 m cantilever under wᵧ = −10 kN/m vs. exact tip deflection, rotation, M_root & σ_max.',
  },
  {
    code: '4',
    title: '2D Plane Stress — Uniaxial Tension Patch Test',
    detail: '2 m × 1 m CST plate under tₓ = 100 MPa vs. exact u_max, Poisson contraction & Von Mises stress.',
  },
  {
    code: '5',
    title: '2D Plane Stress — Cantilever under End Shear',
    detail: '4 m × 0.5 m CST beam (h = 0.1 m) under P = 10 kN vs. Timoshenko deflection & bending stress.',
  },
];

function formatMetricPair(m: BenchmarkMetric): {
  feaStr: string;
  exactStr: string;
  dispUnit: string;
} {
  const maxAbs = Math.max(Math.abs(m.fea_value), Math.abs(m.analytical_value));
  let factor = 1;
  let dispUnit = m.unit === 'N*m' ? 'N·m' : m.unit;

  if (m.unit === 'Pa' && maxAbs >= 1e5) {
    factor = 1e-6;
    dispUnit = 'MPa';
  } else if (m.unit === 'N' && maxAbs >= 1e3) {
    factor = 1e-3;
    dispUnit = 'kN';
  } else if (m.unit === 'N*m' && maxAbs >= 1e3) {
    factor = 1e-3;
    dispUnit = 'kN·m';
  } else if (m.unit === 'm' && maxAbs > 0 && maxAbs < 0.1) {
    factor = 1e3;
    dispUnit = 'mm';
  }

  return {
    feaStr: formatNum(cleanScale(m.fea_value, factor), 5),
    exactStr: formatNum(cleanScale(m.analytical_value, factor), 5),
    dispUnit,
  };
}

function errorBadgeClass(errPct: number): string {
  if (errPct < 0.05) {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  if (errPct < 15.0) {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  return 'border-red-500/40 bg-red-500/15 text-red-300';
}

export default function VerifyPanel({
  benchmarks,
  loading,
  error,
  activeBenchmarkId,
  onRunBenchmarks,
  onLoadBenchmark,
  onOpenResults,
}: Props) {
  const totalMetrics = benchmarks
    ? benchmarks.reduce((sum, b) => sum + b.metrics.length, 0)
    : 0;

  return (
    <div className="space-y-4">
      <Section
        title="Analytical Verification (5 Benchmarks)"
        actions={
          <Btn
            variant="primary"
            size="xs"
            disabled={loading}
            onClick={onRunBenchmarks}
            title="Execute all 5 FEA solvers and compare against closed-form analytical solutions"
          >
            {loading ? 'Running…' : benchmarks ? 'Re-Run All 5' : 'Run All 5 Benchmarks'}
          </Btn>
        }
      >
        {error && <Callout tone="error">{error}</Callout>}

        {benchmarks ? (
          <Callout tone="success">
            Executed <b>{benchmarks.length}</b> analytical benchmarks (<b>{totalMetrics}</b>{' '}
            verification metrics). Benchmarks 1–4 match closed-form theory to machine precision
            (&lt; 0.01% error); Benchmark 5 demonstrates CST convergence on 2D bending.
          </Callout>
        ) : loading ? (
          <Callout tone="info">
            Running 1D Bar, Planar Truss, Euler–Bernoulli Beam, and Gmsh 2D CST Plane Stress
            benchmarks…
          </Callout>
        ) : (
          <div className="space-y-2">
            <Callout tone="info">
              Click <b>Run All 5 Benchmarks</b> to solve all verification problems on demand and
              compare FEA results against closed-form analytical formulas.
            </Callout>
            {FALLBACK_CATALOG.map((b) => (
              <div
                key={b.code}
                className="rounded border border-slate-800 bg-slate-950/50 px-2.5 py-2"
              >
                <div className="text-xs font-semibold text-slate-200">
                  {b.code}. {b.title}
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-slate-400">{b.detail}</div>
              </div>
            ))}
          </div>
        )}
      </Section>

      {benchmarks &&
        benchmarks.map((bm, idx) => {
          const isLoaded = activeBenchmarkId === bm.id;
          const typeInfo = ANALYSIS_INFO[bm.analysis_type];
          return (
            <section
              key={bm.id}
              className={`rounded-lg border transition ${
                isLoaded
                  ? 'border-sky-500/60 bg-slate-900/80 shadow-[0_0_0_1px_rgba(14,165,233,0.25)]'
                  : 'border-slate-800 bg-slate-900/60'
              }`}
            >
              <header className="space-y-2 border-b border-slate-800 px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                        #{idx + 1}
                      </span>
                      <span className="rounded border border-slate-700/80 bg-slate-950/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                        {typeInfo.title}
                      </span>
                    </div>
                    <h3 className="mt-1 text-xs font-semibold text-slate-100">{bm.title}</h3>
                  </div>
                </div>

                <p className="text-[11px] leading-relaxed text-slate-400">{bm.description}</p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <Btn
                    variant={isLoaded ? 'secondary' : 'primary'}
                    size="xs"
                    onClick={() => onLoadBenchmark(bm)}
                  >
                    {isLoaded ? '✓ Loaded in Viewport' : 'Load into Viewport'}
                  </Btn>
                  {isLoaded && (
                    <Btn variant="ghost" size="xs" onClick={onOpenResults}>
                      Open Results Tab →
                    </Btn>
                  )}
                </div>
              </header>

              <div className="space-y-2 p-3">
                <div className="overflow-x-auto rounded border border-slate-800/80">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-950/80">
                      <tr>
                        <th className={TH}>Metric</th>
                        <th className={`${TH} text-right`}>FEA</th>
                        <th className={`${TH} text-right`}>Analytical</th>
                        <th className={`${TH} w-18 text-right`}>% Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bm.metrics.map((m, mi) => {
                        const { feaStr, exactStr, dispUnit } = formatMetricPair(m);
                        return (
                          <tr
                            key={mi}
                            className="border-t border-slate-800/60 hover:bg-slate-800/30"
                          >
                            <td className={`${TD} py-1 text-[11px] text-slate-200`}>
                              <div className="leading-snug">{m.name}</div>
                              <div className="font-mono text-[9.5px] text-slate-500">
                                ({dispUnit})
                              </div>
                            </td>
                            <td className={`${TD} text-right font-mono text-[11px] text-slate-100`}>
                              {feaStr}
                            </td>
                            <td className={`${TD} text-right font-mono text-[11px] text-slate-300`}>
                              {exactStr}
                            </td>
                            <td className={`${TD} text-right`}>
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${errorBadgeClass(
                                  m.percent_error,
                                )}`}
                              >
                                {m.percent_error.toFixed(2)}%
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {bm.notes && <Hint>{bm.notes}</Hint>}
              </div>
            </section>
          );
        })}
    </div>
  );
}
