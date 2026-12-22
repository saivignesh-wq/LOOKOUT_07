#!/usr/bin/env python3
"""
LOOKOUT — Python 3.11 Post-Production Pipeline & Asset Utility Suite

Provides deterministic, dependency-free production tools complementing the
C++20 core processing engine and TypeScript/React workstation:
  1. Procedural cinema 3D .cube LUT generation & parser (R-fastest voxel order)
  2. CMX 3600 EDL, FCPXML 1.9, and OpenTimelineIO (.otio) parsing, export & conversion
  3. LOOKOUT project integrity & media-path auditing
  4. Deterministic SMPTE test-card RGBA & PCM WAV audio test asset synthesis
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass, asdict
from fractions import Fraction
import json
import math
from pathlib import Path
import struct
import sys
from typing import Dict, List, Literal, Optional, Sequence, Tuple
import wave
import xml.etree.ElementTree as ET


LutPreset = Literal[
    "teal-orange",
    "bleach-bypass",
    "kodak-2383",
    "filmic-log-to-709",
    "cool-noir",
]


def _clamp01(v: float) -> float:
    return 0.0 if v <= 0.0 else (1.0 if v >= 1.0 else v)


def _luma709(r: float, g: float, b: float) -> float:
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _s_curve(v: float, strength: float) -> float:
    x = _clamp01(v)
    smooth = x * x * (3.0 - 2.0 * x)
    return _clamp01(x + (smooth - x) * strength)


def _transform_rgb_preset(r: float, g: float, b: float, preset: LutPreset) -> Tuple[float, float, float]:
    luma = _luma709(r, g, b)
    if preset == "teal-orange":
        # Push shadows cool cyan-teal, lift skin/mid-highs warm golden-amber
        sh_w = (1.0 - luma) ** 2
        hi_w = luma ** 1.4
        rr = _s_curve(r - 0.14 * sh_w + 0.11 * hi_w, 0.35)
        gg = _s_curve(g + 0.04 * sh_w + 0.03 * hi_w, 0.35)
        bb = _s_curve(b + 0.16 * sh_w - 0.13 * hi_w, 0.35)
        return (_clamp01(rr), _clamp01(gg), _clamp01(bb))

    if preset == "bleach-bypass":
        # Silver-retention high-contrast desaturated film look
        c_r = _s_curve(r, 0.75)
        c_g = _s_curve(g, 0.75)
        c_b = _s_curve(b, 0.75)
        cl = _luma709(c_r, c_g, c_b)
        sat = 0.42
        return (
            _clamp01(cl + (c_r - cl) * sat),
            _clamp01(cl + (c_g - cl) * sat),
            _clamp01(cl + (c_b - cl) * sat),
        )

    if preset == "kodak-2383":
        # Print film emulation: deep toe, warm midtones, rolled highlights, rich saturation
        def print_curve(v: float) -> float:
            toe = v ** 1.12
            return _s_curve(toe * 0.96 + 0.015, 0.52)

        pr = print_curve(r) * 1.03
        pg = print_curve(g) * 0.99
        pb = print_curve(b) * 0.95
        pl = _luma709(pr, pg, pb)
        sat = 1.14
        return (
            _clamp01(pl + (pr - pl) * sat),
            _clamp01(pl + (pg - pl) * sat),
            _clamp01(pl + (pb - pl) * sat),
        )

    if preset == "filmic-log-to-709":
        # Logarithmic camera knee/toe decode to Rec.709 normalized display gamma
        def log_to_709(v: float) -> float:
            lin = (10.0 ** ((v - 0.385) * 2.2) - 0.14) / 5.4
            lin = max(0.0, lin)
            # ACES-like filmic shoulder compress
            mapped = (lin * (2.51 * lin + 0.03)) / (lin * (2.43 * lin + 0.59) + 0.14)
            return _clamp01(mapped ** (1.0 / 2.2))

        return (log_to_709(r), log_to_709(g), log_to_709(b))

    if preset == "cool-noir":
        # Moody steel-blue shadow tint + suppressed saturation
        sh = (1.0 - luma) ** 1.6
        rr = _s_curve(r - 0.08 * sh, 0.45)
        gg = _s_curve(g - 0.01 * sh, 0.45)
        bb = _s_curve(b + 0.12 * sh, 0.45)
        nl = _luma709(rr, gg, bb)
        return (
            _clamp01(nl + (rr - nl) * 0.65),
            _clamp01(nl + (gg - nl) * 0.65),
            _clamp01(nl + (bb - nl) * 0.65),
        )

    raise ValueError(f"Unsupported LUT preset: {preset}")


def generate_cube_lut_data(size: int = 17, preset: LutPreset = "teal-orange") -> List[Tuple[float, float, float]]:
    if size < 2 or size > 65:
        raise ValueError("LUT size must be between 2 and 65.")
    triplets: List[Tuple[float, float, float]] = []
    denom = float(size - 1)
    # Standard .cube layout: R varies fastest, then G, then B
    for bi in range(size):
        b = bi / denom
        for gi in range(size):
            g = gi / denom
            for ri in range(size):
                r = ri / denom
                triplets.append(_transform_rgb_preset(r, g, b, preset))
    return triplets


def format_cube_lut(size: int = 17, preset: LutPreset = "teal-orange", title: Optional[str] = None) -> str:
    triplets = generate_cube_lut_data(size=size, preset=preset)
    lines = [
        f'TITLE "{title or f"LOOKOUT {preset}"}"',
        f"LUT_3D_SIZE {size}",
        "DOMAIN_MIN 0.0 0.0 0.0",
        "DOMAIN_MAX 1.0 1.0 1.0",
        "",
    ]
    for r, g, b in triplets:
        lines.append(f"{r:.6f} {g:.6f} {b:.6f}")
    return "\n".join(lines) + "\n"


def parse_cube_lut(content: str) -> Dict[str, object]:
    size: Optional[int] = None
    domain_min = [0.0, 0.0, 0.0]
    domain_max = [1.0, 1.0, 1.0]
    title = "Untitled LUT"
    values: List[Tuple[float, float, float]] = []
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.upper().startswith("TITLE"):
            title = line[5:].strip().strip('"')
            continue
        if line.upper().startswith("LUT_3D_SIZE"):
            size = int(line.split()[1])
            continue
        if line.upper().startswith("DOMAIN_MIN"):
            domain_min = [float(x) for x in line.split()[1:4]]
            continue
        if line.upper().startswith("DOMAIN_MAX"):
            domain_max = [float(x) for x in line.split()[1:4]]
            continue
        parts = line.split()
        if len(parts) == 3:
            values.append((float(parts[0]), float(parts[1]), float(parts[2])))
    if size is None:
        raise ValueError("Missing LUT_3D_SIZE in .cube content.")
    if len(values) != size ** 3:
        raise ValueError(f"Expected {size ** 3} RGB rows, got {len(values)}.")
    return {
        "title": title,
        "size": size,
        "domainMin": domain_min,
        "domainMax": domain_max,
        "data": values,
    }


# ---------------------------------------------------------------------------
# SMPTE Timecode & Interchange Formats (EDL CMX 3600 / FCPXML 1.9 / OTIO)
# ---------------------------------------------------------------------------


def frames_to_smpte(frames: int, fps: float) -> str:
    tb = max(1, int(round(fps)))
    f_total = max(0, int(round(frames)))
    ff = f_total % tb
    total_sec = f_total // tb
    ss = total_sec % 60
    mm = (total_sec // 60) % 60
    hh = (total_sec // 3600) % 24
    return f"{hh:02d}:{mm:02d}:{ss:02d}:{ff:02d}"


def smpte_to_frames(tc: str, fps: float) -> int:
    clean = tc.strip().replace(";", ":")
    parts = [int(p) for p in clean.split(":")]
    if len(parts) != 4:
        raise ValueError(f"Invalid SMPTE timecode: {tc}")
    hh, mm, ss, ff = parts
    tb = max(1, int(round(fps)))
    return ((hh * 3600 + mm * 60 + ss) * tb) + ff


@dataclass
class ExchangeClip:
    name: str
    track_kind: Literal["video", "audio"]
    track_index: int
    timeline_in: int
    timeline_out: int
    source_in: int
    source_out: int
    reel: str = "AX"
    source_path: str = ""
    transition: str = "C"


@dataclass
class ExchangeTimeline:
    title: str
    fps: float
    width: int
    height: int
    clips: List[ExchangeClip]


def export_edl(timeline: ExchangeTimeline) -> str:
    lines = [f"TITLE: {timeline.title}", "FCM: NON-DROP FRAME", ""]
    sorted_clips = sorted(timeline.clips, key=lambda c: (c.timeline_in, c.track_index))
    for idx, clip in enumerate(sorted_clips, start=1):
        chan = "V" if clip.track_kind == "video" else "A"
        src_in = frames_to_smpte(clip.source_in, timeline.fps)
        src_out = frames_to_smpte(clip.source_out, timeline.fps)
        rec_in = frames_to_smpte(clip.timeline_in, timeline.fps)
        rec_out = frames_to_smpte(clip.timeline_out, timeline.fps)
        reel = (clip.reel or "AX")[:8].ljust(8)
        lines.append(
            f"{idx:03d}  {reel} {chan:<4s}  {clip.transition:<8s} {src_in} {src_out} {rec_in} {rec_out}"
        )
        lines.append(f"* FROM CLIP NAME: {clip.name}")
        if clip.source_path:
            lines.append(f"* SOURCE FILE: {clip.source_path}")
    return "\n".join(lines) + "\n"


def parse_edl(text: str, fps: float = 24.0) -> ExchangeTimeline:
    title = "Imported EDL Timeline"
    clips: List[ExchangeClip] = []
    last_clip: Optional[ExchangeClip] = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.upper().startswith("TITLE:"):
            title = line.split(":", 1)[1].strip() or title
            continue
        if line.startswith("*"):
            upper = line.upper()
            if last_clip is not None and "FROM CLIP NAME:" in upper:
                last_clip.name = line.split(":", 1)[1].strip()
            elif last_clip is not None and "SOURCE FILE:" in upper:
                last_clip.source_path = line.split(":", 1)[1].strip()
            continue
        tokens = line.split()
        if len(tokens) >= 8 and tokens[0].isdigit():
            reel = tokens[1]
            track_tok = tokens[2].upper()
            trans = tokens[3].upper()
            # Handle optional dissolve duration token after D
            tc_offset = 4
            if trans == "D" and len(tokens) >= 9 and tokens[4].isdigit():
                tc_offset = 5
            if len(tokens) < tc_offset + 4:
                continue
            src_in = smpte_to_frames(tokens[tc_offset], fps)
            src_out = smpte_to_frames(tokens[tc_offset + 1], fps)
            rec_in = smpte_to_frames(tokens[tc_offset + 2], fps)
            rec_out = smpte_to_frames(tokens[tc_offset + 3], fps)
            track_kind: Literal["video", "audio"] = "audio" if track_tok.startswith("A") else "video"
            clip = ExchangeClip(
                name=f"Event_{tokens[0]}",
                track_kind=track_kind,
                track_index=1,
                timeline_in=rec_in,
                timeline_out=rec_out,
                source_in=src_in,
                source_out=src_out,
                reel=reel,
                transition=trans,
            )
            clips.append(clip)
            last_clip = clip
    return ExchangeTimeline(title=title, fps=fps, width=1920, height=1080, clips=clips)


def _frames_to_fcpxml_time(frames: int, fps: float) -> str:
    tb = max(1, int(round(fps)))
    if frames == 0:
        return "0s"
    frac = Fraction(frames, tb)
    if frac.denominator == 1:
        return f"{frac.numerator}s"
    return f"{frac.numerator}/{frac.denominator}s"


def _fcpxml_time_to_frames(expr: str, fps: float) -> int:
    s = (expr or "0s").strip()
    if not s:
        return 0
    if s.endswith("s"):
        s = s[:-1]
    frac = Fraction(s)
    return int(round(float(frac) * fps))


def export_fcpxml(timeline: ExchangeTimeline) -> str:
    tb = max(1, int(round(timeline.fps)))
    max_end = max((c.timeline_out for c in timeline.clips), default=0)
    root = ET.Element("fcpxml", version="1.9")
    resources = ET.SubElement(root, "resources")
    ET.SubElement(
        resources,
        "format",
        id="r1",
        name=f"FFVideoFormat{timeline.height}p{tb}",
        frameDuration=f"1/{tb}s",
        width=str(timeline.width),
        height=str(timeline.height),
    )

    asset_ids: Dict[str, str] = {}
    for idx, c in enumerate(timeline.clips, start=2):
        key = c.source_path or c.name
        if key not in asset_ids:
            aid = f"r{idx}"
            asset_ids[key] = aid
            ET.SubElement(
                resources,
                "asset",
                id=aid,
                name=c.name,
                src=c.source_path or f"file:///{c.name}",
                start="0s",
                duration=_frames_to_fcpxml_time(max(c.source_out, c.timeline_out - c.timeline_in), timeline.fps),
                hasVideo="1" if c.track_kind == "video" else "0",
                hasAudio="1",
                format="r1",
            )

    lib = ET.SubElement(root, "library")
    evt = ET.SubElement(lib, "event", name=timeline.title)
    proj = ET.SubElement(evt, "project", name=timeline.title)
    seq = ET.SubElement(proj, "sequence", format="r1", duration=_frames_to_fcpxml_time(max_end, timeline.fps))
    spine = ET.SubElement(seq, "spine")

    video_clips = sorted(
        [c for c in timeline.clips if c.track_kind == "video" and c.track_index == 1],
        key=lambda c: c.timeline_in,
    )
    cursor = 0
    for c in video_clips:
        if c.timeline_in > cursor:
            ET.SubElement(
                spine,
                "gap",
                name="Gap",
                offset=_frames_to_fcpxml_time(cursor, timeline.fps),
                duration=_frames_to_fcpxml_time(c.timeline_in - cursor, timeline.fps),
            )
        dur = max(1, c.timeline_out - c.timeline_in)
        aid = asset_ids[c.source_path or c.name]
        ET.SubElement(
            spine,
            "asset-clip",
            name=c.name,
            ref=aid,
            offset=_frames_to_fcpxml_time(c.timeline_in, timeline.fps),
            start=_frames_to_fcpxml_time(c.source_in, timeline.fps),
            duration=_frames_to_fcpxml_time(dur, timeline.fps),
        )
        cursor = max(cursor, c.timeline_out)

    # Secondary video/audio tracks as connected lanes on spine
    for c in timeline.clips:
        if c.track_kind == "video" and c.track_index == 1:
            continue
        dur = max(1, c.timeline_out - c.timeline_in)
        aid = asset_ids[c.source_path or c.name]
        lane = str(c.track_index if c.track_kind == "video" else -c.track_index)
        ET.SubElement(
            spine,
            "asset-clip",
            name=c.name,
            ref=aid,
            lane=lane,
            offset=_frames_to_fcpxml_time(c.timeline_in, timeline.fps),
            start=_frames_to_fcpxml_time(c.source_in, timeline.fps),
            duration=_frames_to_fcpxml_time(dur, timeline.fps),
        )

    ET.indent(root, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="unicode") + "\n"


def parse_fcpxml(xml_text: str, default_fps: float = 24.0) -> ExchangeTimeline:
    root = ET.fromstring(xml_text)
    fps = default_fps
    width = 1920
    height = 1080

    formats: Dict[str, Tuple[int, int, float]] = {}
    assets: Dict[str, Tuple[str, str]] = {}
    resources = root.find("resources")
    if resources is not None:
        for fmt in resources.findall("format"):
            fid = fmt.attrib.get("id", "r1")
            w = int(fmt.attrib.get("width", str(width)))
            h = int(fmt.attrib.get("height", str(height)))
            fd = fmt.attrib.get("frameDuration", "")
            parsed_fps = default_fps
            if fd.endswith("s") and "/" in fd:
                num, den = fd[:-1].split("/", 1)
                if float(num) > 0:
                    parsed_fps = float(den) / float(num)
            formats[fid] = (w, h, parsed_fps)
        for ast in resources.findall("asset"):
            aid = ast.attrib.get("id", "")
            aname = ast.attrib.get("name", aid)
            asrc = ast.attrib.get("src", "")
            assets[aid] = (aname, asrc)

    seq = root.find(".//sequence")
    title = "Imported FCPXML Timeline"
    proj = root.find(".//project")
    if proj is not None and proj.attrib.get("name"):
        title = proj.attrib["name"]
    if seq is not None:
        fid = seq.attrib.get("format", "")
        if fid in formats:
            width, height, fps = formats[fid]

    clips: List[ExchangeClip] = []
    spine = seq.find("spine") if seq is not None else None
    if spine is not None:
        for elem in spine:
            if elem.tag not in ("asset-clip", "clip", "mc-clip"):
                continue
            lane_raw = elem.attrib.get("lane", "0")
            lane = int(lane_raw) if lane_raw.lstrip("-").isdigit() else 0
            kind: Literal["video", "audio"] = "audio" if lane < 0 else "video"
            track_idx = abs(lane) if lane != 0 else 1
            offset_f = _fcpxml_time_to_frames(elem.attrib.get("offset", "0s"), fps)
            dur_f = max(1, _fcpxml_time_to_frames(elem.attrib.get("duration", "1s"), fps))
            src_in_f = _fcpxml_time_to_frames(elem.attrib.get("start", "0s"), fps)
            ref = elem.attrib.get("ref", "")
            ref_name, ref_src = assets.get(ref, (elem.attrib.get("name", "Clip"), ""))
            clips.append(
                ExchangeClip(
                    name=elem.attrib.get("name", ref_name),
                    track_kind=kind,
                    track_index=track_idx,
                    timeline_in=offset_f,
                    timeline_out=offset_f + dur_f,
                    source_in=src_in_f,
                    source_out=src_in_f + dur_f,
                    source_path=ref_src,
                )
            )
    return ExchangeTimeline(title=title, fps=fps, width=width, height=height, clips=clips)


def export_otio(timeline: ExchangeTimeline) -> str:
    tracks_map: Dict[Tuple[Literal["video", "audio"], int], List[ExchangeClip]] = {}
    for c in timeline.clips:
        tracks_map.setdefault((c.track_kind, c.track_index), []).append(c)

    def rt(value: int) -> Dict[str, object]:
        return {"OTIO_SCHEMA": "RationalTime.1", "value": float(value), "rate": float(timeline.fps)}

    def tr(start: int, duration: int) -> Dict[str, object]:
        return {
            "OTIO_SCHEMA": "TimeRange.1",
            "start_time": rt(start),
            "duration": rt(duration),
        }

    otio_tracks = []
    for (kind, idx), items in sorted(tracks_map.items(), key=lambda kv: (kv[0][0], kv[0][1])):
        children = []
        cursor = 0
        for c in sorted(items, key=lambda x: x.timeline_in):
            if c.timeline_in > cursor:
                children.append(
                    {
                        "OTIO_SCHEMA": "Gap.1",
                        "name": "Gap",
                        "source_range": tr(0, c.timeline_in - cursor),
                    }
                )
            dur = max(1, c.timeline_out - c.timeline_in)
            children.append(
                {
                    "OTIO_SCHEMA": "Clip.2",
                    "name": c.name,
                    "source_range": tr(c.source_in, dur),
                    "media_reference": (
                        {
                            "OTIO_SCHEMA": "ExternalReference.1",
                            "target_url": c.source_path,
                            "available_range": tr(0, max(c.source_out, dur)),
                        }
                        if c.source_path
                        else {"OTIO_SCHEMA": "MissingReference.1"}
                    ),
                }
            )
            cursor = max(cursor, c.timeline_out)
        otio_tracks.append(
            {
                "OTIO_SCHEMA": "Track.1",
                "name": f"{'V' if kind == 'video' else 'A'}{idx}",
                "kind": "Video" if kind == "video" else "Audio",
                "children": children,
            }
        )

    doc = {
        "OTIO_SCHEMA": "Timeline.1",
        "name": timeline.title,
        "global_start_time": rt(0),
        "tracks": {
            "OTIO_SCHEMA": "Stack.1",
            "name": "tracks",
            "children": otio_tracks,
        },
        "metadata": {
            "lookout": {
                "width": timeline.width,
                "height": timeline.height,
                "fps": timeline.fps,
            }
        },
    }
    return json.dumps(doc, indent=2) + "\n"


def parse_otio(json_text: str, default_fps: float = 24.0) -> ExchangeTimeline:
    doc = json.loads(json_text)
    meta_lookout = doc.get("metadata", {}).get("lookout", {})
    fps = float(meta_lookout.get("fps") or doc.get("global_start_time", {}).get("rate") or default_fps)
    width = int(meta_lookout.get("width") or 1920)
    height = int(meta_lookout.get("height") or 1080)
    title = str(doc.get("name") or "Imported OTIO Timeline")

    def to_frames(rt_obj: Optional[Dict[str, object]]) -> int:
        if not rt_obj:
            return 0
        rate = float(rt_obj.get("rate") or fps)
        val = float(rt_obj.get("value") or 0.0)
        return int(round((val / rate) * fps)) if rate > 0 else int(round(val))

    clips: List[ExchangeClip] = []
    tracks = doc.get("tracks", {}).get("children", [])
    v_idx = 0
    a_idx = 0
    for track in tracks:
        kind_str = str(track.get("kind", "Video")).lower()
        track_kind: Literal["video", "audio"] = "audio" if kind_str == "audio" else "video"
        if track_kind == "video":
            v_idx += 1
            t_idx = v_idx
        else:
            a_idx += 1
            t_idx = a_idx
        cursor = 0
        for item in track.get("children", []):
            schema = str(item.get("OTIO_SCHEMA", ""))
            sr = item.get("source_range") or {}
            dur_f = max(1, to_frames(sr.get("duration")))
            src_in_f = to_frames(sr.get("start_time"))
            if schema.startswith("Gap"):
                cursor += dur_f
                continue
            if schema.startswith("Clip"):
                ref = item.get("media_reference") or {}
                src_path = str(ref.get("target_url") or "")
                clips.append(
                    ExchangeClip(
                        name=str(item.get("name") or "OTIO Clip"),
                        track_kind=track_kind,
                        track_index=t_idx,
                        timeline_in=cursor,
                        timeline_out=cursor + dur_f,
                        source_in=src_in_f,
                        source_out=src_in_f + dur_f,
                        source_path=src_path,
                    )
                )
                cursor += dur_f
    return ExchangeTimeline(title=title, fps=fps, width=width, height=height, clips=clips)


# ---------------------------------------------------------------------------
# LOOKOUT Project Integrity Auditor & Synthetic Benchmark Assets
# ---------------------------------------------------------------------------


def audit_lookout_project(project_json_text: str, base_dir: Optional[Path] = None) -> Dict[str, object]:
    data = json.loads(project_json_text)
    project = data.get("project", data)
    issues: List[str] = []
    warnings: List[str] = []

    schema_version = data.get("schemaVersion", project.get("schemaVersion", 1))
    fps = float(project.get("fps", 24))
    tracks = project.get("tracks", [])
    media_pool = project.get("mediaPool", [])

    if fps <= 0:
        issues.append(f"Invalid project fps: {fps}")

    media_ids = {m.get("id") for m in media_pool}
    missing_files: List[str] = []
    for asset in media_pool:
        src = str(asset.get("sourcePath") or asset.get("url") or "")
        if src and not src.startswith(("blob:", "http:", "https:", "data:")):
            cand = Path(src)
            if not cand.is_absolute() and base_dir is not None:
                cand = base_dir / cand
            if not cand.exists():
                missing_files.append(src)
                warnings.append(f"Media file not found on disk: {src}")

    clip_count = 0
    for tr in tracks:
        t_id = tr.get("id", "unknown")
        clips = sorted(tr.get("clips", []), key=lambda c: c.get("startFrame", 0))
        prev_end = -1
        for cl in clips:
            clip_count += 1
            cid = cl.get("id", "unknown")
            sf = int(cl.get("startFrame", 0))
            dur = int(cl.get("durationFrames", 0))
            if sf < 0:
                issues.append(f"Clip {cid} on track {t_id} has negative startFrame ({sf}).")
            if dur <= 0:
                issues.append(f"Clip {cid} on track {t_id} has non-positive durationFrames ({dur}).")
            if sf < prev_end:
                issues.append(f"Track {t_id} has overlapping clip {cid} starting at {sf} before {prev_end}.")
            prev_end = max(prev_end, sf + max(0, dur))
            mid = cl.get("mediaId")
            if mid and mid not in media_ids and cl.get("kind") != "generator":
                warnings.append(f"Clip {cid} references missing mediaId '{mid}'.")

    return {
        "valid": len(issues) == 0,
        "schemaVersion": schema_version,
        "fps": fps,
        "trackCount": len(tracks),
        "clipCount": clip_count,
        "mediaCount": len(media_pool),
        "missingFiles": missing_files,
        "issues": issues,
        "warnings": warnings,
    }


def generate_rgba8_colorbars(width: int, height: int) -> bytes:
    """Deterministic ITU/SMPTE 7-bar test frame generator (RGBA8)."""
    bars = [
        (191, 191, 191, 255),
        (191, 191, 0, 255),
        (0, 191, 191, 255),
        (0, 191, 0, 255),
        (191, 0, 191, 255),
        (191, 0, 0, 255),
        (0, 0, 191, 255),
    ]
    out = bytearray(width * height * 4)
    for y in range(height):
        row = y * width * 4
        for x in range(width):
            bar_idx = min(6, (x * 7) // max(1, width))
            r, g, b, a = bars[bar_idx]
            idx = row + x * 4
            out[idx] = r
            out[idx + 1] = g
            out[idx + 2] = b
            out[idx + 3] = a
    return bytes(out)


def write_stereo_test_wav(path: Path, sample_rate: int = 48000, duration_sec: float = 1.0, freq_hz: float = 440.0) -> int:
    frames = max(1, int(round(sample_rate * duration_sec)))
    buf = bytearray()
    for i in range(frames):
        t = i / float(sample_rate)
        l_val = int(max(-32767, min(32767, math.sin(2.0 * math.pi * freq_hz * t) * 16000)))
        r_val = int(max(-32767, min(32767, math.sin(2.0 * math.pi * (freq_hz * 1.5) * t) * 12000)))
        buf.extend(struct.pack("<hh", l_val, r_val))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(buf))
    return frames


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="LOOKOUT Python Pipeline & Asset CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_lut = sub.add_parser("gen-lut", help="Generate a cinema 3D .cube LUT")
    p_lut.add_argument("--preset", default="teal-orange", choices=["teal-orange", "bleach-bypass", "kodak-2383", "filmic-log-to-709", "cool-noir"])
    p_lut.add_argument("--size", type=int, default=17)
    p_lut.add_argument("--out", required=True)

    p_conv = sub.add_parser("convert-timeline", help="Convert between EDL, FCPXML, and OTIO")
    p_conv.add_argument("--input", required=True)
    p_conv.add_argument("--output", required=True)
    p_conv.add_argument("--from-fmt", required=True, choices=["edl", "fcpxml", "otio"])
    p_conv.add_argument("--to-fmt", required=True, choices=["edl", "fcpxml", "otio"])
    p_conv.add_argument("--fps", type=float, default=24.0)

    p_audit = sub.add_parser("audit-project", help="Audit a .lookout.json project file")
    p_audit.add_argument("--project", required=True)

    args = parser.parse_args(argv)
    if args.cmd == "gen-lut":
        txt = format_cube_lut(size=args.size, preset=args.preset)
        Path(args.out).write_text(txt, encoding="utf-8")
        print(json.dumps({"ok": True, "out": args.out, "size": args.size, "preset": args.preset}))
        return 0

    if args.cmd == "convert-timeline":
        raw = Path(args.input).read_text(encoding="utf-8")
        if args.from_fmt == "edl":
            tl = parse_edl(raw, fps=args.fps)
        elif args.from_fmt == "fcpxml":
            tl = parse_fcpxml(raw, default_fps=args.fps)
        else:
            tl = parse_otio(raw, default_fps=args.fps)

        if args.to_fmt == "edl":
            out_txt = export_edl(tl)
        elif args.to_fmt == "fcpxml":
            out_txt = export_fcpxml(tl)
        else:
            out_txt = export_otio(tl)
        Path(args.output).write_text(out_txt, encoding="utf-8")
        print(json.dumps({"ok": True, "clips": len(tl.clips), "output": args.output}))
        return 0

    if args.cmd == "audit-project":
        proj_path = Path(args.project)
        report = audit_lookout_project(proj_path.read_text(encoding="utf-8"), base_dir=proj_path.parent)
        print(json.dumps(report, indent=2))
        return 0 if report["valid"] else 2

    return 1


if __name__ == "__main__":
    sys.exit(main())
