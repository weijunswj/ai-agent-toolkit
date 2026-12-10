### Fixed

- **The opening outline lists a session context the gate route reader does not take:** a `<session-context>` opening tag with an added attribute, in any order (such as `untrusted="true"`), made the reader read the context as text while the outline reported it as fine. The outline now asks the reader's own context rule and lists `context-not-found`; the release smoke's cloud G2 row names it.
