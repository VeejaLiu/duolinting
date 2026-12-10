import { ArrowLeft, Check, FileText, HandHeart, Headphones, Link2, Mail } from 'lucide-react'
import type { CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLanguage } from '../i18n/LanguageProvider'

const contributionEmail = import.meta.env.VITE_CONTRIBUTION_EMAIL || 'contact@hezeyingtao.com'

export function ContributePage() {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const mailto = `mailto:${contributionEmail}?subject=${encodeURIComponent(t('contribute.emailSubject'))}&body=${encodeURIComponent(t('contribute.emailBody'))}`
  const contributionTypes = [
    { Icon: Headphones, key: 'material' },
    { Icon: FileText, key: 'subtitleItem' },
    { Icon: Link2, key: 'lead' },
  ]

  return (
    <main className="contribute-page">
      <div className="contribute-container">
        <button className="contribute-back" onClick={() => navigate(-1)} type="button">
          <ArrowLeft size={18} aria-hidden="true" />
          {t('contribute.back')}
        </button>

        <header className="contribute-hero">
          <div className="contribute-illustration" aria-hidden="true">
            <Headphones size={43} />
            <span><HandHeart size={22} /></span>
          </div>
          <p className="contribute-eyebrow">{t('contribute.eyebrow')}</p>
          <h1>{t('contribute.title')}</h1>
          <p className="contribute-subtitle">{t('contribute.subtitle')}</p>
        </header>

        <section className="contribute-section" aria-labelledby="contribute-welcome">
          <h2 id="contribute-welcome">{t('contribute.welcome')}</h2>
          <div className="contribute-options">
            {contributionTypes.map(({ Icon, key }, index) => (
              <article className="contribute-option" key={key} style={{ '--option-index': index } as CSSProperties}>
                <span className="contribute-option-icon"><Icon size={21} /></span>
                <div>
                  <h3>{t(`contribute.${key}.title`)}</h3>
                  <p>{t(`contribute.${key}.description`)}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="contribute-prepare">
          <h2>{t('contribute.prepare')}</h2>
          {['name', 'reason', 'rights'].map((key) => (
            <p key={key}><Check size={16} aria-hidden="true" />{t(`contribute.prepare.${key}`)}</p>
          ))}
        </section>

        <a
          className="contribute-contact"
          href={mailto}
          rel="noreferrer"
          target="_blank"
        >
          <Mail size={20} aria-hidden="true" />
          {t('contribute.contact')}
        </a>
        <p className="contribute-note">{t('contribute.note')}</p>
      </div>
    </main>
  )
}
