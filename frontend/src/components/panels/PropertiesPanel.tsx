import { useMemo } from 'react';
import type { FeaModel, MaterialProperties, MemberInput, MeshData } from '../../types/fea';
import type { MeshStatus } from '../../types/ui';
import { usesMembers } from '../../model/presets';
import { modelBounds, polygonSignedArea, validateGeometry } from '../../model/geometry';
import { formatNum, formatSI } from '../../utils/format';
import {
  Btn,
  Callout,
  FieldRow,
  Hint,
  NumField,
  OptionalNumField,
  Section,
  TD,
  TH,
} from '../ui';

type UpdateModel = (fn: (m: FeaModel) => FeaModel) => void;

interface Props {
  model: FeaModel;
  updateModel: UpdateModel;
  mesh: MeshData | null;
  meshStatus: MeshStatus;
  meshing: boolean;
  meshError: string | null;
  onMesh: () => void;
}

/** Limits that keep Gmsh meshing fast and the canvas responsive. */
const MAX_2D_ELEMENTS = 40000;
const WARN_2D_ELEMENTS = 15000;

export default function PropertiesPanel(props: Props) {
  const { model, updateModel, mesh, meshStatus, meshing, meshError, onMesh } = props;
  const type = model.analysisType;
  const mat = model.materials;
  const setMat = (patch: Partial<MaterialProperties>) =>
    updateModel((m) => ({ ...m, materials: { ...m.materials, ...patch } }));

  const geomErrors = useMemo(
    () => validateGeometry(model).filter((i) => i.level === 'error'),
    [model],
  );

  const sizeCheck = useMemo(() => {
    if (type !== 'plane_stress' || model.vertices.length < 3) return null;
    const b = modelBounds(model, null);
    if (!b) return null;
    const maxDim = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const area = Math.abs(polygonSignedArea(model.vertices));
    const h = model.elementSize;
    const est = area / (0.433 * h * h);
    const hMin = Math.max(maxDim / 250, Math.sqrt(area / (0.433 * MAX_2D_ELEMENTS)));
    return { est, hMin, tooSmall: h < hMin, heavy: est > WARN_2D_ELEMENTS };
  }, [model, type]);

  const blocked = geomErrors.length > 0 || (sizeCheck?.tooSmall ?? false);

  return (
    <div className="space-y-4">
      <Section title="Material & Section">
        <FieldRow label="Young's modulus E" hint={formatSI(mat.E, 'Pa')}>
          <NumField ariaLabel="Young's modulus E" value={mat.E} unit="Pa" positive onChange={(E) => setMat({ E })} />
        </FieldRow>
        {(type === 'bar' || type === 'truss') && (
          <FieldRow label="Cross-section area A" hint={mat.A ? `${formatNum(mat.A * 1e6)} mm²` : undefined}>
            <NumField ariaLabel="Area A" value={mat.A ?? 0} unit="m²" positive onChange={(A) => setMat({ A })} />
          </FieldRow>
        )}
        {type === 'beam' && (
          <>
            <FieldRow label="Moment of inertia I" hint={mat.I ? `${formatNum(mat.I * 1e12)} mm⁴` : undefined}>
              <NumField ariaLabel="Moment of inertia I" value={mat.I ?? 0} unit="m⁴" positive onChange={(I) => setMat({ I })} />
            </FieldRow>
            <FieldRow label="Extreme fibre c" hint="half-depth for σ = M·c / I">
              <NumField ariaLabel="Extreme fibre distance c" value={mat.c ?? 0} unit="m" positive onChange={(c) => setMat({ c })} />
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
              <NumField ariaLabel="Thickness t" value={mat.t ?? 0} unit="m" positive onChange={(t) => setMat({ t })} />
            </FieldRow>
          </>
        )}
        <Hint>All inputs are SI base units; scientific notation such as 200e9 is accepted.</Hint>
      </Section>

      {usesMembers(type) && model.members.length > 0 && (
        <Section title="Member Settings">
          <MemberSettingsTable model={model} updateModel={updateModel} />
          <Hint>Blank cells use the defaults above. Divisions control how many elements each member is split into.</Hint>
        </Section>
      )}

      <Section title="Mesh">
        {usesMembers(type) ? (
          <FieldRow label="Default divisions / member" hint={type === 'truss' ? 'truss default: 1' : 'default: 4'}>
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
            <FieldRow label="Target element size h" hint={sizeCheck ? `≈ ${Math.round(sizeCheck.est)} CST elements` : undefined}>
              <NumField
                ariaLabel="Element size h"
                value={model.elementSize}
                unit="m"
                positive
                onChange={(v) => updateModel((m) => ({ ...m, elementSize: v }))}
              />
            </FieldRow>
            {sizeCheck?.tooSmall && (
              <Callout tone="error">
                Element size is too small for this region (minimum ≈ {formatNum(sizeCheck.hMin, 3)} m).
                Increase h to keep the mesh under {MAX_2D_ELEMENTS.toLocaleString()} elements.
              </Callout>
            )}
            {!sizeCheck?.tooSmall && sizeCheck?.heavy && (
              <Callout tone="warning">Fine mesh — meshing and solving may take a few seconds.</Callout>
            )}
          </>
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
            Mesh ready: <b>{mesh.nodes.length}</b> nodes · <b>{mesh.elements.length}</b>{' '}
            {type === 'plane_stress' ? 'CST triangles' : 'elements'}
            {type === 'plane_stress' && ` · ${Object.keys(mesh.edge_to_segments).length} boundary edges mapped`}
          </Callout>
        )}
      </Section>
    </div>
  );
}

function MemberSettingsTable({ model, updateModel }: { model: FeaModel; updateModel: UpdateModel }) {
  const type = model.analysisType;
  const setMember = (id: number, patch: Partial<MemberInput>) =>
    updateModel((m) => ({ ...m, members: m.members.map((mm) => (mm.id === id ? { ...mm, ...patch } : mm)) }));
  const isBeam = type === 'beam';

  return (
    <table className="w-full table-fixed">
      <thead>
        <tr>
          <th className={`${TH} w-10`}>ID</th>
          <th className={`${TH} w-14`}>Div.</th>
          <th className={TH}>E (Pa)</th>
          {isBeam ? (
            <>
              <th className={TH}>I (m⁴)</th>
              <th className={TH}>c (m)</th>
            </>
          ) : (
            <th className={TH}>A (m²)</th>
          )}
        </tr>
      </thead>
      <tbody>
        {model.members.map((mm) => (
          <tr key={mm.id} className="border-t border-slate-800/70">
            <td className={`${TD} font-mono text-xs text-slate-300`}>M{mm.id}</td>
            <td className={TD}>
              <OptionalNumField
                ariaLabel={`M${mm.id} divisions`}
                value={mm.n_subdivisions}
                integer
                min={1}
                max={200}
                placeholder={String(model.defaultSubdivisions)}
                onChange={(v) => setMember(mm.id, { n_subdivisions: v })}
              />
            </td>
            <td className={TD}>
              <OptionalNumField
                ariaLabel={`M${mm.id} E`}
                value={mm.E}
                positive
                placeholder="default"
                onChange={(v) => setMember(mm.id, { E: v })}
              />
            </td>
            {isBeam ? (
              <>
                <td className={TD}>
                  <OptionalNumField
                    ariaLabel={`M${mm.id} I`}
                    value={mm.I}
                    positive
                    placeholder="default"
                    onChange={(v) => setMember(mm.id, { I: v })}
                  />
                </td>
                <td className={TD}>
                  <OptionalNumField
                    ariaLabel={`M${mm.id} c`}
                    value={mm.c}
                    positive
                    placeholder="default"
                    onChange={(v) => setMember(mm.id, { c: v })}
                  />
                </td>
              </>
            ) : (
              <td className={TD}>
                <OptionalNumField
                  ariaLabel={`M${mm.id} A`}
                  value={mm.A}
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
