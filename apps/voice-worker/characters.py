"""Read-only external character mount loader (/data/characters/<handle>)."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from schemas import SLUG_PATTERN, CharacterManifest

RESERVED_HANDLES = frozenset({"runtime"})
MAX_MANIFEST_BYTES = 256 * 1024
MAX_MODEL_JSON_BYTES = 2 * 1024 * 1024


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def _validate_safe_relative_ref(ref: str, base_dir: Path, handle_root: Path) -> bool:
    if not ref or ref.startswith("/") or ref.startswith("\\") or "\x00" in ref:
        return False
    normalized = ref.replace("\\", "/")
    if any(part == ".." for part in normalized.split("/")):
        return False
    candidate = (base_dir / normalized).resolve()
    return _is_within(candidate, handle_root)


def _validate_model_json_refs(payload: Any, model_dir: Path, handle_root: Path) -> bool:
    if not isinstance(payload, dict):
        return False
    file_refs = payload.get("FileReferences")
    if file_refs is None:
        return True
    if not isinstance(file_refs, dict):
        return False

    def _walk(node: Any) -> bool:
        if isinstance(node, str):
            return _validate_safe_relative_ref(node, model_dir, handle_root)
        if isinstance(node, list):
            return all(_walk(item) for item in node)
        if isinstance(node, dict):
            for key, val in node.items():
                if key in {"File", "Moc", "Physics", "Pose", "DisplayInfo", "UserData"} and isinstance(val, str):
                    if not _validate_safe_relative_ref(val, model_dir, handle_root):
                        return False
                elif key in {"Textures", "Expressions", "Motions"}:
                    if not _walk(val):
                        return False
                elif isinstance(val, (dict, list)):
                    if not _walk(val):
                        return False
            return True
        return True

    return _walk(file_refs)


class CharacterRegistry:
    """Strictly read-only validator and loader for external /data/characters mounts."""

    def __init__(self, root: Path) -> None:
        self._root = Path(root)

    @property
    def root(self) -> Path:
        return self._root

    def _resolved_root(self) -> Path | None:
        try:
            if not self._root.exists() or not self._root.is_dir():
                return None
            return self._root.resolve(strict=True)
        except OSError:
            return None

    def runtime_sdk_present(self) -> bool:
        root_resolved = self._resolved_root()
        if root_resolved is None:
            return False
        runtime_dir = self._root / "runtime"
        try:
            if not runtime_dir.exists() or not runtime_dir.is_dir():
                return False
            resolved = runtime_dir.resolve(strict=True)
            if not _is_within(resolved, root_resolved):
                return False
            return any(entry.is_file() for entry in resolved.rglob("*"))
        except OSError:
            return False

    def handle_dir_exists(self, handle: str) -> bool:
        if not SLUG_PATTERN.fullmatch(handle) or handle in RESERVED_HANDLES:
            return False
        root_resolved = self._resolved_root()
        if root_resolved is None:
            return False
        candidate = self._root / handle
        try:
            return candidate.exists() or candidate.is_symlink()
        except OSError:
            return False

    def load_character(self, handle: str) -> tuple[CharacterManifest | None, str | None]:
        """Load and strictly validate /data/characters/<handle>/manifest.json and model JSON."""
        if not SLUG_PATTERN.fullmatch(handle) or handle in RESERVED_HANDLES:
            return None, "invalid_handle"

        root_resolved = self._resolved_root()
        if root_resolved is None:
            return None, "not_found"

        handle_path = self._root / handle
        try:
            if not handle_path.exists() or not handle_path.is_dir():
                return None, "not_found"
            handle_resolved = handle_path.resolve(strict=True)
            if not _is_within(handle_resolved, root_resolved) or handle_resolved == root_resolved:
                return None, "invalid_manifest"
        except OSError:
            return None, "invalid_manifest"

        manifest_path = handle_resolved / "manifest.json"
        try:
            if not manifest_path.exists() or not manifest_path.is_file():
                return None, "invalid_manifest"
            manifest_resolved = manifest_path.resolve(strict=True)
            if not _is_within(manifest_resolved, handle_resolved):
                return None, "invalid_manifest"
            if manifest_resolved.stat().st_size > MAX_MANIFEST_BYTES:
                return None, "invalid_manifest"
            raw_manifest = json.loads(manifest_resolved.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return None, "invalid_manifest"

        try:
            manifest = CharacterManifest.model_validate(raw_manifest)
        except ValidationError:
            return None, "invalid_manifest"

        if manifest.handle != handle:
            return None, "invalid_manifest"

        prefix = f"/data/characters/{handle}/"
        if not manifest.live2d.modelJsonPath.startswith(prefix):
            return None, "invalid_manifest"

        rel_model = manifest.live2d.modelJsonPath[len(prefix):]
        model_path = handle_resolved / rel_model
        try:
            if not model_path.exists() or not model_path.is_file():
                return None, "invalid_manifest"
            model_resolved = model_path.resolve(strict=True)
            if not _is_within(model_resolved, handle_resolved):
                return None, "invalid_manifest"
            if model_resolved.stat().st_size > MAX_MODEL_JSON_BYTES:
                return None, "invalid_manifest"
            model_json = json.loads(model_resolved.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return None, "invalid_manifest"

        if not _validate_model_json_refs(model_json, model_resolved.parent, handle_resolved):
            return None, "invalid_manifest"

        return manifest, None

    def list_characters(self) -> list[CharacterManifest]:
        root_resolved = self._resolved_root()
        if root_resolved is None:
            return []
        manifests: list[CharacterManifest] = []
        try:
            entries = sorted(self._root.iterdir(), key=lambda p: p.name)
        except OSError:
            return []

        for entry in entries:
            handle = entry.name
            if handle in RESERVED_HANDLES or not SLUG_PATTERN.fullmatch(handle):
                continue
            manifest, err = self.load_character(handle)
            if err is None and manifest is not None:
                manifests.append(manifest)
        return manifests
