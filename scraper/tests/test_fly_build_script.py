"""Base images are pinned once, as the ARG defaults in each Dockerfile. scripts/fly-build.sh with DOCKER_MIRROR takes
each from the mirror under that tag (run with stand-ins for docker, fly and git on PATH), and CI runs the same
Node and Python versions."""
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "fly-build.sh"
DOCKERFILES = {"web": ROOT / "web" / "Dockerfile", "refresh": ROOT / "Dockerfile.refresh"}


def arg_defaults(path):
    return dict(re.findall(r"^ARG ([A-Z_]+)=(\S+)$", path.read_text(encoding="utf-8"), re.M))


@unittest.skipUnless(shutil.which("bash") and SCRIPT.is_file(), "bash or the script not available")
class MirrorArgs(unittest.TestCase):
    def setUp(self):
        self.bin = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.bin)
        self.log = self.bin / "docker.log"
        for name, body in {"docker": f'[ "$1" = build ] && printf "%s\\n" "$@" > "{self.log}"; exit 0',
                           "fly": "exit 0", "git": "echo abc1234"}.items():
            p = self.bin / name
            p.write_text(f"#!/bin/sh\n{body}\n")
            p.chmod(0o755)

    def build(self, target, **env):
        e = {k: v for k, v in os.environ.items() if k not in ("DOCKER_MIRROR", "HTTPS_PROXY")}
        e.update(env, PATH=f"{self.bin}{os.pathsep}{os.environ['PATH']}")
        r = subprocess.run(["bash", str(SCRIPT), target], env=e, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        args = self.log.read_text().split("\n")
        return [args[i + 1] for i, a in enumerate(args) if a == "--build-arg"]

    def test_each_dockerfile_pins_its_base_images_once(self):
        for target, path in DOCKERFILES.items():
            names = re.findall(r"^ARG ([A-Z_]+_IMAGE)=", path.read_text(encoding="utf-8"), re.M)
            self.assertTrue(names, target)
            self.assertEqual(len(names), len(set(names)), target)

    def test_the_mirror_serves_the_tags_the_dockerfiles_pin(self):
        for target, base in (("web", "NODE_IMAGE"), ("refresh", "PYTHON_IMAGE")):
            pinned = arg_defaults(DOCKERFILES[target])
            want = [f"{base}=mirror.example/library/{pinned[base]}"]
            self.assertEqual(self.build(target, DOCKER_MIRROR="mirror.example"), want, target)

    def test_no_mirror_no_build_args(self):
        self.assertEqual(self.build("refresh"), [])
        args = self.log.read_text().split("\n")
        idx = args.index("--platform")
        self.assertEqual(args[idx + 1], "linux/amd64")

    def test_a_dockerfile_without_the_arg_fails(self):
        # The script reads the Dockerfiles relative to the repository: run a copy whose web/Dockerfile lost its ARG.
        repo = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, repo)
        (repo / "scripts").mkdir()
        (repo / "web").mkdir()
        shutil.copy(SCRIPT, repo / "scripts" / "fly-build.sh")
        (repo / "web" / "Dockerfile").write_text("FROM node:22-alpine\n")
        e = dict(os.environ, DOCKER_MIRROR="mirror.example", PATH=f"{self.bin}{os.pathsep}{os.environ['PATH']}")
        e.pop("HTTPS_PROXY", None)
        r = subprocess.run(["bash", str(repo / "scripts" / "fly-build.sh"), "web"], env=e, capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("no 'ARG NODE_IMAGE=' default in web/Dockerfile", r.stderr)
        self.assertFalse(self.log.exists())


@unittest.skipUnless((ROOT / ".github" / "workflows" / "ci.yml").is_file(), "no CI workflow")
class CiVersions(unittest.TestCase):
    """CI tests on the runtimes the images run: ci.yml's node-version and python-version follow the Dockerfiles."""

    def test_ci_runs_the_images_versions(self):
        ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        node = re.search(r"node-version: (\d+)", ci).group(1)
        python = re.search(r'python-version: "([\d.]+)"', ci).group(1)
        self.assertEqual(arg_defaults(DOCKERFILES["web"])["NODE_IMAGE"].split(":")[1].split("-")[0], node)
        self.assertEqual(arg_defaults(DOCKERFILES["refresh"])["PYTHON_IMAGE"].split(":")[1].split("-")[0], python)


if __name__ == "__main__":
    unittest.main()
