# Generated from edl.schema.json. Do not edit by hand.
from typing import List, Literal
from typing_extensions import TypedDict, NotRequired
class EdlBox(TypedDict):
    x: float
    y: float
    w: float
    h: float
class EdlFrameRate(TypedDict):
    numerator: int
    denominator: int
class EdlResolution(TypedDict):
    width: int
    height: int
class EdlTimebase(TypedDict):
    ticksPerSecond: Literal[35280000]
class EdlProject(TypedDict):
    id: str
    name: str
    revision: int
    frameRate: EdlFrameRate
    resolution: EdlResolution
    timebase: EdlTimebase
class EdlAsset(TypedDict):
    id: str
    type: Literal["video", "audio", "image", "subtitle"]
    uri: str
    name: str
    durationTicks: int
    hasAudio: bool
    status: Literal["ready", "missing", "unsupported", "damaged"]
class EdlTransition(TypedDict):
    type: Literal["fade", "flash"]
    durationTicks: int
class EdlTransitionOut(TypedDict):
    type: Literal["fade"]
    durationTicks: int
class EdlClipFilter(TypedDict):
    preset: Literal["none", "cinema", "suspense", "warm", "cool", "bw"]
    brightness: NotRequired[float]
    contrast: NotRequired[float]
    saturation: NotRequired[float]
class EdlClip(TypedDict):
    id: str
    assetId: str
    timelineStart: int
    timelineDuration: int
    sourceStart: int
    sourceDuration: int
    speed: float
    volume: float
    audioFadeInTicks: NotRequired[int]
    audioFadeOutTicks: NotRequired[int]
    cropX: float
    cropY: float
    locked: bool
    mustKeep: bool
    audioStatus: Literal["native", "imported", "none"]
    importedAudioAssetId: NotRequired[str]
    transitionIn: NotRequired[EdlTransition]
    transitionOut: NotRequired[EdlTransitionOut]
    filter: NotRequired[EdlClipFilter]
    shotId: NotRequired[str]
    box: NotRequired[EdlBox]
class EdlTrack(TypedDict):
    id: str
    type: Literal["video", "audio"]
    name: str
    order: int
    muted: bool
    locked: bool
    clips: List[EdlClip]
class EdlTechFlow(TypedDict):
    nodes: List[str]
    firstStep: int
    accentColor: str
    strokeWidth: float
    speed: float
class EdlCueStyle(TypedDict):
    fontFamily: str
    fontSize: float
    color: str
    background: str
    position: Literal["bottom", "top", "center"]
    maxLines: int
    animation: NotRequired[Literal["fade-in", "tech-line", "tech-flow"]]
    techFlow: NotRequired[EdlTechFlow]
class EdlSubtitle(TypedDict):
    id: str
    groupId: str
    clipId: NotRequired[str]
    offsetTicks: int
    absoluteStart: NotRequired[int]
    durationTicks: int
    language: str
    role: Literal["source", "translation"]
    text: str
    manualProof: bool
    stale: bool
    uncertain: bool
    origin: Literal["auto", "manual", "import"]
    quality: Literal["translated", "pending", "source"]
    style: NotRequired[EdlCueStyle]
class EdlRender(TypedDict):
    subtitleMode: NotRequired[Literal["sidecar", "burn-in"]]
    format: Literal["mp4"]
    videoCodec: Literal["h264"]
    audioCodec: Literal["aac"]
class EdlSetSpeedCommand(TypedDict):
    type: Literal["setSpeed"]
    clipId: str
    speed: float
    overrideLock: NotRequired[bool]
class EdlSetFilterCommand(TypedDict):
    type: Literal["setFilter"]
    clipId: str
    filter: EdlClipFilter
    overrideLock: NotRequired[bool]
class EdlCloseGapsCommand(TypedDict):
    type: Literal["closeGaps"]
    track: Literal["video", "audio"]
    overrideLock: NotRequired[bool]
class EdlReplaceTrackClipsCommand(TypedDict):
    type: Literal["replaceTrackClips"]
    track: Literal["video", "audio"]
    clips: List[EdlClip]
    overrideLock: NotRequired[bool]
class EdlSetTransitionOutCommand(TypedDict):
    type: Literal["setTransitionOut"]
    clipId: str
    transition: EdlTransitionOut
    overrideLock: NotRequired[bool]
class Edl(TypedDict):
    schemaVersion: Literal["2.0.0"]
    project: EdlProject
    assets: List[EdlAsset]
    tracks: List[EdlTrack]
    subtitles: List[EdlSubtitle]
    render: EdlRender
