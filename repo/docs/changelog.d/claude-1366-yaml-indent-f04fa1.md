### Fixed

- **Skill YAML indentation counts only spaces:** the strict skill YAML check in `validate-toolkit.cjs` no longer counts a no-break space or another Unicode space as indentation. YAML reads those as text, so a skill file or `agents/openai.yaml` indented with one (common in text pasted from a web page or chat) passed the check and then failed to load in a strict host such as Antigravity. Such a line is now refused with its file, line and code point.
- **More strict-parser refusals caught:** the check also refuses keys over 1,024 characters, plain values that YAML 1.1 reads as a date (PyYAML refuses an impossible one; quote a date to keep it), binary or hex numbers with no digits such as `0b_`, and skill YAML files that are not valid UTF-8.
- **No slowdown on long lines:** a long run of spaces inside a value no longer makes the check take quadratic time.
