#!/usr/bin/env python3
"""Checks of the catalog, on the tree that is published. Needs Helm and PyYAML.

`cozypkg validate` checks the layout of the repository. These checks are about
the rest: that the entry leads to the chart, that schema and values agree, that
INSTALL.md names the released version, and that the site has nothing in it that
others have not allowed to redistribute. Each check then runs again on a tree
that was broken in the way it is there to notice, and has to fail.
"""
from __future__ import annotations

import importlib.util
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable

import yaml

HERE = pathlib.Path(__file__).resolve().parent
MARKET = HERE.parent
ROOT = MARKET.parent
INDEX_FIELDS = {"name", "ociRef", "version", "description", "homepage", "maintainer", "tags", "signing"}

_spec = importlib.util.spec_from_file_location("gen", HERE / "gen-appdefs.py")
gen = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gen)


class Broken(Exception):
    """What a check found."""


def need(ok: object, why: str) -> None:
    if not ok:
        raise Broken(why)


def load(path: pathlib.Path) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def chart(tree: pathlib.Path) -> pathlib.Path:
    return tree / "packages" / "apps" / "dormer"


def entry_chart(tree: pathlib.Path) -> pathlib.Path:
    return tree / "packages" / "system" / "dormer-rd"


def helm(at: pathlib.Path, *args: str) -> list[dict]:
    cmd = ["helm", "template", "dormer-x", str(at), "--namespace", "tenant-x", *args]
    run = subprocess.run(cmd, capture_output=True, text=True, check=False)
    need(run.returncode == 0, f"{at.name} does not render: {run.stderr.strip()[-400:]}")
    return [doc for doc in yaml.safe_load_all(run.stdout) if doc]


def rejects(chart: pathlib.Path, *args: str) -> bool:
    try:
        helm(chart, *args)
    except Broken:
        return True
    return False


def kind(docs: list[dict], name: str) -> dict:
    return next(d for d in docs if d["kind"] == name)


# --- the checks ---


def layout(tree: pathlib.Path) -> None:
    need(not [p for p in tree.rglob("*") if p.is_symlink()], "symlinks do not get into an artifact")
    src = load(tree / "packages" / "sources" / "dormer.yaml")
    (variant,) = src["spec"]["variants"]
    components = {c["name"]: c for c in variant["components"]}
    for c in components.values():
        need((tree / "packages" / c["path"] / "Chart.yaml").is_file(), f"no chart at {c['path']}")
    installed = [name for name, c in components.items() if "install" in c]
    need(installed == ["dormer-rd"], f"connecting the catalog should install only the entry, not {installed}")
    (definition,) = helm(entry_chart(tree))
    ref = definition["spec"]["release"]["chartRef"]["name"]
    need(ref == gen.artifact_name(src["metadata"]["name"], variant["name"], "dormer"), f"{ref} is not in the catalog")
    need(definition["spec"]["dashboard"]["category"] == "Art and Culture", "the application is in another category")
    need(not gen.stale(entry_chart(tree)), "the ApplicationDefinition is out of date; run make gen")


def schema(tree: pathlib.Path) -> None:
    spec = json.loads((chart(tree) / "values.schema.json").read_text(encoding="utf-8"))
    values = load(chart(tree) / "values.yaml")
    need(spec["properties"].keys() == values.keys(), "the schema and values.yaml have different keys")
    need("additionalProperties" not in spec, "Cozystack adds keys to the root, it has to stay open")
    for key, prop in spec["properties"].items():
        need(prop.get("description"), f"{key} has no description")
        need("default" not in prop or prop["default"] == values[key], f"two defaults for {key}")
        if prop["type"] != "string" or "pattern" in prop:
            need(rejects(chart(tree), "--set-string", f"{key}=Not/valid:at all"), f"a wrong {key} is accepted")


def platform(tree: pathlib.Path) -> None:
    """The ingress and the certificates of the tenant, as Cozystack passes them."""
    host = ["--set", "host=a.example.org,_namespace.ingress=tenant-x"]
    ingress = kind(helm(chart(tree), *host, "--set", "_cluster.issuer-name=own"), "Ingress")
    need(ingress["spec"]["ingressClassName"] == "tenant-x", "the ingress class of the tenant is not used")
    need(ingress["metadata"]["annotations"]["cert-manager.io/cluster-issuer"] == "own", "the issuer of the platform is not used")
    ingress = kind(helm(chart(tree), *host, "--set", "_cluster.wildcard-secret-name=w"), "Ingress")
    need("secretName" not in ingress["spec"]["tls"][0], "a certificate is ordered where the platform has one for all")
    need(not [d for d in helm(chart(tree)) if d["kind"] == "Ingress"], "an Ingress without a host")
    conf = kind(helm(chart(tree), *host), "ConfigMap")["data"]["nginx.conf"]
    need("'https://dormer.example.org' 'https://a.example.org'" in conf, "the pages would name another address")


def pods(tree: pathlib.Path) -> None:
    """Every pod meets the restricted Pod Security Standard; no plus gets into a label."""
    with tempfile.TemporaryDirectory() as tmp:
        copy = pathlib.Path(tmp) / "dormer"
        shutil.copytree(chart(tree), copy)
        text = (copy / "Chart.yaml").read_text(encoding="utf-8")
        (copy / "Chart.yaml").write_text(re.sub(r"(?m)^(version: .*)$", r"\1+3bd221ada6f9", text), encoding="utf-8")
        docs = helm(copy)
    for d in docs:
        need(not [v for v in d["metadata"]["labels"].values() if "+" in str(v)], f"{d['kind']} has a plus in a label")
    spec = kind(docs, "Deployment")["spec"]["template"]["spec"]
    need(spec["securityContext"].get("runAsNonRoot") and
         spec["securityContext"].get("seccompProfile") == {"type": "RuntimeDefault"}, "the pod is not restricted")
    for c in spec["containers"]:
        ctx = c["securityContext"]
        need(ctx["allowPrivilegeEscalation"] is False and ctx["capabilities"] == {"drop": ["ALL"]}, "the pod is not restricted")


def versions(tree: pathlib.Path) -> None:
    file = tree / "index.yaml"
    entry = load(file if file.exists() else MARKET / "index" / "dormer.yaml")
    need(entry.keys() == INDEX_FIELDS, f"the index entry has to have the fields {sorted(INDEX_FIELDS)}")
    version = entry["version"]
    for c in (chart(tree), entry_chart(tree)):
        need("v" + load(c / "Chart.yaml")["version"] == version, f"{c.name} has another version than the entry")
    image = load(chart(tree) / "values.yaml")["image"]
    need(re.fullmatch(rf"ghcr\.io/sankofa-media/dormer/site:{re.escape(version)}(@sha256:[0-9a-f]{{64}})?", image), f"{image} is not of {version}")
    file = tree / "INSTALL.md"
    text = (file if file.exists() else ROOT / "INSTALL.md").read_text(encoding="utf-8")
    tags = re.findall(r"dormer/catalog:([^\s`\"')]+)", text)
    need(tags and set(tags) == {version}, f"INSTALL.md has the catalog {tags}, not {version}")
    commands = [c for c in re.sub(r"\\\n\s*", " ", text).splitlines() if "oci://" in c and "/charts/" in c]
    need(commands and all(re.search(rf"--version {re.escape(version[1:])}(\s|$)", c) for c in commands), f"INSTALL.md has a chart that is not {version}")
    for bad in ("<version>", ":latest", "releases/latest", "aenix", "workshop"):
        need(bad not in text, f"INSTALL.md contains {bad}")


def material(tree: pathlib.Path) -> None:
    """The site contains only what marketplace/cleared.yaml accounts for."""
    root = tree / "site" if (tree / "site").exists() else ROOT
    cleared = load(MARKET / "cleared.yaml")
    stories = {p.name for p in (root / "content" / "projects").iterdir() if p.is_dir()}
    need(stories == cleared.keys(), f"not cleared, or gone: {sorted(stories ^ cleared.keys())}")
    known = set()
    for story in cleared.values():
        manifest = root / story["manifest"]
        known |= {manifest.parent / f["file"] for f in json.loads(manifest.read_text(encoding="utf-8"))["files"]}
    texts = {".yaml", ".json", ".md", ".ts", ".css", ".html"}
    places = [root / d for d in ("content", "src", "public") if (root / d).exists()]
    media = {p for d in places for p in d.rglob("*") if p.is_file() and p.suffix not in texts and "public/media" not in p.as_posix()}
    need(media == known, f"files that no manifest names, or that are missing: {sorted(str(p.relative_to(root)) for p in media ^ known)[:5]}")


# --- the ways to break each of them ---


def sub(path: Callable[[pathlib.Path], pathlib.Path], old: str, new: str) -> Callable[[pathlib.Path], None]:
    def change(tree: pathlib.Path) -> None:
        file = path(tree)
        text = file.read_text(encoding="utf-8")
        if old not in text:
            sys.exit(f"a mutation is out of date: {file} has no {old!r}")
        file.write_text(text.replace(old, new), encoding="utf-8")
    return change


def page(old: str, new: str) -> Callable[[pathlib.Path], None]:
    def change(tree: pathlib.Path) -> None:
        shutil.copy(ROOT / "INSTALL.md", tree / "INSTALL.md")
        sub(lambda t: t / "INSTALL.md", old, new)(tree)
    return change


def site(add: str) -> Callable[[pathlib.Path], None]:
    def change(tree: pathlib.Path) -> None:
        shutil.copytree(ROOT / "content", tree / "site" / "content")
        file = tree / "site" / add
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("x", encoding="utf-8")
    return change


VALUES = lambda t: chart(t) / "values.yaml"
WEB = lambda t: chart(t) / "templates" / "web.yaml"
SERVICE = lambda t: chart(t) / "templates" / "service.yaml"
ENTRY = load(MARKET / "index" / "dormer.yaml")

CHECKS: dict[Callable, list[tuple[str, Callable[[pathlib.Path], object]]]] = {
    layout: [
        ("a chart is a symlink", lambda t: (t / "packages" / "link").symlink_to(chart(t))),
        ("the application is installed at once", sub(lambda t: t / "packages/sources/dormer.yaml", "path: apps/dormer", "path: apps/dormer\n          install: {}")),
        ("a source with another name", sub(lambda t: t / "packages/sources/dormer.yaml", "name: dormer.apps", "name: dormer.other")),
        ("a schema changed after make gen", sub(lambda t: chart(t) / "values.schema.json", '"maximum": 10', '"maximum": 11')),
    ],
    schema: [
        ("a value that is not in the schema", sub(VALUES, "replicas: 1", "replicas: 1\nextra: 1")),
        ("a closed root", sub(lambda t: chart(t) / "values.schema.json", '"$comment"', '"additionalProperties": false, "$comment"')),
        ("another default", sub(VALUES, "tls: true", "tls: false")),
    ],
    platform: [
        ("no class of the tenant", sub(SERVICE, "$namespace.ingress", '"nginx"')),
        ("a certificate for a host of the platform", sub(SERVICE, "wildcard-secret-name", "none")),
        ("an address that is not replaced", sub(lambda t: chart(t) / "templates/nginx.yaml", "sub_filter 'https://dormer", "sub_filter 'https://site")),
    ],
    pods: [
        ("a pod that may run as root", sub(WEB, "runAsNonRoot: true", "runAsNonRoot: false")),
        ("a version with a plus in a label", sub(lambda t: chart(t) / "templates/_helpers.tpl", ' | replace "+" "_"', "")),
    ],
    versions: [
        ("a ninth field", lambda t: (t / "index.yaml").write_text(
            (MARKET / "index" / "dormer.yaml").read_text(encoding="utf-8") + "type: app\n", encoding="utf-8")),
        ("an image of another version", sub(VALUES, "site:v", "site:v9")),
        ("another tag of the catalog", page(f"catalog:{ENTRY['version']}", "catalog:v0.0.1")),
        ("a chart without a version", page(f"--version {ENTRY['version'][1:]}", "")),
    ],
    material: [
        ("a story nobody has cleared", site("content/projects/new/project.yaml")),
        ("a photograph that no manifest names", site("content/projects/bull-in-the-heather/art/photo.jpg")),
    ],
}


def main() -> None:
    failed = 0

    def say(ok: bool, text: str) -> None:
        nonlocal failed
        failed += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {text}")

    with tempfile.TemporaryDirectory() as tmp:
        tree = pathlib.Path(tmp) / "staged"
        subprocess.run([str(HERE / "stage.sh"), str(tree)], check=True, stdout=subprocess.DEVNULL)
        for check, mutations in CHECKS.items():
            try:
                check(tree)
                say(True, check.__name__)
            except Broken as why:
                say(False, f"{check.__name__}: {why}")
                continue  # it would fail on a broken tree for the same reason
            for what, change in mutations:
                copy = pathlib.Path(tmp) / "broken"
                shutil.copytree(tree, copy)
                change(copy)
                try:
                    check(copy)
                    say(False, f"{check.__name__} does not notice {what}")
                except Broken:
                    say(True, f"{check.__name__} notices {what}")
                shutil.rmtree(copy)
    sys.exit(f"{failed} failed" if failed else 0)


if __name__ == "__main__":
    main()
