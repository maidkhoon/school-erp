import { PLATFORM } from './brand'

export default function PoweredBy() {
  return (
    <p className="mt-6 flex items-center justify-center gap-2 text-xs text-navy/60">
      Powered by
      <a href={PLATFORM.url} target="_blank" rel="noreferrer" aria-label={`${PLATFORM.vendor} website`}>
        <img src={PLATFORM.logo} alt={PLATFORM.vendor} className="h-8 w-auto" />
      </a>
    </p>
  )
}
