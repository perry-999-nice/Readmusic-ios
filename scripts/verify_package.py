#!/usr/bin/env python3
"""Inspect an unsigned device IPA without extracting or trusting its paths.

This is a structural check, not a signature, installation, or runtime test.
Only Python's standard library is required.
"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import plistlib
import re
import stat
import struct
import sys
import zipfile

MAX_TOTAL_BYTES = 250 * 1024 * 1024
MAX_FILE_BYTES = 80 * 1024 * 1024
REQUIRED_WEB = ("index.html", "core.js", "notation.js", "reference-score.js", "app.js", "audio.js", "audio-import.js",
                "recognition.js", "editor-visuals.js", "sync.js", "webdav.js", "media.js", "midi.js", "style.css", "reference-ui-assets.NOTICE.md",
                "music-font.js", "fonts/Bravura.otf", "fonts/OFL.txt",
                "vendor/lamejs/lame.min.js", "vendor/lamejs/LICENSE",
                "vendor/lamejs/LGPL-3.0.txt", "vendor/lamejs/NOTICE.md")


class PackageError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise PackageError(message)


def arm64_executable(data):
    """Recognize thin or universal Mach-O with a complete arm64 MH_EXECUTE slice."""
    if len(data) < 4:
        return False
    magic = data[:4]
    if magic in (b"\xcf\xfa\xed\xfe", b"\xfe\xed\xfa\xcf"):
        if len(data) < 32:
            return False
        endian = "<" if magic == b"\xcf\xfa\xed\xfe" else ">"
        _, cpu, _, filetype, _, commands_size, _, _ = struct.unpack_from(endian + "IiiIIIII", data)
        return cpu == 0x0100000C and filetype == 2 and commands_size <= len(data) - 32
    if magic in (b"\xca\xfe\xba\xbe", b"\xca\xfe\xba\xbf", b"\xbe\xba\xfe\xca", b"\xbf\xba\xfe\xca"):
        if len(data) < 8:
            return False
        endian = ">" if magic[:2] == b"\xca\xfe" else "<"
        wide = magic in (b"\xca\xfe\xba\xbf", b"\xbf\xba\xfe\xca")
        count = struct.unpack_from(endian + "I", data, 4)[0]
        stride = 32 if wide else 20
        if count < 1 or count > 32 or len(data) < 8 + count * stride:
            return False
        for index in range(count):
            at = 8 + index * stride
            cpu = struct.unpack_from(endian + "i", data, at)[0]
            offset, size = struct.unpack_from(endian + ("QQ" if wide else "II"), data, at + 8)
            if cpu == 0x0100000C and size >= 32 and offset >= 8 + count * stride and offset + size <= len(data):
                return arm64_executable(data[offset:offset + size])
    return False


def verify_package(path, max_total_bytes=MAX_TOTAL_BYTES):
    path = Path(path)
    require(path.is_file(), "IPA file does not exist")
    require(path.stat().st_size <= MAX_TOTAL_BYTES, "Compressed archive size exceeds limit")
    require(max_total_bytes > 0, "Invalid size limit")
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        require(0 < len(entries) <= 10000, "Archive entry count exceeds limit or is empty")
        names = set()
        folded_names = set()
        total = 0
        for entry in entries:
            # orig_filename preserves backslashes/NUL before ZipInfo's host normalization.
            name = entry.orig_filename
            parts = PurePosixPath(name).parts
            require(name and "\\" not in name and "\x00" not in name and not name.startswith("/")
                    and not re.match(r"^[A-Za-z]:", name) and ".." not in parts,
                    "Unsafe archive path: " + name)
            normalized = str(PurePosixPath(name))
            require(normalized.rstrip("/") == name.rstrip("/"), "Non-canonical archive path: " + name)
            require(name not in names, "Duplicate archive path: " + name)
            names.add(name)
            folded = name.rstrip("/").casefold()
            require(folded not in folded_names, "Case-insensitive duplicate archive path: " + name)
            folded_names.add(folded)
            mode = entry.external_attr >> 16
            require(not stat.S_ISLNK(mode), "Symlink entry is not allowed")
            require(mode == 0 or (mode & 0o170000) == 0 or stat.S_ISREG(mode) or stat.S_ISDIR(mode),
                    "Special file entry is not allowed")
            require(not entry.flag_bits & 1, "Encrypted entries are not supported")
            total += entry.file_size
            require(entry.file_size <= MAX_FILE_BYTES and total <= max_total_bytes,
                    "Uncompressed archive size exceeds limit")
        app_roots = {"/".join(name.split("/")[:2]) for name in names
                     if len(name.split("/")) >= 3 and name.startswith("Payload/") and name.split("/")[1].endswith(".app")}
        require(app_roots == {"Payload/ScoreLab.app"}, "Expected exactly Payload/ScoreLab.app")
        root = "Payload/ScoreLab.app/"
        require(all(name == "Payload/" or name.startswith(root) for name in names),
                "IPA contains files outside Payload/ScoreLab.app")
        require(root + "Info.plist" in names, "Missing Info.plist")
        info = plistlib.loads(archive.read(root + "Info.plist"))
        require(isinstance(info, dict), "Invalid Info.plist root")
        require(info.get("CFBundleIdentifier") == "com.study.scorelab", "Unexpected bundle identifier")
        require(info.get("CFBundlePackageType") == "APPL", "Bundle is not an application")
        require(info.get("CFBundleSupportedPlatforms") == ["iPhoneOS"], "Expected a device iPhoneOS build")
        require(1 in info.get("UIDeviceFamily", []), "Bundle does not support iPhone")
        minimum = str(info.get("MinimumOSVersion", ""))
        require(re.fullmatch(r"\d+\.\d+(?:\.\d+)?", minimum) is not None, "Invalid minimum iOS version")
        version = tuple(int(part) for part in minimum.split("."))
        version = version + (0,) * (3 - len(version))
        require((16, 0, 0) <= version <= (16, 3, 0), "Minimum OS must support the iOS 16.3 target")
        executable = info.get("CFBundleExecutable")
        require(isinstance(executable, str) and re.fullmatch(r"[A-Za-z0-9_-]+", executable), "Unsafe executable name")
        require(root + executable in names, "Missing application executable")
        require(arm64_executable(archive.read(root + executable)), "Expected an arm64 Mach-O executable")
        for asset in REQUIRED_WEB:
            name = root + "web/" + asset
            require(name in names and archive.getinfo(name).file_size > 0, "Missing offline web asset: " + asset)
        # Reads are bounded by the sizes checked above. CRC failures must fail the verification.
        bad = archive.testzip()
        require(bad is None, "Corrupt archive member: " + str(bad))
    return {"status": "structurally valid device IPA", "bundle": info["CFBundleIdentifier"],
            "architecture": "arm64", "minimumOS": minimum, "entries": len(entries),
            "uncompressedBytes": total, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "note": "Does not verify signing, installation, Xcode compilation, or device behavior."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ipa", type=Path)
    parser.add_argument("--max-uncompressed", type=int, default=MAX_TOTAL_BYTES, metavar="BYTES")
    args = parser.parse_args()
    try:
        print(json.dumps(verify_package(args.ipa, args.max_uncompressed), ensure_ascii=False, indent=2))
    except (PackageError, OSError, ValueError, TypeError, KeyError, zipfile.BadZipFile,
            plistlib.InvalidFileException, RuntimeError, NotImplementedError) as error:
        print("Package verification failed: " + str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
