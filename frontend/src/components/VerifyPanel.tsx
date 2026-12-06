import { Callout, Hint, Section } from './ui';

const BENCHMARK_CATALOG = [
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

export default function VerifyPanel() {
  return (
    <div className="space-y-4">
      <Section title="Analytical Verification Suite (5 Benchmarks)">
        <Callout tone="info">
          Backend benchmark suite (<code>GET /api/benchmarks</code>) is verified in{' '}
          <code>pytest</code>. Interactive benchmark execution, error tables, and one-click
          load-into-viewport arrive in Phase 3.
        </Callout>
        <div className="space-y-2">
          {BENCHMARK_CATALOG.map((b) => (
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
        <Hint>
          Each benchmark compares FEA results against closed-form analytical expressions in SI
          units.
        </Hint>
      </Section>
    </div>
  );
}
