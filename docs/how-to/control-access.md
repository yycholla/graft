# Control access

Graft runs nothing without a policy. `graft.Unrestricted` allows everything, so use it only for public data and trusted fixtures.

## 1. Write a policy

Implement [`graft.Access`](../../pkg/graft/access.blood) as a layer that captures who is asking. **Take the identity from your sign-in, never from GraphQL variables.** This policy for the [bookshop](get-started.md) hides authors from guests:

```blood
priv layer Visitor(signed_in: bool): graft.Access {
    fn select_field(owner: str, field: str, args: std.json.Value) -> bool {
        signed_in || owner != "Book" || field != "author"
    }
    fn read_field(owner: str, field: str, parent: std.json.Value) -> bool { true }
    fn visible(model: str, row: std.json.Value) -> bool { true }
}
```

| Function | Asked | If it returns false |
|---|---|---|
| `select_field` | Once for each selected field, before anything runs | The request is refused with `FORBIDDEN` |
| `read_field` | For each parent object | That field reports `Forbidden`, and the rest of the response stays |
| `visible` | For each object that was loaded | The object disappears from its list, or becomes null |

`select_field` receives names from the schema, so an alias cannot get around it.

## 2. Provide it for each request

```blood
provide { Visitor(signed_in), Shop.Memory(shelf()), Shop.Routes } {
    registry.execute(query, variables_json)?
}
```

## 3. Test what it refuses

```blood
test "guests cannot ask for authors" {
    let registry = Shop.schema()?
    provide { Visitor(false), Shop.Memory(shelf()), Shop.Routes } {
        assert registry.execute("{ books { title } }", "{}")?.contains("Frankenstein")
        let code = registry.execute("{ books { author { name } } }", "{}") catch { e => e.code() }
        assert code == graft.FORBIDDEN
    }
}
```

## Limit rows in PostgreSQL

Generated graphs also require [`graphed.SqlAccess`](../../pkg/graphed/access.blood). Its `rows` function adds a condition to every read of a model, on the table alias `t`:

```blood
fn rows(model: str) -> graphed.RowScope {
    if model != "MemberRow" && model != "NoteRow" { return .Deny }
    let tenant = me.tenant
    .Where { predicate: sql"t.tenant_id = $tenant" }
}
```

- Return `.Deny` for models that you do not know, `.All` for unrestricted rows, or `.Where` with bound values.
- **Prefer `rows` over `visible` for lists.** `visible` runs after loading, so counts and page sizes still include the hidden objects.
- If you hide a column with `read_field`, refuse it in `queryable` too. A [filter would reveal it](filter-sort-and-page.md) otherwise.
- Writes need [their own policy](write-to-postgresql.md#3-write-a-policy).

One layer can implement all of these services. [`MemberPolicy`](../../examples/notes/main.blood) in the notes server does, and keeps members inside their own tenant.

## More

[Access control](../deep-dives/access-control.md) explains the order of the checks and what they do not cover. To hide the schema itself, see [Introspection](../deep-dives/introspection.md#turning-it-off).
