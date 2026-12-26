# Get started

This guide builds a small bookshop that answers GraphQL queries. You need Blood 0.0.22. There is no server and no database yet.

## 1. Create a project

```sh
blood new bookshop
cd bookshop
blood pkg add github:yycholla/graft@v0.0.1 --path pkg/graft
```

Graft's core has no dependencies and needs no capabilities. Versions before 1.0 can change the API at any time.

## 2. Describe the data

Replace `main.blood` with this:

```blood
namespace bookshop

@derive(graft.Object)
priv struct Book {
    @graft.Object(id: true) pub id: i64,
    @graft.Object(expose: true) pub title: str,
    @graft.Object(expose: true) pub writer: i32,
    pub cost: i32,
}

@derive(graft.Object)
priv struct Writer {
    @graft.Object(expose: true) pub key: i32,
    @graft.Object(expose: true) pub name: str,
}
```

Only fields with an annotation reach the API. `cost` has none, so no client can ask for it.

## 3. Declare the operations

```blood
@derive(Copy, graft.Arguments)
priv struct BookId {
    @graft.Arguments(id: true) pub id: i64,
}

@derive(Copy, graft.Arguments)
priv struct ByWriter { pub writer: i32 }

@derive(graft.Query)
priv service Shop {
    fn books() -> Vec<Book>
    fn book(input: BookId) -> Option<Book>
    @graft.field(owner: "Book", name: "author")
    fn authors(keys: Vec<ByWriter>) -> Vec<Option<Writer>>
}
```

`books` and `book` become fields of `Query`. `authors` becomes the field `author` of every `Book`. It takes the keys of all books at once, so a list of 100 books needs one call and not 100.

## 4. Implement them

```blood
priv layer Shop.Memory(shelf: Vec<Book>): Shop {
    fn books() -> Vec<Book> { shelf.clone() }
    fn book(input: BookId) -> Option<Book> {
        for b in shelf { if b.id == input.id { return .Some(b.clone()) } }
        .None
    }
    fn authors(keys: Vec<ByWriter>) -> Vec<Option<Writer>> {
        let known = [Writer { key: 1, name: "Mary Shelley" }, Writer { key: 2, name: "Charles Darwin" }]
        keys.map { k =>
            let found: Option<Writer> = .None
            for w in known { if w.key == k.writer { found = .Some(w.clone()) } }
            found
        }
    }
}

priv fn shelf() -> Vec<Book> {
    [
        Book { id: 1, title: "Frankenstein", writer: 1, cost: 4 },
        Book { id: 2, title: "On the Origin of Species", writer: 2, cost: 9 },
    ]
}
```

`authors` must return one result for each key, in the same order.

## 5. Run a query

```blood
priv fn answer(query: str) -> str fails { graft.SchemaError, graft.QueryError } {
    let registry = Shop.schema()?
    provide { graft.Unrestricted, Shop.Memory(shelf()), Shop.Routes } {
        registry.execute(query, "{}")?
    }
}

pub fn main() -> u8 needs { std.sys.Stdio } {
    let json = answer("{ books { title author { name } } }") catch { _ => return 1 }
    std.sys.Stdio.write_out("$json\n") catch { _ => return 1 }
    0
}
```

The derive generates `Shop.schema()` and `Shop.Routes`. Graft runs nothing without an access policy, and `graft.Unrestricted` is the one that allows everything.

```sh
blood run
```

```json
{"data":{"books":[{"title":"Frankenstein","author":{"name":"Mary Shelley"}},{"title":"On the Origin of Species","author":{"name":"Charles Darwin"}}]}}
```

## 6. Test it

```blood
test "one book" {
    assert answer("{ book(id: 1) { title } }")? == r#"{"data":{"book":{"title":"Frankenstein"}}}"#
}

test "cost stays private" {
    let refused: Option<str> = try answer("{ books { cost } }")
    assert refused.is_none()
}
```

```sh
blood test
```

`registry.sdl()` returns the schema as text, if you want to see what you built.

## Next

- [Define a schema](define-a-schema.md) covers more types and descriptions.
- [Control access](control-access.md) replaces `Unrestricted`.
- [Serve GraphQL over HTTP](serve-over-http.md) puts the shop on the network.
- [Generate a PostgreSQL API](generate-a-postgresql-api.md) starts from tables instead of a service.
- [examples/library](../../examples/library/main.blood) opens the [explorer](../../apps/explorer/README.md), a desktop window, on a schema like this one.
