# Notes

A command-line program in plain Blood, without vampiric. It turns Markdown into a web page with `marked` and `highlight.js`.

The folder holds what you would write by hand. Two commands do the rest.

```sh
blood-bun add marked highlight.js
blood run notes.main -- notes.md > page.html
```
