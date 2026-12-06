import { useMemo } from 'react';
import type {
  FeaModel,
  MaterialProperties,
  MemberInput,
  MeshData,
  MeshSizingMode,
} from '../../types/fea';
import type { AreaUnit, MeshStatus, StressUnit, UnitSystem } from '../../types/ui';
import { usesMembers } from '../../model/presets';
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
  NumField,
  OptionalNumField,
  ScaledNumField,
  ScaledOptionalNumField,
  Section,
  SegmentedToggle,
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
  const mat = model.materials;
  const sFactor = stressFactor(units.stress);
  const aFactor = areaFactor(units.area);
  const iFactor = inertiaFactor(units.area);
  const lFactor = lengthFactor(units.length);
  const aUnit = areaLabel(units.area);
  const iUnit = inertiaLabel(units.area);
  const lUnit = units.length;

  const setMat = (patch: Partial<MaterialProperties>) =>
    updateModel((m) => ({ ...m, materials: { ...m.materials, ...patch } }));

  const geomErrors = useMemo(
    () => validateGeometry(model).filter((i) => i.level === 'error'),
    [model],
  );

  // Estimate 1D element counts when meshing by element length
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
        title="Material & Section"
        actions={
          <>
            <SegmentedToggle
              ariaLabel="Modulus and stress unit"
              options={STRESS_OPTIONS}
              value={units.stress}
              onChange={(stress) => onChangeUnits({ stress })}
            />
            <SegmentedToggle
              ariaLabel="Section area unit"
              options={AREA_OPTIONS}
              value={units.area}
              onChange={(area) => onChangeUnits({ area })}
            />
          </>
        }
      >
        <FieldRow label="Young's modulus E" hint={formatSI(mat.E, 'Pa')}>
          <ScaledNumField
            ariaLabel="Young's modulus E"
            value={mat.E}
            factor={sFactor}
            unit={units.stress}
            positive
            onChange={(E) => setMat({ E })}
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
              ariaLabel="Area A"
              value={mat.A ?? 0}
              factor={aFactor}
              unit={aUnit}
              positive
              onChange={(A) => setMat({ A })}
            />
          </FieldRow>
        )}
        {type === 'beam' && (
          <>
            <FieldRow label="Moment of inertia I" hint={mat.I ? `${formatNum(mat.I)} m⁴` : undefined}>
              <ScaledNumField
                ariaLabel="Moment of inertia I"
                value={mat.I ?? 0}
                factor={iFactor}
                unit={iUnit}
                positive
                onChange={(I) => setMat({ I })}
              />
            </FieldRow>
            <FieldRow label="Extreme fibre c" hint="half-depth for σ = M·c / I">
              <ScaledNumField
                ariaLabel="Extreme fibre distance c"
                value={mat.c ?? 0}
                factor={lFactor}
                unit={lUnit}
                positive
                onChange={(c) => setMat({ c })}
              />
            </FieldRow>
          </>
        )}
        {type === 'plane_stress' && (
          <>
            <FieldRow label="Poisson's ratio ν" hint="0 ≤ ν < 0.5">
              <NumField
                ariaLabel="Poisson's ratio"
                value={mat.nu ?? 0.3}
                min={0}
                exclusiveMax={0.5}
                onChange={(nu) => setMat({ nu })}
              />
            </FieldRow>
            <FieldRow label="Thickness t" hint={mat.t ? formatSI(mat.t, 'm') : undefined}>
              <ScaledNumField
                ariaLabel="Thickness t"
                value={mat.t ?? 0}
                factor={lFactor}
                unit={lUnit}
                positive
                onChange={(t) => setMat({ t })}
              />
            </FieldRow>
          </>
        )}
        <Hint>
          Values convert automatically between {units.stress} / {aUnit} and internal base SI units.
          Scientific notation (e.g. 200e9) is accepted.
        </Hint>
      </Section>

      {usesMembers(type) && model.members.length > 0 && (
        <Section title="Member Settings">
          <MemberSettingsTable model={model} updateModel={updateModel} units={units} />
          <Hint>
            Blank cells inherit the defaults above.{' '}
            {model.meshMode === 'length'
              ? 'Each member is subdivided so element length does not exceed the target.'
              : 'Divisions control how many equal elements each member is split into.'}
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
          <>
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
          </>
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
  const sFactor = stressFactor(units.stress);
  const aFactor = areaFactor(units.area);
  const iFactor = inertiaFactor(units.area);
  const lFactor = lengthFactor(units.length);
  const aUnit = areaLabel(units.area);
  const iUnit = inertiaLabel(units.area);

  return (
    <table className="w-full table-fixed">
      <thead>
        <tr>
          <th className={`${TH} w-10`}>ID</th>
          <th className={`${TH} w-18`}>{byLength ? `Lₑ (${units.length})` : 'Div.'}</th>
          <th className={TH}>E ({units.stress})</th>
          {isBeam ? (
            <>
              <th className={TH}>I ({iUnit})</th>
              <th className={TH}>c ({units.length})</th>
            </>
          ) : (
            <th className={TH}>A ({aUnit})</th>
          )}
        </tr>
      </thead>
      <tbody>
        {model.members.map((mm) => (
          <tr key={mm.id} className="border-t border-slate-800/70">
            <td className={`${TD} font-mono text-xs text-slate-300`}>M{mm.id}</td>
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
            <td className={TD}>
              <ScaledOptionalNumField
                ariaLabel={`M${mm.id} E`}
                value={mm.E}
                factor={sFactor}
                positive
                placeholder="default"
                onChange={(v) => setMember(mm.id, { E: v })}
              />
            </td>
            {isBeam ? (
              <>
                <td className={TD}>
                  <ScaledOptionalNumField
                    ariaLabel={`M${mm.id} I`}
                    value={mm.I}
                    factor={iFactor}
                    positive
                    placeholder="default"
                    onChange={(v) => setMember(mm.id, { I: v })}
                  />
                </td>
                <td className={TD}>
                  <ScaledOptionalNumField
                    ariaLabel={`M${mm.id} c`}
                    value={mm.c}
                    factor={lFactor}
                    positive
                    placeholder="default"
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
                  placeholder="default"
                  onChange={(v) => setMember(mm.id, { A: v })}
                />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
