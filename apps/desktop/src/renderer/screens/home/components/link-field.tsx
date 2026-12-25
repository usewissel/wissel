import type { Ref } from 'react';
import { Input, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { MAX_LINK_LENGTH } from '../../../../shared/ipc/links';
import type { EnteredLink } from '../../../../shared/ipc/links';

interface LinkFieldProps {
  /** The text in the field. */
  text: string;
  /** The text read as a link, which the field tells about under itself when it is not one link. */
  link: EnteredLink;
  /** Takes the text as the user edits it. */
  onChange: (text: string) => void;
  /** Takes the text pasted into the field, which is to replace the whole text. */
  onPaste: (text: string) => void;
  ref?: Ref<HTMLInputElement>;
}

/**
 * The field the user pastes or types a link into, telling under itself when its text is not a link, when the link is
 * too long, and when only the first of several links is used. A paste takes the text as the clipboard holds it, before
 * the field would drop its line breaks.
 */
export function LinkField({ text, link, onChange, onPaste, ref }: LinkFieldProps) {
  const { t } = useTranslation();

  return (
    <>
      <Input
        ref={ref}
        type="url"
        size="l"
        aria-label={t('home.link.label')}
        placeholder={t('home.link.placeholder')}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          event.preventDefault();
          onPaste(event.clipboardData.getData('text/plain'));
        }}
      />
      {link.kind === 'not-a-link' && (
        <Text size="s" color="warning">
          {t('home.link.notALink')}
        </Text>
      )}
      {link.kind === 'too-long' && (
        <Text size="s" color="warning">
          {t('home.link.tooLong', { max: MAX_LINK_LENGTH })}
        </Text>
      )}
      {link.kind === 'link' && link.count > 1 && (
        <Text size="s" color="secondary">
          {t('home.link.several', { total: link.count })}
        </Text>
      )}
    </>
  );
}
