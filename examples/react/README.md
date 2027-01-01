# React

A Blood web server whose page is a React component. Tailwind's classes compile when Bun starts, so there is no build step.

![A list of deploys](../../docs/react.png)

```sh
(cd npm && bun install --ignore-scripts)
blood run site.main
```

Open http://localhost:3000. The list is sample data in [main.blood](main.blood), and the page is [npm/page.tsx](npm/page.tsx).
