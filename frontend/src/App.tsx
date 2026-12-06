import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from './api/client';
import type { AnalysisType, FeaModel, MeshData } from './types/fea';
import {
  DEFAULT_UNITS,
  DEFAULT_VIEW_OPTIONS,
  type MeshStatus,
  type TabKey,
  type ToolMode,
  type UnitSystem,
  type ViewOptions,
} from './types/ui';
import { ANALYSIS_INFO, createEmpty, createTemplate, usesMembers } from './model/presets';
import { buildMeshRequest, geometrySignature, validateGeometry } from './model/geometry';
import Sidebar from './components/Sidebar';
import Viewport2D from './components/Viewport2D';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('geometry');
  const [model, setModel] = useState<FeaModel>(() => createTemplate('truss'));

  const [mesh, setMesh] = useState<MeshData | null>(null);
  const [meshedSig, setMeshedSig] = useState<string | null>(null);
  const [meshing, setMeshing] = useState(false);
  const [meshError, setMeshError] = useState<string | null>(null);

  const [tool, setTool] = useState<ToolMode>('select');
  const [view, setView] = useState<ViewOptions>(DEFAULT_VIEW_OPTIONS);
  const [units, setUnits] = useState<UnitSystem>(DEFAULT_UNITS);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);

  const currentSig = useMemo(() => geometrySignature(model), [model]);

  const meshStatus: MeshStatus = useMemo(() => {
    if (!mesh || !meshedSig) return 'none';
    return meshedSig === currentSig ? 'fresh' : 'stale';
  }, [mesh, meshedSig, currentSig]);

  // Initial backend health check + auto-mesh starter model when online
  useEffect(() => {
    let cancelled = false;
    api
      .health()
      .then(() => {
        if (cancelled) return;
        setBackendOnline(true);
      })
      .catch(() => {
        if (cancelled) return;
        setBackendOnline(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runMesh = useCallback(
    async (targetModel: FeaModel = model) => {
      const errs = validateGeometry(targetModel).filter((i) => i.level === 'error');
      if (errs.length > 0) {
        setMeshError(errs[0].message);
        return;
      }
      setMeshing(true);
      setMeshError(null);
      const sig = geometrySignature(targetModel);
      try {
        const res = await api.mesh(buildMeshRequest(targetModel));
        setMesh(res);
        setMeshedSig(sig);
        setBackendOnline(true);
      } catch (err) {
        setMeshError(errorMessage(err));
      } finally {
        setMeshing(false);
      }
    },
    [model],
  );

  // Auto-generate initial mesh once backend responds healthy
  useEffect(() => {
    if (backendOnline && !mesh && !meshing) {
      void runMesh(model);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOnline]);

  const updateModel = useCallback((fn: (m: FeaModel) => FeaModel) => {
    setModel((prev) => fn(prev));
    setMeshError(null);
  }, []);

  const handleChangeAnalysisType = useCallback(
    (nextType: AnalysisType) => {
      if (nextType === model.analysisType) return;
      const nextModel = createTemplate(nextType);
      setModel(nextModel);
      setMesh(null);
      setMeshedSig(null);
      setMeshError(null);
      setTool('select');
      setFitTrigger((n) => n + 1);
      if (backendOnline) {
        void runMesh(nextModel);
      }
    },
    [model.analysisType, backendOnline, runMesh],
  );

  const handleLoadTemplate = useCallback(() => {
    const nextModel = createTemplate(model.analysisType);
    setModel(nextModel);
    setMesh(null);
    setMeshedSig(null);
    setMeshError(null);
    setFitTrigger((n) => n + 1);
    if (backendOnline) {
      void runMesh(nextModel);
    }
  }, [model.analysisType, backendOnline, runMesh]);

  const handleClear = useCallback(() => {
    setModel(createEmpty(model.analysisType));
    setMesh(null);
    setMeshedSig(null);
    setMeshError(null);
  }, [model.analysisType]);

  // Global keyboard shortcuts when focus isn't inside a form field
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === 'v' || k === 'escape') setTool('select');
      else if (k === 'p') setTool('add_point');
      else if (k === 'm' && usesMembers(model.analysisType)) setTool('add_member');
      else if (k === 'f') setFitTrigger((n) => n + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [model.analysisType]);

  const info = ANALYSIS_INFO[model.analysisType];

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top application bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/90 px-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-sky-500 font-mono text-xs font-bold text-slate-950">
              FE
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-100">
              Mini-ANSYS
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              MDPS363 · SI
            </span>
          </div>
          <span className="h-4 w-px bg-slate-800" />
          <span className="text-xs font-medium text-sky-300">{info.title}</span>
          <span className="hidden text-[11px] text-slate-500 sm:inline">({info.subtitle})</span>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                meshStatus === 'fresh'
                  ? 'bg-emerald-400'
                  : meshStatus === 'stale'
                    ? 'bg-amber-400'
                    : 'bg-slate-600'
              }`}
            />
            <span className="font-mono text-[11px] text-slate-300">
              {meshStatus === 'fresh' && mesh
                ? `${mesh.nodes.length} Nodes · ${mesh.elements.length} Elements`
                : meshStatus === 'stale'
                  ? 'Mesh stale'
                  : 'Unmeshed'}
            </span>
          </div>

          <button
            type="button"
            disabled={meshing}
            onClick={() => void runMesh()}
            className="rounded border border-sky-500 bg-sky-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-sky-500 disabled:opacity-40"
          >
            {meshing ? 'Meshing…' : 'Generate Mesh'}
          </button>

          <span
            title={
              backendOnline === null
                ? 'Checking FastAPI server…'
                : backendOnline
                  ? 'FastAPI backend connected'
                  : 'FastAPI backend offline'
            }
            className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
              backendOnline
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : backendOnline === false
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-slate-700 text-slate-400'
            }`}
          >
            {backendOnline ? 'API Online' : backendOnline === false ? 'API Offline' : 'API …'}
          </span>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          model={model}
          updateModel={updateModel}
          units={units}
          onChangeUnits={(patch) => setUnits((u) => ({ ...u, ...patch }))}
          onChangeAnalysisType={handleChangeAnalysisType}
          onLoadTemplate={handleLoadTemplate}
          onClear={handleClear}
          mesh={mesh}
          meshStatus={meshStatus}
          meshing={meshing}
          meshError={meshError}
          onMesh={() => void runMesh()}
        />

        <Viewport2D
          model={model}
          updateModel={updateModel}
          mesh={mesh}
          meshStatus={meshStatus}
          meshing={meshing}
          onMesh={() => void runMesh()}
          tool={tool}
          onChangeTool={setTool}
          view={view}
          onChangeView={(patch) => setView((v) => ({ ...v, ...patch }))}
          units={units}
          onChangeUnits={(patch) => setUnits((u) => ({ ...u, ...patch }))}
          fitTrigger={fitTrigger}
        />
      </div>
    </div>
  );
}
