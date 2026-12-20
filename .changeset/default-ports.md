---
'@caretaker-platform/server': patch
'@caretaker-platform/web': patch
---

The tracker now listens on port 9090 and the development Keycloak on 9091 by default, to stay clear of the many services that use 8080. `TRACKER_PORT` and `KEYCLOAK_PORT` change them.
