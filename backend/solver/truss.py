"""2D Planar Truss finite element solver (2 DOFs/node: ux, uy)."""

import math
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


def solve_truss(req: SolveRequest, mesh: MeshData) -> SolveResponse:
    """Solve a 2D planar truss model using Logan Direct Stiffness Method."""
    if req.materials.A is None and not req.members and not req.materials_library:
        raise ValueError("Planar truss analysis requires cross-sectional area 'A' in materials.")

    member_lookup: dict[int, MemberInput] = {m.id: m for m in req.members}
    if req.mesh_request is not None:
        for m in req.mesh_request.members:
            member_lookup.setdefault(m.id, m)
    mat_lookup = {mat.id: mat for mat in req.materials_library}

    n_nodes = len(mesh.nodes)
    n_dofs = 2 * n_nodes
    dof_fields = [("ux", 0), ("uy", 1)]

    element_stiffnesses: list[np.ndarray] = []
    element_dof_maps: list[list[int]] = []
    element_geom: list[tuple[float, float, float, float, float]] = []  # (E, A, L, C, S)

    for el in mesh.elements:
        n1, n2 = el.node_ids
        node1 = mesh.nodes[n1]
        node2 = mesh.nodes[n2]
        dx = node2.x - node1.x
        dy = node2.y - node1.y
        L = math.hypot(dx, dy)
        if L < 1e-12:
            raise ValueError(f"Truss element {el.id} has zero length.")

        C = dx / L
        S = dy / L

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
            raise ValueError(f"Truss element {el.id} is missing a positive cross-sectional area A.")
        A = float(A_val)

        c2 = C * C
        s2 = S * S
        cs = C * S
        k_e = (A * E / L) * np.array(
            [
                [c2, cs, -c2, -cs],
                [cs, s2, -cs, -s2],
                [-c2, -cs, c2, cs],
                [-cs, -s2, cs, s2],
            ],
            dtype=np.float64,
        )
        element_stiffnesses.append(k_e)
        element_dof_maps.append([2 * n1, 2 * n1 + 1, 2 * n2, 2 * n2 + 1])
        element_geom.append((E, A, L, C, S))

    f_nodal = np.zeros(n_dofs, dtype=np.float64)
    f_equiv = np.zeros(n_dofs, dtype=np.float64)
    for load in req.point_loads:
        nid = resolve_point_load_node(load, mesh)
        f_nodal[2 * nid] += float(load.fx)
        f_nodal[2 * nid + 1] += float(load.fy)

    K = assemble_global_system(n_dofs, element_stiffnesses, element_dof_maps)
    constrained_dofs, node_constrained_fields = collect_constrained_dofs(
        req.supports, mesh, dof_fields
    )
    d, R = solve_partitioned_system(K, f_nodal, f_equiv, constrained_dofs)

    displacements = []
    for node in mesh.nodes:
        ux = float(d[2 * node.id])
        uy = float(d[2 * node.id + 1])
        displacements.append(
            NodalDisplacement(
                node_id=node.id,
                x=node.x,
                y=node.y,
                ux=ux,
                uy=uy,
                theta_z=0.0,
                magnitude=float(math.hypot(ux, uy)),
            )
        )

    reactions = build_support_reactions(
        R, node_constrained_fields, dof_fields, {"ux": "rx", "uy": "ry"}
    )

    element_results: list[ElementResult1D] = []
    for el, dofs, (E, A, L, C, S) in zip(mesh.elements, element_dof_maps, element_geom):
        d_e = d[dofs]
        sigma = float((E / L) * np.dot([-C, -S, C, S], d_e))
        element_results.append(
            ElementResult1D(
                element_id=el.id,
                member_id=el.member_id,
                axial_stress=sigma,
                axial_force=float(sigma * A),
            )
        )

    return SolveResponse(
        analysis_type="truss",
        mesh=mesh,
        displacements=displacements,
        reactions=reactions,
        element_results_1d=element_results,
    )
