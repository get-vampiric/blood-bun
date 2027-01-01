import type { Deploy } from './index.ts'
import { styles } from './tailwind.ts'

const Row = ({ deploy: { commit, title, branch, seconds, state } }: { deploy: Deploy }) => (
  <li className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-line py-5 sm:grid-cols-[1fr_7rem_4rem_6rem] sm:items-baseline">
    <div>
      <h2 className="text-lg font-medium">{title}</h2>
      <code className="text-sm text-mute">{commit}</code>
    </div>
    <span className="text-mute max-sm:order-last">{branch}</span>
    <span className="text-mute tabular-nums text-right max-sm:order-last">{seconds} s</span>
    <span className={`text-right ${state === 'live' ? 'font-medium' : state === 'failed' ? 'text-rose' : 'text-mute'}`}>
      {state === 'live' && <i className="mr-2 inline-block h-2 w-2.5 -skew-x-[19deg] bg-flash" />}
      {state}
    </span>
  </li>
)

export const Page = ({ title, deploys }: { title: string, deploys: Deploy[] }) => (
  <html lang="en">
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title}</title>
      <style dangerouslySetInnerHTML={{ __html: styles }} />
    </head>
    <body className="bg-page font-sans text-text antialiased">
      <main className="mx-auto max-w-4xl px-6 py-16 sm:py-24">
        <h1 className="text-5xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 mb-12 text-lg text-mute">Blood serves this page. React rendered it and Tailwind styled it.</p>
        <ol>{deploys.map((deploy) => <Row key={deploy.commit} deploy={deploy} />)}</ol>
      </main>
    </body>
  </html>
)
