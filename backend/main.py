"""FastAPI application for Mini-ANSYS 1D/2D FEA."""

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from backend.benchmarks import run_all_benchmarks
from backend.mesher.mesh_1d import generate_mesh_1d
from backend.mesher.mesh_2d import generate_mesh_2d
from backend.schemas import (
    BenchmarkResult,
    MeshData,
    MeshRequest,
    SolveRequest,
    SolveResponse,
)
from backend.solver.assembly import UnstableStructureError
from backend.solver.bar import solve_bar
from backend.solver.beam import solve_beam
from backend.solver.plane_stress import solve_plane_stress
from backend.solver.truss import solve_truss

app = FastAPI(
    title="Mini-ANSYS 1D/2D FEA API",
    description="MDPS363 Finite Element Analysis Solver Backend (Strict SI Units)",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health_check() -> dict[str, str]:
    """Health check endpoint."""
    return {"status": "ok"}


@app.post("/api/mesh", response_model=MeshData)
def create_mesh(req: MeshRequest) -> MeshData:
    """Generate 1D subdivided mesh or 2D Gmsh CST triangular mesh."""
    try:
        if req.analysis_type == "plane_stress":
            return generate_mesh_2d(req)
        return generate_mesh_1d(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/solve", response_model=SolveResponse)
def solve_model(req: SolveRequest) -> SolveResponse:
    """Assemble and solve a 1D bar, 2D truss, 1D beam, or 2D plane stress CST model."""
    try:
        if req.mesh is not None:
            mesh = req.mesh
        elif req.mesh_request is not None:
            if req.mesh_request.analysis_type != req.analysis_type:
                raise ValueError(
                    f"analysis_type mismatch: SolveRequest='{req.analysis_type}', "
                    f"mesh_request='{req.mesh_request.analysis_type}'."
                )
            mesh = (
                generate_mesh_2d(req.mesh_request)
                if req.analysis_type == "plane_stress"
                else generate_mesh_1d(req.mesh_request)
            )
        else:
            raise ValueError("SolveRequest requires either 'mesh' or 'mesh_request'.")

        if mesh.analysis_type != req.analysis_type:
            raise ValueError(
                f"analysis_type mismatch: SolveRequest='{req.analysis_type}', "
                f"mesh='{mesh.analysis_type}'."
            )

        if req.analysis_type == "bar":
            return solve_bar(req, mesh)
        if req.analysis_type == "truss":
            return solve_truss(req, mesh)
        if req.analysis_type == "beam":
            return solve_beam(req, mesh)
        if req.analysis_type == "plane_stress":
            return solve_plane_stress(req, mesh)
        raise ValueError(f"Unsupported analysis_type '{req.analysis_type}'.")
    except UnstableStructureError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/benchmarks", response_model=list[BenchmarkResult])
def get_benchmarks() -> list[BenchmarkResult]:
    """Run all 5 analytical verification benchmarks and return FEA vs. analytical errors."""
    try:
        return run_all_benchmarks()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/benchmarks/{benchmark_id}", response_model=BenchmarkResult)
def get_benchmark_by_id(benchmark_id: str) -> BenchmarkResult:
    """Return a specific verification benchmark by ID."""
    for bm in run_all_benchmarks():
        if bm.id == benchmark_id:
            return bm
    raise HTTPException(status_code=404, detail=f"Unknown benchmark_id '{benchmark_id}'.")
