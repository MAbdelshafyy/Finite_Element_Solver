import type {
  AnalysisType,
  BenchmarkResult,
  FeaModel,
  MeshData,
  SolveResponse,
} from '../types/fea';
import type { MeshStatus, PostViewOptions, TabKey, UnitSystem } from '../types/ui';
import GeometryPanel from './panels/GeometryPanel';
import PropertiesPanel from './panels/PropertiesPanel';
import LoadsPanel from './panels/LoadsPanel';
import ResultsPanel from './ResultsPanel';
import VerifyPanel from './VerifyPanel';

interface Props {
  activeTab: TabKey;
  onSelectTab: (t: TabKey) => void;
  model: FeaModel;
  updateModel: (fn: (m: FeaModel) => FeaModel) => void;
  onDeleteGeometry: (fn: (m: FeaModel) => FeaModel) => void;
  units: UnitSystem;
  onChangeUnits: (patch: Partial<UnitSystem>) => void;
  onChangeAnalysisType: (t: AnalysisType) => void;
  onLoadTemplate: () => void;
  onClear: () => void;
  mesh: MeshData | null;
  meshStatus: MeshStatus;
  meshing: boolean;
  meshError: string | null;
  onMesh: () => void;
  solution: SolveResponse | null;
  solving: boolean;
  solveError: string | null;
  onSolve: () => void;
  postView: PostViewOptions;
  onChangePostView: (patch: Partial<PostViewOptions>) => void;
  benchmarks: BenchmarkResult[] | null;
  benchmarksLoading: boolean;
  benchmarksError: string | null;
  activeBenchmarkId: string | null;
  onRunBenchmarks: () => void;
  onLoadBenchmark: (bm: BenchmarkResult) => void;
}

const STEPS: { key: TabKey; step: string; label: string }[] = [
  { key: 'geometry', step: '1', label: 'Geometry' },
  { key: 'properties', step: '2', label: 'Mesh & Props' },
  { key: 'loads', step: '3', label: 'BCs & Loads' },
  { key: 'results', step: '4', label: 'Results' },
  { key: 'verify', step: '5', label: 'Benchmarks' },
];

export default function Sidebar(props: Props) {
  const { activeTab, onSelectTab } = props;

  return (
    <aside className="flex h-full w-[420px] shrink-0 flex-col border-r border-slate-800 bg-slate-950/90">
      <nav
        aria-label="Workflow steps"
        className="grid grid-cols-5 border-b border-slate-800 bg-slate-900/80 px-1.5 pt-1.5 gap-1"
      >
        {STEPS.map((s) => {
          const active = s.key === activeTab;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => onSelectTab(s.key)}
              className={`flex flex-col items-center rounded-t border-b-2 px-1 py-2 text-center transition ${
                active
                  ? 'border-sky-400 bg-slate-950 text-sky-300'
                  : 'border-transparent text-slate-400 hover:bg-slate-900 hover:text-slate-200'
              }`}
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                  active ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {s.step}
              </span>
              <span className="mt-1 truncate text-[10px] font-medium tracking-tight w-full">
                {s.label}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="scroll-thin flex-1 overflow-y-auto p-3.5">
        {activeTab === 'geometry' && (
          <GeometryPanel
            model={props.model}
            updateModel={props.updateModel}
            onDeleteGeometry={props.onDeleteGeometry}
            lengthUnit={props.units.length}
            onChangeLengthUnit={(length) => props.onChangeUnits({ length })}
            onChangeAnalysisType={props.onChangeAnalysisType}
            onLoadTemplate={props.onLoadTemplate}
            onClear={props.onClear}
          />
        )}
        {activeTab === 'properties' && (
          <PropertiesPanel
            model={props.model}
            updateModel={props.updateModel}
            units={props.units}
            onChangeUnits={props.onChangeUnits}
            mesh={props.mesh}
            meshStatus={props.meshStatus}
            meshing={props.meshing}
            meshError={props.meshError}
            onMesh={props.onMesh}
          />
        )}
        {activeTab === 'loads' && (
          <LoadsPanel
            model={props.model}
            updateModel={props.updateModel}
            units={props.units}
            onChangeUnits={props.onChangeUnits}
            mesh={props.mesh}
            meshStatus={props.meshStatus}
            meshing={props.meshing}
            onMesh={props.onMesh}
            solving={props.solving}
            solveError={props.solveError}
            onSolve={props.onSolve}
          />
        )}
        {activeTab === 'results' && (
          <ResultsPanel
            model={props.model}
            mesh={props.mesh}
            meshStatus={props.meshStatus}
            units={props.units}
            onChangeUnits={props.onChangeUnits}
            solution={props.solution}
            solving={props.solving}
            solveError={props.solveError}
            onSolve={props.onSolve}
            postView={props.postView}
            onChangePostView={props.onChangePostView}
          />
        )}
        {activeTab === 'verify' && (
          <VerifyPanel
            benchmarks={props.benchmarks}
            loading={props.benchmarksLoading}
            error={props.benchmarksError}
            activeBenchmarkId={props.activeBenchmarkId}
            onRunBenchmarks={props.onRunBenchmarks}
            onLoadBenchmark={props.onLoadBenchmark}
            onOpenResults={() => onSelectTab('results')}
          />
        )}
      </div>
    </aside>
  );
}
