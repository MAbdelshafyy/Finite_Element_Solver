"""1D Axial Bar finite element solver (1 DOF/node: ux)."""

import numpy as np
from backend.schemas import (
    ElementResult1D,
    MemberInput,
    MeshData,
    NodalDisplacement,
    SolveRequest,
    SolveResponse,
)
from backend.solver.assembly import (
    assemble_global_system,
    build_support_reactions,
    collect_constrained_dofs,
    resolve_point_load_node,
    solve_partitioned_system,
)


def solve_bar(req: SolveRequest, mesh: MeshData) -> SolveResponse:
    """Solve a 1D axial bar model using Logan Direct Stiffness Method."""
    if req.materials.A is None and not req.members and not req.materials_library:
        raise ValueError("Axial bar analysis requires cross-sectional area 'A' in materials.")

    member_lookup: dict[int, MemberInput] = {m.id: m for m in req.members}
    if req.mesh_request is not None:
        for m in req.mesh_request.members:
            member_lookup.setdefault(m.id, m)
    mat_lookup = {mat.id: mat for mat in req.materials_library}

    n_nodes = len(mesh.nodes)
    n_dofs = n_nodes
    dof_fields = [("ux", 0)]

    # Precompute member coordinate spans for linearly varying distributed axial loads
    member_spans: dict[int, tuple[float, float]] = {}
    for mid, elem_ids in mesh.member_to_elements.items():
        xs = []
        for eid in elem_ids:
            el = mesh.elements[eid]
            xs.append(mesh.nodes[el.node_ids[0]].x)
            xs.append(mesh.nodes[el.node_ids[1]].x)
        if xs:
            member_spans[mid] = (min(xs), max(xs))

    # Accumulate per-element distributed axial loads (q1, q2)
    elem_q: dict[int, list[float]] = {el.id: [0.0, 0.0] for el in mesh.elements}
    for dload in req.distributed_loads:
        if dload.qx is None:
            continue
        q_start = float(dload.qx)
        q_end = float(dload.qx_end) if dload.qx_end is not None else q_start

        if dload.element_id is not None:
            if dload.element_id < 0 or dload.element_id >= len(mesh.elements):
                raise ValueError(f"DistributedLoad1D references invalid element_id={dload.element_id}.")
            elem_q[dload.element_id][0] += q_start
            elem_q[dload.element_id][1] += q_end
        elif dload.member_id is not None:
            if dload.member_id not in mesh.member_to_elements:
                raise ValueError(f"DistributedLoad1D references unknown member_id={dload.member_id}.")
            x_min, x_max = member_spans[dload.member_id]
            span = x_max - x_min
            if span < 1e-12:
                raise ValueError(f"Member {dload.member_id} has zero axial span.")
            for eid in mesh.member_to_elements[dload.member_id]:
                el = mesh.elements[eid]
                x1 = mesh.nodes[el.node_ids[0]].x
                x2 = mesh.nodes[el.node_ids[1]].x
                xi1 = (x1 - x_min) / span
                xi2 = (x2 - x_min) / span
                elem_q[eid][0] += q_start + xi1 * (q_end - q_start)
                elem_q[eid][1] += q_start + xi2 * (q_end - q_start)

    element_stiffnesses: list[np.ndarray] = []
    element_dof_maps: list[list[int]] = []
    element_props: list[tuple[float, float, float]] = []  # (E, A, L)
    f_equiv = np.zeros(n_dofs, dtype=np.float64)

    for el in mesh.elements:
        n1, n2 = el.node_ids
        node1 = mesh.nodes[n1]
        node2 = mesh.nodes[n2]
        L = float(abs(node2.x - node1.x))
        if L < 1e-12:
            raise ValueError(f"Bar element {el.id} has zero length.")

        m_ov = member_lookup.get(el.member_id) if el.member_id is not None else None
        m_mat = (
            mat_lookup.get(m_ov.material_id)
            if (m_ov is not None and m_ov.material_id is not None)
            else None
        )
        E = float(
            m_ov.E
            if (m_ov is not None and m_ov.E is not None)
            else (m_mat.E if m_mat is not None else req.materials.E)
        )
        A_val = (
            m_ov.A
            if (m_ov is not None and m_ov.A is not None)
            else (m_mat.A if (m_mat is not None and m_mat.A is not None) else req.materials.A)
        )
        if A_val is None or A_val <= 0:
            raise ValueError(f"Bar element {el.id} is missing a positive cross-sectional area A.")
        A = float(A_val)

        k_e = (A * E / L) * np.array([[1.0, -1.0], [-1.0, 1.0]], dtype=np.float64)
        element_stiffnesses.append(k_e)
        element_dof_maps.append([n1, n2])
        element_props.append((E, A, L))

        q1, q2 = elem_q[el.id]
        if q1 != 0.0 or q2 != 0.0:
            f_o = np.array(
                [(L / 6.0) * (2.0 * q1 + q2), (L / 6.0) * (q1 + 2.0 * q2)],
                dtype=np.float64,
            )
            f_equiv[n1] += f_o[0]
            f_equiv[n2] += f_o[1]

    f_nodal = np.zeros(n_dofs, dtype=np.float64)
    for load in req.point_loads:
        nid = resolve_point_load_node(load, mesh)
        f_nodal[nid] += float(load.fx)

    K = assemble_global_system(n_dofs, element_stiffnesses, element_dof_maps)
    constrained_dofs, node_constrained_fields = collect_constrained_dofs(
        req.supports, mesh, dof_fields
    )
    d, R = solve_partitioned_system(K, f_nodal, f_equiv, constrained_dofs)

    displacements = [
        NodalDisplacement(
            node_id=node.id,
            x=node.x,
            y=node.y,
            ux=float(d[node.id]),
            uy=0.0,
            theta_z=0.0,
            magnitude=float(abs(d[node.id])),
        )
        for node in mesh.nodes
    ]

    reactions = build_support_reactions(
        R, node_constrained_fields, dof_fields, {"ux": "rx"}
    )

    element_results: list[ElementResult1D] = []
    for el, (E, A, L) in zip(mesh.elements, element_props):
        n1, n2 = el.node_ids
        u1 = float(d[n1])
        u2 = float(d[n2])
        sign = 1.0 if mesh.nodes[n2].x >= mesh.nodes[n1].x else -1.0
        sigma_x = (E / L) * (u2 - u1) * sign
        axial_force = sigma_x * A
        element_results.append(
            ElementResult1D(
                element_id=el.id,
                member_id=el.member_id,
                axial_stress=float(sigma_x),
                axial_force=float(axial_force),
            )
        )

    return SolveResponse(
        analysis_type="bar",
        mesh=mesh,
        displacements=displacements,
        reactions=reactions,
        element_results_1d=element_results,
    )
