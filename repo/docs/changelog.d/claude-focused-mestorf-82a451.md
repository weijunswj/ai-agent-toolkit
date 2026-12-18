### Fixed

- **Hook test rows cannot misspell a remote:** a `fixture.repo.remotes` entry in the hook test pack takes only `name`, `repo` and `group`. An entry with any other key, such as a stray `url` or a misspelt `groups`, is refused by name, instead of quietly building a plain remote and passing while it proves a different path.
