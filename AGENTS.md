# Working on blood-bun

To use blood-bun in a project, read [skills/blood-bun/SKILL.md](skills/blood-bun/SKILL.md) instead. This file is for changing blood-bun itself.

You need Docker. The checks run in a container without a network.

```sh
docker build -t blood-bun .
docker run --rm --init --network none blood-bun
```

`docker build --target examples .` follows the README's steps in a new project, then runs every small example. It needs a network.

| | |
|---|---|
| `js/cli.mjs` | The `blood-bun` command |
| `js/generate.mjs` | Reads TypeScript types and writes Blood |
| `js/worker.mjs` | Runs in Bun and answers calls. Carried in `worker.blood`, so run `bun js/embed.mjs` after a change. |
| `bridge.blood` | Starts Bun and sends calls |
| `packages.blood`, `live.blood` | Layers for plain Blood and for vampiric |

- Add a test that fails without your change.
- Keep `skills/blood-bun/SKILL.md` true. `blood-bun guide` prints it to every agent.
- After a change to calls, measure with `docker run --rm --init --network none blood-bun bun test/measure.mjs`.
- [test/starter](test/starter) checks the whole path in a new vampiric project.
