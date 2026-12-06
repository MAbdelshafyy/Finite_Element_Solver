import type { FeaModel, MeshData } from '../types/fea';
import type { MeshStatus } from '../types/ui';
import { ANALYSIS_INFO } from '../model/presets';
import { Callout, Hint, Section } from './ui';

interface Props {
  model: FeaModel;
  mesh: MeshData | null;
  meshStatus: MeshStatus;
}

export default function ResultsPanel({ model, mesh, meshStatus }: Props) {
  const info = ANALYSIS_INFO[model.analysisType];

  return (
    <div className="space-y-4">
      <Section title="Model Summary">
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
          <div className="rounded border border-slate-800 bg-slate-950/60 p-2">
            <div className="text-[10px] uppercase text-slate-500">Supports</div>
            <div className="mt-0.5 font-mono text-slate-200">{model.supports.length}</div>
          </div>
          <div className="rounded border border-slate-800 bg-slate-950/60 p-2">
            <div className="text-[10px] uppercase text-slate-500">Loads</div>
            <div className="mt-0.5 font-mono text-slate-200">
              {model.pointLoads.length +
                model.distributedLoads.length +
                model.edgeTractions.length}
            </div>
          </div>
        </div>
      </Section>

      <Section title="Finite Element Post-Processor">
        <Callout tone="info">
          Pre-processor verification active (Phase 2). Inspect your mesh, supports, and load
          directions in the 2D viewport before solving.
        </Callout>
        <Hint>
          Phase 3 connects <code>POST /api/solve</code> with deformed-shape scaling, stress
          contours &amp; colorbars (Von Mises default for 2D), beam SFD/BMD charts, and nodal /
          reaction / element stress tables.
        </Hint>
      </Section>
    </div>
  );
}
