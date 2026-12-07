import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { api, errorMessage } from './api/client';
import type { AnalysisType, BenchmarkResult, FeaModel, MeshData, SolveResponse } from './types/fea';
import {
  DEFAULT_POST_VIEW_OPTIONS,
  DEFAULT_UNITS,
  DEFAULT_VIEW_OPTIONS,
  type CanvasSelection,
  type MeshStatus,
  type PostViewOptions,
  type TabKey,
  type ToolMode,
  type UnitSystem,
  type ViewOptions,
} from './types/ui';
import { ANALYSIS_INFO, createEmpty, createTemplate, usesMembers } from './model/presets';
import {
  buildMeshRequest,
  deleteCanvasSelection,
  geometrySignature,
  isSelectionValid,
  validateGeometry,
} from './model/geometry';
import {
  clearModelFromLocalStorage,
  exportModelToJson,
  importModelFromJson,
  loadModelFromLocalStorage,
  saveModelToLocalStorage,
} from './model/persistence';
import { benchmarkToFeaModel, buildSolveRequest } from './model/solve';
import Sidebar from './components/Sidebar';
import Viewport2D from './components/Viewport2D';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (target.closest('[contenteditable="true"], [contenteditable=""]')) return true;
  return false;
}

export default function App() {
  const [initialStored] = useState(() => loadModelFromLocalStorage());

  const [activeTab, setActiveTab] = useState<TabKey>('geometry');
  const [model, setModel] = useState<FeaModel>(
    () => initialStored?.model ?? createTemplate('truss'),
  );

  const [mesh, setMesh] = useState<MeshData | null>(() => initialStored?.mesh ?? null);
  const [meshedSig, setMeshedSig] = useState<string | null>(
    () => initialStored?.meshedSig ?? null,
  );
  const [meshing, setMeshing] = useState(false);
  const [meshError, setMeshError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [solution, setSolution] = useState<SolveResponse | null>(null);
  const [solving, setSolving] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);
  const [postView, setPostView] = useState<PostViewOptions>(DEFAULT_POST_VIEW_OPTIONS);

  const [benchmarks, setBenchmarks] = useState<BenchmarkResult[] | null>(null);
  const [benchmarksLoading, setBenchmarksLoading] = useState(false);
  const [benchmarksError, setBenchmarksError] = useState<string | null>(null);
  const [activeBenchmarkId, setActiveBenchmarkId] = useState<string | null>(null);

  const [tool, setTool] = useState<ToolMode>('select');
  const [selection, setSelection] = useState<CanvasSelection | null>(null);
  const [view, setView] = useState<ViewOptions>(DEFAULT_VIEW_OPTIONS);
  const [units, setUnits] = useState<UnitSystem>(DEFAULT_UNITS);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);

  const activeSelection = useMemo(
    () => (isSelectionValid(model, selection) ? selection : null),
    [model, selection],
  );

  useEffect(() => {
    if (selection && !activeSelection) {
      setSelection(null);
    }
  }, [selection, activeSelection]);

  const handleChangeTool = useCallback((nextTool: ToolMode) => {
    setTool(nextTool);
    if (nextTool !== 'select') {
      setSelection(null);
    }
  }, []);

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
      setSolveError(null);
      const sig = geometrySignature(targetModel);
      try {
        const res = await api.mesh(buildMeshRequest(targetModel));
        setMesh(res);
        setMeshedSig(sig);
        setSolution(null);
        setBackendOnline(true);
      } catch (err) {
        setMeshError(errorMessage(err));
      } finally {
        setMeshing(false);
      }
    },
    [model],
  );

  // Auto-generate initial mesh once backend responds healthy (if unmeshed and geometry is valid)
  useEffect(() => {
    if (backendOnline && !mesh && !meshing) {
      const hasErrors = validateGeometry(model).some((i) => i.level === 'error');
      if (!hasErrors) {
        void runMesh(model);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOnline]);

  // Debounced persistence of working model & mesh to localStorage
  useEffect(() => {
    const timer = window.setTimeout(() => {
      saveModelToLocalStorage(model, mesh, meshedSig);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [model, mesh, meshedSig]);

  // Auto-dismiss Reset confirmation after 4 seconds of inactivity
  useEffect(() => {
    if (!confirmReset) return;
    const timer = window.setTimeout(() => setConfirmReset(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmReset]);

  const runSolve = useCallback(async () => {
    const errs = validateGeometry(model).filter((i) => i.level === 'error');
    if (errs.length > 0) {
      setSolveError(errs[0].message);
      return;
    }
    setSolving(true);
    setSolveError(null);
    setMeshError(null);
    const sig = geometrySignature(model);
    try {
      const req = buildSolveRequest(model, mesh, meshStatus === 'fresh');
      const res = await api.solve(req);
      setMesh(res.mesh);
      setMeshedSig(sig);
      setSolution(res);
      setPostView((pv) => ({
        ...pv,
        showDeformed: true,
        showContour: true,
        trueScale: false,
        deformMultiplier: 1.0,
      }));
      setBackendOnline(true);
      if (activeTab !== 'verify') {
        setActiveTab('results');
      }
    } catch (err) {
      setSolution(null);
      setSolveError(errorMessage(err));
    } finally {
      setSolving(false);
    }
  }, [model, mesh, meshStatus, activeTab]);

  const runBenchmarks = useCallback(async () => {
    setBenchmarksLoading(true);
    setBenchmarksError(null);
    try {
      const res = await api.benchmarks();
      setBenchmarks(res);
      setBackendOnline(true);
    } catch (err) {
      setBenchmarksError(errorMessage(err));
    } finally {
      setBenchmarksLoading(false);
    }
  }, []);

  // Auto-run benchmarks the first time the Benchmarks tab is visited
  useEffect(() => {
    if (activeTab === 'verify' && backendOnline && !benchmarks && !benchmarksLoading && !benchmarksError) {
      void runBenchmarks();
    }
  }, [activeTab, backendOnline, benchmarks, benchmarksLoading, benchmarksError, runBenchmarks]);

  const handleLoadBenchmark = useCallback((bm: BenchmarkResult) => {
    const nextModel = benchmarkToFeaModel(bm);
    setModel(nextModel);
    setMesh(bm.solve_response.mesh);
    setMeshedSig(geometrySignature(nextModel));
    setSolution(bm.solve_response);
    setMeshError(null);
    setSolveError(null);
    setFileError(null);
    setConfirmReset(false);
    setActiveBenchmarkId(bm.id);
    setSelection(null);
    setTool('select');
    setPostView({
      ...DEFAULT_POST_VIEW_OPTIONS,
      planeStressField: 'von_mises',
    });
    setFitTrigger((n) => n + 1);
  }, []);

  const updateModel = useCallback((fn: (m: FeaModel) => FeaModel) => {
    setModel((prev) => fn(prev));
    setMeshError(null);
    setSolveError(null);
    setFileError(null);
    setConfirmReset(false);
    setSolution(null);
    setActiveBenchmarkId(null);
  }, []);

  const deleteGeometry = useCallback((fn: (m: FeaModel) => FeaModel) => {
    setModel((prev) => fn(prev));
    setSelection(null);
    setMesh(null);
    setMeshedSig(null);
    setMeshError(null);
    setSolveError(null);
    setFileError(null);
    setConfirmReset(false);
    setSolution(null);
    setActiveBenchmarkId(null);
  }, []);

  const handleChangeAnalysisType = useCallback(
    (nextType: AnalysisType) => {
      if (nextType === model.analysisType) return;
      const nextModel = createTemplate(nextType);
      setModel(nextModel);
      setMesh(null);
      setMeshedSig(null);
      setMeshError(null);
      setSolution(null);
      setSolveError(null);
      setFileError(null);
      setConfirmReset(false);
      setActiveBenchmarkId(null);
      setSelection(null);
      setPostView((pv) => ({
        ...pv,
        trueScale: false,
        deformMultiplier: 1.0,
        planeStressField: 'von_mises',
      }));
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
    setSolution(null);
    setSolveError(null);
    setFileError(null);
    setConfirmReset(false);
    setActiveBenchmarkId(null);
    setSelection(null);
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
    setSolution(null);
    setSolveError(null);
    setFileError(null);
    setConfirmReset(false);
    setActiveBenchmarkId(null);
    setSelection(null);
  }, [model.analysisType]);

  const handleSaveModel = useCallback(() => {
    setFileError(null);
    setConfirmReset(false);
    exportModelToJson(model, mesh, meshedSig);
  }, [model, mesh, meshedSig]);

  const handleLoadFileChange = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const result = importModelFromJson(text);
      if (!result.ok) {
        setFileError(result.error);
        return;
      }

      setModel(result.model);
      setMesh(result.mesh);
      setMeshedSig(result.meshedSig);
      setSolution(null);
      setSolveError(null);
      setMeshError(null);
      setFileError(null);
      setConfirmReset(false);
      setActiveBenchmarkId(null);
      setSelection(null);
      setTool('select');
      setPostView(DEFAULT_POST_VIEW_OPTIONS);
      setActiveTab((tab) => (tab === 'results' || tab === 'verify' ? 'geometry' : tab));
      setFitTrigger((n) => n + 1);
    } catch (err) {
      setFileError(
        `Could not read "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, []);

  const handleResetWorkspace = useCallback(() => {
    clearModelFromLocalStorage();
    const nextModel = createTemplate('truss');
    setModel(nextModel);
    setMesh(null);
    setMeshedSig(null);
    setMeshError(null);
    setSolution(null);
    setSolveError(null);
    setFileError(null);
    setConfirmReset(false);
    setActiveBenchmarkId(null);
    setSelection(null);
    setTool('select');
    setPostView(DEFAULT_POST_VIEW_OPTIONS);
    setActiveTab('geometry');
    setFitTrigger((n) => n + 1);
    if (backendOnline) {
      void runMesh(nextModel);
    }
  }, [backendOnline, runMesh]);

  // Global keyboard shortcuts when focus isn't inside an editable form field
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;

      if (e.key === 'Escape') {
        setSelection(null);
        setTool('select');
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (activeSelection && !meshing && !solving) {
          e.preventDefault();
          deleteGeometry((m) => deleteCanvasSelection(m, activeSelection));
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (k === 'v') handleChangeTool('select');
      else if (k === 'p') handleChangeTool('add_point');
      else if (k === 'm' && usesMembers(model.analysisType)) handleChangeTool('add_member');
      else if (k === 'f') setFitTrigger((n) => n + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [model.analysisType, activeSelection, meshing, solving, deleteGeometry, handleChangeTool]);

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

        <div className="flex items-center gap-2.5">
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
            {solution && (
              <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                Solved
              </span>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.fea.json"
            onChange={(e) => void handleLoadFileChange(e)}
            className="hidden"
            aria-label="Load FEA project JSON file"
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={meshing || solving}
              onClick={handleSaveModel}
              title={`Download ${model.analysisType}-model.fea.json`}
              className="rounded border border-slate-700 bg-slate-800/80 px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
            >
              Save
            </button>

            <button
              type="button"
              disabled={meshing || solving}
              onClick={() => {
                setConfirmReset(false);
                fileInputRef.current?.click();
              }}
              title="Load a .fea.json project file"
              className="rounded border border-slate-700 bg-slate-800/80 px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
            >
              Load
            </button>

            {confirmReset ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={meshing || solving}
                  onClick={handleResetWorkspace}
                  title="Confirm resetting to the default starter model"
                  className="rounded border border-amber-500/60 bg-amber-500/20 px-2 py-1 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-40"
                >
                  Confirm New
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  title="Cancel reset"
                  className="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-1 text-xs text-slate-400 transition hover:bg-slate-700 hover:text-slate-200"
                >
                  ✕
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={meshing || solving}
                onClick={() => setConfirmReset(true)}
                title="Start a new default project and clear saved browser state"
                className="rounded border border-slate-700/80 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-400 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
              >
                New
              </button>
            )}
          </div>

          <span className="h-4 w-px bg-slate-800" />

          <button
            type="button"
            disabled={meshing || solving}
            onClick={() => void runMesh()}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
          >
            {meshing ? 'Meshing…' : 'Generate Mesh'}
          </button>

          <button
            type="button"
            disabled={solving || meshing}
            onClick={() => void runSolve()}
            className="rounded border border-emerald-500 bg-emerald-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
          >
            {solving ? 'Solving…' : 'Solve'}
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

      {/* Prominent file load validation error banner */}
      {fileError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/50 bg-amber-950/85 px-4 py-2 text-xs text-amber-100"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0 rounded bg-amber-500/30 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-200">
              Load Error
            </span>
            <span className="truncate font-medium">{fileError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFileError(null)}
            className="shrink-0 rounded border border-amber-400/40 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Prominent solver error banner (e.g. HTTP 400 unstable/under-constrained structure) */}
      {solveError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-red-500/50 bg-red-950/80 px-4 py-2 text-xs text-red-100"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0 rounded bg-red-500/30 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-red-200">
              Solver Error
            </span>
            <span className="truncate font-medium">{solveError}</span>
          </div>
          <button
            type="button"
            onClick={() => setSolveError(null)}
            className="shrink-0 rounded border border-red-400/40 px-2 py-0.5 text-[11px] text-red-200 hover:bg-red-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          model={model}
          updateModel={updateModel}
          onDeleteGeometry={deleteGeometry}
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
          solution={solution}
          solving={solving}
          solveError={solveError}
          onSolve={() => void runSolve()}
          postView={postView}
          onChangePostView={(patch) => setPostView((pv) => ({ ...pv, ...patch }))}
          benchmarks={benchmarks}
          benchmarksLoading={benchmarksLoading}
          benchmarksError={benchmarksError}
          activeBenchmarkId={activeBenchmarkId}
          onRunBenchmarks={() => void runBenchmarks()}
          onLoadBenchmark={handleLoadBenchmark}
        />

        <Viewport2D
          model={model}
          updateModel={updateModel}
          mesh={mesh}
          meshStatus={meshStatus}
          meshing={meshing}
          onMesh={() => void runMesh()}
          solution={solution}
          postView={postView}
          onChangePostView={(patch) => setPostView((pv) => ({ ...pv, ...patch }))}
          tool={tool}
          onChangeTool={handleChangeTool}
          selection={activeSelection}
          onChangeSelection={setSelection}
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
