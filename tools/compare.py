"""Compare synthetic MoncuraHR queries using direct Blood PostgreSQL or in-memory replay."""
from datetime import datetime
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
SRC = Path(sys.argv[1]).resolve() / "src"
DIRECT = "--postgres" in sys.argv[2:]
URL = "http://127.0.0.1:14001/graphql"


def operation(path, name):
    pattern = re.compile(r"\s*(query|mutation) " + name + r"\b")
    return next(q.strip() for q in (SRC / path).read_text().split("`") if pattern.match(q))


def request(query, variables, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    body = json.dumps(dict(query=query, variables=variables)).encode()
    with urlopen(Request(URL, body, headers), timeout=20) as response:
        return json.load(response)


def replay(rows, queries):
    # Use a scratch package so the ordinary suite stays offline.
    with tempfile.TemporaryDirectory() as folder:
        scratch = Path(folder)
        for name in ("workspace.blood", "package.lock"):
            shutil.copy(ROOT / name, scratch)
        for tree in ("pkg", "apps", "examples"):
            shutil.copytree(ROOT / tree, scratch / tree, ignore=shutil.ignore_patterns(".blood"))
        template = "pg.blood.in" if DIRECT else "replay.blood.in"
        shutil.copy(ROOT / "tools" / template, scratch / "pkg/graphed/replay_tests.blood")
        env = dict(os.environ, GRAPHED_ROWS=json.dumps(rows), GRAPHED_VARIABLES=json.dumps(variables), GRAPHED_QUERIES=json.dumps(queries))
        result = subprocess.run(["blood", "test", "-k", "compare local", "--show-output"],
                                cwd=folder, env=env, text=True, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT)
        lines = [line.split("REPLAY ", 1)[1] for line in result.stdout.splitlines() if "REPLAY " in line]
        if result.returncode or len(lines) != len(queries):
            raise RuntimeError(result.stdout.split("REPLAY ")[0])
        if DIRECT:
            counts = [int(line.split("READS ", 1)[1]) for line in result.stdout.splitlines() if "READS " in line]
            for case, count in zip(cases, counts, strict=True):
                print(case, "SQL reads", count)
                if count > budgets[case]:
                    raise RuntimeError(f"{case} exceeded its {budgets[case]} read budget")
        return lines


reviews = "routes/(app)/dashboard/reviews/page.operations.ts"
cases = {
    "Departments": operation("adapters/graphql/departments/department.graphql.ts", "GetDepartments"),
    "Employees": operation(reviews, "GetEmployeesForSelector"),
    "Reviews": operation(reviews, "GetPerformanceReviews"),
    "Combined": """query Overview($limit:Int!) {
        departments(limit:$limit) { totalCount items { name } }
        users(limit:$limit, filter:{isActive:true}) { items { id roles { name } } }
        performanceReviews(limit:$limit) { status employee { displayName } reviewer { id } }
    }""",
    "Introspection": "{ __schema { queryType { name } } }",
    "Simple": "{ departments { items { id name } } }",
    "Alias": "{ d: departments { items { id } } d: departments { items { name } } }",
    "Invalid": "{ departments { items { nonexistent } } }",
    "Typename": "{ __typename }",
}
budgets = {
    "Departments": 2, "Employees": 3, "Reviews": 4, "Combined": 8,
    "Introspection": 0, "Simple": 2, "Alias": 2, "Invalid": 0, "Typename": 0,
}
if DIRECT:
    cases["MoreEmployees"] = """{ users(limit:15, filter:{isActive:true}) {
        totalCount items { id roles { id name } }
    } }"""
    cases["PastEnd"] = "{ departments(limit:5, offset:10000) { items { id } totalCount } }"
    budgets.update(MoreEmployees=3, PastEnd=2)

login = operation("adapters/graphql/auth/auth-token.graphql.ts", "Login")
auth = request(login, dict(email="admin@mountainhr.dev", password="admin123"))
token = auth["data"]["login"]["tokens"]["accessToken"]
variables = dict(limit=5, offset=0)
rust = {k: request(q, variables, token) for k, q in cases.items()}


def fixture():
    # Project only fields needed for the comparison, independently of Rust.
    def project(statement):
        sql = f"SELECT coalesce(json_agg(d), '[]') FROM ({statement}) d"
        return json.loads(subprocess.check_output([
            "docker", "compose", "-f", sys.argv[2], "exec", "-T", "pg", "psql", "-XAt",
            "-U", "postgres", "hr_system_test", "-c", sql,
        ], text=True))


    departments = project("""
        SELECT id, name, description, manager_id AS "managerId",
               parent_department_id AS "parentDepartmentId", created_at AS "createdAt",
               updated_at AS "updatedAt" FROM hr_public.departments
        WHERE deleted_at IS NULL ORDER BY name
    """)
    people = project("""
        SELECT id, email, effective_display_name AS "displayName", is_active AS "isActive",
               department_id AS "departmentId" FROM hr_public.users
        WHERE deleted_at IS NULL ORDER BY created_at DESC, id
    """)
    assignments = project("""
        SELECT a.user_id, r.id, r.name FROM hr_public.user_role_assignments a
        JOIN hr_public.roles r ON r.id = a.role_id WHERE r.deleted_at IS NULL ORDER BY r.level DESC, r.name
    """)
    reviews_data = project("""
        SELECT id, upper(status::text) AS status, overall_rating AS "overallRating",
               created_at AS "createdAt", updated_at AS "updatedAt", employee_id AS "employeeId",
               reviewer_id AS "reviewerId", cycle_id AS "cycleId"
        FROM hr_public.performance_reviews WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC
    """)
    cycles = project("""
        SELECT id, name, upper(review_type::text) AS "reviewType", start_date AS "startDate",
               end_date AS "endDate" FROM hr_public.review_cycles WHERE deleted_at IS NULL
    """)
    if not departments or not people or not reviews_data:
        raise RuntimeError("Expected a seeded development database")
    roles = {}
    for row in assignments:
        roles.setdefault(row["user_id"], []).append(dict(id=row["id"], name=row["name"]))
    for row in departments + reviews_data:
        for key in ("createdAt", "updatedAt"):
            stamp = datetime.fromisoformat(row[key])
            precision = "seconds"
            if stamp.microsecond:
                precision = "microseconds" if stamp.microsecond % 1000 else "milliseconds"
            row[key] = stamp.isoformat(timespec=precision)
    dataset = dict(departments=departments, users=people, roles=roles,
                   people={row["id"]: row for row in people}, performanceReviews=reviews_data,
                   cycles={row["id"]: row for row in cycles})
    return dataset


dataset = {} if DIRECT else fixture()
blood = replay(dataset, list(cases.values()))
mismatches = []
for (name, result), answer in zip(rust.items(), blood, strict=True):
    if answer.startswith("{"):
        actual = json.loads(answer)
        exact = actual == result
        print(name, "exact", exact)
        if not exact:
            mismatches.append(name)
    else:
        print(name, "Rust", "error" if result.get("errors") else "ok", "Blood", answer)
        if name == "Invalid" and (not result.get("errors") or answer != "unknown nonexistent"):
            mismatches.append(name)
        elif name != "Invalid":
            mismatches.append(name)
if mismatches:
    raise SystemExit("Mismatches: " + ", ".join(mismatches))
