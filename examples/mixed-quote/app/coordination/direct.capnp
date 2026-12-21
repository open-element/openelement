using W = import "/workerd/workerd.capnp";

# Direct loopback socket for the disconnect check. Use an empty state directory.
const config :W.Config = (
  services = [
    (name = "quote", worker = (
      modules = [(name = "worker.js", esModule = embed "worker.js")],
      compatibilityDate = "2026-11-23",
      bindings = [
        (name = "RELEASE_ID", text = "direct"),
        (name = "TEST_TIME", text = "1000"),
        (name = "QUOTES", durableObjectNamespace = "Quote")
      ],
      durableObjectNamespaces = [
        (className = "Quote", uniqueKey = "test-quote", enableSql = true)
      ],
      durableObjectStorage = (localDisk = "data")
    )),
    (name = "data", disk = (path = "state", writable = true))
  ],
  sockets = [(name = "http", address = "127.0.0.1:41927", http = (), service = "quote")]
);
