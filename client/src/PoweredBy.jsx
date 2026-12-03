import { PLATFORM } from './brand'

export default function PoweredBy() {
  return (
    <p className="mt-6 text-center text-xs text-navy/60">
      Powered by <a href={PLATFORM.url} target="_blank" rel="noreferrer" className="font-semibold underline">{PLATFORM.vendor}</a>
    </p>
  )
}
