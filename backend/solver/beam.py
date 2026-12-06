"""1D Euler-Bernoulli Beam finite element solver (2 DOFs/node: v, phi) + SFD/BMD."""

import numpy as np
from backend.schemas import (
    BeamDiagramPoint,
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


def solve_beam(req: SolveRequest, mesh: MeshData) -> SolveResponse:
    """Solve a 1D Euler-Bernoulli beam model with Hermite shape interpolation & SFD/BMD."""
    if req.materials.I is None and not req.members and not req.materials_library:
        raise ValueError("Beam analysis requires second moment of area 'I' in materials.")

    member_lookup: dict[int, MemberInput] = {m.id: m for m in req.members}
    if req.mesh_request is not None:
        for m in req.mesh_request.members:
            member_lookup.setdefault(m.id, m)
    mat_lookup = {mat.id: mat for mat in req.materials_library}

    n_nodes = len(mesh.nodes)
    n_dofs = 2 * n_nodes
    # Beam DOFs: uy (transverse v, +upward), theta_z (rotation phi, +CCW)
    dof_fields = [("uy", 0), ("theta_z", 1)]

    elem_wy: dict[int, float] = {el.id: 0.0 for el in mesh.elements}
    for dload in req.distributed_loads:
        if dload.wy is None:
            continue
        wy_val = float(dload.wy)
        if dload.element_id is not None:
            if dload.element_id < 0 or dload.element_id >= len(mesh.elements):
                raise ValueError(f"DistributedLoad1D references invalid element_id={dload.element_id}.")
            elem_wy[dload.element_id] += wy_val
        elif dload.member_id is not None:
            if dload.member_id not in mesh.member_to_elements:
                raise ValueError(f"DistributedLoad1D references unknown member_id={dload.member_id}.")
            for eid in mesh.member_to_elements[dload.member_id]:
                elem_wy[eid] += wy_val

    element_stiffnesses: list[np.ndarray] = []
    element_dof_maps: list[list[int]] = []
    element_fo: list[np.ndarray] = []
    element_props: list[tuple[float, float, float | None, float]] = []  # (E, I, c, L)
    f_equiv = np.zeros(n_dofs, dtype=np.float64)

    for el in mesh.elements:
        n1, n2 = el.node_ids
        node1 = mesh.nodes[n1]
        node2 = mesh.nodes[n2]
        L = float(node2.x - node1.x)
        if L <= 1e-12:
            raise ValueError(
                f"Beam element {el.id} must have positive x-span (x2 > x1), got L={L}."
            )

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
        I_val = (
            m_ov.I
            if (m_ov is not None and m_ov.I is not None)
            else (m_mat.I if (m_mat is not None and m_mat.I is not None) else req.materials.I)
        )
        if I_val is None or I_val <= 0:
            raise ValueError(f"Beam element {el.id} is missing a positive moment of inertia I.")
        I = float(I_val)
        c_val = (
            m_ov.c
            if (m_ov is not None and m_ov.c is not None)
            else (m_mat.c if (m_mat is not None and m_mat.c is not None) else req.materials.c)
        )
        c = float(c_val) if c_val is not None else None

        L2 = L * L
        L3 = L2 * L
        k_e = (E * I / L3) * np.array(
            [
                [12.0, 6.0 * L, -12.0, 6.0 * L],
                [6.0 * L, 4.0 * L2, -6.0 * L, 2.0 * L2],
                [-12.0, -6.0 * L, 12.0, -6.0 * L],
                [6.0 * L, 2.0 * L2, -6.0 * L, 4.0 * L2],
            ],
            dtype=np.float64,
        )

        wy = elem_wy[el.id]
        f_o = np.array(
            [
                wy * L / 2.0,
                wy * L2 / 12.0,
                wy * L / 2.0,
                -wy * L2 / 12.0,
            ],
            dtype=np.float64,
        )

        dofs = [2 * n1, 2 * n1 + 1, 2 * n2, 2 * n2 + 1]
        element_stiffnesses.append(k_e)
        element_dof_maps.append(dofs)
        element_fo.append(f_o)
        element_props.append((E, I, c, L))

        f_equiv[dofs] += f_o

    f_nodal = np.zeros(n_dofs, dtype=np.float64)
    for load in req.point_loads:
        nid = resolve_point_load_node(load, mesh)
        f_nodal[2 * nid] += float(load.fy)
        f_nodal[2 * nid + 1] += float(load.mz)

    K = assemble_global_system(n_dofs, element_stiffnesses, element_dof_maps)
    constrained_dofs, node_constrained_fields = collect_constrained_dofs(
        req.supports, mesh, dof_fields
    )
    d, R = solve_partitioned_system(K, f_nodal, f_equiv, constrained_dofs)

    displacements = []
    for node in mesh.nodes:
        v_val = float(d[2 * node.id])
        phi_val = float(d[2 * node.id + 1])
        displacements.append(
            NodalDisplacement(
                node_id=node.id,
                x=node.x,
                y=node.y,
                ux=0.0,
                uy=v_val,
                theta_z=phi_val,
                magnitude=float(abs(v_val)),
            )
        )

    reactions = build_support_reactions(
        R, node_constrained_fields, dof_fields, {"uy": "ry", "theta_z": "mz"}
    )

    element_results: list[ElementResult1D] = []
    beam_diagram: list[BeamDiagramPoint] = []
    n_samples = 21
    xis = np.linspace(0.0, 1.0, n_samples)

    for el, k_e, dofs, f_o, (_, I, c, L) in zip(
        mesh.elements, element_stiffnesses, element_dof_maps, element_fo, element_props
    ):
        d_e = d[dofs]
        f_local = k_e @ d_e - f_o  # [f1y, m1, f2y, m2]
        f1y, m1, f2y, m2 = [float(val) for val in f_local]

        max_m = max(abs(m1), abs(m2))
        max_sigma = (max_m * c / I) if c is not None else None

        element_results.append(
            ElementResult1D(
                element_id=el.id,
                member_id=el.member_id,
                max_bending_stress=float(max_sigma) if max_sigma is not None else None,
                local_end_forces=[f1y, m1, f2y, m2],
            )
        )

        # Sample Hermite cubic deflection, Shear Force V(s), and Bending Moment M(s)
        x1 = mesh.nodes[el.node_ids[0]].x
        v1, phi1, v2, phi2 = [float(val) for val in d_e]
        wy = elem_wy[el.id]

        for xi in xis:
            xi_f = float(xi)
            s = xi_f * L
            xi2 = xi_f * xi_f
            xi3 = xi2 * xi_f
            n1_h = 1.0 - 3.0 * xi2 + 2.0 * xi3
            n2_h = L * (xi_f - 2.0 * xi2 + xi3)
            n3_h = 3.0 * xi2 - 2.0 * xi3
            n4_h = L * (-xi2 + xi3)

            v_x = n1_h * v1 + n2_h * phi1 + n3_h * v2 + n4_h * phi2
            shear_x = f1y + wy * s
            moment_x = -m1 + f1y * s + 0.5 * wy * s * s
            beam_diagram.append(
                BeamDiagramPoint(
                    x=float(x1 + s),
                    v_deflection=float(v_x),
                    shear=float(shear_x),
                    moment=float(moment_x),
                    element_id=el.id,
                )
            )

    return SolveResponse(
        analysis_type="beam",
        mesh=mesh,
        displacements=displacements,
        reactions=reactions,
        element_results_1d=element_results,
        beam_diagram=beam_diagram,
    )
