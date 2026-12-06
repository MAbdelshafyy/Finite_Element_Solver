"""Comprehensive pytest verification suite for Mini-ANSYS Phase 1."""

import math
from fastapi import HTTPException
import pytest

from backend.benchmarks import (
    run_all_benchmarks,
    run_benchmark_bar,
    run_benchmark_beam,
    run_benchmark_patch_test,
    run_benchmark_plane_stress_cantilever,
    run_benchmark_truss,
)
from backend.main import (
    create_mesh,
    get_benchmark_by_id,
    get_benchmarks,
    health_check,
    solve_model,
)
from backend.mesher.mesh_1d import generate_mesh_1d
from backend.schemas import (
    DisplacementBC,
    DistributedLoad1D,
    Keypoint,
    MaterialProperties,
    MemberInput,
    MeshRequest,
    NamedMaterial,
    PointLoad,
    PolygonVertex,
    SolveRequest,
)
from backend.solver.assembly import UnstableStructureError
from backend.solver.bar import solve_bar
from backend.solver.beam import solve_beam
from backend.solver.truss import solve_truss


def test_benchmark_1_bar_accuracy() -> None:
    bm = run_benchmark_bar()
    for metric in bm.metrics:
        assert metric.percent_error < 0.01, f"{metric.name} error too high: {metric.percent_error}%"


def test_benchmark_2_truss_accuracy() -> None:
    bm = run_benchmark_truss()
    assert len(bm.metrics) == 5
    for metric in bm.metrics:
        assert metric.percent_error < 0.01, f"{metric.name} error too high: {metric.percent_error}%"


def test_benchmark_3_beam_accuracy() -> None:
    bm = run_benchmark_beam()
    assert len(bm.metrics) == 4
    for metric in bm.metrics:
        assert metric.percent_error < 0.01, f"{metric.name} error too high: {metric.percent_error}%"
    diagram = bm.solve_response.beam_diagram
    assert len(diagram) == 4 * 21
    assert math.isclose(diagram[0].v_deflection, 0.0, abs_tol=1e-12)
    assert math.isclose(diagram[-1].v_deflection, bm.metrics[0].analytical_value, rel_tol=1e-6)


def test_benchmark_4_patch_test_mesh_independent() -> None:
    for h in (0.5, 0.25):
        bm = run_benchmark_patch_test(element_size=h)
        for metric in bm.metrics:
            assert metric.percent_error < 0.01, (
                f"Patch test (h={h}) {metric.name} error = {metric.percent_error}%"
            )
        for el in bm.solve_response.element_results_2d:
            assert math.isclose(el.sigma_x, 100e6, rel_tol=1e-5)
            assert math.isclose(el.von_mises, 100e6, rel_tol=1e-5)
            assert abs(el.sigma_y) < 1e-3
            assert abs(el.tau_xy) < 1e-3


def test_benchmark_5_plane_stress_cantilever_and_convergence() -> None:
    bm_coarse = run_benchmark_plane_stress_cantilever(element_size=0.25)
    bm_med = run_benchmark_plane_stress_cantilever(element_size=0.15)
    bm_fine = run_benchmark_plane_stress_cantilever(element_size=0.08)

    err_coarse = bm_coarse.metrics[0].percent_error
    err_med = bm_med.metrics[0].percent_error
    err_fine = bm_fine.metrics[0].percent_error

    assert bm_fine.metrics[0].fea_value < 0.0
    assert err_fine < err_med < err_coarse, (
        f"Expected monotonic CST convergence: coarse={err_coarse:.2f}%, med={err_med:.2f}%, fine={err_fine:.2f}%"
    )
    bm_default = run_benchmark_plane_stress_cantilever(element_size=0.10)
    assert bm_default.metrics[0].percent_error < 25.0


def test_bar_linearly_varying_load_and_equilibrium() -> None:
    """Linear axial load q(x) = q0 * (1 - x/L) on a fixed-free bar."""
    L = 3.0
    E = 200e9
    A = 2e-3
    q0 = 60e3

    mesh_req = MeshRequest(
        analysis_type="bar",
        keypoints=[Keypoint(id=1, x=0.0), Keypoint(id=2, x=L)],
        members=[MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=6)],
    )
    mesh = generate_mesh_1d(mesh_req)

    solve_req = SolveRequest(
        analysis_type="bar",
        materials=MaterialProperties(E=E, A=A),
        mesh=mesh,
        mesh_request=mesh_req,
        supports=[DisplacementBC(keypoint_id=1, ux=0.0)],
        distributed_loads=[DistributedLoad1D(member_id=1, qx=q0, qx_end=0.0)],
    )
    res = solve_bar(solve_req, mesh)

    exact_u_tip = (q0 * L * L) / (6.0 * E * A)
    tip_nid = mesh.keypoint_to_node[2]
    assert math.isclose(res.displacements[tip_nid].ux, exact_u_tip, rel_tol=1e-6)

    rx = res.reactions[0].rx or 0.0
    assert math.isclose(rx, -0.5 * q0 * L, rel_tol=1e-9)


def test_non_homogeneous_prescribed_displacements() -> None:
    """Verify non-zero prescribed displacement dc != 0 on bar and beam."""
    L = 2.0
    E = 200e9
    A = 1e-3
    delta = 0.002
    mesh_bar = generate_mesh_1d(
        MeshRequest(
            analysis_type="bar",
            keypoints=[Keypoint(id=1, x=0.0), Keypoint(id=2, x=L)],
            members=[MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=4)],
        )
    )
    res_bar = solve_bar(
        SolveRequest(
            analysis_type="bar",
            materials=MaterialProperties(E=E, A=A),
            mesh=mesh_bar,
            supports=[
                DisplacementBC(keypoint_id=1, ux=0.0),
                DisplacementBC(keypoint_id=2, ux=delta),
            ],
        ),
        mesh_bar,
    )
    expected_force = (E * A / L) * delta
    assert math.isclose(res_bar.reactions[0].rx or 0.0, -expected_force, rel_tol=1e-9)
    assert math.isclose(res_bar.reactions[1].rx or 0.0, expected_force, rel_tol=1e-9)

    I = 1e-4
    mesh_beam = generate_mesh_1d(
        MeshRequest(
            analysis_type="beam",
            keypoints=[Keypoint(id=1, x=0.0), Keypoint(id=2, x=L)],
            members=[MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=4)],
        )
    )
    res_beam = solve_beam(
        SolveRequest(
            analysis_type="beam",
            materials=MaterialProperties(E=E, I=I, c=0.1),
            mesh=mesh_beam,
            supports=[
                DisplacementBC(keypoint_id=1, uy=0.0, theta_z=0.0),
                DisplacementBC(keypoint_id=2, uy=-0.01),
            ],
        ),
        mesh_beam,
    )
    expected_ry_tip = (3.0 * E * I * (-0.01)) / (L**3)
    assert math.isclose(res_beam.reactions[1].ry or 0.0, expected_ry_tip, rel_tol=1e-6)


def test_unstable_structures_raise_and_return_http_400() -> None:
    """Under-constrained models must fail cleanly with UnstableStructureError / HTTP 400."""
    bar_mesh = generate_mesh_1d(
        MeshRequest(
            analysis_type="bar",
            keypoints=[Keypoint(id=1, x=0.0), Keypoint(id=2, x=1.0)],
            members=[MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=2)],
        )
    )
    with pytest.raises(UnstableStructureError):
        solve_bar(
            SolveRequest(
                analysis_type="bar",
                materials=MaterialProperties(E=200e9, A=1e-3),
                mesh=bar_mesh,
                supports=[],
                point_loads=[PointLoad(keypoint_id=2, fx=1000.0)],
            ),
            bar_mesh,
        )

    truss_mesh = generate_mesh_1d(
        MeshRequest(
            analysis_type="truss",
            keypoints=[
                Keypoint(id=1, x=0.0, y=0.0),
                Keypoint(id=2, x=2.0, y=0.0),
            ],
            members=[MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=1)],
        )
    )
    with pytest.raises(UnstableStructureError):
        solve_truss(
            SolveRequest(
                analysis_type="truss",
                materials=MaterialProperties(E=200e9, A=1e-3),
                mesh=truss_mesh,
                supports=[DisplacementBC(keypoint_id=1, ux=0.0, uy=0.0)],
                point_loads=[PointLoad(keypoint_id=2, fy=-1000.0)],
            ),
            truss_mesh,
        )

    unstable_beam_req = SolveRequest.model_validate(
        {
            "analysis_type": "beam",
            "materials": {"E": 200e9, "I": 1e-4, "c": 0.1},
            "mesh_request": {
                "analysis_type": "beam",
                "keypoints": [{"id": 1, "x": 0.0}, {"id": 2, "x": 2.0}],
                "members": [{"id": 1, "start_kp": 1, "end_kp": 2, "n_subdivisions": 2}],
            },
            "supports": [{"keypoint_id": 1, "uy": 0.0}],
            "point_loads": [{"keypoint_id": 2, "fy": -1000.0}],
        }
    )
    with pytest.raises(HTTPException) as exc_info:
        solve_model(unstable_beam_req)
    assert exc_info.value.status_code == 400
    assert (
        "unstable" in exc_info.value.detail.lower()
        or "singular" in exc_info.value.detail.lower()
    )


def test_fastapi_endpoints_integration() -> None:
    """Verify /api/health, /api/mesh, /api/solve, and /api/benchmarks handlers end-to-end."""
    assert health_check() == {"status": "ok"}

    mesh_req = MeshRequest(
        analysis_type="plane_stress",
        vertices=[
            PolygonVertex(id=0, x=0.0, y=0.0),
            PolygonVertex(id=1, x=2.0, y=0.0),
            PolygonVertex(id=2, x=2.0, y=1.0),
            PolygonVertex(id=3, x=0.0, y=1.0),
        ],
        element_size=0.4,
    )
    mesh_data = create_mesh(mesh_req)
    mesh_data_2 = create_mesh(mesh_req)
    assert len(mesh_data.elements) > 0
    assert len(mesh_data.elements) == len(mesh_data_2.elements)
    assert len(mesh_data.edge_to_segments) == 4

    solve_req = SolveRequest.model_validate(
        {
            "analysis_type": "plane_stress",
            "materials": {"E": 200e9, "nu": 0.3, "t": 0.01},
            "mesh": mesh_data,
            "supports": [
                {"edge_index": 3, "ux": 0.0},
                {"vertex_id": 0, "ux": 0.0, "uy": 0.0},
            ],
            "edge_tractions": [{"edge_index": 1, "tx": 100e6, "ty": 0.0}],
        }
    )
    sol = solve_model(solve_req)
    assert len(sol.nodal_stresses_2d) == len(mesh_data.nodes)
    assert math.isclose(sol.element_results_2d[0].von_mises, 100e6, rel_tol=1e-5)

    bms = get_benchmarks()
    assert len(bms) == 5
    assert [b.id for b in bms] == [b.id for b in run_all_benchmarks()]
    truss_bm = get_benchmark_by_id("truss_logan_3_5")
    assert truss_bm.id == "truss_logan_3_5"


def test_mesh_1d_by_element_length() -> None:
    """Verify 1D meshing by default_element_length and per-member element_length override."""
    req = MeshRequest(
        analysis_type="beam",
        keypoints=[
            Keypoint(id=1, x=0.0),
            Keypoint(id=2, x=2.0),
            Keypoint(id=3, x=5.0),
        ],
        members=[
            MemberInput(id=1, start_kp=1, end_kp=2),
            MemberInput(id=2, start_kp=2, end_kp=3, element_length=1.0),
        ],
        default_element_length=0.5,
    )
    mesh = generate_mesh_1d(req)
    # Member 1 (2.0 m / 0.5 m) -> 4 elements; Member 2 (3.0 m / 1.0 m) -> 3 elements
    assert len(mesh.member_to_elements[1]) == 4
    assert len(mesh.member_to_elements[2]) == 3
    assert len(mesh.elements) == 7
    assert len(mesh.nodes) == 8


def test_multi_material_stepped_bar() -> None:
    """Verify solving a 2-material stepped bar via materials_library + member material_id."""
    E_steel, A_steel, L1 = 200e9, 2e-3, 1.5
    E_alu, A_alu, L2 = 70e9, 1e-3, 1.0
    P = 140e3

    mesh_req = MeshRequest(
        analysis_type="bar",
        keypoints=[
            Keypoint(id=1, x=0.0),
            Keypoint(id=2, x=L1),
            Keypoint(id=3, x=L1 + L2),
        ],
        members=[
            MemberInput(id=1, start_kp=1, end_kp=2, n_subdivisions=3, material_id=1),
            MemberInput(id=2, start_kp=2, end_kp=3, n_subdivisions=2, material_id=2),
        ],
    )
    mesh = generate_mesh_1d(mesh_req)

    solve_req = SolveRequest(
        analysis_type="bar",
        materials=MaterialProperties(E=E_steel, A=A_steel),
        materials_library=[
            NamedMaterial(id=1, name="Steel", E=E_steel, A=A_steel),
            NamedMaterial(id=2, name="Aluminum", E=E_alu, A=A_alu),
        ],
        mesh=mesh,
        mesh_request=mesh_req,
        supports=[DisplacementBC(keypoint_id=1, ux=0.0)],
        point_loads=[PointLoad(keypoint_id=3, fx=P)],
    )
    res = solve_bar(solve_req, mesh)

    exact_u_mid = P * L1 / (E_steel * A_steel)
    exact_u_tip = exact_u_mid + P * L2 / (E_alu * A_alu)

    assert math.isclose(res.displacements[mesh.keypoint_to_node[2]].ux, exact_u_mid, rel_tol=1e-9)
    assert math.isclose(res.displacements[mesh.keypoint_to_node[3]].ux, exact_u_tip, rel_tol=1e-9)
    assert math.isclose(res.element_results_1d[0].axial_stress or 0.0, P / A_steel, rel_tol=1e-9)
    assert math.isclose(res.element_results_1d[-1].axial_stress or 0.0, P / A_alu, rel_tol=1e-9)


