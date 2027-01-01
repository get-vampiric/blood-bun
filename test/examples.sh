#!/bin/sh
# Follows the README's quick start in a new project, then runs every small example. Needs a network.
# The Dockerfile's `examples` stage runs it.
set -e
cd "$(dirname "$0")/.."
here=$PWD
version=$(bun -e 'console.log(require("./package.json").version)')
work=$(mktemp -d)
# Stands in for GitHub, so the README's own install lines run against this code.
mkdir "$work/src" && cp -r *.blood js skills package.json bun.lock README.md "$work/src/"
git -C "$work/src" init -q && git -C "$work/src" add -A
git -C "$work/src" -c user.name=test -c user.email=test@example.com commit -qm x
git -C "$work/src" tag "v$version"
git config --global "url.file://$work/src.insteadOf" https://github.com/get-vampiric/blood-bun
git config --global --add "url.file://$work/src.insteadOf" https://github.com/get-vampiric/blood-bun.git
export BLOOD_PKG_ALLOW_LOCAL=1 BLOOD_BUN_SOURCE="file://$work/src"
export PATH="$HOME/.bun/bin:$PATH"
sed -n 's/^   \(git clone .*\|bun add --global .*\)$/\1/p' README.md > "$work/install.sh"
test "$(wc -l < "$work/install.sh")" = 2
sh -e "$work/install.sh" >/dev/null 2>&1
test "$(blood-bun --version)" = "$version"
blood-bun guide | grep -q 'blood-bun generate --json'

mkdir "$work/hello" && cd "$work/hello"
printf 'Package { name: "hello", entry: "hello.main" }\n' > package.blood
printf 'namespace hello\n\npub fn main() {\n    provide { std.sys.Host, std.tasks.PoolTasks } {\n        ()\n    }\n}\n' > main.blood
blood-bun add marked --json
cat > "$work/blocks.js" <<'JS'
// Copies the first TypeScript and Blood blocks after a heading into this project.
const { readFileSync, writeFileSync } = require('node:fs')
const [file, heading, before = '', after = ''] = process.argv.slice(2)
const part = readFileSync(file, 'utf8').split(`## ${heading}\n`)[1].split('\n## ')[0]
const block = (language) => part.match(new RegExp('```' + language + '\\n([\\s\\S]*?)```'))[1]
writeFileSync('npm/index.ts', block('ts'))
writeFileSync('main.blood', 'namespace hello\n\n' + before + block('blood') + after)
JS
bun "$work/blocks.js" "$here/README.md" 'Quick start by hand'
blood-bun generate --json
blood run hello.main 2>&1 | grep '<strong>Hello</strong>'

# The guide's own example has to compile.
blood-bun add stripe --json >/dev/null
bun "$work/blocks.js" "$here/skills/blood-bun/SKILL.md" Example '' '
pub fn main() {
    provide { std.sys.Host, std.tasks.PoolTasks, bun.Direct, bun.Live } { std.sys.Stdio.eprintln(pay("key")) }
}
'
blood-bun generate --json
blood check --all-errors

cd "$here/examples"
for name in card chat markdown react; do
  (cd "$name/npm" && bun install --frozen-lockfile --ignore-scripts >/dev/null)
  (cd "$name" && blood-bun generate --check)
done
(cd card && blood run card.main -- blood-bun "A subtitle" "npm.card()" "$work/card.png" && head -c 4 "$work/card.png" | grep -aq PNG)
(cd chat && blood run chat.main | grep 'Blood starts another one')
(cd markdown && blood run markdown.main -- notes.md | grep -q hljs-keyword)
cd react && blood build site.main -o "$work/site"
"$work/site" &
site=$!
sleep 2
bun -e 'const page = await (await fetch("http://localhost:3000")).text(); if (!page.includes("Retry webhooks with backoff") || !page.includes("--color-flash")) process.exit(1)'
kill $site
echo "The quick start and every example work."
