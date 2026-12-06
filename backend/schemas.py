"""Pydantic v2 data models for Mini-ANSYS 1D/2D FEA (strict SI units)."""

from typing import Literal, Optional
from pydantic import BaseModel, Field, model_validator

AnalysisType = Literal["bar", "truss", "beam", "plane_stress"]


class Keypoint(BaseModel):
    """User-defined 1D/2D geometry keypoint (coordinates in meters)."""

    id: int = Field(..., description="Unique user-defined keypoint ID")
    x: float = Field(..., description="X coordinate (m)")
    y: float = Field(0.0, description="Y coordinate (m)")


class MemberInput(BaseModel):
    """1D structural member connecting two keypoints."""

    id: int = Field(..., description="Unique user-defined member ID")
    start_kp: int = Field(..., description="Start keypoint ID")
    end_kp: int = Field(..., description="End keypoint ID")
    n_subdivisions: Optional[int] = Field(
        None, ge=1, description="Number of equal finite elements along member"
    )
    element_length: Optional[float] = Field(
        None, gt=0, description="Target element length along member (m)"
    )
    E: Optional[float] = Field(None, gt=0, description="Optional Young's modulus override (Pa)")
    A: Optional[float] = Field(None, gt=0, description="Optional cross-section area override (m^2)")
    I: Optional[float] = Field(None, gt=0, description="Optional moment of inertia override (m^4)")
    c: Optional[float] = Field(None, gt=0, description="Optional extreme-fiber half-depth override (m)")
    material_id: Optional[int] = Field(None, description="Optional material ID from materials_library")


class PolygonVertex(BaseModel):
    """Ordered boundary vertex for a closed 2D plane-stress region (coordinates in meters)."""

    id: int = Field(..., description="Unique vertex ID")
    x: float = Field(..., description="X coordinate (m)")
    y: float = Field(..., description="Y coordinate (m)")


class MeshRequest(BaseModel):
    """Request payload for 1D or 2D mesh generation."""

    analysis_type: AnalysisType
    keypoints: list[Keypoint] = Field(default_factory=list)
    members: list[MemberInput] = Field(default_factory=list)
    default_subdivisions: Optional[int] = Field(None, ge=1)
    default_element_length: Optional[float] = Field(
        None, gt=0, description="Default target 1D element length (m)"
    )
    vertices: list[PolygonVertex] = Field(default_factory=list)
    element_size: float = Field(0.2, gt=0, description="Target 2D mesh element size h (m)")


class MeshNode(BaseModel):
    """Discretized finite element node (0-based sequential ID)."""

    id: int
    x: float
    y: float


class MeshElement(BaseModel):
    """Discretized finite element (0-based ID; 2 nodes for 1D, 3 CCW nodes for 2D CST)."""

    id: int
    node_ids: list[int]
    member_id: Optional[int] = None


class MeshData(BaseModel):
    """Complete finite element mesh with geometry-to-mesh traceability maps."""

    analysis_type: AnalysisType
    nodes: list[MeshNode]
    elements: list[MeshElement]
    keypoint_to_node: dict[int, int] = Field(default_factory=dict)
    member_to_elements: dict[int, list[int]] = Field(default_factory=dict)
    vertex_to_node: dict[int, int] = Field(default_factory=dict)
    edge_to_segments: dict[int, list[tuple[int, int]]] = Field(default_factory=dict)


class MaterialProperties(BaseModel):
    """Material and section properties in strict SI units."""

    E: float = Field(..., gt=0, description="Young's modulus (Pa)")
    A: Optional[float] = Field(None, gt=0, description="Cross-sectional area (m^2) for bar/truss")
    I: Optional[float] = Field(None, gt=0, description="Second moment of area (m^4) for beam")
    c: Optional[float] = Field(None, gt=0, description="Extreme-fiber half-depth (m) for beam")
    nu: Optional[float] = Field(
        None, ge=0.0, lt=0.5, description="Poisson's ratio for 2D plane stress"
    )
    t: Optional[float] = Field(None, gt=0, description="Thickness (m) for 2D plane stress")


class NamedMaterial(MaterialProperties):
    """Named material entry for multi-material models."""

    id: int = Field(..., description="Unique material ID")
    name: str = Field("Material", description="Material display name")


class DisplacementBC(BaseModel):
    """Displacement constraint supporting zero or non-zero prescribed values."""

    node_id: Optional[int] = None
    keypoint_id: Optional[int] = None
    vertex_id: Optional[int] = None
    edge_index: Optional[int] = None
    ux: Optional[float] = Field(None, description="Prescribed X displacement (m)")
    uy: Optional[float] = Field(None, description="Prescribed Y/transverse displacement (m)")
    theta_z: Optional[float] = Field(None, description="Prescribed rotation phi_z (rad)")

    @model_validator(mode="after")
    def _validate_target(self) -> "DisplacementBC":
        targets = [self.node_id, self.keypoint_id, self.vertex_id, self.edge_index]
        if sum(t is not None for t in targets) != 1:
            raise ValueError(
                "DisplacementBC must specify exactly one of node_id, keypoint_id, vertex_id, or edge_index."
            )
        return self


class PointLoad(BaseModel):
    """Concentrated nodal force/moment in SI units (N, N·m)."""

    node_id: Optional[int] = None
    keypoint_id: Optional[int] = None
    vertex_id: Optional[int] = None
    fx: float = 0.0
    fy: float = 0.0
    mz: float = 0.0

    @model_validator(mode="after")
    def _validate_target(self) -> "PointLoad":
        targets = [self.node_id, self.keypoint_id, self.vertex_id]
        if sum(t is not None for t in targets) != 1:
            raise ValueError(
                "PointLoad must specify exactly one of node_id, keypoint_id, or vertex_id."
            )
        return self


class DistributedLoad1D(BaseModel):
    """Distributed load on a 1D member or element (N/m)."""

    member_id: Optional[int] = None
    element_id: Optional[int] = None
    qx: Optional[float] = Field(None, description="Axial distributed load at start (N/m)")
    qx_end: Optional[float] = Field(None, description="Axial distributed load at end (N/m)")
    wy: Optional[float] = Field(None, description="Uniform transverse beam load in +y (N/m)")

    @model_validator(mode="after")
    def _validate_target(self) -> "DistributedLoad1D":
        if (self.member_id is None) == (self.element_id is None):
            raise ValueError(
                "DistributedLoad1D must specify exactly one of member_id or element_id."
            )
        return self


class EdgeTraction(BaseModel):
    """Uniform traction load (tx, ty) in Pa (N/m^2) on a 2D polygon boundary edge."""

    edge_index: int = Field(..., ge=0)
    tx: float = Field(0.0, description="X traction (Pa)")
    ty: float = Field(0.0, description="Y traction (Pa)")


class SolveRequest(BaseModel):
    """Solve request accepting either an existing MeshData or a MeshRequest."""

    analysis_type: AnalysisType
    materials: MaterialProperties
    materials_library: list[NamedMaterial] = Field(default_factory=list)
    mesh: Optional[MeshData] = None
    mesh_request: Optional[MeshRequest] = None
    members: list[MemberInput] = Field(default_factory=list)
    supports: list[DisplacementBC] = Field(default_factory=list)
    point_loads: list[PointLoad] = Field(default_factory=list)
    distributed_loads: list[DistributedLoad1D] = Field(default_factory=list)
    edge_tractions: list[EdgeTraction] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_mesh_source(self) -> "SolveRequest":
        if self.mesh is None and self.mesh_request is None:
            raise ValueError("SolveRequest must provide either 'mesh' or 'mesh_request'.")
        return self


class NodalDisplacement(BaseModel):
    """Solved nodal DOFs in SI units."""

    node_id: int
    x: float
    y: float
    ux: float = 0.0
    uy: float = 0.0
    theta_z: float = 0.0
    magnitude: float = 0.0


class SupportReaction(BaseModel):
    """Reaction forces/moments at nodes with at least one constrained DOF."""

    node_id: int
    rx: Optional[float] = None
    ry: Optional[float] = None
    mz: Optional[float] = None


class ElementResult1D(BaseModel):
    """Element stress and internal forces for 1D bar, truss, and beam elements."""

    element_id: int
    member_id: Optional[int] = None
    axial_stress: Optional[float] = None
    axial_force: Optional[float] = None
    max_bending_stress: Optional[float] = None
    local_end_forces: Optional[list[float]] = None


class BeamDiagramPoint(BaseModel):
    """Sampled point along a 1D beam for smooth deformed curve, SFD, and BMD."""

    x: float
    v_deflection: float
    shear: float
    moment: float
    element_id: int


class ElementResult2D(BaseModel):
    """Exact elemental stress tensor, principal stresses, and Von Mises stress for CST."""

    element_id: int
    sigma_x: float
    sigma_y: float
    tau_xy: float
    sigma_1: float
    sigma_2: float
    von_mises: float


class NodalStress2D(BaseModel):
    """Area-averaged nodal stresses for optional smooth 2D inspection."""

    node_id: int
    sigma_x: float
    sigma_y: float
    tau_xy: float
    von_mises: float


class SolveResponse(BaseModel):
    """Complete finite element solution response."""

    analysis_type: AnalysisType
    mesh: MeshData
    displacements: list[NodalDisplacement]
    reactions: list[SupportReaction]
    element_results_1d: list[ElementResult1D] = Field(default_factory=list)
    beam_diagram: list[BeamDiagramPoint] = Field(default_factory=list)
    element_results_2d: list[ElementResult2D] = Field(default_factory=list)
    nodal_stresses_2d: list[NodalStress2D] = Field(default_factory=list)


class BenchmarkMetric(BaseModel):
    """Comparison of a single FEA quantity against its analytical solution."""

    name: str
    unit: str
    fea_value: float
    analytical_value: float
    percent_error: float


class BenchmarkResult(BaseModel):
    """Verification benchmark result and full model definition for UI loading."""

    id: str
    title: str
    analysis_type: AnalysisType
    description: str
    notes: Optional[str] = None
    metrics: list[BenchmarkMetric]
    model_input: SolveRequest
    mesh_request: MeshRequest
    solve_response: SolveResponse
