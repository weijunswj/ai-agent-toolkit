### Fixed

- **Hook scope check, long lines:** a script with a class behind a chain of 200,000 characters is read in under a second. It took 3 to 35 seconds, as each method in the class read the whole chain again. What the check finds in a script is unchanged.
