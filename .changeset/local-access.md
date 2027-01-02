---
'@caretaker-platform/server': minor
'@caretaker-platform/web': minor
---

Local access, for a tracker that caretaker starts in Docker for one person on their own computer. With `LOCAL_ACCESS_SECRET` no identity provider is needed: caretaker lets the browser in with a single-use ticket, and finds its executor, the owner's access token and its projects already there. Such a tracker answers only on `localhost`. Nothing changes for installations with a sign-in.
