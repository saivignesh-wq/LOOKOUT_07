import json
import tempfile
import unittest
from pathlib import Path

import lookout_pipeline as lp


class LookoutPipelineTests(unittest.TestCase):
    def test_cube_lut_generation_and_roundtrip_parsing(self) -> None:
        for preset in ("teal-orange", "bleach-bypass", "kodak-2383", "filmic-log-to-709", "cool-noir"):
            cube_txt = lp.format_cube_lut(size=9, preset=preset)  # type: ignore[arg-type]
            parsed = lp.parse_cube_lut(cube_txt)
            self.assertEqual(parsed["size"], 9)
            rows = parsed["data"]
            self.assertEqual(len(rows), 9 ** 3)  # type: ignore[arg-type]
            # Verify all RGB samples stay finite and clamped within [0, 1]
            for r, g, b in rows:  # type: ignore[misc]
                self.assertTrue(0.0 <= r <= 1.0 and 0.0 <= g <= 1.0 and 0.0 <= b <= 1.0)

    def test_edl_fcpxml_otio_roundtrip_conversions(self) -> None:
        tl = lp.ExchangeTimeline(
            title="Cinema Trailer Cut",
            fps=24.0,
            width=1920,
            height=1080,
            clips=[
                lp.ExchangeClip(
                    name="Shot_001_Hero",
                    track_kind="video",
                    track_index=1,
                    timeline_in=0,
                    timeline_out=48,
                    source_in=24,
                    source_out=72,
                    reel="A001C001",
                    source_path="file:///media/shot001.mov",
                ),
                lp.ExchangeClip(
                    name="Shot_002_Wide",
                    track_kind="video",
                    track_index=1,
                    timeline_in=72,
                    timeline_out=120,
                    source_in=0,
                    source_out=48,
                    reel="A001C002",
                    source_path="file:///media/shot002.mov",
                ),
            ],
        )

        # EDL -> parse
        edl_txt = lp.export_edl(tl)
        edl_parsed = lp.parse_edl(edl_txt, fps=24.0)
        self.assertEqual(len(edl_parsed.clips), 2)
        self.assertEqual(edl_parsed.clips[0].name, "Shot_001_Hero")
        self.assertEqual(edl_parsed.clips[1].timeline_in, 72)

        # FCPXML -> parse
        fcpxml_txt = lp.export_fcpxml(tl)
        fcpxml_parsed = lp.parse_fcpxml(fcpxml_txt)
        self.assertEqual(fcpxml_parsed.title, "Cinema Trailer Cut")
        self.assertEqual(len(fcpxml_parsed.clips), 2)
        self.assertEqual(fcpxml_parsed.clips[1].timeline_in, 72)
        self.assertEqual(fcpxml_parsed.clips[1].timeline_out, 120)

        # OTIO -> parse
        otio_txt = lp.export_otio(tl)
        otio_parsed = lp.parse_otio(otio_txt)
        self.assertEqual(otio_parsed.title, "Cinema Trailer Cut")
        self.assertEqual(len(otio_parsed.clips), 2)
        self.assertEqual(otio_parsed.clips[0].source_in, 24)
        self.assertEqual(otio_parsed.clips[1].timeline_in, 72)

    def test_project_audit_detects_overlap_and_missing_media(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = {
                "schemaVersion": 2,
                "project": {
                    "fps": 24,
                    "mediaPool": [{"id": "m1", "sourcePath": "missing_clip.mp4"}],
                    "tracks": [
                        {
                            "id": "v1",
                            "clips": [
                                {"id": "c1", "mediaId": "m1", "startFrame": 0, "durationFrames": 50},
                                {"id": "c2", "mediaId": "m1", "startFrame": 40, "durationFrames": 30},
                            ],
                        }
                    ],
                },
            }
            rep = lp.audit_lookout_project(json.dumps(proj), base_dir=Path(tmp))
            self.assertFalse(rep["valid"])
            self.assertTrue(any("overlapping" in i for i in rep["issues"]))
            self.assertEqual(len(rep["missingFiles"]), 1)

    def test_synthetic_test_media_generators(self) -> None:
        rgba = lp.generate_rgba8_colorbars(140, 20)
        self.assertEqual(len(rgba), 140 * 20 * 4)
        with tempfile.TemporaryDirectory() as tmp:
            wav_path = Path(tmp) / "tone.wav"
            frames = lp.write_stereo_test_wav(wav_path, sample_rate=48000, duration_sec=0.1)
            self.assertEqual(frames, 4800)
            self.assertGreater(wav_path.stat().st_size, 4800 * 4)


if __name__ == "__main__":
    unittest.main()
