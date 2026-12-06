import type {
  DisplacementBC,
  DistributedLoad1D,
  DofKey,
  EdgeTraction,
  FeaModel,
  MeshData,
  PointLoad,
} from '../../types/fea';
import type { MeshStatus } from '../../types/ui';
import {
  DOF_KEYS,
  DOF_LABELS,
  SUPPORT_PRESETS,
  dofUnit,
  matchPreset,
  usesMembers,
} from '../../model/presets';
import { formatSI } from '../../utils/format';
import { Btn, Callout, Hint, IconBtn, NumField, Section, SelectField, TD, TH } from '../ui';

type UpdateModel = (fn: (m: FeaModel) => FeaModel) => void;

interface Props {
  model: FeaModel;
  updateModel: UpdateModel;
  mesh: MeshData | null;
  meshStatus: MeshStatus;
  meshing: boolean;
  onMesh: () => void;
}

function encodeTarget(bc: {
  keypoint_id?: number | null;
  vertex_id?: number | null;
  edge_index?: number | null;
  node_id?: number | null;
}): string {
  if (bc.edge_index != null) return `edge:${bc.edge_index}`;
  if (bc.vertex_id != null) return `vertex:${bc.vertex_id}`;
  if (bc.keypoint_id != null) return `kp:${bc.keypoint_id}`;
  if (bc.node_id != null) return `node:${bc.node_id}`;
  return '';
}

function decodeSupportTarget(val: string): Pick<
  DisplacementBC,
  'keypoint_id' | 'vertex_id' | 'edge_index' | 'node_id'
> {
  const [kind, raw] = val.split(':');
  const num = Number(raw);
  if (kind === 'edge') return { edge_index: num, vertex_id: null, keypoint_id: null, node_id: null };
  if (kind === 'vertex') return { vertex_id: num, edge_index: null, keypoint_id: null, node_id: null };
  if (kind === 'node') return { node_id: num, keypoint_id: null, vertex_id: null, edge_index: null };
  return { keypoint_id: num, vertex_id: null, edge_index: null, node_id: null };
}

function decodePointTarget(val: string): Pick<PointLoad, 'keypoint_id' | 'vertex_id' | 'node_id'> {
  const [kind, raw] = val.split(':');
  const num = Number(raw);
  if (kind === 'vertex') return { vertex_id: num, keypoint_id: null, node_id: null };
  if (kind === 'node') return { node_id: num, keypoint_id: null, vertex_id: null };
  return { keypoint_id: num, vertex_id: null, node_id: null };
}

export default function LoadsPanel({
  model,
  updateModel,
  mesh,
  meshStatus,
  meshing,
  onMesh,
}: Props) {
  const type = model.analysisType;
  const is1D = usesMembers(type);

  const canAddSupport = is1D ? model.keypoints.length > 0 : model.vertices.length > 0;
  const canAddPointLoad = is1D ? model.keypoints.length > 0 : model.vertices.length > 0;

  return (
    <div className="space-y-4">
      <SupportsSection model={model} updateModel={updateModel} canAdd={canAddSupport} />

      <PointLoadsSection model={model} updateModel={updateModel} canAdd={canAddPointLoad} />

      {(type === 'bar' || type === 'beam') && (
        <DistributedLoadsSection model={model} updateModel={updateModel} />
      )}

      {type === 'plane_stress' && (
        <EdgeTractionsSection model={model} updateModel={updateModel} />
      )}

      <Section title="Pre-Solve Model Check">
        {meshStatus === 'fresh' && mesh ? (
          <Callout tone="success">
            Mesh ({mesh.nodes.length} nodes, {mesh.elements.length} elements),{' '}
            <b>{model.supports.length}</b> support(s), and{' '}
            <b>
              {model.pointLoads.length +
                model.distributedLoads.length +
                model.edgeTractions.length}
            </b>{' '}
            load definition(s) are displayed on the canvas.
          </Callout>
        ) : (
          <div className="space-y-2">
            <Callout tone="info">
              {meshStatus === 'stale'
                ? 'Mesh is out of date with current geometry. Re-generate the mesh to inspect all nodes and elements before solving.'
                : 'Generate the mesh to preview nodes, elements, supports, and load vectors together on the canvas.'}
            </Callout>
            <Btn
              variant="primary"
              size="sm"
              className="w-full"
              disabled={meshing || !canAddSupport}
              onClick={onMesh}
            >
              {meshing ? 'Generating mesh…' : 'Generate Mesh Preview'}
            </Btn>
          </div>
        )}
      </Section>
    </div>
  );
}

function SupportsSection({
  model,
  updateModel,
  canAdd,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
  canAdd: boolean;
}) {
  const type = model.analysisType;
  const dofKeys = DOF_KEYS[type];
  const dofLabels = DOF_LABELS[type];
  const presets = SUPPORT_PRESETS[type];
  const is1D = usesMembers(type);

  const addSupport = () => {
    if (!canAdd) return;
    const defaultDofs = presets[0]?.dofs ?? {};
    const newBc: DisplacementBC = is1D
      ? { keypoint_id: model.keypoints[0].id, ...defaultDofs }
      : model.vertices.length >= 2
        ? { edge_index: 0, ...defaultDofs }
        : { vertex_id: model.vertices[0].id, ...defaultDofs };
    updateModel((m) => ({ ...m, supports: [...m.supports, newBc] }));
  };

  const patchSupport = (idx: number, patch: Partial<DisplacementBC>) =>
    updateModel((m) => ({
      ...m,
      supports: m.supports.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));

  const applyPreset = (idx: number, presetKey: string) => {
    if (presetKey === 'custom') return;
    const preset = presets.find((p) => p.key === presetKey);
    if (!preset) return;
    const cleared: Partial<Record<DofKey, number | null>> = {};
    for (const k of dofKeys) {
      cleared[k] = preset.dofs[k] !== undefined ? preset.dofs[k]! : null;
    }
    patchSupport(idx, cleared);
  };

  const toggleDof = (idx: number, key: DofKey, checked: boolean) => {
    patchSupport(idx, { [key]: checked ? 0 : null });
  };

  return (
    <Section
      title="Displacement Supports"
      actions={
        <Btn size="xs" onClick={addSupport} disabled={!canAdd}>
          + Support
        </Btn>
      }
    >
      {model.supports.length === 0 ? (
        <Hint>
          No supports defined. Add constraints to prevent rigid-body motion (zero or non-zero
          prescribed displacements).
        </Hint>
      ) : (
        <div className="space-y-2.5">
          {model.supports.map((bc, idx) => {
            const presetVal = matchPreset(type, bc);
            return (
              <div
                key={idx}
                className="rounded border border-slate-800 bg-slate-950/50 p-2 space-y-2"
              >
                <div className="flex items-center gap-1.5">
                  <SelectField
                    ariaLabel={`Support ${idx + 1} target`}
                    className="flex-1"
                    value={encodeTarget(bc)}
                    onChange={(v) => patchSupport(idx, decodeSupportTarget(v))}
                  >
                    {is1D ? (
                      model.keypoints.map((k) => (
                        <option key={k.id} value={`kp:${k.id}`}>
                          Keypoint K{k.id} ({k.x}, {k.y})
                        </option>
                      ))
                    ) : (
                      <>
                        {model.vertices.length >= 2 && (
                          <optgroup label="Boundary Edges">
                            {model.vertices.map((v, ei) => {
                              const nv = model.vertices[(ei + 1) % model.vertices.length];
                              return (
                                <option key={`e-${ei}`} value={`edge:${ei}`}>
                                  Edge E{ei} (V{v.id} → V{nv.id})
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                        <optgroup label="Polygon Vertices">
                          {model.vertices.map((v) => (
                            <option key={`v-${v.id}`} value={`vertex:${v.id}`}>
                              Vertex V{v.id} ({v.x}, {v.y})
                            </option>
                          ))}
                        </optgroup>
                      </>
                    )}
                    {bc.node_id != null && (
                      <option value={`node:${bc.node_id}`}>Mesh Node N{bc.node_id}</option>
                    )}
                  </SelectField>

                  <SelectField
                    ariaLabel={`Support ${idx + 1} preset`}
                    className="w-40"
                    value={presetVal}
                    onChange={(v) => applyPreset(idx, v)}
                  >
                    {presets.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                    <option value="custom">Custom / Non-zero</option>
                  </SelectField>

                  <IconBtn
                    title="Delete support"
                    onClick={() =>
                      updateModel((m) => ({
                        ...m,
                        supports: m.supports.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    ✕
                  </IconBtn>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {dofKeys.map((k) => {
                    const active = bc[k] !== null && bc[k] !== undefined;
                    const label = dofLabels[k] ?? k;
                    return (
                      <div key={k} className="flex items-center gap-1.5">
                        <label className="flex items-center gap-1 text-xs text-slate-300 select-none cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={(e) => toggleDof(idx, k, e.target.checked)}
                            className="accent-sky-500"
                          />
                          <span className="font-mono">{label}</span>
                        </label>
                        {active ? (
                          <NumField
                            ariaLabel={`Support ${idx + 1} ${k}`}
                            value={bc[k] ?? 0}
                            unit={dofUnit(k)}
                            onChange={(val) => patchSupport(idx, { [k]: val })}
                          />
                        ) : (
                          <span className="text-[11px] italic text-slate-600">free</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

function PointLoadsSection({
  model,
  updateModel,
  canAdd,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
  canAdd: boolean;
}) {
  const type = model.analysisType;
  const is1D = usesMembers(type);

  const addLoad = () => {
    if (!canAdd) return;
    const base: PointLoad = is1D
      ? {
          keypoint_id: model.keypoints[model.keypoints.length - 1].id,
          fx: type === 'bar' ? 10e3 : 0,
          fy: type === 'bar' ? 0 : -10e3,
          mz: 0,
        }
      : {
          vertex_id: model.vertices[0].id,
          fx: 10e3,
          fy: 0,
          mz: 0,
        };
    updateModel((m) => ({ ...m, pointLoads: [...m.pointLoads, base] }));
  };

  const patchLoad = (idx: number, patch: Partial<PointLoad>) =>
    updateModel((m) => ({
      ...m,
      pointLoads: m.pointLoads.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    }));

  return (
    <Section
      title="Concentrated Point Loads"
      actions={
        <Btn size="xs" onClick={addLoad} disabled={!canAdd}>
          + Point Load
        </Btn>
      }
    >
      {model.pointLoads.length === 0 ? (
        <Hint>No concentrated point loads.</Hint>
      ) : (
        <table className="w-full table-fixed">
          <thead>
            <tr>
              <th className={`${TH} w-20`}>Target</th>
              {type !== 'beam' && <th className={TH}>Fₓ (N)</th>}
              {type !== 'bar' && <th className={TH}>Fᵧ (N)</th>}
              {type === 'beam' && <th className={TH}>M_z (N·m)</th>}
              <th className={`${TH} w-7`} />
            </tr>
          </thead>
          <tbody>
            {model.pointLoads.map((pl, idx) => (
              <tr key={idx} className="border-t border-slate-800/70">
                <td className={TD}>
                  <SelectField
                    ariaLabel={`Point load ${idx + 1} target`}
                    className="w-full"
                    value={encodeTarget(pl)}
                    onChange={(v) => patchLoad(idx, decodePointTarget(v))}
                  >
                    {is1D
                      ? model.keypoints.map((k) => (
                          <option key={k.id} value={`kp:${k.id}`}>
                            K{k.id}
                          </option>
                        ))
                      : model.vertices.map((v) => (
                          <option key={v.id} value={`vertex:${v.id}`}>
                            V{v.id}
                          </option>
                        ))}
                    {pl.node_id != null && <option value={`node:${pl.node_id}`}>N{pl.node_id}</option>}
                  </SelectField>
                </td>
                {type !== 'beam' && (
                  <td className={TD}>
                    <NumField
                      ariaLabel={`Point load ${idx + 1} Fx`}
                      value={pl.fx}
                      onChange={(fx) => patchLoad(idx, { fx })}
                    />
                  </td>
                )}
                {type !== 'bar' && (
                  <td className={TD}>
                    <NumField
                      ariaLabel={`Point load ${idx + 1} Fy`}
                      value={pl.fy}
                      onChange={(fy) => patchLoad(idx, { fy })}
                    />
                  </td>
                )}
                {type === 'beam' && (
                  <td className={TD}>
                    <NumField
                      ariaLabel={`Point load ${idx + 1} Mz`}
                      value={pl.mz}
                      onChange={(mz) => patchLoad(idx, { mz })}
                    />
                  </td>
                )}
                <td className={TD}>
                  <IconBtn
                    title="Delete point load"
                    onClick={() =>
                      updateModel((m) => ({
                        ...m,
                        pointLoads: m.pointLoads.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    ✕
                  </IconBtn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {type === 'beam' && (
        <Hint>Sign convention: +Fᵧ upward, +M_z counter-clockwise (downward load is negative).</Hint>
      )}
    </Section>
  );
}

function DistributedLoadsSection({
  model,
  updateModel,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
}) {
  const isBar = model.analysisType === 'bar';
  const hasMembers = model.members.length > 0;

  const addDist = () => {
    if (!hasMembers) return;
    const m0 = model.members[0].id;
    const item: DistributedLoad1D = isBar
      ? { member_id: m0, qx: 50e3, qx_end: 50e3 }
      : { member_id: m0, wy: -10e3 };
    updateModel((m) => ({ ...m, distributedLoads: [...m.distributedLoads, item] }));
  };

  const patchDist = (idx: number, patch: Partial<DistributedLoad1D>) =>
    updateModel((m) => ({
      ...m,
      distributedLoads: m.distributedLoads.map((d, i) => (i === idx ? { ...d, ...patch } : d)),
    }));

  return (
    <Section
      title={isBar ? 'Distributed Axial Loads qₓ(x)' : 'Distributed Transverse Loads wᵧ'}
      actions={
        <Btn size="xs" onClick={addDist} disabled={!hasMembers}>
          + Member Load
        </Btn>
      }
    >
      {model.distributedLoads.length === 0 ? (
        <Hint>
          No distributed member loads.{' '}
          {isBar
            ? 'Set qₓ start = qₓ end for uniform axial load, or different values for linear variation.'
            : 'Negative wᵧ acts downward (-y).'}
        </Hint>
      ) : (
        <table className="w-full table-fixed">
          <thead>
            <tr>
              <th className={`${TH} w-16`}>Member</th>
              {isBar ? (
                <>
                  <th className={TH}>q₁ start (N/m)</th>
                  <th className={TH}>q₂ end (N/m)</th>
                </>
              ) : (
                <th className={TH}>wᵧ (N/m)</th>
              )}
              <th className={`${TH} w-7`} />
            </tr>
          </thead>
          <tbody>
            {model.distributedLoads.map((dl, idx) => (
              <tr key={idx} className="border-t border-slate-800/70">
                <td className={TD}>
                  <SelectField
                    ariaLabel={`Distributed load ${idx + 1} member`}
                    className="w-full"
                    value={String(dl.member_id ?? model.members[0]?.id ?? 1)}
                    onChange={(v) => patchDist(idx, { member_id: Number(v), element_id: null })}
                  >
                    {model.members.map((mm) => (
                      <option key={mm.id} value={mm.id}>
                        M{mm.id}
                      </option>
                    ))}
                  </SelectField>
                </td>
                {isBar ? (
                  <>
                    <td className={TD}>
                      <NumField
                        ariaLabel={`Distributed load ${idx + 1} q1`}
                        value={dl.qx ?? 0}
                        onChange={(qx) =>
                          patchDist(idx, {
                            qx,
                            qx_end: dl.qx_end ?? qx,
                          })
                        }
                      />
                    </td>
                    <td className={TD}>
                      <NumField
                        ariaLabel={`Distributed load ${idx + 1} q2`}
                        value={dl.qx_end ?? dl.qx ?? 0}
                        onChange={(qx_end) => patchDist(idx, { qx_end })}
                      />
                    </td>
                  </>
                ) : (
                  <td className={TD}>
                    <NumField
                      ariaLabel={`Distributed load ${idx + 1} wy`}
                      value={dl.wy ?? 0}
                      onChange={(wy) => patchDist(idx, { wy })}
                    />
                  </td>
                )}
                <td className={TD}>
                  <IconBtn
                    title="Delete distributed load"
                    onClick={() =>
                      updateModel((m) => ({
                        ...m,
                        distributedLoads: m.distributedLoads.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    ✕
                  </IconBtn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function EdgeTractionsSection({
  model,
  updateModel,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
}) {
  const canAdd = model.vertices.length >= 2;

  const addTraction = () => {
    if (!canAdd) return;
    const item: EdgeTraction = { edge_index: 0, tx: 10e6, ty: 0 };
    updateModel((m) => ({ ...m, edgeTractions: [...m.edgeTractions, item] }));
  };

  const patchTraction = (idx: number, patch: Partial<EdgeTraction>) =>
    updateModel((m) => ({
      ...m,
      edgeTractions: m.edgeTractions.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    }));

  return (
    <Section
      title="Boundary Edge Tractions (Pa)"
      actions={
        <Btn size="xs" onClick={addTraction} disabled={!canAdd}>
          + Edge Traction
        </Btn>
      }
    >
      {model.edgeTractions.length === 0 ? (
        <Hint>
          No boundary tractions. Tractions (tₓ, tᵧ) are in Pascals (N/m²), e.g. 100e6 for 100 MPa.
        </Hint>
      ) : (
        <div className="space-y-2">
          <table className="w-full table-fixed">
            <thead>
              <tr>
                <th className={`${TH} w-24`}>Edge</th>
                <th className={TH}>tₓ (Pa)</th>
                <th className={TH}>tᵧ (Pa)</th>
                <th className={`${TH} w-7`} />
              </tr>
            </thead>
            <tbody>
              {model.edgeTractions.map((tr, idx) => {
                const mag = Math.hypot(tr.tx, tr.ty);
                return (
                  <tr
                    key={idx}
                    className="border-t border-slate-800/70"
                    title={`|t| = ${formatSI(mag, 'Pa')}`}
                  >
                    <td className={TD}>
                      <SelectField
                        ariaLabel={`Edge traction ${idx + 1} edge`}
                        className="w-full"
                        value={String(tr.edge_index)}
                        onChange={(v) => patchTraction(idx, { edge_index: Number(v) })}
                      >
                        {model.vertices.map((v, ei) => {
                          const nv = model.vertices[(ei + 1) % model.vertices.length];
                          return (
                            <option key={ei} value={ei}>
                              E{ei} (V{v.id}→V{nv.id})
                            </option>
                          );
                        })}
                      </SelectField>
                    </td>
                    <td className={TD}>
                      <NumField
                        ariaLabel={`Edge traction ${idx + 1} tx`}
                        value={tr.tx}
                        onChange={(tx) => patchTraction(idx, { tx })}
                      />
                    </td>
                    <td className={TD}>
                      <NumField
                        ariaLabel={`Edge traction ${idx + 1} ty`}
                        value={tr.ty}
                        onChange={(ty) => patchTraction(idx, { ty })}
                      />
                    </td>
                    <td className={TD}>
                      <IconBtn
                        title="Delete edge traction"
                        onClick={() =>
                          updateModel((m) => ({
                            ...m,
                            edgeTractions: m.edgeTractions.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        ✕
                      </IconBtn>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Hint>
            Active tractions:{' '}
            {model.edgeTractions
              .map((t) => `E${t.edge_index} (${formatSI(t.tx, 'Pa')}, ${formatSI(t.ty, 'Pa')})`)
              .join(' · ')}
          </Hint>
        </div>
      )}
    </Section>
  );
}
