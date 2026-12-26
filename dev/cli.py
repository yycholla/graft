import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def changes(old, new):
    """Compare types at every list level, reversing variance for inputs."""
    for key, before in sorted(old.items()):
        if key not in new:
            yield f"Removed {key}"
            continue
        after = new[key]
        if before == after:
            continue
        if key.startswith(("input ", "field ")):
            input_position = key.startswith("input ")
            a, b = before.split()[0], after.split()[0]
            if a.replace("!", "") == b.replace("!", ""):
                left = [s.endswith("!") for s in a.split("]")]
                right = [s.endswith("!") for s in b.split("]")]
                if input_position:
                    left[-1] &= "=" not in before
                    right[-1] &= "=" not in after
                    left, right = right, left
                if all(not x or y for x, y in zip(left, right)):
                    continue
        if (key.startswith("type ") and before == "oneOf" and after == "input") or (
            key.startswith("directive ") and after == "repeatable"
        ):
            continue
        yield f"Changed {key} from {before} to {after}"
    for key in sorted(new.keys() - old.keys()):
        if key.startswith("input ") and new[key].endswith("!"):
            owner = key.split()[1].rsplit(".", 1)[0]
            if any(f"{kind} {owner}" in old for kind in ("field", "type", "directive")):
                yield f"Added required {key}"


def build(entry, path):
    if subprocess.run(["blood", "build", entry, "-o", path], stdout=sys.stderr).returncode:
        raise RuntimeError(f"Could not build {entry}")
    invoke(path, action="schema")


def invoke(binary, **command):
    run = subprocess.run([binary], input=json.dumps(command), capture_output=True,
                         text=True, timeout=20)
    if run.returncode:
        raise ValueError(run.stderr.strip() or "Development request failed")
    return run.stdout


def generate(binary, files, namespace):
    if not re.fullmatch(r"[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*", namespace, re.ASCII):
        raise ValueError("Invalid namespace")
    operations = {}
    for path in files:
        result = json.loads(invoke(binary, action="generate", query=path.read_text()))
        name, = result["manifest"]
        if name in operations:
            raise ValueError(f"Duplicate operation {name}")
        operations[name] = result
    declarations = f"namespace {namespace}\n\n"
    manifest = {}
    for name in sorted(operations):
        declarations += operations[name]["declarations"] + "\n"
        manifest.update(operations[name]["manifest"])
    return declarations.rstrip() + "\n", manifest


def main():
    parser = argparse.ArgumentParser(prog="graft")
    parser.add_argument("--entry", default="viewer.dev.main")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("lookup").add_argument("id")
    sub.add_parser("init").add_argument("directory", type=Path)
    dev = sub.add_parser("dev")
    dev.add_argument("--port", type=int, default=4173)
    dev.add_argument("--no-open", action="store_true")
    schema = sub.add_parser("schema")
    schema.add_argument("action", choices=["print", "snapshot", "diff"])
    schema.add_argument("snapshot", type=Path, nargs="?")
    check = sub.add_parser("check")
    check.add_argument("files", nargs="+", type=Path)
    check.add_argument("--policy", type=Path, help="JSON map of field coordinates to policy names")
    gen = sub.add_parser("generate")
    gen.add_argument("files", nargs="+", type=Path)
    gen.add_argument("--namespace", default="viewer")
    gen.add_argument("--manifest", type=Path)
    gen.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.command == "init":
        # The caller supplies a package with a graft dependency and Stdio.
        source = Path(__file__).resolve().parents[1] / "examples/viewer"
        args.directory.mkdir(parents=True, exist_ok=False)
        for file in ("main.blood", "dev.blood", "lookup.blood", "lookup.graphql"):
            shutil.copyfile(source / file, args.directory / file)
        return
    with tempfile.TemporaryDirectory() as tmp:
        binary = Path(tmp) / "driver"
        build(args.entry, binary)
        if args.command == "lookup":
            print(invoke(binary, action="lookup", query=args.id))
            return
        if args.command == "dev":
            from .server import serve
            return serve(binary, args)
        if args.command == "generate":
            targets = [p.resolve() for p in (args.output, args.manifest) if p]
            if len(set(targets)) != len(targets) or set(targets).intersection(p.resolve() for p in args.files):
                raise ValueError("Operation, generated source and manifest paths must be distinct")
            code, manifest = generate(binary, args.files, args.namespace)
            if args.output:
                args.output.write_text(code)
            else:
                sys.stdout.write(code)
            if args.manifest:
                args.manifest.write_text(json.dumps(manifest, indent=2) + "\n")
            return
        if args.command == "check":
            for path in args.files:
                invoke(binary, action="check", query=path.read_text())
            if args.policy:
                contract = json.loads(invoke(binary, action="contract"))
                policy = json.loads(args.policy.read_text())
                missing = sorted(k[6:] for k in contract if k.startswith("field ") and not policy.get(k[6:]))
                if missing:
                    raise ValueError("Missing policy declarations for " + ", ".join(missing))
            return
        if args.action == "print":
            print(invoke(binary, action="schema"), end="")
            return
        contract = json.loads(invoke(binary, action="contract"))
        if args.action == "snapshot":
            text = json.dumps(contract, sort_keys=True, indent=2) + "\n"
            if args.snapshot:
                args.snapshot.write_text(text)
            else:
                sys.stdout.write(text)
            return
        if not args.snapshot:
            parser.error("diff requires a snapshot")
        breaking = list(changes(json.loads(args.snapshot.read_text()), contract))
        for change in breaking:
            print(change)
        return int(bool(breaking))
