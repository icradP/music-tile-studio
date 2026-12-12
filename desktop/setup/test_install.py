"""Offline installer tests. No models, external packages or GPU required."""
from contextlib import redirect_stdout
import hashlib
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import install


class InstallerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.fake_uv = self.root / "uv.exe"
        self.fake_uv.touch()

    def invoke(self, *flags):
        args = ["install.py", "--root", str(self.root / "data"), "--uv", str(self.fake_uv), *flags]
        with patch.object(sys, "argv", args), redirect_stdout(io.StringIO()):
            return install.main()

    def test_no_weights_without_selection_even_for_all(self):
        with patch.object(install, "install") as setup, patch.object(install, "snapshot") as snap, \
                patch.object(sys, "platform", "win32"):
            self.assertEqual(self.invoke("--component", "all"), 0)
            self.assertEqual([c.args[-1] for c in setup.call_args_list], ["core", "media", "sheet", "yue"])
            snap.assert_not_called()

    def test_inference_runtime_does_not_fetch_weights(self):
        studio = self.root / install.STUDIO / "app"
        studio.mkdir(parents=True)
        (studio / "main.py").touch()
        with patch.object(install, "has_packages", return_value=True), \
                patch.object(install, "command"), patch.object(install, "check", return_value=True), \
                patch.object(install, "snapshot") as snap:
            for component in ("sheet", "yue"):
                install.install(self.root, self.fake_uv, component)
            self.assertEqual([c.args[-1] for c in snap.call_args_list], ["yue2"])

    def test_downloads_only_requested_snapshots(self):
        with patch.object(install, "install") as setup, patch.object(install, "snapshot") as snap, \
                patch.object(sys, "platform", "win32"):
            self.assertEqual(self.invoke("--component", "yue", "--weights", "vae, mot,vae"), 0)
            self.assertEqual([c.args[-1] for c in setup.call_args_list], ["core", "yue"])
            self.assertEqual([c.args[-1] for c in snap.call_args_list], ["yue2/models/vae", "yue2/models/mot"])
            for key in install.WEIGHTS:
                snap.reset_mock()
                self.assertEqual(self.invoke("--component", "core", "--weights", key), 0)
                snap.assert_called_once_with(self.root / "data", install.WEIGHTS[key])

    def test_read_only_check_and_invalid_option(self):
        with patch.object(install, "download") as download, patch.object(install, "command") as command:
            self.assertEqual(self.invoke("--component", "all", "--weights", "mot", "--check"), 1)
            self.assertFalse((self.root / "data").exists())
            download.assert_not_called()
            command.assert_not_called()
            with self.assertRaises(install.argparse.ArgumentTypeError):
                install.selected_weights("sheet,unknown")
            with patch.object(install, "check", return_value=True):
                self.assertEqual(self.invoke("--component", "sheet", "--check"), 0)
                self.assertEqual(self.invoke("--component", "sheet", "--weights", "mert", "--check"), 1)

    def test_pin_patch_and_protect_changes(self):
        before, after = b"hello", b"world"
        digest = hashlib.sha256(after).hexdigest()
        self.assertEqual(install.patched(before, {"hunks": [["hello", "world"]], "sha256": digest}), after)
        target = self.root / "a.txt"
        target.write_bytes(before)
        with self.assertRaises(RuntimeError):
            install.download(target, [], len(after), digest)
        self.assertEqual(target.read_bytes(), before)
        with self.assertRaises(RuntimeError):
            install.checked(self.root, "../oops")

    def test_resumes_partial_only_for_valid_range(self):
        class Response(io.BytesIO):
            status = 206
            headers = {"Content-Range": "bytes 3-5/6", "Content-Length": "3"}

            def geturl(self):
                return "https://mock.invalid/a"

        target = self.root / "test.bin"
        digest = hashlib.sha256(b"abcdef").hexdigest()
        part = self.root / ("." + digest + ".part")
        part.write_bytes(b"abc")
        with patch.object(install.urllib.request, "urlopen", return_value=Response(b"def")) as req:
            install.download(target, ["https://mock.invalid/a"], 6, digest)
            self.assertEqual(req.call_args.args[0].get_header("Range"), "bytes=3-")
        self.assertEqual(target.read_bytes(), b"abcdef")
        self.assertFalse(part.exists())
        part.write_bytes(b"abc")
        wrong = Response(b"def")
        wrong.headers = {"Content-Range": "bytes 2-4/6"}
        with patch.object(install.urllib.request, "urlopen", return_value=wrong):
            with self.assertRaises(ValueError):
                install.transfer("https://mock.invalid/a", part, 6)
        self.assertEqual(part.read_bytes(), b"abc")


if __name__ == "__main__":
    unittest.main()
