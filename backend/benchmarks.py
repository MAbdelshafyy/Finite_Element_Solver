"""5 built-in analytical verification benchmarks (MDPS363)."""

import math
from backend.mesher.mesh_1d import generate_mesh_1d
from backend.mesher.mesh_2d import generate_mesh_2d
from backend.schemas import (
    BenchmarkMetric,
    BenchmarkResult,
    DisplacementBC,
    DistributedLoad1D,
    EdgeTraction,
    Keypoint,
    MaterialProperties,
    MemberInput,
    MeshRequest,
    PointLoad,
    PolygonVertex,
    SolveRequest,
    SolveResponse,
)
from backend.solver.bar import solve_bar
from backend.solver.beam import solve_beam
from backend.solver.plane_stress import solve_plane_stress
from backend.solver.truss import solve_truss


def _percent_error(fea: float, exact: float) -> float:
    if abs(exact) < 1e-15:
        return 0.0 if abs(fea) < 1e-12 else 100.0
    return abs(fea - exact) / abs(exact) * 100.0


def _solve_from_request(req: SolveRequest) -> SolveResponse:
    if req.mesh is not None:
        mesh = req.mesh
    elif req.mesh_request is not None:
        if req.analysis_type == "plane_stress":
            mesh = generate_mesh_2d(req.mesh_request)
        else:
            mesh = generate_mesh_1d(req.mesh_request)
    else:
        raise ValueError("SolveRequest requires mesh or mesh_request.")

    if req.analysis_type == "bar":
        return solve_bar(req, mesh)
    if req.analysis_type == "truss":
        return solve_truss(req, mesh)
    if req.analysis_type == "beam":
        return solve_beam(req, mesh)
    if req.analysis_type == "plane_stress":
        return solve_plane_stress(req, mesh)
    raise ValueError(f"Unsupported analysis_type: {req.analysis_type}")


def run_benchmark_bar() -> BenchmarkResult:
    """Benchmark 1: Fixed-free 1D axial bar under uniform distributed axial load."""
    L = 2.0
    E = 200e9
    A = 1e-3
    qx = 100e3
    n_el = 4

    mesh_req = MeshRequest(
        analysis_type="bar",
        keypoints=[Keypoint(id=1, x=0.0, y=0.0), Keypoint(id=2, x=L, y=0.0)],
        members=[MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=n_el)],
    )
    mesh = generate_mesh_1d(mesh_req)

    solve_req = SolveRequest(
        analysis_type="bar",
        materials=MaterialProperties(E=E, A=A),
        mesh=mesh,
        mesh_request=mesh_req,
        supports=[DisplacementBC(keypoint_id=1, ux=0.0)],
        distributed_loads=[DistributedLoad1D(member_id=1, qx=qx)],
    )
    res = solve_bar(solve_req, mesh)

    tip_node = mesh.keypoint_to_node[2]
    fea_u_tip = res.displacements[tip_node].ux
    exact_u_tip = (qx * L * L) / (2.0 * E * A)

    # Constant-strain 2-node bar element 0 recovers exact axial stress at its midpoint x = L_e / 2
    L_e = L / n_el
    fea_sigma_root_mid = res.element_results_1d[0].axial_stress or 0.0
    exact_sigma_root_mid = (qx * (L - 0.5 * L_e)) / A
    exact_sigma_max_wall = (qx * L) / A

    root_rx = res.reactions[0].rx or 0.0
    exact_rx = -qx * L

    metrics = [
        BenchmarkMetric(
            name="Tip Axial Displacement u_max",
            unit="m",
            fea_value=fea_u_tip,
            analytical_value=exact_u_tip,
            percent_error=_percent_error(fea_u_tip, exact_u_tip),
        ),
        BenchmarkMetric(
            name="Root Element Midpoint Stress sigma_x",
            unit="Pa",
            fea_value=fea_sigma_root_mid,
            analytical_value=exact_sigma_root_mid,
            percent_error=_percent_error(fea_sigma_root_mid, exact_sigma_root_mid),
        ),
        BenchmarkMetric(
            name="Support Reaction R_x",
            unit="N",
            fea_value=root_rx,
            analytical_value=exact_rx,
            percent_error=_percent_error(root_rx, exact_rx),
        ),
    ]

    return BenchmarkResult(
        id="bar_distributed",
        title="Axial Bar — Uniform Distributed Load",
        analysis_type="bar",
        description=(
            "Fixed-free bar (L=2 m, E=200 GPa, A=1e-3 m^2) under uniform axial load "
            "qx=100 kN/m meshed into 4 elements."
        ),
        notes=(
            f"Exact peak wall stress sigma_max = qx*L/A = {exact_sigma_max_wall/1e6:.2f} MPa; "
            f"2-node linear bar element 0 evaluates exact stress at midpoint x=0.25 m "
            f"({exact_sigma_root_mid/1e6:.2f} MPa)."
        ),
        metrics=metrics,
        model_input=solve_req,
        mesh_request=mesh_req,
        solve_response=res,
    )


def run_benchmark_truss() -> BenchmarkResult:
    """Benchmark 2: Planar 3-bar truss (Logan Ex. 3.5 in SI units)."""
    E = 200e9
    A = 1e-3
    Fy = -50e3

    mesh_req = MeshRequest(
        analysis_type="truss",
        keypoints=[
            Keypoint(id=1, x=0.0, y=0.0),
            Keypoint(id=2, x=0.0, y=3.0),
            Keypoint(id=3, x=3.0, y=3.0),
            Keypoint(id=4, x=3.0, y=0.0),
        ],
        members=[
            MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=1),
            MemberInput(id=2, start_kp=1, end_kp=3, n_subdivisions=1),
            MemberInput(id=3, start_kp=1, end_kp=4, n_subdivisions=1),
        ],
    )
    mesh = generate_mesh_1d(mesh_req)

    solve_req = SolveRequest(
        analysis_type="truss",
        materials=MaterialProperties(E=E, A=A),
        mesh=mesh,
        mesh_request=mesh_req,
        supports=[
            DisplacementBC(keypoint_id=2, ux=0.0, uy=0.0),
            DisplacementBC(keypoint_id=3, ux=0.0, uy=0.0),
            DisplacementBC(keypoint_id=4, ux=0.0, uy=0.0),
        ],
        point_loads=[PointLoad(keypoint_id=1, fx=0.0, fy=Fy)],
    )
    res = solve_truss(solve_req, mesh)

    n1 = mesh.keypoint_to_node[1]
    fea_ux1 = res.displacements[n1].ux
    fea_uy1 = res.displacements[n1].uy

    sqrt2 = math.sqrt(2.0)
    exact_ux1 = -(3.0 * Fy * (sqrt2 - 1.0)) / (2.0 * A * E)
    exact_uy1 = (3.0 * Fy * (3.0 - sqrt2)) / (2.0 * A * E)

    fea_s1 = res.element_results_1d[0].axial_stress or 0.0
    fea_s2 = res.element_results_1d[1].axial_stress or 0.0
    fea_s3 = res.element_results_1d[2].axial_stress or 0.0

    exact_s1 = -(Fy * (3.0 - sqrt2)) / (2.0 * A)
    exact_s2 = -(Fy * (2.0 - sqrt2)) / (2.0 * A)
    exact_s3 = (Fy * (sqrt2 - 1.0)) / (2.0 * A)

    metrics = [
        BenchmarkMetric(
            name="Node 1 Displacement u_1x",
            unit="m",
            fea_value=fea_ux1,
            analytical_value=exact_ux1,
            percent_error=_percent_error(fea_ux1, exact_ux1),
        ),
        BenchmarkMetric(
            name="Node 1 Displacement u_1y",
            unit="m",
            fea_value=fea_uy1,
            analytical_value=exact_uy1,
            percent_error=_percent_error(fea_uy1, exact_uy1),
        ),
        BenchmarkMetric(
            name="Bar 1 Axial Stress (Vertical)",
            unit="Pa",
            fea_value=fea_s1,
            analytical_value=exact_s1,
            percent_error=_percent_error(fea_s1, exact_s1),
        ),
        BenchmarkMetric(
            name="Bar 2 Axial Stress (Diagonal)",
            unit="Pa",
            fea_value=fea_s2,
            analytical_value=exact_s2,
            percent_error=_percent_error(fea_s2, exact_s2),
        ),
        BenchmarkMetric(
            name="Bar 3 Axial Stress (Horizontal)",
            unit="Pa",
            fea_value=fea_s3,
            analytical_value=exact_s3,
            percent_error=_percent_error(fea_s3, exact_s3),
        ),
    ]

    return BenchmarkResult(
        id="truss_logan_3_5",
        title="Planar Truss — 3-Bar Truss (Logan Ex. 3.5 SI)",
        analysis_type="truss",
        description=(
            "3-bar planar truss with node 1 at (0,0) loaded by Fy=-50 kN, pinned at (0,3), "
            "(3,3), (3,0), E=200 GPa, A=1e-3 m^2."
        ),
        metrics=metrics,
        model_input=solve_req,
        mesh_request=mesh_req,
        solve_response=res,
    )


def run_benchmark_beam() -> BenchmarkResult:
    """Benchmark 3: Cantilever Euler-Bernoulli beam under UDL (Logan Sec. 4.5 in SI)."""
    L = 4.0
    E = 200e9
    I = 2e-4
    c = 0.15
    wy = -10e3

    mesh_req = MeshRequest(
        analysis_type="beam",
        keypoints=[Keypoint(id=1, x=0.0, y=0.0), Keypoint(id=2, x=L, y=0.0)],
        members=[MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=4)],
    )
    mesh = generate_mesh_1d(mesh_req)

    solve_req = SolveRequest(
        analysis_type="beam",
        materials=MaterialProperties(E=E, I=I, c=c),
        mesh=mesh,
        mesh_request=mesh_req,
        supports=[DisplacementBC(keypoint_id=1, uy=0.0, theta_z=0.0)],
        distributed_loads=[DistributedLoad1D(member_id=1, wy=wy)],
    )
    res = solve_beam(solve_req, mesh)

    tip_node = mesh.keypoint_to_node[2]
    fea_v_tip = res.displacements[tip_node].uy
    fea_phi_tip = res.displacements[tip_node].theta_z
    fea_m_root = res.beam_diagram[0].moment
    fea_sigma_max = max(er.max_bending_stress or 0.0 for er in res.element_results_1d)

    exact_v_tip = (wy * (L**4)) / (8.0 * E * I)
    exact_phi_tip = (wy * (L**3)) / (6.0 * E * I)
    exact_m_root = (wy * (L**2)) / 2.0
    exact_sigma_max = abs(exact_m_root) * c / I

    metrics = [
        BenchmarkMetric(
            name="Tip Deflection v_tip",
            unit="m",
            fea_value=fea_v_tip,
            analytical_value=exact_v_tip,
            percent_error=_percent_error(fea_v_tip, exact_v_tip),
        ),
        BenchmarkMetric(
            name="Tip Rotation phi_tip",
            unit="rad",
            fea_value=fea_phi_tip,
            analytical_value=exact_phi_tip,
            percent_error=_percent_error(fea_phi_tip, exact_phi_tip),
        ),
        BenchmarkMetric(
            name="Root Bending Moment M_root",
            unit="N*m",
            fea_value=fea_m_root,
            analytical_value=exact_m_root,
            percent_error=_percent_error(fea_m_root, exact_m_root),
        ),
        BenchmarkMetric(
            name="Max Bending Stress sigma_max",
            unit="Pa",
            fea_value=fea_sigma_max,
            analytical_value=exact_sigma_max,
            percent_error=_percent_error(fea_sigma_max, exact_sigma_max),
        ),
    ]

    return BenchmarkResult(
        id="beam_cantilever_udl",
        title="Beam — Cantilever under Uniform Load (Logan Sec. 4.5 SI)",
        analysis_type="beam",
        description=(
            "Cantilever beam (L=4 m, E=200 GPa, I=2e-4 m^4, c=0.15 m) under wy=-10 kN/m "
            "meshed into 4 elements."
        ),
        metrics=metrics,
        model_input=solve_req,
        mesh_request=mesh_req,
        solve_response=res,
    )


def run_benchmark_patch_test(element_size: float = 0.35) -> BenchmarkResult:
    """Benchmark 4: 2D Plane Stress Uniaxial Tension Patch Test."""
    L = 2.0
    H = 1.0
    t = 0.01
    E = 200e9
    nu = 0.3
    sigma_0 = 100e6

    mesh_req = MeshRequest(
        analysis_type="plane_stress",
        vertices=[
            PolygonVertex(id=0, x=0.0, y=0.0),
            PolygonVertex(id=1, x=L, y=0.0),
            PolygonVertex(id=2, x=L, y=H),
            PolygonVertex(id=3, x=0.0, y=H),
        ],
        element_size=element_size,
    )
    mesh = generate_mesh_2d(mesh_req)

    solve_req = SolveRequest(
        analysis_type="plane_stress",
        materials=MaterialProperties(E=E, nu=nu, t=t),
        mesh=mesh,
        mesh_request=mesh_req,
        supports=[
            DisplacementBC(edge_index=3, ux=0.0),
            DisplacementBC(vertex_id=0, ux=0.0, uy=0.0),
        ],
        edge_tractions=[EdgeTraction(edge_index=1, tx=sigma_0, ty=0.0)],
    )
    res = solve_plane_stress(solve_req, mesh)

    fea_u_max = max(d.ux for d in res.displacements)
    top_left_node = mesh.vertex_to_node[3]
    fea_v_top = res.displacements[top_left_node].uy

    n_el = len(res.element_results_2d)
    fea_sx_mean = sum(e.sigma_x for e in res.element_results_2d) / n_el
    fea_svm_mean = sum(e.von_mises for e in res.element_results_2d) / n_el

    exact_u_max = (sigma_0 * L) / E
    exact_v_top = -(nu * sigma_0 * H) / E

    metrics = [
        BenchmarkMetric(
            name="Max Horizontal Displacement u_max",
            unit="m",
            fea_value=fea_u_max,
            analytical_value=exact_u_max,
            percent_error=_percent_error(fea_u_max, exact_u_max),
        ),
        BenchmarkMetric(
            name="Top Edge Contraction v_top",
            unit="m",
            fea_value=fea_v_top,
            analytical_value=exact_v_top,
            percent_error=_percent_error(fea_v_top, exact_v_top),
        ),
        BenchmarkMetric(
            name="Mean Axial Stress sigma_x",
            unit="Pa",
            fea_value=fea_sx_mean,
            analytical_value=sigma_0,
            percent_error=_percent_error(fea_sx_mean, sigma_0),
        ),
        BenchmarkMetric(
            name="Mean Von Mises Stress sigma_vm",
            unit="Pa",
            fea_value=fea_svm_mean,
            analytical_value=sigma_0,
            percent_error=_percent_error(fea_svm_mean, sigma_0),
        ),
    ]

    return BenchmarkResult(
        id="plane_stress_patch_test",
        title="2D Plane Stress — Uniaxial Tension Patch Test",
        analysis_type="plane_stress",
        description=(
            "2m x 1m plate (t=0.01 m, E=200 GPa, nu=0.3), left edge ux=0, bottom-left uy=0, "
            "right edge uniform traction tx=100 MPa."
        ),
        notes=f"Generated {len(mesh.nodes)} nodes and {len(mesh.elements)} CST elements.",
        metrics=metrics,
        model_input=solve_req,
        mesh_request=mesh_req,
        solve_response=res,
    )


def run_benchmark_plane_stress_cantilever(element_size: float = 0.1) -> BenchmarkResult:
    """Benchmark 5: 2D Plane Stress Cantilever Beam under End Shear."""
    L = 4.0
    H = 0.5
    t = 0.05
    E = 200e9
    nu = 0.3
    P = 10e3
    ty = -P / (H * t)

    mesh_req = MeshRequest(
        analysis_type="plane_stress",
        vertices=[
            PolygonVertex(id=0, x=0.0, y=0.0),
            PolygonVertex(id=1, x=L, y=0.0),
            PolygonVertex(id=2, x=L, y=H),
            PolygonVertex(id=3, x=0.0, y=H),
        ],
        element_size=element_size,
    )
    mesh = generate_mesh_2d(mesh_req)

    solve_req = SolveRequest(
        analysis_type="plane_stress",
        materials=MaterialProperties(E=E, nu=nu, t=t),
        mesh=mesh,
        mesh_request=mesh_req,
        supports=[DisplacementBC(edge_index=3, ux=0.0, uy=0.0)],
        edge_tractions=[EdgeTraction(edge_index=1, tx=0.0, ty=ty)],
    )
    res = solve_plane_stress(solve_req, mesh)

    right_nodes: set[int] = set()
    for na, nb in mesh.edge_to_segments[1]:
        right_nodes.add(na)
        right_nodes.add(nb)
    fea_v_tip = sum(res.displacements[nid].uy for nid in right_nodes) / len(right_nodes)

    fea_sigma_max = max(abs(el.sigma_x) for el in res.element_results_2d)

    I = t * (H**3) / 12.0
    A = t * H
    G = E / (2.0 * (1.0 + nu))
    k_s = 5.0 / 6.0
    exact_v_tip = -((P * (L**3)) / (3.0 * E * I) + (P * L) / (k_s * A * G))
    exact_sigma_max = (P * L * (H / 2.0)) / I

    metrics = [
        BenchmarkMetric(
            name="Mean Tip Vertical Deflection delta_tip",
            unit="m",
            fea_value=fea_v_tip,
            analytical_value=exact_v_tip,
            percent_error=_percent_error(fea_v_tip, exact_v_tip),
        ),
        BenchmarkMetric(
            name="Max Root Bending Stress |sigma_x|",
            unit="Pa",
            fea_value=fea_sigma_max,
            analytical_value=exact_sigma_max,
            percent_error=_percent_error(fea_sigma_max, exact_sigma_max),
        ),
    ]

    return BenchmarkResult(
        id="plane_stress_cantilever",
        title="2D Plane Stress — Cantilever Beam under End Shear",
        analysis_type="plane_stress",
        description=(
            f"4m x 0.5m plate (t=0.05 m, E=200 GPa, nu=0.3), left edge fixed, right edge "
            f"shear traction for P=10 kN (h={element_size} m)."
        ),
        notes=(
            f"CST mesh: {len(mesh.nodes)} nodes, {len(mesh.elements)} triangles. "
            "Constant-strain triangles exhibit known shear-locking stiffness that converges with mesh refinement."
        ),
        metrics=metrics,
        model_input=solve_req,
        mesh_request=mesh_req,
        solve_response=res,
    )


def run_all_benchmarks() -> list[BenchmarkResult]:
    """Run and return all 5 analytical verification benchmarks."""
    return [
        run_benchmark_bar(),
        run_benchmark_truss(),
        run_benchmark_beam(),
        run_benchmark_patch_test(),
        run_benchmark_plane_stress_cantilever(),
    ]
