import { useMemo } from 'react';
import type { AnalysisType, FeaModel } from '../../types/fea';
import type { LengthUnit } from '../../types/ui';
import {
  ANALYSIS_INFO,
  ANALYSIS_TYPES,
  isAxisLocked,
  usesMembers,
} from '../../model/presets';
import {
  deleteKeypoint,
  deleteMember,
  deleteVertex,
  memberLength,
  nextId,
  polygonSignedArea,
  validateGeometry,
} from '../../model/geometry';
import { formatNum } from '../../utils/format';
import { cleanScale, lengthFactor } from '../../utils/units';
import {
  Btn,
  Callout,
  Hint,
  IconBtn,
  ScaledNumField,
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
  onDeleteGeometry: UpdateModel;
  lengthUnit: LengthUnit;
  onChangeLengthUnit: (u: LengthUnit) => void;
  onChangeAnalysisType: (t: AnalysisType) => void;
  onLoadTemplate: () => void;
  onClear: () => void;
}

const LENGTH_OPTIONS: readonly { value: LengthUnit; label: string }[] = [
  { value: 'm', label: 'm' },
  { value: 'mm', label: 'mm' },
];

export default function GeometryPanel({
  model,
  updateModel,
  onDeleteGeometry,
  lengthUnit,
  onChangeLengthUnit,
  onChangeAnalysisType,
  onLoadTemplate,
  onClear,
}: Props) {
  const type = model.analysisType;
  const issues = useMemo(() => validateGeometry(model), [model]);

  return (
    <div className="space-y-4">
      <Section title="Analysis Type">
        <div className="grid grid-cols-2 gap-2">
          {ANALYSIS_TYPES.map((t) => {
            const info = ANALYSIS_INFO[t];
            const active = t === type;
            return (
              <button
                key={t}
                type="button"
                onClick={() => onChangeAnalysisType(t)}
                className={`rounded-md border px-2.5 py-2 text-left transition ${
                  active
                    ? 'border-sky-500 bg-sky-500/15 shadow-[0_0_0_1px_rgba(14,165,233,0.4)]'
                    : 'border-slate-700 bg-slate-950/40 hover:border-slate-500'
                }`}
              >
                <div className={`text-xs font-semibold ${active ? 'text-sky-200' : 'text-slate-200'}`}>
                  {info.title}
                </div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500">{info.subtitle}</div>
                <div className="mt-1 font-mono text-[10px] text-slate-400">DOF: {info.dofs}</div>
              </button>
            );
          })}
        </div>
        <Hint>{ANALYSIS_INFO[type].description}</Hint>
      </Section>

      <Section
        title="Geometry"
        actions={
          <>
            <SegmentedToggle
              ariaLabel="Geometry and grid length unit"
              options={LENGTH_OPTIONS}
              value={lengthUnit}
              onChange={onChangeLengthUnit}
            />
            <Btn size="xs" onClick={onLoadTemplate} title="Replace the model with the example for this analysis type">
              Load example
            </Btn>
            <Btn size="xs" variant="ghost" onClick={onClear} title="Remove all geometry, supports and loads">
              Clear
            </Btn>
          </>
        }
      >
        {usesMembers(type) ? (
          <>
            <KeypointTable
              model={model}
              updateModel={updateModel}
              onDeleteGeometry={onDeleteGeometry}
              lengthUnit={lengthUnit}
            />
            <MemberTable
              model={model}
              updateModel={updateModel}
              onDeleteGeometry={onDeleteGeometry}
              lengthUnit={lengthUnit}
            />
          </>
        ) : (
          <VertexTable
            model={model}
            updateModel={updateModel}
            onDeleteGeometry={onDeleteGeometry}
            lengthUnit={lengthUnit}
          />
        )}
        <Hint>
          Tip: use the viewport toolbar to add {usesMembers(type) ? 'keypoints (P) and members (M)' : 'vertices (P)'} by
          clicking on the canvas. Coordinates are in {lengthUnit === 'mm' ? 'millimetres (mm)' : 'metres (m)'} (synced with Grid).
        </Hint>
      </Section>

      {issues.length > 0 && (
        <div className="space-y-1.5">
          {issues.map((iss, i) => (
            <Callout key={i} tone={iss.level === 'error' ? 'error' : 'warning'}>
              {iss.message}
            </Callout>
          ))}
        </div>
      )}
    </div>
  );
}

function KeypointTable({
  model,
  updateModel,
  onDeleteGeometry,
  lengthUnit,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
  onDeleteGeometry: UpdateModel;
  lengthUnit: LengthUnit;
}) {
  const lockY = isAxisLocked(model.analysisType);
  const lFactor = lengthFactor(lengthUnit);
  const setKp = (id: number, patch: { x?: number; y?: number }) =>
    updateModel((m) => ({
      ...m,
      keypoints: m.keypoints.map((k) => (k.id === id ? { ...k, ...patch } : k)),
    }));
  const add = () =>
    updateModel((m) => {
      const last = m.keypoints[m.keypoints.length - 1];
      const id = nextId(m.keypoints, 1);
      const x = last ? last.x + 1 : 0;
      const y = lockY ? 0 : (last?.y ?? 0);
      return { ...m, keypoints: [...m.keypoints, { id, x, y }] };
    });

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-slate-300">Keypoints</h4>
        <Btn size="xs" onClick={add}>
          + Keypoint
        </Btn>
      </div>
      {model.keypoints.length === 0 ? (
        <Hint>No keypoints yet.</Hint>
      ) : (
        <table className="w-full table-fixed">
          <thead>
            <tr>
              <th className={`${TH} w-12`}>ID</th>
              <th className={TH}>x ({lengthUnit})</th>
              <th className={TH}>y ({lengthUnit})</th>
              <th className={`${TH} w-7`} />
            </tr>
          </thead>
          <tbody>
            {model.keypoints.map((k) => (
              <tr key={k.id} className="border-t border-slate-800/70">
                <td className={`${TD} font-mono text-xs text-slate-300`}>K{k.id}</td>
                <td className={TD}>
                  <ScaledNumField
                    ariaLabel={`K${k.id} x`}
                    value={k.x}
                    factor={lFactor}
                    onChange={(v) => setKp(k.id, { x: v })}
                  />
                </td>
                <td className={TD}>
                  <ScaledNumField
                    ariaLabel={`K${k.id} y`}
                    value={k.y}
                    factor={lFactor}
                    disabled={lockY}
                    onChange={(v) => setKp(k.id, { y: v })}
                  />
                </td>
                <td className={TD}>
                  <IconBtn title={`Delete K${k.id}`} onClick={() => onDeleteGeometry((m) => deleteKeypoint(m, k.id))}>
                    ✕
                  </IconBtn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {lockY && (
        <Hint>y is fixed at 0 — {model.analysisType === 'bar' ? 'bar' : 'beam'} members lie on the x-axis.</Hint>
      )}
    </div>
  );
}

function MemberTable({
  model,
  updateModel,
  onDeleteGeometry,
  lengthUnit,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
  onDeleteGeometry: UpdateModel;
  lengthUnit: LengthUnit;
}) {
  const kps = model.keypoints;
  const lFactor = lengthFactor(lengthUnit);
  const setMember = (id: number, patch: { start_kp?: number; end_kp?: number }) =>
    updateModel((m) => ({
      ...m,
      members: m.members.map((mm) => (mm.id === id ? { ...mm, ...patch } : mm)),
    }));
  const add = () =>
    updateModel((m) => {
      if (m.keypoints.length < 2) return m;
      const a = m.keypoints[m.keypoints.length - 2].id;
      const b = m.keypoints[m.keypoints.length - 1].id;
      return {
        ...m,
        members: [...m.members, { id: nextId(m.members, 1), start_kp: a, end_kp: b, n_subdivisions: null }],
      };
    });

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-slate-300">Members</h4>
        <Btn size="xs" onClick={add} disabled={kps.length < 2}>
          + Member
        </Btn>
      </div>
      {model.members.length === 0 ? (
        <Hint>No members yet. Connect two keypoints to create one.</Hint>
      ) : (
        <table className="w-full table-fixed">
          <thead>
            <tr>
              <th className={`${TH} w-12`}>ID</th>
              <th className={TH}>Start</th>
              <th className={TH}>End</th>
              <th className={`${TH} w-20 text-right`}>L ({lengthUnit})</th>
              <th className={`${TH} w-7`} />
            </tr>
          </thead>
          <tbody>
            {model.members.map((mm) => (
              <tr key={mm.id} className="border-t border-slate-800/70">
                <td className={`${TD} font-mono text-xs text-slate-300`}>M{mm.id}</td>
                <td className={TD}>
                  <SelectField
                    ariaLabel={`M${mm.id} start keypoint`}
                    className="w-full"
                    value={String(mm.start_kp)}
                    onChange={(v) => setMember(mm.id, { start_kp: Number(v) })}
                  >
                    {kps.map((k) => (
                      <option key={k.id} value={k.id}>
                        K{k.id}
                      </option>
                    ))}
                  </SelectField>
                </td>
                <td className={TD}>
                  <SelectField
                    ariaLabel={`M${mm.id} end keypoint`}
                    className="w-full"
                    value={String(mm.end_kp)}
                    onChange={(v) => setMember(mm.id, { end_kp: Number(v) })}
                  >
                    {kps.map((k) => (
                      <option key={k.id} value={k.id}>
                        K{k.id}
                      </option>
                    ))}
                  </SelectField>
                </td>
                <td className={`${TD} text-right font-mono text-[11px] text-slate-400`}>
                  {formatNum(cleanScale(memberLength(model, mm.id), lFactor))}
                </td>
                <td className={TD}>
                  <IconBtn title={`Delete M${mm.id}`} onClick={() => onDeleteGeometry((m) => deleteMember(m, mm.id))}>
                    ✕
                  </IconBtn>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function VertexTable({
  model,
  updateModel,
  onDeleteGeometry,
  lengthUnit,
}: {
  model: FeaModel;
  updateModel: UpdateModel;
  onDeleteGeometry: UpdateModel;
  lengthUnit: LengthUnit;
}) {
  const verts = model.vertices;
  const lFactor = lengthFactor(lengthUnit);
  const area = polygonSignedArea(verts);
  const areaScaled = cleanScale(Math.abs(area), lengthUnit === 'mm' ? 1e6 : 1);
  const areaUnitStr = lengthUnit === 'mm' ? 'mm²' : 'm²';

  const setV = (index: number, patch: { x?: number; y?: number }) =>
    updateModel((m) => ({
      ...m,
      vertices: m.vertices.map((v, i) => (i === index ? { ...v, ...patch } : v)),
    }));
  const add = () =>
    updateModel((m) => {
      const n = m.vertices.length;
      const id = nextId(m.vertices, 0);
      if (n === 0) return { ...m, vertices: [{ id, x: 0, y: 0 }] };
      const last = m.vertices[n - 1];
      const first = m.vertices[0];
      const x = n >= 2 ? (last.x + first.x) / 2 : last.x + 1;
      const y = n >= 2 ? (last.y + first.y) / 2 : last.y;
      return { ...m, vertices: [...m.vertices, { id, x, y }] };
    });

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-slate-300">Boundary vertices (ordered)</h4>
        <Btn size="xs" onClick={add}>
          + Vertex
        </Btn>
      </div>
      {verts.length === 0 ? (
        <Hint>No vertices yet. Enter the boundary in order (CW or CCW).</Hint>
      ) : (
        <table className="w-full table-fixed">
          <thead>
            <tr>
              <th className={`${TH} w-11`}>ID</th>
              <th className={TH}>x ({lengthUnit})</th>
              <th className={TH}>y ({lengthUnit})</th>
              <th className={`${TH} w-[4.8rem]`}>Edge →</th>
              <th className={`${TH} w-7`} />
            </tr>
          </thead>
          <tbody>
            {verts.map((v, i) => {
              const nextV = verts[(i + 1) % verts.length];
              const L = Math.hypot(nextV.x - v.x, nextV.y - v.y);
              return (
                <tr key={v.id} className="border-t border-slate-800/70">
                  <td className={`${TD} font-mono text-xs text-slate-300`}>V{v.id}</td>
                  <td className={TD}>
                    <ScaledNumField
                      ariaLabel={`V${v.id} x`}
                      value={v.x}
                      factor={lFactor}
                      onChange={(x) => setV(i, { x })}
                    />
                  </td>
                  <td className={TD}>
                    <ScaledNumField
                      ariaLabel={`V${v.id} y`}
                      value={v.y}
                      factor={lFactor}
                      onChange={(y) => setV(i, { y })}
                    />
                  </td>
                  <td className={`${TD} font-mono text-[10px] leading-tight text-slate-400`}>
                    {verts.length >= 2 ? (
                      <>
                        <span className="text-orange-300">E{i}</span> → V{nextV.id}
                        <br />
                        {formatNum(cleanScale(L, lFactor))} {lengthUnit}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className={TD}>
                    <IconBtn title={`Delete V${v.id}`} onClick={() => onDeleteGeometry((m) => deleteVertex(m, i))}>
                      ✕
                    </IconBtn>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {verts.length >= 3 && (
        <Hint>
          Area = {formatNum(areaScaled)} {areaUnitStr} · {area >= 0 ? 'counter-clockwise' : 'clockwise'} ordering. Edge Eᵢ
          joins Vᵢ to the next vertex; deleting a vertex merges its two edges.
        </Hint>
      )}
    </div>
  );
}
