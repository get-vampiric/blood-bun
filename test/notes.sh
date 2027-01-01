#!/bin/sh
# Sets up examples/notes the way a user would: installs the command, adds two packages from npm, runs the program.
# Needs a network. The Dockerfile's `notes` stage runs it.
set -e
cd "$(dirname "$0")/.."
version=$(bun -e 'console.log(require("./package.json").version)')
work=$(mktemp -d)
mkdir "$work/src" && cp -r *.blood js package.json bun.lock "$work/src/"
git -C "$work/src" init -q && git -C "$work/src" add -A
git -C "$work/src" -c user.name=test -c user.email=test@example.com commit -qm x
git -C "$work/src" tag "v$version"
export BLOOD_PKG_ALLOW_LOCAL=1 BLOOD_BUN_SOURCE="file://$work/src"
bun add --global "git+file://$work/src#v$version" >/dev/null
export PATH="$HOME/.bun/bin:$PATH"
cp -r examples/notes "$work/notes" && cd "$work/notes"
blood-bun add marked@18.4.5 highlight.js@11.13.0
blood run notes.main -- notes.md | tee page.html
grep -q 'hljs-keyword' page.html
