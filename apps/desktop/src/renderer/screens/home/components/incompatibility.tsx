import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

interface IncompatibilityProps {
  /** The plugin's `apiVersion`, `^X.Y.0`. */
  apiVersion: string;
  appVersion: string;
}

/**
 * Tells that a plugin is built for other versions of Wissel than `appVersion`: Wissel X.Y alone for a range on 0.x, and
 * X.Y or later for any other.
 */
export function Incompatibility({ apiVersion, appVersion }: IncompatibilityProps) {
  const { t } = useTranslation();
  const [major, minor] = apiVersion.slice(1).split('.');
  const options = { version: `${major}.${minor}`, app: appVersion };

  return (
    <Text size="s" color="danger">
      {major === '0' ? t('home.plugins.builtFor', options) : t('home.plugins.builtForLater', options)}
    </Text>
  );
}
