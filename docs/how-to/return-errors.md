# Return errors

Return a `Result` from a service operation to report a field error. The message reaches the client, so do not put internals into it.

## Choose the codes of a service

Implement `graft.Failure` for its error type. Use [Graft's codes](../deep-dives/errors.md#codes) where one fits, and your own otherwise:

```blood
@derive(Copy)
priv enum ShelfError { Missing, Taken }

impl graft.Failure for ShelfError {
    fn fault(error: ShelfError) -> graft.Fault {
        match error {
            .Missing => graft.fault(graft.NOT_FOUND, "No such book"),
            .Taken => graft.fault("BOOK_TAKEN", "Someone has this book"),
        }
    }
}

@derive(graft.Query)
priv service Shelf {
    fn book(input: BookId) -> Result<Option<Book>, ShelfError>
}
```

A client then receives:

```json
{"message":"No such book","locations":[{"line":1,"column":2}],"path":["book"],"extensions":{"code":"NOT_FOUND"}}
```

## Return an error without a type

`Result<T, graft.Fault>` works without a type of your own, and `Result<T, str>` gives `APPLICATION_ERROR`.

## Fail one item of a list

To fail one item of a list, return `Vec<Result<T, E>>` from a typed resolver, or put `graft.failed(error)` in the list. Backend JSON cannot imitate that value.

## Answer a refused request

`execute` fails with a `graft.QueryError` when a request cannot run at all, for example because the document is invalid. `error.code()` and `error.message()` are safe to send. To list every problem with its location, check the request first:

`registry.check(document)` returns up to 50 problems with locations. `registry.check_request(document, operation_name, variables_json)` adds operation selection and variables. `graft.refusal(problems)` renders them as a response.

[`graft.http`](serve-over-http.md) does this for you.

[Errors](../deep-dives/errors.md) explains how a field error changes the rest of the response.
