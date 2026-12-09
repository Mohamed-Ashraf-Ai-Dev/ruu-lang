# TLS test fixtures

`ca.pem`, `server.pem`, `ip.pem` and `wrongname.pem` and their `.key` files are throwaway
self-signed certificates generated for the TLS tests in `tests/tls_https.test.js` and `tests/wss.test.js`: one server
certificate for `localhost`, one for an IP address, and one whose name does not match the
host. They protect nothing and are not used anywhere else.
