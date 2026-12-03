import { PLATFORM } from './brand'

export default function PoweredBy({ compact = false }) {
  return (
    <p className={`flex items-center justify-center gap-2 text-xs text-muted ${compact ? '' : 'mt-6'}`}>
      Powered by
      <a href={PLATFORM.url} target="_blank" rel="noreferrer" aria-label={`${PLATFORM.vendor} website`} className="inline-flex items-center">
        <img src={PLATFORM.logo} alt={PLATFORM.vendor} className={compact ? 'h-6 w-auto' : 'h-7 w-auto'} />
      </a>
    </p>
  )
}
