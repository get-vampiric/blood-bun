# Changelog

## 0.3.1

- `add` leaves a short note in the project's `AGENTS.md` or `CLAUDE.md`, so every agent that opens the project later knows to run `blood-bun guide`. It creates both files if the project has neither.

## 0.3.0

To move a project, install this version and run `blood-bun add`.

- **One line installs it.** `bun add --global github:get-vampiric/blood-bun#v0.3.0`.
- **Generated code always compiles.** Names such as `Option`, `bun`, `each` and `region` no longer clash with Blood's own.
- **Errors say more.** The HTTP status is read from packages that call it `status`, from axios and from AWS. A failed request includes its cause. A program that can't load `npm/index.ts` says why.
- **A finished call is never reported as a failure of the package.** An answer that can't be sent is now `BadReply`.
- **Whole numbers are checked** on the way back. One that JavaScript had rounded used to arrive wrong without an error.
- **JSON from a user can't pass for a file** in a function that takes `unknown`.
- `signal()` stops work that Blood no longer waits for. `onExit()` lets a package finish when the program ends.
- A stream that fails always closes its source.
- The private folder goes even when the program is killed.
- `BLOOD_BUN_ENTRY` sets where `npm/index.ts` is.
- `add` upgrades a project, understands a `main` with one layer to a line, lists packages whose install script was skipped, and leaves nothing behind when a package can't be installed.
- `--json` covers every error.
- Tested on ARM Linux and macOS as well as x86-64 Linux.
- [Deploying](docs/deploying.md) has a Dockerfile and the limits.

## 0.2.0

- `blood-bun guide` prints instructions for an agent that match the installed version. They are also a skill in `skills/blood-bun`.
- `--json` on `add` and `generate` returns the changes, anything left to do, and the Blood functions to call.
- `npm/index.ts` can import `.tsx` files, so React components work.
- Each folder in a workspace can have its own `npm/`. The command uses the nearest one.
- `blood-bun --help` and `--version`.
- The command colours its output and says what to do after the first `add`.
- New examples for React, social cards and the AI SDK.
- MIT licence.

## 0.1.0

- First version.
