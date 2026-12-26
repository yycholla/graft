"""Connect the live checks to Compose or an explicitly requested disposable local cluster."""
import os
from pathlib import Path
import subprocess
import sys

target = sys.argv[1] if len(sys.argv) > 1 else str(Path(__file__).with_name("compose.yml"))
if target == "--local":
    if not os.environ.get("PGPORT"):
        raise SystemExit("Set PGPORT for the disposable local PostgreSQL instance")
    PGPORT = int(os.environ["PGPORT"])
    command = ["psql", "-h", "127.0.0.1", "-p", str(PGPORT)]
else:
    PGPORT = 15434
    command = ["docker", "compose", "-f", target, "exec", "-T", "pg", "psql"]


def psql(sql, db="postgres"):
    return subprocess.run(
        command + ["-XqAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-d", db],
        input=sql, text=True, check=True, stdout=subprocess.PIPE).stdout.strip()
