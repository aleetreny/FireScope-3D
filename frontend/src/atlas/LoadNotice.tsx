import type { Locale, Resource } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import { issueLabel } from './capabilities'

export function LoadNotice({ issues, locale, retry }: { issues?: Resource[]; locale: Locale; retry: () => void }) {
  if (!issues?.length) return null
  const t = translate(locale)
  return (
    <div className="fa-load-notice" role="status" data-load-issue={issues.join(' ')}>
      <span>
        {t('No se pudo cargar', 'Could not load', 'Falha ao carregar')} {issues.map((k) => issueLabel(k, locale)).join(', ')}.
      </span>
      <button type="button" onClick={retry}>
        {t('Reintentar', 'Retry', 'Tentar novamente')}
      </button>
    </div>
  )
}
