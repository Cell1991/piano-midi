import sys
import unittest
from pathlib import Path

from fastapi.routing import APIRoute, APIWebSocketRoute

SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import transcribe_server  # noqa: E402


EXPECTED_HTTP_ROUTES: set[tuple[str, str]] = {
    # Health (1)
    ("GET", "/health"),
    # Transcribe (4)
    ("POST", "/transcribe/youtube/start"),
    ("GET", "/transcribe/status/{job_id}"),
    ("GET", "/transcribe/result/{job_id}"),
    ("POST", "/transcribe/audio"),
    # Library (11)
    ("GET", "/library/stats"),
    ("GET", "/library/tags"),
    ("GET", "/library/songs"),
    ("POST", "/library/songs/upload"),
    ("GET", "/library/songs/{song_id}/midi"),
    ("PATCH", "/library/songs/{song_id}"),
    ("DELETE", "/library/songs/{song_id}"),
    ("POST", "/library/songs/{song_id}/restore"),
    ("GET", "/library/songs/{song_id}/bookmarks"),
    ("POST", "/library/songs/{song_id}/bookmarks"),
    ("DELETE", "/library/bookmarks/{bookmark_id}"),
    # Native Audio HTTP (14)
    ("GET", "/native-audio/devices"),
    ("GET", "/native-audio/status"),
    ("POST", "/native-audio/start"),
    ("POST", "/native-audio/stop"),
    ("PATCH", "/native-audio/params"),
    ("POST", "/native-audio/panic"),
    ("POST", "/native-audio/test-chord"),
    ("POST", "/native-audio/sf2/upload"),
    ("POST", "/native-audio/sfz/load"),
    ("POST", "/native-audio/sfz/install"),
    ("GET", "/native-audio/sfz/install-progress"),
    ("GET", "/native-audio/vst3/scan"),
    ("POST", "/native-audio/vst3/load"),
    ("POST", "/native-audio/vst3/param"),
}

EXPECTED_WS_ROUTES: set[str] = {
    "/ws/native-audio",
}


class ServerRouteContractTests(unittest.TestCase):
    def test_all_31_routes_registered(self) -> None:
        self.assertEqual(len(EXPECTED_HTTP_ROUTES) + len(EXPECTED_WS_ROUTES), 31)

        registered_http: set[tuple[str, str]] = set()
        registered_ws: set[str] = set()

        def collect_routes(routes, prefix: str = "") -> None:
            for route in routes:
                if isinstance(route, APIRoute):
                    full_path = f"{prefix}{route.path}"
                    for method in route.methods or set():
                        if method not in {"HEAD", "OPTIONS"}:
                            registered_http.add((method, full_path))
                elif isinstance(route, APIWebSocketRoute):
                    registered_ws.add(f"{prefix}{route.path}")
                elif hasattr(route, "original_router"):
                    inc_prefix = getattr(getattr(route, "include_context", None), "prefix", "") or ""
                    collect_routes(route.original_router.routes, f"{prefix}{inc_prefix}")
                elif hasattr(route, "routes"):
                    sub_prefix = getattr(route, "path", "") or ""
                    collect_routes(route.routes, f"{prefix}{sub_prefix}")

        collect_routes(transcribe_server.app.routes)

        missing_http = EXPECTED_HTTP_ROUTES - registered_http
        missing_ws = EXPECTED_WS_ROUTES - registered_ws

        self.assertEqual(missing_http, set(), f"Missing HTTP routes: {sorted(missing_http)}")
        self.assertEqual(missing_ws, set(), f"Missing WebSocket routes: {sorted(missing_ws)}")

    def test_transcribe_server_public_exports(self) -> None:
        required_attrs = [
            "app",
            "JOBS",
            "JOBS_LOCK",
            "_JOB_TTL_SECONDS",
            "_prune_expired_jobs_locked",
            "_MIDI_UPLOAD_MAX_BYTES",
            "native_engine",
            "check_dependencies",
        ]
        for attr in required_attrs:
            self.assertTrue(
                hasattr(transcribe_server, attr),
                f"transcribe_server missing required attribute: {attr}",
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
