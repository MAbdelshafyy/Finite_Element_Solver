import { useMemo } from 'react';
import type {
  FeaModel,
  MemberInput,
  MeshData,
  MeshSizingMode,
  NamedMaterial,
} from '../../types/fea';
import type { AreaUnit, MeshStatus, StressUnit, UnitSystem } from '../../types/ui';
import { createNextMaterial, MATERIAL_PALETTE, usesMembers } from '../../model/presets';
import { memberLength, modelBounds, polygonSignedArea, validateGeometry } from '../../model/geometry';
import { formatNum, formatSI } from '../../utils/format';
import {
  areaFactor,
  areaLabel,
  cleanScale,
  inertiaFactor,
  inertiaLabel,
  lengthFactor,
  stressFactor,
} from '../../utils/units';
import {
  Btn,
  Callout,
  FieldRow,
  Hint,
  IconBtn,
  NumField,
  OptionalNumField,
  ScaledNumField,
  ScaledOptionalNumField,
  Section,
  SegmentedToggle,
  SelectField,
  TD,
  TH,
} from '../ui';

type UpdateModel = (fn: (m: FeaModel) => FeaModel) => void;

interface Props {
  model: FeaModel;
  updateModel: UpdateModel;
  units: UnitSystem;
  onChangeUnits: (patch: Partial<UnitSystem>) => void;
  mesh: MeshData | null;
  meshStatus: MeshStatus;
  meshing: boolean;
  meshError: string | null;
  onMesh: () => void;
}

const MAX_2D_ELEMENTS = 40000;
const WARN_2D_ELEMENTS = 15000;

const STRESS_OPTIONS: readonly { value: StressUnit; label: string }[] = [
  { value: 'Pa', label: 'Pa' },
  { value: 'MPa', label: 'MPa' },
];

const AREA_OPTIONS: readonly { value: AreaUnit; label: string }[] = [
  { value: 'm2', label: 'm²' },
  { value: 'mm2', label: 'mm²' },
];

const MESH_MODE_OPTIONS: readonly { value: MeshSizingMode; label: string }[] = [
  { value: 'divisions', label: 'By Divisions' },
  { value: 'length', label: 'By Elem. Length' },
];

export default function PropertiesPanel(props: Props) {
  const { model, updateModel, units, onChangeUnits, mesh, meshStatus, meshing, meshError, onMesh } =
    props;
  const type = model.analysisType;
  const sFactor = stressFactor(units.stress);
  const aFactor = areaFactor(units.area);
  const iFactor = inertiaFactor(units.area);
  const lFactor = lengthFactor(units.length);
  const aUnit = areaLabel(units.area);
  const iUnit = inertiaLabel(units.area);
  const lUnit = units.length;

  const patchMaterial = (matId: number, patch: Partial<NamedMaterial>) =>
    updateModel((m) => {
      const nextList = m.materialsList.map((item) =>
        item.id === matId ? { ...item, ...patch } : item,
      );
      const def = nextList.find((item) => item.id === m.defaultMaterialId) ?? nextList[0];
      return {
        ...m,
        materialsList: nextList,
        materials: def ? { ...def } : m.materials,
      };
    });

  const addMaterial = () =>
    updateModel((m) => {
      const added = createNextMaterial(m.analysisType, m.materialsList);
      return {
        ...m,
        materialsList: [...m.materialsList, added],
      };
    });

  const setDefaultMaterial = (matId: number) =>
    updateModel((m) => {
      const target = m.materialsList.find((item) => item.id === matId);
      if (!target) return m;
      return {
        ...m,
        defaultMaterialId: matId,
        materials: { ...target },
      };
    });

  const deleteMaterial = (matId: number) =>
    updateModel((m) => {
      if (m.materialsList.length <= 1) return m;
      const nextList = m.materialsList.filter((item) => item.id !== matId);
      const nextDefault =
        m.defaultMaterialId === matId ? nextList[0].id : m.defaultMaterialId;
      const defMat = nextList.find((item) => item.id === nextDefault) ?? nextList[0];
      const nextMembers = m.members.map((mm) =>
        mm.material_id === matId ? { ...mm, material_id: nextDefault } : mm,
      );
      return {
        ...m,
        materialsList: nextList,
        defaultMaterialId: nextDefault,
        materials: { ...defMat },
        members: nextMembers,
      };
    });

  const geomErrors = useMemo(
    () => validateGeometry(model).filter((i) => i.level === 'error'),
    [model],
  );

  const check1D = useMemo(() => {
    if (!usesMembers(type) || model.members.length === 0) return null;
    let total = 0;
    let maxPerMember = 0;
    for (const m of model.members) {
      const L = memberLength(model, m.id);
      const n =
        model.meshMode === 'length'
          ? Math.max(1, Math.ceil(L / (m.element_length ?? model.defaultElementLength) - 1e-9))
          : (m.n_subdivisions ?? model.defaultSubdivisions);
      total += n;
      maxPerMember = Math.max(maxPerMember, n);
    }
    return { total, tooFine: maxPerMember > 500 };
  }, [model, type]);

  const sizeCheck = useMemo(() => {
    if (type !== 'plane_stress' || model.vertices.length < 3) return null;
    const b = modelBounds(model, null);
    if (!b) return null;
    const maxDim = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1e-6);
    const area = Math.abs(polygonSignedArea(model.vertices));
    const h =
      model.meshMode === 'divisions'
        ? maxDim / Math.max(1, model.defaultSubdivisions)
        : model.elementSize;
    const est = area / (0.433 * h * h);
    const hMin = Math.max(maxDim / 250, Math.sqrt(area / (0.433 * MAX_2D_ELEMENTS)));
    return { h, est, hMin, tooSmall: h < hMin, heavy: est > WARN_2D_ELEMENTS };
  }, [model, type]);

  const blocked =
    geomErrors.length > 0 || (sizeCheck?.tooSmall ?? false) || (check1D?.tooFine ?? false);

  return (
    <div className="space-y-4">
      <Section
        title="Materials & Section"
        actions={
          <>
            <SegmentedToggle
              ariaLabel="Modulus and stress unit"
              options={STRESS_OPTIONS}
              value={units.stress}
              onChange={(stress) => onChangeUnits({ stress })}
            />
            {type !== 'plane_stress' && (
              <SegmentedToggle
                ariaLabel="Section area unit"
                options={AREA_OPTIONS}
                value={units.area}
                onChange={(area) => onChangeUnits({ area })}
              />
            )}
            <Btn size="xs" onClick={addMaterial} title="Add another material to the model">
              + Material
            </Btn>
          </>
        }
      >
        <div className="space-y-3">
          {model.materialsList.map((mat, idx) => {
            const isDefault = mat.id === model.defaultMaterialId;
            const swatch = mat.color ?? MATERIAL_PALETTE[idx % MATERIAL_PALETTE.length];
            return (
              <div
                key={mat.id}
                className={`rounded-md border p-2.5 space-y-2.5 transition ${
                  isDefault
                    ? 'border-sky-500/50 bg-slate-950/70'
                    : 'border-slate-800 bg-slate-950/40'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                    style={{ backgroundColor: swatch }}
                  />
                  <input
                    type="text"
                    aria-label={`Material ${mat.id} name`}
                    value={mat.name}
                    onChange={(e) => patchMaterial(mat.id, { name: e.target.value })}
                    className="min-w-0 flex-1 rounded border border-slate-700/80 bg-slate-900/70 px-2 py-0.5 text-xs font-semibold text-slate-100 outline-none focus:border-sky-500"
                  />
                  {model.materialsList.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setDefaultMaterial(mat.id)}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                        isDefault
                          ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                          : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                      title={
                        type === 'plane_stress'
                          ? 'Use this material for the 2D plate'
                          : 'Set as default material for new members'
                      }
                    >
                      {isDefault
                        ? type === 'plane_stress'
                          ? 'Active'
                          : 'Default'
                        : type === 'plane_stress'
                          ? 'Use'
                          : 'Set default'}
                    </button>
                  )}
                  {model.materialsList.length > 1 && (
                    <IconBtn
                      title={`Delete ${mat.name}`}
                      onClick={() => deleteMaterial(mat.id)}
                    >
                      ✕
                    </IconBtn>
                  )}
                </div>

                <FieldRow label="Young's modulus E" hint={formatSI(mat.E, 'Pa')}>
                  <ScaledNumField
                    ariaLabel={`${mat.name} Young's modulus E`}
                    value={mat.E}
                    factor={sFactor}
                    unit={units.stress}
                    positive
                    onChange={(E) => patchMaterial(mat.id, { E })}
                  />
                </FieldRow>

                {(type === 'bar' || type === 'truss') && (
                  <FieldRow
                    label="Cross-section area A"
                    hint={
                      mat.A
                        ? units.area === 'm2'
                          ? `${formatNum(cleanScale(mat.A, 1e6))} mm²`
                          : `${formatNum(mat.A)} m²`
                        : undefined
                    }
                  >
                    <ScaledNumField
                      ariaLabel={`${mat.name} Area A`}
                      value={mat.A ?? 1e-3}
                      factor={aFactor}
                      unit={aUnit}
                      positive
                      onChange={(A) => patchMaterial(mat.id, { A })}
                    />
                  </FieldRow>
                )}

                {type === 'beam' && (
                  <>
                    <FieldRow
                      label="Moment of inertia I"
                      hint={mat.I ? `${formatNum(mat.I)} m⁴` : undefined}
                    >
                      <ScaledNumField
                        ariaLabel={`${mat.name} Moment of inertia I`}
                        value={mat.I ?? 2e-4}
                        factor={iFactor}
                        unit={iUnit}
                        positive
                        onChange={(I) => patchMaterial(mat.id, { I })}
                      />
                    </FieldRow>
                    <FieldRow label="Extreme fibre c" hint="half-depth for σ = M·c / I">
                      <ScaledNumField
                        ariaLabel={`${mat.name} Extreme fibre distance c`}
                        value={mat.c ?? 0.15}
                        factor={lFactor}
                        unit={lUnit}
                        positive
                        onChange={(c) => patchMaterial(mat.id, { c })}
                      />
                    </FieldRow>
                  </>
                )}

                {type === 'plane_stress' && (
                  <>
                    <FieldRow label="Poisson's ratio ν" hint="0 ≤ ν < 0.5">
                      <NumField
                        ariaLabel={`${mat.name} Poisson's ratio`}
                        value={mat.nu ?? 0.3}
                        min={0}
                        exclusiveMax={0.5}
                        onChange={(nu) => patchMaterial(mat.id, { nu })}
                      />
                    </FieldRow>
                    <FieldRow label="Thickness t" hint={mat.t ? formatSI(mat.t, 'm') : undefined}>
                      <ScaledNumField
                        ariaLabel={`${mat.name} Thickness t`}
                        value={mat.t ?? 0.01}
                        factor={lFactor}
                        unit={lUnit}
                        positive
                        onChange={(t) => patchMaterial(mat.id, { t })}
                      />
                    </FieldRow>
                  </>
                )}
              </div>
            );
          })}
        </div>
        <Hint>
          {usesMembers(type)
            ? 'Add multiple materials above and assign each member its material in Member Settings below.'
            : 'Define materials above and click "Use" to switch the active plate material.'}
        </Hint>
      </Section>

      {usesMembers(type) && model.members.length > 0 && (
        <Section title="Member Settings">
          <MemberSettingsTable model={model} updateModel={updateModel} units={units} />
          <Hint>
            Each member inherits E and section properties from its assigned material; enter an
            optional section value to override individual members.
          </Hint>
        </Section>
      )}

      <Section
        title="Mesh"
        actions={
          <SegmentedToggle
            ariaLabel="Mesh sizing method"
            options={MESH_MODE_OPTIONS}
            value={model.meshMode}
            onChange={(meshMode) => updateModel((m) => ({ ...m, meshMode }))}
          />
        }
      >
        {usesMembers(type) ? (
          model.meshMode === 'divisions' ? (
            <FieldRow
              label="Default divisions / member"
              hint={check1D ? `total: ${check1D.total} elements` : undefined}
            >
              <NumField
                ariaLabel="Default divisions per member"
                value={model.defaultSubdivisions}
                integer
                min={1}
                max={200}
                onChange={(v) => updateModel((m) => ({ ...m, defaultSubdivisions: v }))}
              />
            </FieldRow>
          ) : (
            <>
              <FieldRow
                label="Target element length"
                hint={check1D ? `→ ${check1D.total} elements total` : undefined}
              >
                <ScaledNumField
                  ariaLabel="Default target element length"
                  value={model.defaultElementLength}
                  factor={lFactor}
                  unit={lUnit}
                  positive
                  onChange={(v) => updateModel((m) => ({ ...m, defaultElementLength: v }))}
                />
              </FieldRow>
              {check1D?.tooFine && (
                <Callout tone="error">
                  Target element length is too small (&gt; 500 elements on a single member). Increase
                  the element length.
                </Callout>
              )}
            </>
          )
        ) : model.meshMode === 'length' ? (
          <FieldRow
            label="Target element length h"
            hint={sizeCheck ? `≈ ${Math.round(sizeCheck.est)} CST elements` : undefined}
          >
            <ScaledNumField
              ariaLabel="Element size h"
              value={model.elementSize}
              factor={lFactor}
              unit={lUnit}
              positive
              onChange={(v) => updateModel((m) => ({ ...m, elementSize: v }))}
            />
          </FieldRow>
        ) : (
          <FieldRow
            label="Divisions along span"
            hint={
              sizeCheck
                ? `h ≈ ${formatNum(cleanScale(sizeCheck.h, lFactor), 3)} ${lUnit} · ≈ ${Math.round(sizeCheck.est)} CST`
                : undefined
            }
          >
            <NumField
              ariaLabel="Divisions along 2D span"
              value={model.defaultSubdivisions}
              integer
              min={1}
              max={200}
              onChange={(v) => updateModel((m) => ({ ...m, defaultSubdivisions: v }))}
            />
          </FieldRow>
        )}

        {!usesMembers(type) && sizeCheck?.tooSmall && (
          <Callout tone="error">
            Element size is too small for this region (minimum ≈{' '}
            {formatNum(cleanScale(sizeCheck.hMin, lFactor), 3)} {lUnit}). Increase element length to
            keep the mesh under {MAX_2D_ELEMENTS.toLocaleString()} elements.
          </Callout>
        )}
        {!usesMembers(type) && !sizeCheck?.tooSmall && sizeCheck?.heavy && (
          <Callout tone="warning">Fine mesh — meshing and solving may take a few seconds.</Callout>
        )}

        <Btn variant="primary" size="md" className="w-full" onClick={onMesh} disabled={meshing || blocked}>
          {meshing ? 'Generating mesh…' : meshStatus === 'fresh' ? 'Re-generate Mesh' : 'Generate Mesh'}
        </Btn>

        {geomErrors.length > 0 && <Callout tone="error">Fix the geometry errors in step 1 before meshing.</Callout>}
        {meshError && <Callout tone="error">{meshError}</Callout>}
        {meshStatus === 'stale' && !meshError && (
          <Callout tone="warning">Geometry or mesh settings changed — the mesh is out of date. Re-generate it.</Callout>
        )}
        {meshStatus === 'fresh' && mesh && (
          <Callout tone="success">
            Mesh ready: <b>{mesh.nodes.length}</b> Nodes · <b>{mesh.elements.length}</b>{' '}
            {type === 'plane_stress' ? 'CST Elements' : 'Elements'}
            {type === 'plane_stress' && ` · ${Object.keys(mesh.edge_to_segments).length} boundary edges mapped`}
          </Callout>
        )}
      </Section>
    </div>
  );
}

function MemberSettingsTable({
  model,
  updateModel,
  units,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
  units: UnitSystem;
}) {
  const type = model.analysisType;
  const setMember = (id: number, patch: Partial<MemberInput>) =>
    updateModel((m) => ({
      ...m,
      members: m.members.map((mm) => (mm.id === id ? { ...mm, ...patch } : mm)),
    }));
  const isBeam = type === 'beam';
  const byLength = model.meshMode === 'length';
  const aFactor = areaFactor(units.area);
  const iFactor = inertiaFactor(units.area);
  const lFactor = lengthFactor(units.length);
  const aUnit = areaLabel(units.area);
  const iUnit = inertiaLabel(units.area);

  return (
    <table className="w-full table-fixed">
      <thead>
        <tr>
          <th className={`${TH} w-9`}>ID</th>
          <th className={TH}>Material</th>
          <th className={`${TH} w-16`}>{byLength ? `Lₑ (${units.length})` : 'Div.'}</th>
          {isBeam ? (
            <>
              <th className={`${TH} w-18`}>I ({iUnit})</th>
              <th className={`${TH} w-16`}>c ({units.length})</th>
            </>
          ) : (
            <th className={`${TH} w-20`}>A ({aUnit})</th>
          )}
        </tr>
      </thead>
      <tbody>
        {model.members.map((mm) => {
          const matId = mm.material_id ?? model.defaultMaterialId;
          return (
            <tr key={mm.id} className="border-t border-slate-800/70">
              <td className={`${TD} font-mono text-xs text-slate-300`}>M{mm.id}</td>
              <td className={TD}>
                <SelectField
                  ariaLabel={`M${mm.id} material`}
                  className="w-full"
                  value={String(matId)}
                  onChange={(v) => setMember(mm.id, { material_id: Number(v) })}
                >
                  {model.materialsList.map((mat) => (
                    <option key={mat.id} value={mat.id}>
                      {mat.name}
                    </option>
                  ))}
                </SelectField>
              </td>
              <td className={TD}>
                {byLength ? (
                  <ScaledOptionalNumField
                    ariaLabel={`M${mm.id} element length`}
                    value={mm.element_length}
                    factor={lFactor}
                    positive
                    placeholder={String(cleanScale(model.defaultElementLength, lFactor))}
                    onChange={(v) => setMember(mm.id, { element_length: v })}
                  />
                ) : (
                  <OptionalNumField
                    ariaLabel={`M${mm.id} divisions`}
                    value={mm.n_subdivisions}
                    integer
                    min={1}
                    max={200}
                    placeholder={String(model.defaultSubdivisions)}
                    onChange={(v) => setMember(mm.id, { n_subdivisions: v })}
                  />
                )}
              </td>
              {isBeam ? (
                <>
                  <td className={TD}>
                    <ScaledOptionalNumField
                      ariaLabel={`M${mm.id} I`}
                      value={mm.I}
                      factor={iFactor}
                      positive
                      placeholder="mat"
                      onChange={(v) => setMember(mm.id, { I: v })}
                    />
                  </td>
                  <td className={TD}>
                    <ScaledOptionalNumField
                      ariaLabel={`M${mm.id} c`}
                      value={mm.c}
                      factor={lFactor}
                      positive
                      placeholder="mat"
                      onChange={(v) => setMember(mm.id, { c: v })}
                    />
                  </td>
                </>
              ) : (
                <td className={TD}>
                  <ScaledOptionalNumField
                    ariaLabel={`M${mm.id} A`}
                    value={mm.A}
                    factor={aFactor}
                    positive
                    placeholder="mat"
                    onChange={(v) => setMember(mm.id, { A: v })}
                  />
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
