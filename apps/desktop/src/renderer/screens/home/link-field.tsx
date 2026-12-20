import { Input } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

export function LinkField() {
  const { t } = useTranslation();

  return <Input type="url" size="l" aria-label={t('home.link.label')} placeholder={t('home.link.placeholder')} />;
}
