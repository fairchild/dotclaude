# First Durable Object binding

Choose a Durable Object when updates to one entity need coordination.
For a chat app, a room ID can identify one object. A single global object
would serialize unrelated rooms. Authorize access before routing a request
to its object.

1. Export the class from the Worker entry point. Declare it using the
   [class lifecycle configuration](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)
   supported by the pinned toolchain. Use SQLite for new objects. Keep a
   project's existing migration history intact. Never mix `exports` and
   `migrations` for the same Worker.
2. Bind the namespace in every environment that needs it. Wrangler
   [bindings are environment-specific](https://developers.cloudflare.com/workers/wrangler/environments/).
   Keep preview and production namespaces separate.
3. Exercise the binding locally. Write a fixture through one request, read
   it back with the same entity ID, and confirm another ID cannot see it.
   Test the denied request too.
4. Treat changes to tables inside an object separately from class lifecycle
   changes. Check both an empty database and an existing schema before a
   release. Rolling back code does not restore stored data.
