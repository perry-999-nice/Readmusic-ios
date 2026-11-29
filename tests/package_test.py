"""Behavior tests for the public IPA verifier, using synthetic ZIP fixtures."""
import os
from pathlib import Path
import plistlib
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "verify_package.py"
PROJECT = SCRIPT.parents[1]


def fixture_files():
    # Independently hand-constructed 64-bit ARM Mach-O executable header.
    macho = struct.pack("<IiiIIIII", 0xFEEDFACF, 0x0100000C, 0, 2, 0, 0, 0, 0)
    info = {
        "CFBundleIdentifier": "com.study.scorelab",
        "CFBundleExecutable": "ScoreLab",
        "CFBundleName": "ScoreLab",
        "CFBundleDisplayName": "谱页",
        "CFBundlePackageType": "APPL",
        "MinimumOSVersion": "16.0",
        "CFBundleSupportedPlatforms": ["iPhoneOS"],
        "UIDeviceFamily": [1],
    }
    files = {"Payload/ScoreLab.app/Info.plist": plistlib.dumps(info),
             "Payload/ScoreLab.app/ScoreLab": macho}
    for name in ("index.html", "core.js", "notation.js", "reference-score.js", "app.js", "audio.js", "audio-import.js",
                 "recognition.js", "editor-visuals.js", "sync.js", "webdav.js", "media.js", "midi.js", "style.css", "reference-ui-assets.NOTICE.md"):
        files[f"Payload/ScoreLab.app/web/{name}"] = b"fixture content"
    for name in ("lame.min.js", "LICENSE", "LGPL-3.0.txt", "NOTICE.md"):
        files[f"Payload/ScoreLab.app/web/vendor/lamejs/{name}"] = b"fixture third-party encoder notice"
    for name in ("music-font.js", "fonts/Bravura.otf", "fonts/OFL.txt"):
        files[f"Payload/ScoreLab.app/web/{name}"] = b"fixture font asset"
    return files


class PackageTests(unittest.TestCase):
    def test_project_declares_offline_ios16_device_target(self):
        plist = plistlib.loads((PROJECT / "ios" / "ScoreLab" / "Info.plist").read_bytes())
        self.assertEqual(plist["CFBundleDisplayName"], "谱页")
        self.assertEqual(plist["CFBundleIdentifier"], "$(PRODUCT_BUNDLE_IDENTIFIER)")
        self.assertEqual(plist["MinimumOSVersion"], "$(IPHONEOS_DEPLOYMENT_TARGET)")
        project = (PROJECT / "ios" / "ScoreLab.xcodeproj" / "project.pbxproj").read_text(encoding="utf-8")
        self.assertIn("PRODUCT_BUNDLE_IDENTIFIER = com.study.scorelab", project)
        self.assertIn("IPHONEOS_DEPLOYMENT_TARGET = 16.0", project)
        self.assertIn("path = ../web", project)
        self.assertEqual((PROJECT / "ios" / "../web").resolve(), (PROJECT / "web").resolve())
        host = (PROJECT / "ios" / "ScoreLab" / "ScoreViewController.swift").read_text(encoding="utf-8")
        self.assertIn("maximumImportBytes = 16 * 1024 * 1024", host)
        self.assertIn("maximumFileBytes = 32 * 1024 * 1024", host)

    def test_workflow_builds_device_arm64_and_verifies_before_upload(self):
        workflow = (PROJECT / ".github" / "workflows" / "ios.yml").read_text(encoding="utf-8")
        for expected in ("runs-on: macos-latest", "-sdk iphoneos", "ARCHS=arm64", "CODE_SIGNING_ALLOWED=NO",
                         "python scripts/verify_package.py build/ScoreLab.ipa", "actions/upload-artifact@v4"):
            self.assertIn(expected, workflow)

    def test_verifier_requires_bundled_mp3_encoder_and_licenses(self):
        web = (PROJECT / "web" / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="vendor/lamejs/lame.min.js"', web)
        for name in ("lame.min.js", "LICENSE", "LGPL-3.0.txt", "NOTICE.md"):
            with self.subTest(name=name):
                self.assertTrue((PROJECT / "web" / "vendor" / "lamejs" / name).is_file())
        notice = (PROJECT / "web" / "vendor" / "lamejs" / "NOTICE.md").read_text(encoding="utf-8")
        self.assertIn("lamejs 1.2.1", notice)
        self.assertIn("LGPL-3.0", notice)
        self.assertIn("lame.sourceforge.net", notice)
        files = fixture_files()
        del files["Payload/ScoreLab.app/web/vendor/lamejs/LGPL-3.0.txt"]
        result = self.run_archive(files)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("vendor/lamejs/LGPL-3.0.txt", result.stderr)

    def test_verifier_requires_music_font_midi_and_reference_notices(self):
        for name in ("midi.js", "music-font.js", "fonts/Bravura.otf", "fonts/OFL.txt", "reference-ui-assets.NOTICE.md"):
            with self.subTest(name=name):
                files = fixture_files()
                del files[f"Payload/ScoreLab.app/web/{name}"]
                result = self.run_archive(files)
                self.assertNotEqual(result.returncode, 0, f"missing {name} was accepted")
                self.assertIn(name, result.stderr)

    def run_archive(self, files, *args):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "ScoreLab.ipa"
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
                for name, content in files.items():
                    # ZipInfo otherwise normalizes Windows backslashes before writing.
                    item = name if isinstance(name, zipfile.ZipInfo) else zipfile.ZipInfo("entry")
                    if isinstance(name, str):
                        item.filename = name
                    archive.writestr(item, content)
            return subprocess.run([sys.executable, str(SCRIPT), str(path), *args],
                                  capture_output=True, text=True, encoding="utf-8")

    def test_accepts_self_contained_unsigned_arm64_ipa(self):
        result = self.run_archive(fixture_files())
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("arm64", result.stdout)
        self.assertIn("com.study.scorelab", result.stdout)

    def test_rejects_app_outside_payload(self):
        files = {name.removeprefix("Payload/"): content for name, content in fixture_files().items()}
        self.assertNotEqual(self.run_archive(files).returncode, 0)

    def test_rejects_missing_offline_asset(self):
        files = fixture_files()
        del files["Payload/ScoreLab.app/web/core.js"]
        self.assertNotEqual(self.run_archive(files).returncode, 0)

    def test_rejects_missing_editor_script(self):
        for name in ("audio-import.js", "editor-visuals.js", "reference-score.js"):
            with self.subTest(name=name):
                files = fixture_files()
                del files[f"Payload/ScoreLab.app/web/{name}"]
                result = self.run_archive(files)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Missing offline web asset: " + name, result.stderr)

    def test_rejects_empty_editor_script(self):
        for name in ("audio-import.js", "editor-visuals.js", "reference-score.js"):
            with self.subTest(name=name):
                files = fixture_files()
                files[f"Payload/ScoreLab.app/web/{name}"] = b""
                result = self.run_archive(files)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Missing offline web asset: " + name, result.stderr)

    def test_rejects_wrong_bundle_or_incompatible_minimum_os(self):
        for key, value in (("CFBundleIdentifier", "other.app"), ("MinimumOSVersion", "17.0"),
                           ("CFBundleSupportedPlatforms", ["iPhoneSimulator"]),
                           ("CFBundleExecutable", "../bad")):
            with self.subTest(key=key):
                files = fixture_files()
                info = plistlib.loads(files["Payload/ScoreLab.app/Info.plist"])
                info[key] = value
                files["Payload/ScoreLab.app/Info.plist"] = plistlib.dumps(info)
                self.assertNotEqual(self.run_archive(files).returncode, 0)

    def test_rejects_non_arm64_or_non_executable_macho(self):
        for cpu, filetype in ((0x01000007, 2), (0x0100000C, 6)):
            files = fixture_files()
            files["Payload/ScoreLab.app/ScoreLab"] = struct.pack("<IiiIIIII", 0xFEEDFACF, cpu, 0, filetype, 0, 0, 0, 0)
            self.assertNotEqual(self.run_archive(files).returncode, 0)

    def test_rejects_truncated_macho(self):
        files = fixture_files()
        files["Payload/ScoreLab.app/ScoreLab"] = b"\xcf\xfa\xed\xfe"
        self.assertNotEqual(self.run_archive(files).returncode, 0)

    def test_rejects_traversal_and_windows_paths(self):
        for name in ("../outside", "/absolute", "Payload/ScoreLab.app/../../outside", "C:/outside", "Payload\\outside"):
            with self.subTest(name=name):
                files = fixture_files()
                files[name] = b"bad"
                self.assertNotEqual(self.run_archive(files).returncode, 0)

    def test_rejects_oversized_uncompressed_archive(self):
        files = fixture_files()
        files["Payload/ScoreLab.app/large.bin"] = b"x" * 8192
        result = self.run_archive(files, "--max-uncompressed", "4096")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("size", result.stderr.lower())

    def test_rejects_symlink_entry(self):
        files = fixture_files()
        link = zipfile.ZipInfo("Payload/ScoreLab.app/escape")
        link.create_system = 3
        link.external_attr = (0o120777 << 16)
        files[link] = b"/etc/passwd"
        self.assertNotEqual(self.run_archive(files).returncode, 0)

    def test_rejects_duplicate_archive_entry(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "duplicate.ipa"
            with zipfile.ZipFile(path, "w") as archive:
                for name, content in fixture_files().items():
                    archive.writestr(name, content)
                import warnings
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    archive.writestr("Payload/ScoreLab.app/web/index.html", b"replacement")
            result = subprocess.run([sys.executable, str(SCRIPT), str(path)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)

    def test_rejects_casefold_duplicates_and_files_outside_app(self):
        for extra in ("payload/ScoreLab.app/Info.plist", "outside.txt"):
            with self.subTest(extra=extra):
                files = fixture_files()
                files[extra] = b"unexpected"
                self.assertNotEqual(self.run_archive(files).returncode, 0)


if __name__ == "__main__":
    unittest.main()
