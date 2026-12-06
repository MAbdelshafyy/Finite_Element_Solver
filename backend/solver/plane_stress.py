"""2D Plane Stress Constant Strain Triangle (CST) finite element solver (2 DOFs/node: u, v)."""

import math
import numpy as np
from backend.schemas import (
    ElementResult2D,
    MeshData,
    NodalDisplacement,
    NodalStress2D,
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


def solve_plane_stress(req: SolveRequest, mesh: MeshData) -> SolveResponse:
    """Solve a 2D plane stress CST model with principal and Von Mises stresses."""
    if req.materials.nu is None:
        raise ValueError("2D plane stress analysis requires Poisson's ratio 'nu' in materials.")
    if req.materials.t is None or req.materials.t <= 0:
        raise ValueError("2D plane stress analysis requires positive thickness 't' in materials.")

    E = float(req.materials.E)
    nu = float(req.materials.nu)
    t = float(req.materials.t)

    D = (E / (1.0 - nu * nu)) * np.array(
        [
            [1.0, nu, 0.0],
            [nu, 1.0, 0.0],
            [0.0, 0.0, (1.0 - nu) / 2.0],
        ],
        dtype=np.float64,
    )

    n_nodes = len(mesh.nodes)
    n_dofs = 2 * n_nodes
    dof_fields = [("ux", 0), ("uy", 1)]

    element_stiffnesses: list[np.ndarray] = []
    element_dof_maps: list[list[int]] = []
    element_B_area: list[tuple[np.ndarray, float]] = []

    for el in mesh.elements:
        if len(el.node_ids) != 3:
            raise ValueError(f"CST element {el.id} must have 3 nodes, got {len(el.node_ids)}.")
        i, j, m = el.node_ids
        xi, yi = mesh.nodes[i].x, mesh.nodes[i].y
        xj, yj = mesh.nodes[j].x, mesh.nodes[j].y
        xm, ym = mesh.nodes[m].x, mesh.nodes[m].y

        twice_area = (xj - xi) * (ym - yi) - (xm - xi) * (yj - yi)
        if twice_area < 0.0:
            j, m = m, j
            xj, yj, xm, ym = xm, ym, xj, yj
            twice_area = -twice_area
        if twice_area <= 1e-16:
            raise ValueError(f"CST element {el.id} is degenerate (area ~ 0).")

        area = 0.5 * twice_area

        beta_i = yj - ym
        beta_j = ym - yi
        beta_m = yi - yj

        gamma_i = xm - xj
        gamma_j = xi - xm
        gamma_m = xj - xi

        B = (1.0 / twice_area) * np.array(
            [
                [beta_i, 0.0, beta_j, 0.0, beta_m, 0.0],
                [0.0, gamma_i, 0.0, gamma_j, 0.0, gamma_m],
                [gamma_i, beta_i, gamma_j, beta_j, gamma_m, beta_m],
            ],
            dtype=np.float64,
        )

        k_e = t * area * (B.T @ D @ B)
        element_stiffnesses.append(k_e)
        element_dof_maps.append([2 * i, 2 * i + 1, 2 * j, 2 * j + 1, 2 * m, 2 * m + 1])
        element_B_area.append((B, area))

    f_nodal = np.zeros(n_dofs, dtype=np.float64)
    for load in req.point_loads:
        nid = resolve_point_load_node(load, mesh)
        f_nodal[2 * nid] += float(load.fx)
        f_nodal[2 * nid + 1] += float(load.fy)

    f_equiv = np.zeros(n_dofs, dtype=np.float64)
    for traction in req.edge_tractions:
        if traction.edge_index not in mesh.edge_to_segments:
            raise ValueError(f"EdgeTraction references unknown edge_index={traction.edge_index}.")
        tx = float(traction.tx)
        ty = float(traction.ty)
        for na, nb in mesh.edge_to_segments[traction.edge_index]:
            L_s = math.hypot(
                mesh.nodes[nb].x - mesh.nodes[na].x,
                mesh.nodes[nb].y - mesh.nodes[na].y,
            )
            fx_seg = 0.5 * t * L_s * tx
            fy_seg = 0.5 * t * L_s * ty
            f_equiv[2 * na] += fx_seg
            f_equiv[2 * na + 1] += fy_seg
            f_equiv[2 * nb] += fx_seg
            f_equiv[2 * nb + 1] += fy_seg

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

    element_results: list[ElementResult2D] = []
    nodal_accum = np.zeros((n_nodes, 3), dtype=np.float64)
    nodal_area = np.zeros(n_nodes, dtype=np.float64)

    for el, dofs, (B, area) in zip(mesh.elements, element_dof_maps, element_B_area):
        d_e = d[dofs]
        sigma = D @ (B @ d_e)
        sx, sy, txy = float(sigma[0]), float(sigma[1]), float(sigma[2])

        s_avg = 0.5 * (sx + sy)
        radius = math.hypot(0.5 * (sx - sy), txy)
        s1 = s_avg + radius
        s2 = s_avg - radius
        svm = math.sqrt(max(0.0, sx * sx - sx * sy + sy * sy + 3.0 * txy * txy))

        element_results.append(
            ElementResult2D(
                element_id=el.id,
                sigma_x=sx,
                sigma_y=sy,
                tau_xy=txy,
                sigma_1=float(s1),
                sigma_2=float(s2),
                von_mises=float(svm),
            )
        )

        for nid in el.node_ids:
            nodal_accum[nid, 0] += area * sx
            nodal_accum[nid, 1] += area * sy
            nodal_accum[nid, 2] += area * txy
            nodal_area[nid] += area

    nodal_stresses: list[NodalStress2D] = []
    for nid in range(n_nodes):
        w = nodal_area[nid]
        if w > 0.0:
            nsx = float(nodal_accum[nid, 0] / w)
            nsy = float(nodal_accum[nid, 1] / w)
            ntxy = float(nodal_accum[nid, 2] / w)
            nsvm = math.sqrt(max(0.0, nsx * nsx - nsx * nsy + nsy * nsy + 3.0 * ntxy * ntxy))
        else:
            nsx = nsy = ntxy = nsvm = 0.0
        nodal_stresses.append(
            NodalStress2D(
                node_id=nid,
                sigma_x=nsx,
                sigma_y=nsy,
                tau_xy=ntxy,
                von_mises=float(nsvm),
            )
        )

    return SolveResponse(
        analysis_type="plane_stress",
        mesh=mesh,
        displacements=displacements,
        reactions=reactions,
        element_results_2d=element_results,
        nodal_stresses_2d=nodal_stresses,
    )
